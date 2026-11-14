"""Comptes, mots de passe (scrypt), sessions par cookie et jetons d'API (Bearer)."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import sqlite3
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response

from . import config
from .db import get_db

COOKIE_NAME = "balance_session"
_SCRYPT_N, _SCRYPT_R, _SCRYPT_P = 2**14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32)
    b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${b64(salt)}${b64(dk)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, n, r, p, salt_b64, dk_b64 = stored.split("$")
        if algo != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        dk = hashlib.scrypt(password.encode(), salt=salt, n=int(n), r=int(r), p=int(p), dklen=len(expected))
        return hmac.compare_digest(dk, expected)
    except (ValueError, TypeError):
        return False


def _sha256(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _is_https(request: Request) -> bool:
    if config.COOKIE_SECURE in {"1", "true", "yes"}:
        return True
    if config.COOKIE_SECURE in {"0", "false", "no"}:
        return False
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    return proto.split(",")[0].strip() == "https"


def create_session(conn: sqlite3.Connection, user_id: int, request: Request, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    expires = _now() + timedelta(days=config.SESSION_DAYS)
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (_sha256(token), user_id, expires.isoformat()),
    )
    # ménage des sessions expirées
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (_now().isoformat(),))
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=config.SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=_is_https(request),
        path="/",
    )


def destroy_session(conn: sqlite3.Connection, request: Request, response: Response) -> None:
    token = request.cookies.get(COOKIE_NAME)
    if token:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_sha256(token),))
    response.delete_cookie(COOKIE_NAME, path="/")


def new_api_token() -> tuple[str, str]:
    token = "bal_" + secrets.token_urlsafe(32)
    return token, _sha256(token)


def user_from_request(conn: sqlite3.Connection, request: Request) -> dict | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        row = conn.execute(
            "SELECT id, username, is_admin FROM users WHERE api_token_hash = ?", (_sha256(token),)
        ).fetchone()
        return dict(row) if row else None
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        return None
    row = conn.execute(
        """SELECT u.id, u.username, u.is_admin, s.expires_at FROM sessions s
           JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?""",
        (_sha256(token),),
    ).fetchone()
    if not row:
        return None
    if datetime.fromisoformat(row["expires_at"]) < _now():
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_sha256(token),))
        return None
    return {"id": row["id"], "username": row["username"], "is_admin": row["is_admin"]}


def current_user(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    user = user_from_request(conn, request)
    if not user:
        raise HTTPException(status_code=401, detail="Non connecté")
    return user


def admin_user(user: dict = Depends(current_user)) -> dict:
    if not user["is_admin"]:
        raise HTTPException(status_code=403, detail="Réservé à l'administrateur")
    return user


# ---------------------------------------------------------------------------
# Limitation des tentatives de connexion (en mémoire)

_FAILS: dict[str, deque] = defaultdict(deque)
_WINDOW = 15 * 60
_MAX_FAILS = 10


def _client_key(request: Request, username: str) -> str:
    ip = request.client.host if request.client else "?"
    return f"{ip}|{username.lower()}"


def check_rate_limit(request: Request, username: str) -> None:
    q = _FAILS[_client_key(request, username)]
    now = time.monotonic()
    while q and now - q[0] > _WINDOW:
        q.popleft()
    if len(q) >= _MAX_FAILS:
        raise HTTPException(status_code=429, detail="Trop de tentatives, réessaie dans quelques minutes.")


def record_failure(request: Request, username: str) -> None:
    _FAILS[_client_key(request, username)].append(time.monotonic())


def clear_failures(request: Request, username: str) -> None:
    _FAILS.pop(_client_key(request, username), None)
