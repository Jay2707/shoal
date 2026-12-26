import asyncio
import csv
import io
import json
import math
import pathlib
import random
from collections import Counter, defaultdict
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from . import auth, db, model, rules
from .engine import Engine, matrix
from .features import FEATURES, IDX, NAMES
from .world import CAT_IDX, CAT_NAMES, CHANNELS, CITIES, CITY, DAY, SCENARIOS

ROOT = pathlib.Path(__file__).parent.parent
MAX_CSV_BYTES, MAX_CSV_ROWS = 4_000_000, 10_000


@asynccontextmanager
async def lifespan(app):
    engine = app.state.engine = Engine(**getattr(app.state, "engine_args", {}))
    auth.install_users(engine.con)
    live = asyncio.get_running_loop().run_in_executor(None, engine.run_live)
    yield
    engine.stop()
    await live


app = FastAPI(title="Shoal", description="Card fraud detection: scoring, cases, rules and model management.", lifespan=lifespan)


@app.middleware("http")
async def headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if not request.url.path.startswith(("/docs", "/openapi")):  # Swagger UI loads its own scripts from a CDN
        response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
    if request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-store"
    return response


def get_engine(request: Request) -> Engine:
    return request.app.state.engine


def get_con():
    con = db.connect()
    try:
        yield con
    finally:
        con.close()


Eng = Annotated[Engine, Depends(get_engine)]
Con = Annotated[db.sqlite3.Connection, Depends(get_con)]
User = Annotated[dict, Depends(auth.current)]
Admin = Annotated[dict, Depends(auth.admin)]


def one(con, sql, args, what):
    row = con.execute(sql, args).fetchone()
    if not row:
        raise HTTPException(404, f"No such {what}.")
    return dict(row)


# ---- session ------------------------------------------------------------------------------------------------


class Login(BaseModel):
    name: str = Field(max_length=40)
    password: str = Field(max_length=200)


@app.get("/api/health")
def health(engine: Eng):
    return {"ok": True, "demo": auth.demo_mode(), "model": engine.version}


@app.post("/api/login")
def login(body: Login, request: Request, response: Response, engine: Eng):
    with engine.lock:
        token, user = auth.login(engine.con, body.name.strip().lower(), body.password)
    response.set_cookie("shoal", token, max_age=auth.WEEK, httponly=True, samesite="strict", secure=request.url.scheme == "https")
    return user


@app.post("/api/logout")
def logout(request: Request, response: Response, engine: Eng):
    with engine.lock:
        auth.logout(engine.con, request.cookies.get("shoal", ""))
    response.delete_cookie("shoal")
    return {}


@app.get("/api/meta")
def meta(user: User, engine: Eng):
    return {"user": user, "categories": CAT_NAMES, "channels": CHANNELS, "cities": [c[0] for c in CITIES], "scenarios": SCENARIOS,
            "features": {k: {"label": v[0], "unit": v[1]} for k, v in FEATURES.items()}, "ops": list(rules.OPS),
            "thresholds": engine.thresholds, "clock": engine.clock(), "scale": [model.SHIFT, model.SPAN]}


# ---- live feed ----------------------------------------------------------------------------------------------


@app.get("/api/stream")
async def stream(user: User, engine: Eng):
    loop, queue = asyncio.get_running_loop(), asyncio.Queue(maxsize=1000)

    def put(message):
        if not queue.full():  # a stalled browser drops events rather than growing the server
            queue.put_nowait(message)

    def push(kind, data):
        loop.call_soon_threadsafe(put, f"event: {kind}\ndata: {json.dumps(data)}\n\n")

    async def events():
        engine.listeners.add(push)
        try:
            push("clock", engine.clock())
            while True:
                try:
                    yield await asyncio.wait_for(queue.get(), 15)
                except TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            engine.listeners.discard(push)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


class Speed(BaseModel):
    speed: Literal[0, 60, 300, 900]


class Attack(BaseModel):
    scenario: Literal[tuple(SCENARIOS)]
    card_id: str | None = None


@app.post("/api/live")
def set_speed(body: Speed, user: User, engine: Eng):
    engine.speed = body.speed
    engine.publish("clock", engine.clock())
    return engine.clock()


@app.post("/api/live/attack")
def attack(body: Attack, user: User, engine: Eng):
    if body.card_id and body.card_id not in engine.world.cards:
        raise HTTPException(404, "No such card.")
    out = engine.attack(body.scenario, body.card_id)
    with engine.lock, engine.con:
        db.audit(engine.con, user["name"], "launched drill", "", f"{out['scenario']}, {out['txns']} payments", engine.sim_now)
    return out


