"""Inscription, connexion, mot de passe, jeton d'API et administration des comptes."""
from __future__ import annotations

import json
import re
import sqlite3
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import auth, config
from ..db import get_db

router = APIRouter(prefix="/api", tags=["auth"])

USERNAME_RE = re.compile(r"^[A-Za-z0-9._-]{3,32}$")


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=1, max_length=200)


class NewAccount(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=8, max_length=200)
    is_admin: bool = False


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


class PasswordReset(BaseModel):
    new_password: str = Field(min_length=8, max_length=200)


class ThemeIn(BaseModel):
    accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$", description="Couleur principale, ex. #e64980")
    tinted: bool = Field(False, description="Fond teinté avec la couleur principale")
    mode: Literal["auto", "light", "dark"] = "auto"


def _user_count(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]


def _create_user(conn: sqlite3.Connection, username: str, password: str, is_admin: bool) -> int:
    username = username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(400, "Identifiant : 3 à 32 caractères (lettres, chiffres, . _ -).")
    if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
        raise HTTPException(409, "Cet identifiant est déjà pris.")
    cur = conn.execute(
        "INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, ?)",
        (username, auth.hash_password(password), int(is_admin)),
    )
    return cur.lastrowid


def _public_user(conn: sqlite3.Connection, user: dict) -> dict:
    row = conn.execute(
        "SELECT id, username, is_admin, api_token_hash IS NOT NULL AS has_api_token, theme, created_at FROM users WHERE id = ?",
        (user["id"],),
    ).fetchone()
    has_profile = conn.execute("SELECT 1 FROM profiles WHERE user_id = ?", (user["id"],)).fetchone() is not None
    try:
        theme = json.loads(row["theme"]) if row["theme"] else None
    except json.JSONDecodeError:
        theme = None
    return {
        **dict(row),
        "is_admin": bool(row["is_admin"]),
        "has_api_token": bool(row["has_api_token"]),
        "has_profile": has_profile,
        "theme": theme,
    }


@router.get("/auth/status")
def status(request: Request, conn: sqlite3.Connection = Depends(get_db)):
    user = auth.user_from_request(conn, request)
    first_run = _user_count(conn) == 0
    return {
        "authenticated": user is not None,
        "user": _public_user(conn, user) if user else None,
        "registration_open": config.ALLOW_REGISTRATION or first_run,
        "first_run": first_run,
        "ai_enabled": config.ai_enabled(),
        "version": config.VERSION,
    }


@router.post("/auth/register")
def register(body: NewAccount, request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)):
    first_run = _user_count(conn) == 0
    if not (config.ALLOW_REGISTRATION or first_run):
        raise HTTPException(403, "Les inscriptions sont fermées. Demande un compte à l'administrateur.")
    user_id = _create_user(conn, body.username, body.password, is_admin=first_run)
    auth.create_session(conn, user_id, request, response)
    return {"ok": True, "user": _public_user(conn, {"id": user_id})}


@router.post("/auth/login")
def login(body: Credentials, request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)):
    auth.check_rate_limit(request, body.username)
    row = conn.execute("SELECT id, password_hash FROM users WHERE username = ?", (body.username.strip(),)).fetchone()
    if not row or not auth.verify_password(body.password, row["password_hash"]):
        auth.record_failure(request, body.username)
        raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
    auth.clear_failures(request, body.username)
    auth.create_session(conn, row["id"], request, response)
    return {"ok": True, "user": _public_user(conn, {"id": row["id"]})}


@router.post("/auth/logout")
def logout(request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)):
    auth.destroy_session(conn, request, response)
    return {"ok": True}


@router.post("/auth/password")
def change_password(
    body: PasswordChange,
    user: dict = Depends(auth.current_user),
    conn: sqlite3.Connection = Depends(get_db),
):
    row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
    if not auth.verify_password(body.current_password, row["password_hash"]):
        raise HTTPException(400, "Mot de passe actuel incorrect.")
    conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (auth.hash_password(body.new_password), user["id"]))
    return {"ok": True}


@router.post("/auth/api-token")
def create_api_token(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    token, token_hash = auth.new_api_token()
    conn.execute("UPDATE users SET api_token_hash = ? WHERE id = ?", (token_hash, user["id"]))
    return {"token": token}


@router.delete("/auth/api-token")
def revoke_api_token(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("UPDATE users SET api_token_hash = NULL WHERE id = ?", (user["id"],))
    return {"ok": True}


@router.put("/auth/theme")
def save_theme(body: ThemeIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    theme = {"accent": body.accent.lower(), "tinted": body.tinted, "mode": body.mode}
    conn.execute("UPDATE users SET theme = ? WHERE id = ?", (json.dumps(theme), user["id"]))
    return {"ok": True, "theme": theme}


# --- Administration -------------------------------------------------------


@router.get("/admin/users")
def list_users(_: dict = Depends(auth.admin_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT u.id, u.username, u.is_admin, u.created_at, p.display_name,
                  (SELECT MAX(date) FROM food_entries f WHERE f.user_id = u.id) AS last_entry
           FROM users u LEFT JOIN profiles p ON p.user_id = u.id ORDER BY u.id"""
    ).fetchall()
    return [{**dict(r), "is_admin": bool(r["is_admin"])} for r in rows]


@router.post("/admin/users")
def admin_create_user(body: NewAccount, _: dict = Depends(auth.admin_user), conn: sqlite3.Connection = Depends(get_db)):
    user_id = _create_user(conn, body.username, body.password, body.is_admin)
    return {"ok": True, "id": user_id}


@router.post("/admin/users/{user_id}/password")
def admin_reset_password(
    user_id: int, body: PasswordReset, _: dict = Depends(auth.admin_user), conn: sqlite3.Connection = Depends(get_db)
):
    cur = conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (auth.hash_password(body.new_password), user_id))
    if cur.rowcount == 0:
        raise HTTPException(404, "Utilisateur introuvable.")
    conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    return {"ok": True}


@router.delete("/admin/users/{user_id}")
def admin_delete_user(user_id: int, admin: dict = Depends(auth.admin_user), conn: sqlite3.Connection = Depends(get_db)):
    if user_id == admin["id"]:
        raise HTTPException(400, "Tu ne peux pas supprimer ton propre compte.")
    cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    if cur.rowcount == 0:
        raise HTTPException(404, "Utilisateur introuvable.")
    return {"ok": True}
