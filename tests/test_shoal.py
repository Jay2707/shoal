import io
import json
import os
import pathlib
import random
import shutil
import subprocess
import tempfile

os.environ["SHOAL_DATA"] = tempfile.mkdtemp(prefix="shoal-test-")
os.environ["SHOAL_API_KEY"] = "machine-key"

import numpy as np
import pytest
from fastapi.testclient import TestClient

from shoal import auth, model, rules
from shoal.api import app, to_csv
from shoal.features import IDX, NAMES, FeatureStore, km_between
from shoal.world import CAT_NAMES, CHANNELS, CITIES, CITY, DAY, SCENARIOS, World


@pytest.fixture(scope="session")
def server():
    app.state.engine_args = {"n_cards": 250, "history": 60}
    with TestClient(app) as c:
        app.state.engine.speed = 0
        yield c


def signed_in(name):
    c = TestClient(app)
    assert c.post("/api/login", json={"name": name, "password": auth.DEMO[name]}).status_code == 200
    return c


@pytest.fixture(scope="session")
def admin(server):
    return signed_in("admin")


@pytest.fixture(scope="session")
def analyst(server):
    return signed_in("analyst")


@pytest.fixture
def engine(server):
    return app.state.engine


def payment(engine, **kw):
    card = next(c for c in engine.world.cards.values() if c["id"] not in engine.frozen and engine.store.state[c["id"]].n > 20)
    return {"card_id": card["id"], "amount": 20, "category": "Groceries", "channel": "chip", "city": card["city"]} | kw


# ---- features -----------------------------------------------------------------------------------------------


def test_features_count_only_the_past():
    w = World(n_cards=1)
    card = w.cards["crd_00000"]
    home, store = next(c for c in CITIES if c[0] == card["city"]), FeatureStore(w.cards)
    t0 = 1_700_000_000
    at = lambda ts, **kw: w._txn(card, ts, 8, 3.0, "online", home, device="dev_a", ip="10.0.0.1", **kw)
    x = store.compute(at(t0))
    assert x[IDX["count_24h"]] == 0 and x[IDX["device_age_h"]] == 0 and x[IDX["new_merchant"]] == 1
    assert not store.state, "computing features must not create or change state"
    for i in range(3):
        store.update(at(t0 + i * 60, cvv_ok=False))
    x = store.compute(at(t0 + 180))
    assert [x[IDX[k]] for k in ("count_10m", "count_1h", "small_1h", "cvv_fails_1h")] == [3, 3, 3, 3]
    x = store.compute(at(t0 + 2 * DAY))
    assert x[IDX["count_24h"]] == 0 and x[IDX["device_age_h"]] == 48


def test_impossible_travel_speed():
    assert km_between(51.51, -.13, 40.71, -74.01) == pytest.approx(5570, rel=.01)
    w = World(n_cards=1)
    from shoal.world import CITY
    card, store = w.cards["crd_00000"], FeatureStore(w.cards)
    store.update(w._txn(card, 0, 0, 10, "chip", CITY["London"]))
    assert store.compute(w._txn(card, 3600, 0, 10, "swipe", CITY["New York"]))[IDX["speed_kmh"]] == pytest.approx(5570, rel=.01)


def test_fork_does_not_touch_live_state(engine):
    t = engine.queue[0][2]
    n = engine.store.state[t["card_id"]].n
    engine.store.fork({t["card_id"]}).update(t)
    assert engine.store.state[t["card_id"]].n == n


# ---- rules, thresholds, explanations ------------------------------------------------------------------------


def test_rules_match_and_validate():
    X = np.zeros((2, len(NAMES)), np.float32)
    X[1, IDX["amount"]], X[1, IDX["category"]] = 500, 12
    assert rules.match([["amount", ">", 100], ["category", "=", "Gift cards"]], X).tolist() == [False, True]
    for bad in ([], [["nope", ">", 1]], [["amount", "~", 1]], [["amount", ">", "x"]], [["category", ">", "Fuel"]], [["amount", ">", float("nan")]]):
        with pytest.raises(ValueError):
            rules.check(bad)
    for *_, conditions, _on in rules.DEFAULTS:
        rules.check(conditions)