# ---- overview -----------------------------------------------------------------------------------------------

TOTALS = """SELECT count(*) txns, COALESCE(sum(amount),0) volume, COALESCE(sum(decision!='approve'),0) flagged,
  COALESCE(sum(decision='decline'),0) declined, COALESCE(sum(truth=1 AND decision!='approve'),0) caught,
  COALESCE(sum(CASE WHEN truth=1 AND decision!='approve' THEN amount END),0) caught_amount,
  COALESCE(sum(truth=1 AND decision='approve'),0) missed,
  COALESCE(sum(CASE WHEN truth=1 AND decision='approve' THEN amount END),0) missed_amount,
  COALESCE(sum(truth=0 AND decision!='approve'),0) false_alarms, COALESCE(sum(truth=0 AND decision='decline'),0) false_declines
  FROM txns WHERE ts>? AND ts<=?"""


@app.get("/api/overview")
def overview(user: User, engine: Eng, con: Con, hours: Literal["24", "168", "336"] = "24"):
    span = int(hours) * 3600
    now = int(engine.sim_now)
    since = now - span
    bucket = {24: 3600, 168: 6 * 3600, 336: 12 * 3600}[int(hours)]
    q = lambda sql: db.rows(con, sql, (since, now))
    return {
        "now": now, "since": since, "bucket": bucket,
        "totals": dict(con.execute(TOTALS, (since, now)).fetchone()),
        "previous": dict(con.execute(TOTALS, (since - span, since)).fetchone()),
        "queue": dict(con.execute("SELECT count(*) cases, COALESCE(sum(exposure),0) exposure FROM cases WHERE status!='resolved'").fetchone()),
        "series": q(f"""SELECT ts/{bucket}*{bucket} t, sum(decision='approve') approve, sum(decision='review') review,
            sum(decision='decline') decline FROM txns WHERE ts>? AND ts<=? GROUP BY 1 ORDER BY 1"""),
        "categories": q("""SELECT category name, count(*) txns, sum(truth=1 AND decision!='approve') caught,
            sum(truth=1 AND decision='approve') missed, sum(truth=0 AND decision!='approve') false_alarms
            FROM txns WHERE ts>? AND ts<=? GROUP BY 1 ORDER BY sum(truth=1) DESC"""),
        "hours": q("""SELECT (ts/3600 + CAST(round(lon/15) AS INT) + 24) % 24 hour, count(*) txns, sum(decision!='approve') flagged
            FROM txns WHERE ts>? AND ts<=? GROUP BY 1 ORDER BY 1"""),
        "scenarios": [r | {"name": SCENARIOS[r["name"]]} for r in q("""SELECT scenario name, sum(decision!='approve') caught,
            sum(decision='approve') missed FROM txns WHERE ts>? AND ts<=? AND scenario IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC""")],
        "cities": q("""SELECT city, lat, lon, count(*) txns, sum(decision!='approve') flagged,
            sum(CASE WHEN decision!='approve' THEN amount ELSE 0 END) flagged_amount FROM txns WHERE ts>? AND ts<=? GROUP BY city"""),
        "routes": db.rows(con, f"""SELECT {FEED} WHERE t.ts>? AND t.ts<=? AND t.decision!='approve'
            AND (t.lat!=c.lat OR t.lon!=c.lon) ORDER BY t.ts DESC LIMIT 60""", (since, now)),
        "feed": db.rows(con, f"SELECT {FEED} ORDER BY t.id DESC LIMIT 14"),
    }


FEED = """t.id, t.ts, t.card_id, t.amount, t.merchant, t.category, t.channel, t.city, t.lat, t.lon, t.score, t.decision, t.case_id,
  c.last4, c.lat home_lat, c.lon home_lon FROM txns t JOIN cards c ON c.id=t.card_id"""

