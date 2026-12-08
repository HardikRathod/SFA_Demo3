from hashlib import scrypt, sha256
from hmac import compare_digest
import os
from secrets import token_urlsafe

from fastapi import APIRouter, HTTPException, Request, Response

from .db import connect

router = APIRouter(prefix="/api/auth")
COOKIE = "fieldline_session"
SESSION_SECONDS = 8 * 60 * 60
SCRYPT_PREFIX = "scrypt:32768:8:3:"
DUMMY_HASH = SCRYPT_PREFIX + "00" * 16 + ":" + "00" * 64
ACTIVE_USER = """
    u.master = 'users'
    AND COALESCE(u.fields ->> 'status', 'Active') = 'Active'
    AND COALESCE(NULLIF(u.fields ->> 'dateOfLeaving', ''), '9999-12-31') >= CURRENT_DATE::text
"""


def initialize_auth(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash bytea PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES admin_records(id) ON DELETE CASCADE,
            expires_at timestamptz NOT NULL
        )
    """)
    db.execute("CREATE INDEX IF NOT EXISTS admin_sessions_user_idx ON admin_sessions (user_id)")


def password_digest(password, salt):
    return scrypt(password.encode("utf-8"), salt=salt, n=32768, r=8, p=3, maxmem=64 * 1024 * 1024)


def hash_password(password):
    salt = os.urandom(16)
    return SCRYPT_PREFIX + salt.hex() + ":" + password_digest(password, salt).hex()


def verify_password(password, stored_hash):
    try:
        if not stored_hash.startswith(SCRYPT_PREFIX):
            return False
        salt, expected = stored_hash[len(SCRYPT_PREFIX):].split(":")
        return compare_digest(password_digest(password, bytes.fromhex(salt)), bytes.fromhex(expected))
    except ValueError:
        return False


def session_hash(token):
    return sha256(token.encode("utf-8")).digest()


def require_session(request: Request):
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "Sign in to continue.")
    with connect() as db:
        user = db.execute(f"""
            SELECT u.id, u.fields ->> 'username'
            FROM admin_sessions AS session
            JOIN admin_records AS u ON u.id = session.user_id
            WHERE session.token_hash = %s AND session.expires_at > now() AND {ACTIVE_USER}
              AND COALESCE(u.fields ->> 'twoFactorMethod', 'Off') = 'Off'
        """, (session_hash(token),)).fetchone()
    if not user:
        raise HTTPException(401, "Sign in to continue.")
    return {"id": str(user[0]), "username": user[1]}


@router.post("/login")
def log_in(payload: dict, request: Request, response: Response):
    login, password = payload.get("login"), payload.get("password")
    if (
        not isinstance(login, str) or not isinstance(password, str)
        or not login.strip() or len(login) > 1024
        or not password or len(password.encode("utf-8")) > 1024
    ):
        raise HTTPException(401, "Invalid user name or password.")

    login = login.strip()
    with connect() as db:
        account = db.execute(f"""
            SELECT u.id, u.fields ->> 'username', u.fields ->> 'passwordHash', u.fields ->> 'twoFactorMethod'
            FROM admin_records AS u
            WHERE {ACTIVE_USER} AND (
                lower(u.fields ->> 'username') = lower(%s) OR lower(u.fields ->> 'email') = lower(%s)
            )
            ORDER BY (lower(u.fields ->> 'username') = lower(%s)) DESC NULLS LAST
            LIMIT 1 FOR SHARE
        """, (login, login, login)).fetchone()
        stored_hash = account[2] if account and account[2] else DUMMY_HASH
        if not verify_password(password, stored_hash) or not account or not account[2]:
            raise HTTPException(401, "Invalid user name or password.")
        user_id, username, _, two_factor = account
        if two_factor not in (None, "Off"):
            raise HTTPException(403, "This account requires OTP sign-in, which is not configured.")

        token = token_urlsafe(32)
        previous = request.cookies.get(COOKIE)
        if previous:
            db.execute("DELETE FROM admin_sessions WHERE token_hash = %s", (session_hash(previous),))
        db.execute("DELETE FROM admin_sessions WHERE expires_at <= now()")
        db.execute("""
            INSERT INTO admin_sessions (token_hash, user_id, expires_at)
            VALUES (%s, %s, now() + make_interval(secs => %s))
        """, (session_hash(token), user_id, SESSION_SECONDS))
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                        secure=request.url.scheme == "https", samesite="strict")
    return {"id": str(user_id), "username": username}


@router.get("/session")
def get_session(request: Request):
    return require_session(request)


@router.post("/logout", status_code=204)
def log_out(request: Request):
    token = request.cookies.get(COOKIE)
    if token:
        with connect() as db:
            db.execute("DELETE FROM admin_sessions WHERE token_hash = %s", (session_hash(token),))
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, httponly=True, secure=request.url.scheme == "https", samesite="strict")
    return response