def test_decision_precedence():
    t = {"review": 40, "decline": 70}
    d = lambda score, hits=(), **kw: rules.decide(score, t, set(hits), **kw)
    assert [d(0), d(40), d(70)] == ["approve", "review", "decline"]
    assert d(99, ["approve"]) == "approve"
    assert d(0, ["approve", "decline"]) == "decline"
    assert d(0, ["review"]) == "review"
    assert d(0, ["approve"], frozen=True) == d(0, ["approve"], blocked=True) == "decline"


def test_threshold_search_beats_neighbours():
    h = {"legit": [100] * 50 + [1] * 51, "fraud": [0] * 40 + [2] * 61, "fraud_amount": [0] * 40 + [300] * 61}
    r, d = model.best_thresholds(h, model.DEFAULT_COSTS)
    best = model.threshold_cost(h, r, d, model.DEFAULT_COSTS)
    assert all(best <= model.threshold_cost(h, a, b, model.DEFAULT_COSTS) for a in range(1, 100, 7) for b in range(a + 1, 101, 7))


def test_reasons_add_up_to_the_score(engine):
    X = np.array([engine.store.compute(q[2]) for q in engine.queue[:40]])
    for s, e in zip(model.risk(engine.booster, X), model.explain(engine.booster, X)):
        total = e["base"] + sum(f["impact"] for f in e["features"])
        assert np.clip(total, 0, 100) == pytest.approx(s, abs=.3)


def test_model_beats_the_baselines(admin):
    m = admin.get("/api/model").json()["versions"][-1]["metrics"]
    scores = {r["name"]: r["pr_auc"] for r in m["models"]}
    assert scores["LightGBM"] > scores["Isolation forest"] and scores["LightGBM"] > .5


# ---- access -------------------------------------------------------------------------------------------------


def test_everything_needs_a_session(server):
    c, checked = TestClient(app), 0
    for route in app.routes:
        path = getattr(route, "path", "")
        if path.startswith("/api") and path not in ("/api/health", "/api/login", "/api/logout"):
            url = path.replace("{txn_id}", "1").replace("{case_id}", "1").replace("{rule_id}", "1").replace("{version}", "1")
            for method in route.methods - {"HEAD"}:
                assert c.request(method, url).status_code == 401, f"{method} {path}"
                checked += 1
    assert checked >= 25


def test_analyst_cannot_change_policy(analyst):
    rule = {"name": "x", "action": "review", "conditions": [["amount", ">", 1]]}
    assert analyst.post("/api/rules", json=rule).status_code == 403
    assert analyst.post("/api/model/retrain").status_code == 403
    assert analyst.put("/api/settings", json={"review": 10, "decline": 20, "costs": model.DEFAULT_COSTS}).status_code == 403
    assert analyst.post("/api/rules/backtest", json=rule).status_code == 200


def test_login_throttles_guessing(server):
    c = TestClient(app)
    tries = [c.post("/api/login", json={"name": "guess", "password": str(i)}).status_code for i in range(6)]
    assert tries == [401] * 5 + [429]


def test_logout_ends_the_session(server):
    c = signed_in("analyst")
    assert c.get("/api/meta").status_code == 200
    token = c.cookies["shoal"]
    c.post("/api/logout")
    assert c.get("/api/meta", headers={"cookie": f"shoal={token}"}).status_code == 401


# ---- scoring ------------------------------------------------------------------------------------------------


def test_dry_run_leaves_no_trace_and_record_does(engine, analyst):
    body, count = payment(engine), lambda: engine.con.execute("SELECT count(*) FROM txns").fetchone()[0]
    before = count()
    r = analyst.post("/api/score", json=body)
    assert r.status_code == 200 and r.json()["decision"] == "approve" and count() == before
    r = analyst.post("/api/score", json=body | {"record": True})
    assert count() == before + 1 and analyst.get(f"/api/txns/{r.json()['id']}").json()["txn"]["source"] == "api"