@app.get("/api/shoal")
def shoal(user: User, engine: Eng, con: Con):
    """Seven days of payments in columns, one fish each. Payments in open cases are marked waiting, never answered."""
    now = int(engine.sim_now)
    since, place = now - 7 * DAY, {c[0]: i for i, c in enumerate(CITIES)}
    found = con.execute("""SELECT t.id, t.ts, t.city, c.city home, t.lon, t.category, t.channel, t.amount, t.score, t.decision, t.truth, k.status
        FROM txns t JOIN cards c ON c.id=t.card_id LEFT JOIN cases k ON k.id=t.case_id WHERE t.ts>? ORDER BY t.id""", (since,)).fetchall()
    fish, hist = [], {k: [0] * 101 for k in ("legit", "fraud", "fraud_amount")}
    night, away, caught = [0, 0], 0, 0
    for r in found:
        flagged, theft, hour = r["decision"] != "approve", r["truth"] == 1, (r["ts"] // 3600 + round(r["lon"] / 15)) % 24
        state = "waiting" if flagged and r["status"] in ("open", "investigating") else ("caught" if flagged else "missed") if theft else "cleared" if flagged else ""
        fish.append([r["id"], r["ts"] - since, place[r["city"]], place[r["home"]], hour, CAT_NAMES.index(r["category"]), CHANNELS.index(r["channel"]),
                     r["amount"], round(r["score"], 1), ("", "caught", "missed", "cleared", "waiting").index(state)])
        hist["fraud" if theft else "legit"][int(r["score"])] += 1
        if theft:
            hist["fraud_amount"][int(r["score"])] += r["amount"]
            away += r["city"] != r["home"]
            caught += flagged
        if 1 <= hour <= 4:
            night[theft] += 1
    return {"since": since, "now": now, "cities": [[c[0], c[2], c[3]] for c in CITIES], "fish": [list(c) for c in zip(*fish)], "hist": hist,
            "thieves": sum(hist["fraud"]), "caught": caught, "night": night, "away": away, "costs": engine.costs}


@app.get("/api/brain")
def brain(user: User, engine: Eng):
    """The live model, the rules and a few cards with their history, so the thief game can score in the browser."""
    with engine.lock:
        quiet = [i for i, c in engine.world.cards.items() if i not in engine.frozen and engine.store.state[i].n > 60 and engine.store.state[i].devices]
        victims = []
        for i in random.Random(engine.version).sample(sorted(quiet), min(24, len(quiet))):
            c, s = engine.world.cards[i], engine.store.state[i]
            victims.append({k: c[k] for k in ("id", "holder", "last4", "city", "country", "lat", "lon", "limit")}
                           | {"n": s.n, "mean": s.mean, "m2": s.m2, "recent": list(s.recent), "last_ts": s.last_ts, "last_pos": s.last_pos,
                              "devices": s.devices, "merchants": sorted(s.merchants), "cats": s.cats, "hours": s.hours})
        return {"trees": model.trees(engine.booster), "names": NAMES, "scale": [model.SHIFT, model.SPAN], "now": int(engine.sim_now), "thresholds": engine.thresholds,
                "rules": [{k: r[k] for k in ("name", "action", "conditions")} for r in engine.rules], "victims": victims,
                "cities": [list(c[:4]) for c in CITIES]}


# ---- payments -----------------------------------------------------------------------------------------------

LIST = """t.id, t.ts, t.card_id, t.amount, t.merchant, t.category, t.channel, t.city, t.country, t.score, t.decision, t.case_id, t.label,
  c.last4, c.holder FROM txns t JOIN cards c ON c.id=t.card_id"""


class TxnFilter(BaseModel):
    q: str = Field("", max_length=80)
    decision: Literal["", "approve", "review", "decline", "flagged"] = ""
    category: Literal[("", *CAT_NAMES)] = ""
    channel: Literal[("", *CHANNELS)] = ""
    hours: int = Field(0, ge=0, le=5000)
    min_amount: float | None = None
    max_amount: float | None = None
    min_score: float | None = None
    sort: Literal["ts", "amount", "score"] = "ts"
    dir: Literal["asc", "desc"] = "desc"

    def where(self, now):
        parts, args = ["1"], []

        def add(sql, *values):
            parts.append(sql)
            args.extend(values)

        if self.q:
            text = self.q.strip()
            like = "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
            add("(t.card_id=? OR c.last4=? OR t.device=? OR t.id=? OR t.merchant LIKE ? ESCAPE '\\' OR c.holder LIKE ? ESCAPE '\\' "
                "OR t.city LIKE ? ESCAPE '\\')", text, text, text, text.lstrip("#"), like, like, like)
        if self.decision == "flagged":
            add("t.decision!='approve'")
        elif self.decision:
            add("t.decision=?", self.decision)
        if self.category:
            add("t.category=?", self.category)
        if self.channel:
            add("t.channel=?", self.channel)
        if self.hours:
            add("t.ts>?", now - self.hours * 3600)
        for value, sql in ((self.min_amount, "t.amount>=?"), (self.max_amount, "t.amount<=?"), (self.min_score, "t.score>=?")):
            if value is not None:
                add(sql, value)
        return f" WHERE {' AND '.join(parts)}", args


@app.get("/api/txns")
def txns(user: User, engine: Eng, con: Con, f: Annotated[TxnFilter, Depends()], page: int = 1):
    where, args = f.where(engine.sim_now)
    total, volume = con.execute(f"SELECT count(*), COALESCE(sum(t.amount),0) FROM txns t JOIN cards c ON c.id=t.card_id{where}", args).fetchone()
    offset = (max(page, 1) - 1) * 50
    return {"total": total, "volume": volume,
            "rows": db.rows(con, f"SELECT {LIST}{where} ORDER BY t.{f.sort} {f.dir}, t.id {f.dir} LIMIT 50 OFFSET {offset}", args)}


def to_csv(rows_):
    """CSV text; cells a spreadsheet would run as a formula are quoted with an apostrophe."""
    out = io.StringIO()
    if rows_:
        writer = csv.DictWriter(out, rows_[0].keys())
        writer.writeheader()
        for r in rows_:
            writer.writerow({k: f"'{v}" if isinstance(v, str) and v[:1] in "=+-@\t\r" and v else v for k, v in r.items()})
    return Response(out.getvalue(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=shoal-payments.csv"})


@app.get("/api/txns.csv")
def txns_csv(user: User, engine: Eng, con: Con, f: Annotated[TxnFilter, Depends()]):
    where, args = f.where(engine.sim_now)
    return to_csv(db.rows(con, f"SELECT {LIST}{where} ORDER BY t.{f.sort} {f.dir} LIMIT 50000", args))


def explained(engine, rows_):
    """Attach score reasons to raw rows, and drop fields the browser must not see before a case is closed."""
    if rows_:
        for r, e in zip(rows_, model.explain(engine.booster, matrix([r["features"] for r in rows_]))):
            r["explain"] = e
    for r in rows_:
        r.pop("features")
        r["rules"] = json.loads(r["rules"])
        if r["label"] is None:
            r.pop("truth"), r.pop("scenario")
        else:
            r["scenario"] = SCENARIOS.get(r["scenario"])
    return rows_


@app.get("/api/txns/{txn_id}")
def txn(txn_id: int, user: User, engine: Eng, con: Con):
    t = explained(engine, [one(con, "SELECT * FROM txns WHERE id=?", (txn_id,), "payment")])[0]
    return {"txn": t, "card": one(con, "SELECT * FROM cards WHERE id=?", (t["card_id"],), "card"),
            "probability": float(model.probability(t["score"])),
            "nearby": db.rows(con, f"SELECT {LIST} WHERE t.card_id=? AND t.ts BETWEEN ? AND ? ORDER BY t.ts DESC LIMIT 25",
                              (t["card_id"], t["ts"] - 3 * DAY, t["ts"] + DAY)),
            "shared": db.rows(con, "SELECT DISTINCT c.id, c.last4, c.holder, c.frozen FROM txns t JOIN cards c ON c.id=t.card_id "
                                   "WHERE t.device=? AND t.card_id!=? LIMIT 12", (t["device"], t["card_id"])) if t["device"] else []}


# ---- cases --------------------------------------------------------------------------------------------------

CASE = "k.*, c.last4, c.holder, c.city, c.frozen FROM cases k JOIN cards c ON c.id=k.card_id"


@app.get("/api/cases")
def cases(user: User, con: Con, status: Literal["active", "open", "investigating", "resolved"] = "active", mine: bool = False):
    where, args = ("k.status!='resolved'", []) if status == "active" else ("k.status=?", [status])
    if mine:
        where += " AND k.assignee=?"
        args.append(user["name"])
    found = db.rows(con, f"SELECT {CASE} WHERE {where} ORDER BY k.updated DESC LIMIT 200", args)
    for r in found:
        r["expected_loss"] = round(float(model.probability(r["score"])) * r["exposure"], 2)
    if status != "resolved":
        found.sort(key=lambda r: -r["expected_loss"])
    return {"rows": found, "counts": dict(con.execute("SELECT status, count(*) FROM cases GROUP BY 1").fetchall())}


@app.get("/api/cases/{case_id}")
def case(case_id: int, user: User, engine: Eng, con: Con):
    k = one(con, f"SELECT {CASE} WHERE k.id=?", (case_id,), "case")
    flagged = explained(engine, db.rows(con, "SELECT * FROM txns WHERE case_id=? ORDER BY ts DESC LIMIT 60", (case_id,)))
    return {"case": k, "txns": flagged,
            "home": one(con, "SELECT city, country, lat, lon FROM cards WHERE id=?", (k["card_id"],), "card"),
            "context": db.rows(con, f"SELECT {LIST} WHERE t.card_id=? AND t.ts BETWEEN ? AND ? ORDER BY t.ts DESC LIMIT 40",
                               (k["card_id"], k["opened"] - 5 * DAY, k["updated"] + DAY)),
            "linked": db.rows(con, """SELECT DISTINCT c.id, c.last4, c.holder, c.frozen, t.device FROM txns t JOIN cards c ON c.id=t.card_id
                WHERE t.card_id!=? AND t.device IN (SELECT device FROM txns WHERE case_id=? AND device IS NOT NULL) LIMIT 20""",
                              (k["card_id"], case_id)),
            "events": db.rows(con, "SELECT at, user, action, detail FROM audit WHERE target=? ORDER BY id DESC", (f"case:{case_id}",))}


class CaseAction(BaseModel):
    action: Literal["claim", "release", "fraud", "legit", "reopen", "note"]
    text: str = Field("", max_length=2000)


@app.post("/api/cases/{case_id}")
def act(case_id: int, body: CaseAction, user: User, engine: Eng):
    name = user["name"]
    with engine.lock:
        k = one(engine.con, "SELECT * FROM cases WHERE id=?", (case_id,), "case")
        closed = k["status"] == "resolved"
        if body.action in ("claim", "release", "fraud", "legit") and closed:
            raise HTTPException(409, "This case is already closed. Reopen it first.")
        if body.action == "reopen" and not closed:
            raise HTTPException(409, "This case is still open.")
        if body.action in ("fraud", "legit"):
            return {"blocked": engine.resolve(case_id, body.action, name)}
        with engine.con:
            log = lambda what, detail="": db.audit(engine.con, name, what, f"case:{case_id}", detail, engine.sim_now)
            if body.action == "note":
                if not body.text.strip():
                    raise HTTPException(422, "Write something first.")
                log("note", body.text.strip())
            elif body.action == "claim":
                engine.con.execute("UPDATE cases SET status='investigating', assignee=? WHERE id=?", (name, case_id))
                log("claimed case")
            elif body.action == "release":
                engine.con.execute("UPDATE cases SET status='open', assignee=NULL WHERE id=?", (case_id,))
                log("released case")
            else:
                engine.reopen(case_id)
                log("reopened case")
    return {}


# ---- cards --------------------------------------------------------------------------------------------------


@app.get("/api/cards")
def cards(user: User, engine: Eng, con: Con, q: str = "", frozen: bool = False, page: int = 1):
    like = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    where = "(c.id=? OR c.last4=? OR c.holder LIKE ? ESCAPE '\\' OR c.city LIKE ? ESCAPE '\\')" + (" AND c.frozen=1" if frozen else "")
    args = (q.strip(), q.strip(), like, like)
    found = db.rows(con, f"""SELECT c.*, COALESCE(a.txns,0) txns, COALESCE(a.spend,0) spend, COALESCE(a.flagged,0) flagged, a.peak FROM cards c
        LEFT JOIN (SELECT card_id, count(*) txns, sum(amount) spend, sum(decision!='approve') flagged, max(score) peak
                   FROM txns WHERE ts>? GROUP BY card_id) a ON a.card_id=c.id
        WHERE {where} ORDER BY a.peak DESC NULLS LAST LIMIT 50 OFFSET ?""",
                    (engine.sim_now - 14 * DAY, *args, (max(page, 1) - 1) * 50))
    return {"rows": found, "total": con.execute(f"SELECT count(*) FROM cards c WHERE {where}", args).fetchone()[0]}


@app.get("/api/cards/{card_id}")
def card(card_id: str, user: User, engine: Eng, con: Con):
    c = one(con, "SELECT * FROM cards WHERE id=?", (card_id,), "card")
    with engine.lock:
        s = engine.store.state[card_id]
        devices = [{"device": d, "first": first, "blocked": d in engine.blocked, "others": len(engine.store.device_cards[d]) - 1}
                   for d, first in s.devices.items()]
        profile = {"txns": s.n, "typical": round(math.exp(s.mean), 2) if s.n else None, "hours": list(s.hours),
                   "categories": sorted(([CAT_NAMES[i], n] for i, n in enumerate(s.cats) if n), key=lambda r: -r[1])[:6]}
    now = int(engine.sim_now)
    return {"card": c, "profile": profile, "devices": sorted(devices, key=lambda d: -d["first"]), "now": now,
            "daily": db.rows(con, "SELECT ts/86400*86400 t, sum(amount) spend, sum(decision!='approve') flagged FROM txns "
                                  "WHERE card_id=? AND ts>? GROUP BY 1 ORDER BY 1", (card_id, now - 30 * DAY)),
            "cases": db.rows(con, "SELECT id, opened, status, verdict, reason, exposure FROM cases WHERE card_id=? ORDER BY id DESC", (card_id,)),
            "txns": db.rows(con, f"SELECT {LIST} WHERE t.card_id=? ORDER BY t.ts DESC LIMIT 40", (card_id,))}


class Freeze(BaseModel):
    frozen: bool


@app.post("/api/cards/{card_id}/freeze")
def freeze(card_id: str, body: Freeze, user: User, engine: Eng, con: Con):
    one(con, "SELECT id FROM cards WHERE id=?", (card_id,), "card")
    engine.freeze(card_id, body.frozen, user["name"])
    return {}


# ---- rings --------------------------------------------------------------------------------------------------


@app.get("/api/rings")
def rings(user: User, engine: Eng, con: Con):
    """Groups of three or more cards joined by shared devices, where at least one payment was flagged.
    IP addresses are not used as links: carrier addresses are shared by strangers and would join everyone."""
    edges = db.rows(con, """SELECT device, card_id, count(*) n, sum(decision!='approve') flagged, sum(amount) amount,
        max(ts) last FROM txns WHERE device IS NOT NULL AND ts>? GROUP BY 1,2""", (engine.sim_now - 21 * DAY,))
    by_device = defaultdict(list)
    for e in edges:
        by_device[e["device"]].append(e)
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = x = parent[parent[x]]
        return x

    for d, es in by_device.items():
        if len(es) > 1:
            for e in es:
                parent[find(e["card_id"])] = find(d)
    groups = defaultdict(list)
    for d, es in by_device.items():
        if len(es) > 1:
            groups[find(d)] += es
    info = {r["id"]: dict(r) for r in con.execute("SELECT id, last4, holder, city, frozen FROM cards")}
    out = []
    for es in groups.values():
        ids = {e["card_id"] for e in es}
        flagged = sum(e["flagged"] for e in es)
        if len(ids) >= 3 and flagged:
            devices = {e["device"] for e in es}
            out.append({"cards": [info[i] for i in sorted(ids)], "devices": [{"id": d, "blocked": d in engine.blocked} for d in sorted(devices)],
                        "edges": es, "flagged": flagged, "amount": round(sum(e["amount"] for e in es if e["flagged"]), 2),
                        "last": max(e["last"] for e in es)})
    return sorted(out, key=lambda r: (-len(r["cards"]), -r["amount"]))[:24]


# ---- rules --------------------------------------------------------------------------------------------------


class Rule(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    action: Literal[rules.ACTIONS]
    conditions: list[tuple[str, str, float | str]] = Field(max_length=8)
    enabled: bool = True


def checked(rule):
    try:
        rules.check(rule.conditions)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"name": rule.name.strip(), "action": rule.action, "conditions": json.dumps(rule.conditions), "enabled": int(rule.enabled)}


def recent(engine, con, days=14):
    found = con.execute("SELECT features, truth, amount, decision FROM txns WHERE ts>? AND truth IS NOT NULL", (engine.sim_now - days * DAY,)).fetchall()
    return found, matrix([r["features"] for r in found])


def backtest(conditions, found, X):
    hit = rules.match(conditions, X)
    rows_ = [r for r, h in zip(found, hit) if h]
    fraud = [r for r in rows_ if r["truth"]]
    return {"hits": len(rows_), "fraud": len(fraud), "fraud_amount": round(sum(r["amount"] for r in fraud), 2),
            "new_fraud": sum(r["decision"] == "approve" for r in fraud), "of": len(found), "all_fraud": sum(r["truth"] for r in found)}


@app.get("/api/rules")
def list_rules(user: User, engine: Eng, con: Con):
    found, X = recent(engine, con)
    out = db.rows(con, "SELECT * FROM rules ORDER BY enabled DESC, id")
    for r in out:
        r["conditions"] = json.loads(r["conditions"])
        r["backtest"] = backtest(r["conditions"], found, X)
    return {"rules": out, "blocklist": db.rows(con, "SELECT * FROM blocklist ORDER BY ts DESC")}


@app.post("/api/rules/backtest")
def try_rule(body: Rule, user: User, engine: Eng, con: Con):
    checked(body)
    return backtest(body.conditions, *recent(engine, con))


@app.post("/api/rules")
def add_rule(body: Rule, user: Admin, engine: Eng):
    row = checked(body)
    with engine.lock, engine.con:
        rid = db.insert(engine.con, "rules", row)
        db.audit(engine.con, user["name"], "added rule", f"rule:{rid}", row["name"], engine.sim_now)
        engine._load_rules()
    return {"id": rid}


@app.put("/api/rules/{rule_id}")
def edit_rule(rule_id: int, body: Rule, user: Admin, engine: Eng):
    row = checked(body)
    with engine.lock, engine.con:
        one(engine.con, "SELECT id FROM rules WHERE id=?", (rule_id,), "rule")
        engine.con.execute("UPDATE rules SET name=:name, action=:action, conditions=:conditions, enabled=:enabled WHERE id=:id", row | {"id": rule_id})
        db.audit(engine.con, user["name"], "changed rule", f"rule:{rule_id}", f"{row['name']} ({'on' if row['enabled'] else 'off'})", engine.sim_now)
        engine._load_rules()
    return {}


@app.delete("/api/rules/{rule_id}")
def delete_rule(rule_id: int, user: Admin, engine: Eng):
    with engine.lock, engine.con:
        r = one(engine.con, "SELECT name FROM rules WHERE id=?", (rule_id,), "rule")
        engine.con.execute("DELETE FROM rules WHERE id=?", (rule_id,))
        db.audit(engine.con, user["name"], "deleted rule", f"rule:{rule_id}", r["name"], engine.sim_now)
        engine._load_rules()
    return {}


@app.delete("/api/blocklist/{device}")
def unblock(device: str, user: Admin, engine: Eng):
    with engine.lock, engine.con:
        one(engine.con, "SELECT device FROM blocklist WHERE device=?", (device,), "blocked device")
        engine.con.execute("DELETE FROM blocklist WHERE device=?", (device,))
        engine.blocked.discard(device)
        db.audit(engine.con, user["name"], "unblocked device", f"device:{device}", sim_ts=engine.sim_now)
    return {}


# ---- model --------------------------------------------------------------------------------------------------


@app.get("/api/model")
def models(user: User, engine: Eng, con: Con):
    versions = [r | {"metrics": json.loads(r["metrics"])} for r in db.rows(con, "SELECT * FROM models ORDER BY version DESC")]
    X = matrix([r[0] for r in con.execute("SELECT features FROM txns ORDER BY id DESC LIMIT 5000")])
    live = next(v for v in versions if v["live"])
    drift = [{"name": n, "psi": round(model.psi(base, X[:, i]), 4)} for i, (n, base) in enumerate(zip(NAMES, live["metrics"]["drift_base"]))]
    for v in versions:
        v["metrics"].pop("drift_base")
    ulb = ROOT / "benchmarks" / "ulb.json"
    return {"versions": versions, "drift": sorted(drift, key=lambda d: -d["psi"]), "thresholds": engine.thresholds, "costs": engine.costs,
            "training": engine.training, "real_data": json.loads(ulb.read_text()) if ulb.exists() else None}


@app.post("/api/model/retrain")
def retrain(user: Admin, engine: Eng):
    if not engine.retrain(user["name"]):
        raise HTTPException(409, "A model is already training.")
    return {}


@app.post("/api/model/{version}/promote")
def promote(version: int, user: Admin, engine: Eng, con: Con):
    one(con, "SELECT version FROM models WHERE version=?", (version,), "model version")
    engine.promote(version, user["name"])
    return {}


class Costs(BaseModel):
    review: float = Field(ge=0, le=1000)
    false_decline: float = Field(ge=0, le=10000)
    review_catch: float = Field(ge=0, le=1)


class Settings(BaseModel):
    review: int = Field(ge=1, le=99)
    decline: int = Field(ge=2, le=100)
    costs: Costs


@app.put("/api/settings")
def settings(body: Settings, user: Admin, engine: Eng):
    if body.review >= body.decline:
        raise HTTPException(422, "The review line must sit below the decline line.")
    with engine.lock, engine.con:
        engine.thresholds = {"review": body.review, "decline": body.decline}
        engine.costs = body.costs.model_dump()
        db.set_setting(engine.con, "thresholds", engine.thresholds)
        db.set_setting(engine.con, "costs", engine.costs)
        db.audit(engine.con, user["name"], "changed thresholds", "settings", f"review {body.review}, decline {body.decline}", engine.sim_now)
    return {}


# ---- scoring ------------------------------------------------------------------------------------------------


class TxnIn(BaseModel):
    card_id: str = Field(pattern=r"^crd_\d{5}$", description="Card token. Full card numbers are never accepted.")
    amount: float = Field(gt=0, le=1_000_000)
    category: Literal[tuple(CAT_NAMES)]
    channel: Literal[CHANNELS]
    city: Literal[tuple(CITY)]
    merchant: str = Field("Unnamed merchant", min_length=1, max_length=80)
    merchant_id: str | None = Field(None, max_length=40)
    device: str | None = Field(None, max_length=60)
    ip: str | None = Field(None, max_length=45)
    cvv_ok: bool = True
    ts: int | None = Field(None, description="Unix seconds. Leave out to use the system clock.")

    def txn(self, engine):
        city = CITY[self.city]
        online = self.channel == "online"
        return {"ts": self.ts or int(engine.sim_now), "card_id": self.card_id, "amount": round(max(self.amount, .01), 2),
                "merchant_id": self.merchant_id or f"ext_{self.merchant.lower()}", "merchant": self.merchant, "category": self.category,
                "channel": self.channel, "city": city[0], "country": city[1], "lat": city[2], "lon": city[3],
                "device": (self.device or "dev_unknown") if online else None, "ip": self.ip if online else None,
                "cvv_ok": self.cvv_ok, "truth": None, "scenario": None}


class ScoreIn(TxnIn):
    record: bool = Field(False, description="Store the payment and update the card's history. Off means a dry run.")


@app.post("/api/score")
def score(body: ScoreIn, engine: Eng, user: Annotated[dict, Depends(auth.machine_or_user)]):
    if body.card_id not in engine.world.cards:
        raise HTTPException(404, "No such card.")
    t = body.txn(engine)
    with engine.lock:
        last = engine.store.state[body.card_id].last_ts
        if last and t["ts"] < last:
            raise HTTPException(422, "This payment is dated before the card's latest one, so its history can't be scored correctly.")
        x, verdict = engine.judge(t)
        why = model.explain(engine.booster, x[None])[0]
        out = verdict | {"probability": float(model.probability(verdict["score"])), "explain": why, "model": engine.version}
        if body.record:
            out["id"] = engine.process(t, "api")[0]
            engine.con.commit()
    return out


@app.post("/api/score/batch")
async def batch(file: UploadFile, user: User, engine: Eng):
    """Score a CSV in time order against a scratch copy of card history. Nothing is stored."""
    raw = await file.read(MAX_CSV_BYTES + 1)
    if len(raw) > MAX_CSV_BYTES:
        raise HTTPException(413, "That file is over 4 MB. Split it and try again.")
    try:
        lines = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    except (UnicodeDecodeError, csv.Error):
        raise HTTPException(422, "That file isn't readable as UTF-8 CSV.")
    if not lines:
        raise HTTPException(422, "The file has no rows.")
    if len(lines) > MAX_CSV_ROWS:
        raise HTTPException(413, f"That file has {len(lines):,} rows; the limit is {MAX_CSV_ROWS:,}.")
    return await asyncio.to_thread(_batch, lines, engine)


def _batch(lines, engine):
    good, errors = [], []
    for n, line in enumerate(lines, 2):  # line 1 is the header
        try:
            t = TxnIn(**{k.strip(): v.strip() for k, v in line.items() if k and isinstance(v, str) and v.strip()})
            if t.card_id not in engine.world.cards:
                raise ValueError("card_id: no such card")
            good.append((n, t.txn(engine)))
        except ValidationError as e:
            first = e.errors()[0]
            errors.append({"line": n, "error": f"{'.'.join(map(str, first['loc']))}: {first['msg']}"})
        except ValueError as e:
            errors.append({"line": n, "error": str(e)})
    good.sort(key=lambda g: g[1]["ts"])
    with engine.lock:
        store = engine.store.fork({t["card_id"] for _, t in good})
    rows_ = []
    for n, t in good:
        with engine.lock:
            x, verdict = engine.judge(t, store)
        store.update(t)
        rows_.append({"line": n, "card_id": t["card_id"], "amount": t["amount"], "category": t["category"], "city": t["city"],
                      "channel": t["channel"], **verdict, "x": x})
    for r, e in zip(rows_, model.explain(engine.booster, matrix([r.pop("x").tobytes() for r in rows_])) if rows_ else []):
        r["reason"] = ", ".join(f"{f['label']}: {f['value']}" for f in e["features"][:2] if f["impact"] > 0) or "Nothing unusual"
    return {"rows": sorted(rows_, key=lambda r: r["line"]), "errors": errors, "counts": Counter(r["decision"] for r in rows_)}


@app.get("/api/audit")
def audit_log(user: User, con: Con, page: int = 1):
    return {"rows": db.rows(con, "SELECT * FROM audit ORDER BY id DESC LIMIT 50 OFFSET ?", ((max(page, 1) - 1) * 50,)),
            "total": con.execute("SELECT count(*) FROM audit").fetchone()[0]}


app.mount("/", StaticFiles(directory=ROOT / "web", html=True))
