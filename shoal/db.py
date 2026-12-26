import json
import os
import pathlib
import sqlite3

DATA = pathlib.Path(os.environ.get("SHOAL_DATA", pathlib.Path(__file__).parent.parent / "data"))

SCHEMA = """
CREATE TABLE cards(id TEXT PRIMARY KEY, holder TEXT, last4 TEXT, city TEXT, country TEXT, lat REAL, lon REAL,
  credit_limit REAL, age_days INT, frozen INT DEFAULT 0);
CREATE TABLE txns(id INTEGER PRIMARY KEY, ts INT, card_id TEXT, amount REAL, merchant_id TEXT, merchant TEXT, category TEXT,
  channel TEXT, city TEXT, country TEXT, lat REAL, lon REAL, device TEXT, ip TEXT, cvv_ok INT, truth INT, scenario TEXT,
  score REAL, decision TEXT, rules TEXT, features BLOB, case_id INT, label INT, source TEXT);
CREATE INDEX txn_ts ON txns(ts);
CREATE INDEX txn_card ON txns(card_id, ts);
CREATE INDEX txn_device ON txns(device) WHERE device IS NOT NULL;
CREATE INDEX txn_case ON txns(case_id) WHERE case_id IS NOT NULL;
CREATE TABLE cases(id INTEGER PRIMARY KEY, card_id TEXT, opened INT, updated INT, status TEXT, verdict TEXT, assignee TEXT,
  score REAL, txns INT, exposure REAL, reason TEXT);
CREATE INDEX case_card ON cases(card_id, status);
CREATE TABLE rules(id INTEGER PRIMARY KEY, name TEXT, action TEXT, conditions TEXT, enabled INT);
CREATE TABLE blocklist(device TEXT PRIMARY KEY, case_id INT, ts INT);
CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ')), sim_ts INT, user TEXT, action TEXT,
  target TEXT, detail TEXT);
CREATE INDEX audit_target ON audit(target);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE models(version INTEGER PRIMARY KEY, created TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ')), live INT, metrics TEXT);
CREATE TABLE users(name TEXT PRIMARY KEY, role TEXT, salt BLOB, hash BLOB);
CREATE TABLE sessions(token TEXT PRIMARY KEY, user TEXT, expires REAL);
"""


def connect():
    con = sqlite3.connect(DATA / "shoal.db", check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def rows(con, sql, args=()):
    return [dict(r) for r in con.execute(sql, args)]


def insert(con, table, row):
    cols = list(row)
    return con.execute(f"INSERT INTO {table}({','.join(cols)}) VALUES({','.join('?' * len(cols))})", list(row.values())).lastrowid


def get_setting(con, key):
    return json.loads(con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()[0])


def set_setting(con, key, value):
    con.execute("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value)))


def audit(con, user, action, target="", detail="", sim_ts=None):
    insert(con, "audit", {"sim_ts": sim_ts, "user": user, "action": action, "target": target, "detail": detail})