def test_obvious_fraud_scores_higher(engine, analyst):
    plain = analyst.post("/api/score", json=payment(engine)).json()
    odd = analyst.post("/api/score", json=payment(engine, amount=900, category="Gift cards", channel="online", device="dev_new", ip="10.9.9.9", city="Lagos")).json()
    assert odd["score"] > plain["score"] + 20 and odd["decision"] != "approve"


def test_score_rejects_bad_input(engine, analyst):
    for bad in ({"card_id": "4111111111111111"}, {"amount": 0}, {"amount": -5}, {"category": "Nope"}, {"city": "Atlantis"}, {"channel": "psychic"}, {"ts": 5}):
        assert analyst.post("/api/score", json=payment(engine) | bad).status_code == 422, bad
    assert analyst.post("/api/score", json=payment(engine, card_id="crd_99999")).status_code == 404


def test_api_key_scores_but_reads_nothing(engine):
    c = TestClient(app, headers={"x-api-key": "machine-key"})
    assert c.post("/api/score", json=payment(engine)).status_code == 200
    assert c.get("/api/txns").status_code == 401
    assert TestClient(app, headers={"x-api-key": "wrong"}).post("/api/score", json=payment(engine)).status_code == 401


def test_batch_scores_good_rows_and_names_bad_ones(engine, analyst):
    p = payment(engine)
    head, row = ",".join(p), ",".join(map(str, p.values()))
    text = f"{head}\n{row}\n{row.replace('Groceries', 'Nope')}\ncrd_99999,5,Fuel,chip,Paris\n"
    out = analyst.post("/api/score/batch", files={"file": ("a.csv", io.BytesIO(text.encode()))}).json()
    assert [r["line"] for r in out["rows"]] == [2] and [e["line"] for e in out["errors"]] == [3, 4]
    assert analyst.post("/api/score/batch", files={"file": ("a.csv", b"\xff\xfe\x00")}).status_code == 422
    assert analyst.post("/api/score/batch", files={"file": ("a.csv", b"")}).status_code == 422


def test_csv_export_defuses_formulas():
    assert "'=cmd()" in to_csv([{"merchant": "=cmd()", "amount": -5.0}]).body.decode()


# ---- live feed and cases ------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind", SCENARIOS)
def test_every_drill_runs(engine, analyst, kind):
    before = engine.con.execute("SELECT count(*) FROM txns WHERE scenario=?", (kind,)).fetchone()[0]
    out = analyst.post("/api/live/attack", json={"scenario": kind}).json()
    engine.tick(out["minutes"] * 60 + 120)
    assert engine.con.execute("SELECT count(*) FROM txns WHERE scenario=?", (kind,)).fetchone()[0] >= before + out["txns"]


def test_case_lifecycle(engine, analyst):
    kind, k = "account_takeover", None
    for _ in range(8):
        card = next(c for c in engine.world.cards if c not in engine.frozen)
        out = analyst.post("/api/live/attack", json={"scenario": kind, "card_id": card}).json()
        engine.tick(out["minutes"] * 60 + 120)
        k = next((r for r in analyst.get("/api/cases").json()["rows"] if r["card_id"] == card), None)
        if k:
            break
    assert k, "no takeover was flagged in eight tries"
    url = f"/api/cases/{k['id']}"
    assert "truth" not in analyst.get(url).json()["txns"][0], "the answer must stay hidden while the case is open"
    assert analyst.post(url, json={"action": "claim"}).status_code == 200
    assert analyst.post(url, json={"action": "note", "text": " "}).status_code == 422
    assert analyst.post(url, json={"action": "note", "text": "Called the holder."}).status_code == 200
    blocked = analyst.post(url, json={"action": "fraud"}).json()["blocked"]
    assert analyst.post(url, json={"action": "legit"}).status_code == 409
    detail = analyst.get(url).json()
    assert detail["case"]["verdict"] == "fraud" and detail["case"]["frozen"] == 1 and detail["txns"][0]["label"] == 1
    assert [e["action"] for e in detail["events"]][-2:] == ["note", "claimed case"]
    r = analyst.post("/api/score", json=payment(engine, card_id=k["card_id"])).json()
    assert r["decision"] == "decline" and "Card is frozen" in r["rules"]
    if blocked:
        r = analyst.post("/api/score", json=payment(engine, channel="online", device=blocked[0])).json()
        assert "Device on blocklist" in r["rules"]
    analyst.post(url, json={"action": "reopen"})
    assert not engine.blocked & set(blocked)
    analyst.post(f"/api/cards/{k['card_id']}/freeze", json={"frozen": False})
    assert k["card_id"] not in engine.frozen


