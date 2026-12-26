import hashlib
import os
import secrets
import time

from fastapi import Cookie, Depends, Header, HTTPException, Request

DEMO = {"admin": "shoal-admin", "analyst": "shoal-analyst"}
WEEK = 7 * 86400
_failures = {}  # user name -> recent failed attempts


def demo_mode():
    return not os.environ.get("SHOAL_ADMIN_PASSWORD")


def digest(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1)


def install_users(con):
    """Create or update the two accounts from the environment. Demo passwords apply only when none are set."""
    for name in DEMO:
        password = os.environ.get(f"SHOAL_{name.upper()}_PASSWORD") or (DEMO[name] if demo_mode() else None)
        if password is None:
            con.execute("DELETE FROM users WHERE name=?", (name,))
            continue
        old = con.execute("SELECT salt, hash FROM users WHERE name=?", (name,)).fetchone()
        if old and secrets.compare_digest(digest(password, old["salt"]), old["hash"]):
            continue
        salt = secrets.token_bytes(16)
        con.execute("INSERT OR REPLACE INTO users VALUES(?,?,?,?)", (name, name, salt, digest(password, salt)))
        con.execute("DELETE FROM sessions WHERE user=?", (name,))
    con.commit()


def login(con, name, password):
    recent = [t for t in _failures.get(name, []) if time.time() - t < 60]
    if len(recent) >= 5:
        raise HTTPException(429, "Too many attempts. Wait a minute and try again.")
    user = con.execute("SELECT * FROM users WHERE name=?", (name,)).fetchone()
    # hash even for unknown names, so timing does not reveal which accounts exist
    attempt = digest(password, user["salt"] if user else b"0" * 16)
    if not user or not secrets.compare_digest(attempt, user["hash"]):
        if len(_failures) > 1000:
            _failures.clear()
        _failures[name] = recent + [time.time()]
        raise HTTPException(401, "That name and password don't match.")
    _failures.pop(name, None)
    token = secrets.token_urlsafe(32)
    con.execute("DELETE FROM sessions WHERE expires<?", (time.time(),))
    con.execute("INSERT INTO sessions VALUES(?,?,?)", (_hash(token), name, time.time() + WEEK))
    con.commit()
    return token, {"name": user["name"], "role": user["role"]}


def logout(con, token):
    con.execute("DELETE FROM sessions WHERE token=?", (_hash(token),))
    con.commit()


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def current(request: Request, shoal: str = Cookie("")):
    with request.app.state.engine.lock:
        row = request.app.state.engine.con.execute(
            "SELECT u.name, u.role FROM sessions s JOIN users u ON u.name=s.user WHERE s.token=? AND s.expires>?",
            (_hash(shoal), time.time())).fetchone()
    if not row:
        raise HTTPException(401, "Sign in first.")
    return dict(row)


def admin(user=Depends(current)):
    if user["role"] != "admin":
        raise HTTPException(403, "Only an admin can do this.")
    return user


def machine_or_user(request: Request, shoal: str = Cookie(""), x_api_key: str = Header("")):
    """Scoring also accepts an API key, for payment systems that call it without a browser."""
    key = os.environ.get("SHOAL_API_KEY")
    if key and x_api_key and secrets.compare_digest(x_api_key.encode(), key.encode()):
        return {"name": "api-key", "role": "machine"}
    return current(request, shoal)
