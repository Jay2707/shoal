"""The running system: seeds history, scores payments, opens cases, drives the simulated live feed, retrains."""
import heapq
import json
import logging
import statistics
import threading
import time
from collections import deque

import lightgbm as lgb
import numpy as np

from . import db, model, rules
from .features import IDX, NAMES, FeatureStore
from .world import DAY, SCENARIOS, World

log = logging.getLogger("shoal")
WARMUP, HISTORY, TEST, VALID = 15, 90, 14, 10  # days
CASE_WINDOW = 48 * 3600
RAW = ("ts", "card_id", "amount", "merchant_id", "merchant", "category", "channel", "city", "country", "lat", "lon",
       "device", "ip", "cvv_ok", "truth", "scenario")


def matrix(blobs):
    return np.frombuffer(b"".join(blobs), dtype=np.float32).reshape(-1, len(NAMES))


def pattern(x):
    """What kind of attack this looks like, from observable features only (never the simulator's own label)."""
    f = dict(zip(NAMES, x.tolist()))
    if f["online"]:
        if f["small_1h"] >= 2 or f["cvv_fails_1h"] >= 2:
            return "Card testing"
        if f["device_cards"] >= 2:
            return "Shared device"
        return "Account takeover" if 0 <= f["device_age_h"] < 24 else "Unusual online spend"
    if f["speed_kmh"] > 800 or f["km_from_home"] > 400:
        return "Cloned card"
    return "Stolen card" if f["count_1h"] >= 1 else "Unusual purchase"