def test_a_card_cannot_be_emptied_in_one_go(engine, analyst):
    """The model alone scores these low: it never saw a theft this large. The default rules have to hold them."""
    p = payment(engine)
    for extra in ({"channel": "swipe", "category": "Cash withdrawal"}, {"channel": "swipe", "category": "Jewellery"},
                  {"channel": "online", "category": "Jewellery", "device": "brand-new"}):
        r = analyst.post("/api/score", json=p | {"amount": engine.world.cards[p["card_id"]]["limit"]} | extra).json()
        assert r["decision"] != "approve", (extra, r["score"])


def test_state_survives_a_restart(engine):
    from shoal.engine import Engine
    engine.con.commit()
    again = Engine(n_cards=250)
    for card in list(engine.store.state)[:50]:
        a, b = engine.store.state[card], again.store.state[card]
        assert a.n == b.n and a.mean == pytest.approx(b.mean) and a.devices.keys() == b.devices.keys()
    assert again.frozen == engine.frozen and again.blocked == engine.blocked


# ---- admin --------------------------------------------------------------------------------------------------


def test_rule_changes_take_effect_at_once(engine, admin):
    body = {"name": "Block 77.77", "action": "decline", "conditions": [["amount", "≥", 77.7], ["amount", "≤", 77.8]]}
    p = payment(engine, amount=77.77)
    rid = admin.post("/api/rules", json=body).json()["id"]
    assert admin.post("/api/score", json=p).json()["rules"] == ["Block 77.77"]
    admin.put(f"/api/rules/{rid}", json=body | {"enabled": False})
    assert admin.post("/api/score", json=p).json()["rules"] == []
    assert admin.delete(f"/api/rules/{rid}").status_code == 200
    assert admin.delete(f"/api/rules/{rid}").status_code == 404
    assert admin.post("/api/rules", json=body | {"conditions": [["amount", ">", "lots"]]}).status_code == 422


def test_settings(engine, admin):
    body = {"review": 30, "decline": 60, "costs": model.DEFAULT_COSTS}
    assert admin.put("/api/settings", json=body).status_code == 200 and engine.thresholds == {"review": 30, "decline": 60}
    assert admin.put("/api/settings", json=body | {"review": 60}).status_code == 422


def test_retrain_then_promote(engine, admin):
    engine.training = "running"
    assert admin.post("/api/model/retrain").status_code == 409
    engine._retrain("admin")
    assert engine.training is None
    m = admin.get("/api/model").json()
    assert m["versions"][0]["version"] == 2 and not m["versions"][0]["live"] and m["versions"][0]["metrics"]["champion"]["version"] == 1
    assert admin.post("/api/model/2/promote").status_code == 200 and engine.version == 2
    assert admin.post("/api/model/9/promote").status_code == 404


@pytest.mark.parametrize("path", ["overview?hours=24", "overview?hours=168", "overview?hours=336", "txns", "txns?q=crd_00001&decision=flagged&sort=score",
                                  "txns?q=%25_%5C", "txns.csv?decision=decline", "cases?status=resolved", "cards?q=a", "cards/crd_00001", "rings", "rules", "audit", "meta"])
def test_pages_load(analyst, path):
    r = analyst.get(f"/api/{path}")
    assert r.status_code == 200, r.text


# ---- the model in the browser -------------------------------------------------------------------------------


