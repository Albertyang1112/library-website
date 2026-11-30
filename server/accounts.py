import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
import urllib.parse
import urllib.request

from .db import ApiError, transaction
from .library import today

SESSION_DAYS = 14
MIN_PASSWORD = 8


def hash_password(password):
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${base64.b64encode(salt).decode()}${base64.b64encode(key).decode()}"


def password_matches(password, stored):
    _, salt, key = stored.split("$")
    guess = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(guess, base64.b64decode(key))


DUMMY_HASH = hash_password(secrets.token_hex(8))


def check_password(password):
    if not isinstance(password, str) or not MIN_PASSWORD <= len(password) <= 200:
        raise ApiError(f"Use a password with at least {MIN_PASSWORD} characters.")
    return password


def check_email(email):
    email = email.strip().lower() if isinstance(email, str) else ""
    if len(email) > 200 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ApiError("Enter a valid email address.")
    return email


_failures = {}


def _recent(key):
    now = time.time()
    _failures[key] = [t for t in _failures.get(key, []) if now - t < 900]
    return _failures[key]


def user_json(row):
    return {"id": str(row["id"]), "email": row["email"], "name": row["name"], "role": row["role"],
            "accountNumber": row["card_number"], "memberSince": row["created_on"],
            "hasPassword": row["password_hash"] is not None, "hasGoogle": row["google_sub"] is not None,
            "notifications": {"email": bool(row["notify_email"]), "sms": bool(row["notify_sms"]),
                              "dueReminders": bool(row["notify_due"]), "holdReady": bool(row["notify_hold"])}}


def create_user(conn, email, name="", password=None, google_sub=None, role="member"):
    email = check_email(email)
    password_hash = hash_password(check_password(password)) if password is not None else None
    card = "2" + "".join(secrets.choice("0123456789") for _ in range(13))
    try:
        cur = conn.execute("INSERT INTO users (email, name, password_hash, google_sub, role, card_number, created_on) VALUES (?, ?, ?, ?, ?, ?, ?)",
                           (email, str(name or "").strip()[:100], password_hash, google_sub, role, card, today()))
    except sqlite3.IntegrityError:
        raise ApiError("An account with that email already exists. Sign in instead.", 409) from None
    return get_user(conn, cur.lastrowid)


def get_user(conn, user_id):
    return conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def sign_in(conn, email, password, ip):
    email = email.strip().lower() if isinstance(email, str) else ""
    if len(_recent(("email", email))) >= 10 or len(_recent(("ip", ip))) >= 50:
        raise ApiError("Too many tries. Wait 15 minutes and try again.", 429)
    user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    password = password if isinstance(password, str) and len(password) <= 200 else ""
    ok = password_matches(password, user["password_hash"] if user and user["password_hash"] else DUMMY_HASH)
    if not (user and user["password_hash"] and ok):
        for key in (("email", email), ("ip", ip)):
            _failures[key].append(time.time())
        raise ApiError("That email and password don't match.", 401)
    _failures.pop(("email", email), None)
    return user


def change_password(conn, user, current, new, keep_token):
    if user["password_hash"] and not password_matches(current if isinstance(current, str) else "", user["password_hash"]):
        raise ApiError("Your current password isn't right.", 403)
    with transaction(conn):
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(check_password(new)), user["id"]))
        conn.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", (user["id"], _hash(keep_token)))


def update_notifications(conn, user_id, changes):
    columns = {"email": "notify_email", "sms": "notify_sms", "dueReminders": "notify_due", "holdReady": "notify_hold"}
    for key, column in columns.items():
        if key in changes:
            conn.execute(f"UPDATE users SET {column} = ? WHERE id = ?", (int(bool(changes[key])), user_id))
    return user_json(get_user(conn, user_id))["notifications"]


def _hash(token):
    return hashlib.sha256((token or "").encode()).hexdigest()


def start_session(conn, user_id):
    token = secrets.token_urlsafe(32)
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (int(time.time()),))
    conn.execute("INSERT INTO sessions VALUES (?, ?, ?)", (_hash(token), user_id, int(time.time()) + SESSION_DAYS * 86400))
    return token


def session_user(conn, token):
    if not token:
        return None
    return conn.execute("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
                        (_hash(token), int(time.time()))).fetchone()


def end_session(conn, token):
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash(token),))


def google_url(client_id, redirect_uri, state, nonce):
    return "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": client_id, "redirect_uri": redirect_uri, "response_type": "code", "scope": "openid email profile",
        "state": state, "nonce": nonce, "prompt": "select_account"})


def google_claims(code, client_id, client_secret, redirect_uri, nonce):
    body = urllib.parse.urlencode({"code": code, "client_id": client_id, "client_secret": client_secret,
                                   "redirect_uri": redirect_uri, "grant_type": "authorization_code"}).encode()
    try:
        with urllib.request.urlopen("https://oauth2.googleapis.com/token", body, timeout=10) as res:
            id_token = json.load(res)["id_token"]
        part = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    except (OSError, KeyError, ValueError, IndexError):
        raise ApiError("Google sign-in didn't work. Please try again.", 502) from None
    check_claims(claims, client_id, nonce)
    return claims


def check_claims(claims, client_id, nonce):
    ok = (claims.get("aud") == client_id and claims.get("iss") in ("https://accounts.google.com", "accounts.google.com")
          and claims.get("exp", 0) > time.time() and claims.get("email_verified") is True and claims.get("sub")
          and hmac.compare_digest(str(claims.get("nonce", "")), nonce))
    if not ok:
        raise ApiError("Google sign-in didn't work. Please try again.", 401)


def google_user(conn, claims):
    with transaction(conn):
        user = conn.execute("SELECT * FROM users WHERE google_sub = ?", (claims["sub"],)).fetchone()
        if user:
            return user
        user = conn.execute("SELECT * FROM users WHERE email = ?", (claims["email"],)).fetchone()
        if not user:
            return create_user(conn, claims["email"], claims.get("name", ""), google_sub=claims["sub"])
        conn.execute("UPDATE users SET google_sub = ?, password_hash = NULL WHERE id = ?", (claims["sub"], user["id"]))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user["id"],))
        return get_user(conn, user["id"])