class Engine:
    def __init__(self, n_cards=1500, history=HISTORY):
        self.lock = threading.RLock()
        db.DATA.mkdir(parents=True, exist_ok=True)
        (db.DATA / "models").mkdir(exist_ok=True)
        fresh = not (db.DATA / "shoal.db").exists()
        self.con = db.connect()
        self.world = World(n_cards=n_cards)
        self.store = FeatureStore(self.world.cards)
        self.queue, self.seq, self.latency = [], 0, deque(maxlen=500)
        self.speed, self.listeners, self.training = 60, set(), None
        if fresh:
            try:
                self._seed(history)
            except BaseException:  # never leave a half-seeded database behind: the next start would trust it
                self.con.close()
                for f in db.DATA.glob("shoal.db*"):
                    f.unlink()
                raise
        self._load()
        self._stop = threading.Event()

    # ---- start-up -------------------------------------------------------------------------------------------

    def _seed(self, history):
        log.info("First run: simulating %d days of card payments", history)
        con = self.con
        con.executescript(db.SCHEMA)
        for c in self.world.cards.values():
            db.insert(con, "cards", {k: c[k] for k in ("id", "holder", "last4", "city", "country", "lat", "lon", "age_days")}
                      | {"credit_limit": c["limit"]})
        for name, action, conditions, enabled in rules.DEFAULTS:
            db.insert(con, "rules", {"name": name, "action": action, "conditions": json.dumps(conditions), "enabled": enabled})
        today = int(time.time()) // DAY * DAY
        now = today + 15 * 3600
        txns = [t for d in range(history + 1) for t in self.world.day(today - (history - d) * DAY)]
        txns = sorted((t for t in txns if t["ts"] <= now), key=lambda t: t["ts"])
        X = np.empty((len(txns), len(NAMES)), np.float32)
        for i, t in enumerate(txns):
            X[i] = self.store.compute(t)
            self.store.update(t)
        log.info("Training on %d payments", len(txns))
        ts, y = np.array([t["ts"] for t in txns]), np.array([t["truth"] for t in txns])
        booster, metrics = self._train(ts, X, y, np.array([t["scenario"] or "" for t in txns]))
        booster.save_model(db.DATA / "models" / "v1.txt")
        db.insert(con, "models", {"version": 1, "live": 1, "metrics": json.dumps(metrics)})
        for key, value in (("thresholds", metrics["suggested"]), ("costs", model.DEFAULT_COSTS)):
            db.set_setting(con, key, value)
        self._load_rules()
        self.thresholds = metrics["suggested"]
        scores = model.risk(booster, X)
        hits = self._rule_hits(X)
        for i, t in enumerate(txns):
            row = {k: t[k] for k in RAW} | {
                "score": round(float(scores[i]), 2), "rules": json.dumps([r["name"] for r in hits[i]]),
                "decision": rules.decide(scores[i], self.thresholds, {r["action"] for r in hits[i]}),
                "features": X[i].tobytes(), "source": "history"}
            if row["decision"] != "approve" and t["ts"] > now - 30 * DAY:
                row["case_id"] = self._attach(row, X[i])
                if t["ts"] < now - 1.2 * DAY:  # older cases have been worked already
                    self._resolve_history(row["case_id"], t)
            db.insert(con, "txns", row)
        con.execute("UPDATE txns SET label=(SELECT verdict='fraud' FROM cases c WHERE c.id=case_id AND verdict IS NOT NULL) "
                    "WHERE case_id IS NOT NULL")
        con.execute("INSERT OR IGNORE INTO blocklist SELECT device, case_id, ts FROM txns WHERE label=1 AND device IS NOT NULL "
                    "AND scenario NOT IN ('friendly') AND device NOT IN "
                    "(SELECT device FROM txns WHERE device IS NOT NULL AND truth=0)")
        con.execute("UPDATE cards SET frozen=1 WHERE id IN (SELECT card_id FROM cases WHERE verdict='fraud' AND updated>?)",
                    (now - 3 * DAY,))
        db.audit(con, "system", "seeded", detail=f"{len(txns):,} simulated payments, model v1 trained", sim_ts=now)
        db.set_setting(con, "sim_now", now)
        con.commit()

    def _resolve_history(self, case_id, t):
        verdict = "fraud" if t["truth"] else "legit"
        self.con.execute("UPDATE cases SET status='resolved', assignee='analyst', "
                         "verdict=CASE WHEN verdict='fraud' THEN 'fraud' ELSE ? END WHERE id=?", (verdict, case_id))

    def _load(self):
        """Rebuild in-memory state from the database, which is the only source of truth."""
        con = self.con
        self.sim_now = db.get_setting(con, "sim_now")
        if not self.store.state:
            for r in con.execute(f"SELECT {','.join(RAW)} FROM txns ORDER BY ts"):
                self.store.update(r)
        self.sim_now = max(self.sim_now, con.execute("SELECT max(ts) FROM txns").fetchone()[0])
        self.version = con.execute("SELECT version FROM models WHERE live=1").fetchone()[0]
        self.booster = self._open(self.version)
        self.thresholds, self.costs = db.get_setting(con, "thresholds"), db.get_setting(con, "costs")
        self._load_rules()
        self.frozen = {r[0] for r in con.execute("SELECT id FROM cards WHERE frozen=1")}
        self.blocked = {r[0] for r in con.execute("SELECT device FROM blocklist")}
        self.next_day = self.sim_now // DAY * DAY
        self._refill()

    @staticmethod
    def _open(version):
        return lgb.Booster(model_file=db.DATA / "models" / f"v{version}.txt")

    def _load_rules(self):
        self.rules = [r | {"conditions": json.loads(r["conditions"])}
                      for r in db.rows(self.con, "SELECT * FROM rules WHERE enabled=1 ORDER BY id")]

    # ---- scoring --------------------------------------------------------------------------------------------

    def _rule_hits(self, X):
        hits = [[] for _ in range(len(X))]
        for r in self.rules:
            for i in np.flatnonzero(rules.match(r["conditions"], X)):
                hits[i].append(r)
        return hits

    def judge(self, t, store=None):
        """Score one payment without recording it."""
        x = (store or self.store).compute(t)
        score = float(model.risk(self.booster, x[None], num_threads=1)[0])
        hits = self._rule_hits(x[None])[0]
        names = [r["name"] for r in hits]
        frozen, blocked = t["card_id"] in self.frozen, t["device"] in self.blocked
        names += ["Card is frozen"] * frozen + ["Device on blocklist"] * blocked
        decision = rules.decide(score, self.thresholds, {r["action"] for r in hits}, frozen, blocked)
        return x, {"score": round(score, 2), "decision": decision, "rules": names}

    def process(self, t, source):
        """Score a payment, record it, update card state, and open or extend a case if it was flagged."""
        with self.lock:
            start = time.perf_counter()
            x, verdict = self.judge(t)
            self.store.update(t)
            self.latency.append((time.perf_counter() - start) * 1000)
            row = {k: t[k] for k in RAW} | verdict | {"rules": json.dumps(verdict["rules"]), "features": x.tobytes(), "source": source}
            if verdict["decision"] != "approve":
                row["case_id"] = self._attach(row, x)
            tid = db.insert(self.con, "txns", row)
            card = self.world.cards[t["card_id"]]
            self.publish("txn", {k: t[k] for k in RAW[:11]} | verdict
                         | {"id": tid, "case_id": row.get("case_id"), "home": [card["lat"], card["lon"]], "last4": card["last4"]})
            return tid, verdict

    def _attach(self, row, x):
        found = self.con.execute("SELECT id FROM cases WHERE card_id=? AND updated>? AND (status!='resolved' OR ?) ORDER BY id DESC",
                                 (row["card_id"], row["ts"] - CASE_WINDOW, row.get("source") == "history")).fetchone()
        if found:
            self.con.execute("UPDATE cases SET updated=?, txns=txns+1, exposure=round(exposure+?,2), "
                             "reason=CASE WHEN ?>score THEN ? ELSE reason END, score=max(score,?) WHERE id=?",
                             (row["ts"], row["amount"], row["score"], pattern(x), row["score"], found[0]))
            return found[0]
        return db.insert(self.con, "cases", {
            "card_id": row["card_id"], "opened": row["ts"], "updated": row["ts"], "status": "open", "score": row["score"],
            "txns": 1, "exposure": row["amount"], "reason": pattern(x)})

    # ---- analyst actions ------------------------------------------------------------------------------------

    def freeze(self, card_id, frozen, user, why=""):
        with self.lock, self.con:
            self.con.execute("UPDATE cards SET frozen=? WHERE id=?", (int(frozen), card_id))
            (self.frozen.add if frozen else self.frozen.discard)(card_id)
            db.audit(self.con, user, "froze card" if frozen else "unfroze card", f"card:{card_id}", why, self.sim_now)

    def resolve(self, case_id, verdict, user):
        """Close a case. A fraud verdict freezes the card and blocklists devices the holder had not used before."""
        with self.lock:
            with self.con:
                self.con.execute("UPDATE cases SET status='resolved', verdict=?, assignee=COALESCE(assignee,?) WHERE id=?",
                                 (verdict, user, case_id))
                self.con.execute("UPDATE txns SET label=? WHERE case_id=?", (int(verdict == "fraud"), case_id))
                db.audit(self.con, user, f"resolved as {verdict}", f"case:{case_id}", sim_ts=self.sim_now)
                devices = []
                if verdict == "fraud":
                    for r in self.con.execute("SELECT DISTINCT device, features FROM txns WHERE case_id=? AND device IS NOT NULL", (case_id,)):
                        if matrix([r["features"]])[0, IDX["device_age_h"]] < 72 and r["device"] not in self.blocked:
                            devices.append(r["device"])
                            self.blocked.add(r["device"])
                    self.con.executemany("INSERT OR IGNORE INTO blocklist VALUES(?,?,?)", [(d, case_id, self.sim_now) for d in set(devices)])
            if verdict == "fraud":
                self.freeze(self.con.execute("SELECT card_id FROM cases WHERE id=?", (case_id,)).fetchone()[0], True, user, f"case {case_id}")
            return sorted(set(devices))

    def reopen(self, case_id):
        """Undo a verdict: labels and the device blocks it caused go. The card stays frozen until someone unfreezes it."""
        self.con.execute("UPDATE cases SET status='open', verdict=NULL, assignee=NULL WHERE id=?", (case_id,))
        self.con.execute("UPDATE txns SET label=NULL WHERE case_id=?", (case_id,))
        self.blocked -= {r[0] for r in self.con.execute("DELETE FROM blocklist WHERE case_id=? RETURNING device", (case_id,)).fetchall()}

    # ---- live feed ------------------------------------------------------------------------------------------

    def _push(self, txns):
        for t in txns:
            if t["ts"] > self.sim_now:
                self.seq += 1
                heapq.heappush(self.queue, (t["ts"], self.seq, t))

    def _refill(self):
        while self.next_day < self.sim_now + DAY / 4:
            self._push(self.world.day(self.next_day))
            self.next_day += DAY

    def attack(self, kind, card_id=None):
        with self.lock:
            txns = sorted(self.world.fraud(kind, self.sim_now + 45, self.world.cards.get(card_id)), key=lambda t: t["ts"])
            self._push(txns)
            return {"scenario": SCENARIOS[kind], "cards": sorted({t["card_id"] for t in txns}), "txns": len(txns),
                    "minutes": round((txns[-1]["ts"] - self.sim_now) / 60)}

    def tick(self, seconds):
        """Advance the simulated clock and process whatever falls due."""
        with self.lock:
            self.sim_now += seconds
            self._refill()
            while self.queue and self.queue[0][0] <= self.sim_now:
                t = heapq.heappop(self.queue)[2]
                # a real holder stops using a frozen card; a thief keeps trying
                if t["truth"] or t["card_id"] not in self.frozen:
                    self.process(t, "live")
            db.set_setting(self.con, "sim_now", int(self.sim_now))
            self.con.commit()

    def run_live(self):
        """Background loop. Idles unless somebody is watching, so an unattended server does not fill the disk."""
        last = time.monotonic()
        while not self._stop.wait(.25):
            now = time.monotonic()
            elapsed, last = min(now - last, 1), now
            if self.speed and self.listeners:
                try:
                    self.tick(elapsed * self.speed)
                except Exception:
                    log.exception("Live tick failed")
                self.publish("clock", self.clock())

    def clock(self):
        lat = sorted(self.latency)
        return {"now": int(self.sim_now), "speed": self.speed, "training": self.training, "version": self.version,
                "p50": round(statistics.median(lat), 2) if lat else None,
                "p95": round(lat[int(len(lat) * .95)], 2) if lat else None}

    def publish(self, kind, data):
        for push in list(self.listeners):
            push(kind, data)

    def stop(self):
        self._stop.set()

    # ---- training -------------------------------------------------------------------------------------------

    @staticmethod
    def _train(ts, X, y, scenario):
        """Strictly by time: warm-up days are dropped, then train, then validate, then the newest days as the test."""
        start, end = ts[0] + WARMUP * DAY, ts[-1]
        test = ts > end - TEST * DAY
        valid = (ts > end - (TEST + VALID) * DAY) & ~test
        train = (ts >= start) & ~valid & ~test
        booster = model.fit(X, y, train, valid, [IDX["category"]])
        return booster, model.evaluate(X, y, scenario, train, valid, test, booster)

    def retrain(self, user):
        """Train a challenger on everything known now, analyst verdicts included. It goes live only when promoted."""
        with self.lock:
            if self.training:
                return False
            self.training = "running"
        threading.Thread(target=self._retrain, args=(user,), daemon=True).start()
        return True

    def _retrain(self, user):
        try:
            con = db.connect()
            # shortcut: simulated chargebacks arrive at once; real ones lag 30-90 days, so hold back that window in production
            data = con.execute("SELECT ts, features, COALESCE(label, truth) y, scenario FROM txns "
                               "WHERE truth IS NOT NULL OR label IS NOT NULL ORDER BY ts").fetchall()
            ts, y = np.array([r["ts"] for r in data]), np.array([r["y"] for r in data])
            X = matrix([r["features"] for r in data])
            booster, metrics = self._train(ts, X, y, np.array([r["scenario"] or "" for r in data]))
            test = ts > ts[-1] - TEST * DAY
            metrics["champion"] = {"version": self.version, **model.headline(y[test], self.booster.predict(X[test]))}
            metrics["analyst_labels"] = con.execute("SELECT count(*) FROM txns WHERE label IS NOT NULL").fetchone()[0]
            con.close()
            with self.lock, self.con:
                version = db.insert(self.con, "models", {"live": 0, "metrics": json.dumps(metrics)})
                booster.save_model(db.DATA / "models" / f"v{version}.txt")
                db.audit(self.con, user, "trained model", f"model:{version}", f"PR-AUC {metrics['headline']['pr_auc']:.3f}", self.sim_now)
            self.training = None
        except Exception as e:
            log.exception("Retraining failed")
            self.training = f"failed: {e}"
        self.publish("clock", self.clock())

    def promote(self, version, user):
        with self.lock, self.con:
            self.booster, self.version = self._open(version), version
            self.con.execute("UPDATE models SET live=(version=?)", (version,))
            db.audit(self.con, user, "promoted model", f"model:{version}", sim_ts=self.sim_now)