def test_shoal_marks_open_cases_as_waiting_and_counts_every_payment(admin, engine):
    r = admin.get("/api/shoal").json()
    n = engine.con.execute("SELECT count(*) FROM txns WHERE ts>?", (r["since"],)).fetchone()[0]
    assert {len(c) for c in r["fish"]} == {n} and sum(r["hist"]["legit"]) + sum(r["hist"]["fraud"]) == n
    open_ids = {x[0] for x in engine.con.execute("SELECT t.id FROM txns t JOIN cases k ON k.id=t.case_id WHERE k.status!='resolved'")}
    waiting = {i for i, s in zip(r["fish"][0], r["fish"][9]) if s == 4}
    assert waiting == open_ids & set(r["fish"][0]), "an undecided payment must never arrive with its answer"


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node to run the browser's copy of the model")
def test_browser_model_agrees_with_the_server(admin, engine, tmp_path):
    brain, meta, rng, runs = admin.get("/api/brain").json(), admin.get("/api/meta").json(), random.Random(3), []
    for v in brain["victims"][:8]:
        store, ts, steps = engine.store.fork({v["id"]}), v["last_ts"], []
        for _ in range(12):
            ts += rng.choice((40, 700, 5000, 40000))
            city, channel = CITY[rng.choice((v["city"], v["city"], rng.choice(CITIES)[0]))], rng.choice(CHANNELS)
            online = channel == "online"
            t = {"ts": ts, "card_id": v["id"], "amount": round(rng.lognormvariate(3.5, 1.4), 2), "merchant_id": rng.choice(v["merchants"] + ["x1", "x2"]), "merchant": "x",
                 "category": rng.choice(CAT_NAMES), "channel": channel, "city": city[0], "country": city[1], "lat": city[2], "lon": city[3],
                 "device": rng.choice(["thief", next(iter(v["devices"]))]) if online else None, "ip": None, "cvv_ok": rng.random() > .2, "truth": None, "scenario": None}
            x, verdict = engine.judge(t, store)
            steps.append({"t": t, "x": x.tolist(), "verdict": verdict, "explain": model.explain(engine.booster, x[None])[0]})
            store.update(t)
        runs.append({"victim": v, "steps": steps})
    (tmp_path / "in.json").write_text(json.dumps({"brain": brain, "meta": meta, "runs": runs}))
    js = pathlib.Path(__file__).parent.parent / "web" / "js" / "brain.js"
    (tmp_path / "brain.mjs").write_text(js.read_text())
    (tmp_path / "heist.mjs").write_text((js.parent / "heist.js").read_text())
    (tmp_path / "check.mjs").write_text("""
import { readFileSync } from 'node:fs'; import { Brain } from './brain.mjs'; import { robot } from './heist.mjs';
const { brain, meta, runs } = JSON.parse(readFileSync(new URL('in.json', import.meta.url))), b = new Brain(brain, meta); let worst = 0;
for (const r of runs) { const s = b.open(r.victim); for (const { t, x, verdict, explain } of r.steps) {
  const got = b.judge(s, t), why = b.explain(got.x);
  x.forEach((v, i) => { if (Math.abs(v - got.x[i]) > 1e-4 * Math.max(1, Math.abs(v))) throw Error(`${brain.names[i]}: ${v} here ${got.x[i]}`); });
  if (got.decision !== verdict.decision || got.rules.join() !== verdict.rules.join()) throw Error(`${got.decision} ${got.rules} but ${verdict.decision} ${verdict.rules}`);
  worst = Math.max(worst, Math.abs(got.score - verdict.score), Math.abs(why.base - explain.base));
  for (const f of explain.features) { const g = why.features.find(g => g.name === f.name); worst = Math.max(worst, Math.abs(g.impact - f.impact)); if (Math.abs(f.impact) > .5 && g.value !== f.value && !(Math.abs(parseFloat(g.value) - parseFloat(f.value)) < .11)) throw Error(`${f.name}: ${f.value} here ${g.value}`); }
  b.update(s, t); } }
for (const v of brain.victims.slice(0, 6)) {  // the thief game's robot: buys something, never more than the card holds
  const away = brain.cities.find(c => c[0] !== v.city), r = robot(b, v, away, brain.now); if (!(r.got > 0 && r.got < v.limit)) throw Error(`robot took ${r.got} of ${v.limit}`); }
console.log(worst);
""")
    out = subprocess.run(["node", "check.mjs"], cwd=tmp_path, capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    assert float(out.stdout) < .02, out.stdout
