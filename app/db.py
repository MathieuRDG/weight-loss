"""Accès SQLite + migrations de schéma (PRAGMA user_version)."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from . import config

_db_path: Path = config.DB_PATH

MIGRATIONS: list[str] = [
    # v1 — schéma initial
    """
    CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        api_token_hash TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX idx_users_api_token ON users(api_token_hash) WHERE api_token_hash IS NOT NULL;

    CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        expires_at TEXT NOT NULL
    );
    CREATE INDEX idx_sessions_user ON sessions(user_id);

    CREATE TABLE profiles (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        display_name TEXT NOT NULL DEFAULT '',
        sex TEXT NOT NULL CHECK (sex IN ('male', 'female')),
        birth_date TEXT NOT NULL,
        height_cm REAL NOT NULL,
        start_weight_kg REAL NOT NULL,
        goal_weight_kg REAL NOT NULL,
        activity_level TEXT NOT NULL DEFAULT 'light',
        weekly_loss_kg REAL NOT NULL DEFAULT 0.5,
        protein_g_per_kg REAL NOT NULL DEFAULT 1.8,
        fat_pct REAL NOT NULL DEFAULT 30,
        custom_kcal REAL,
        meal_split TEXT NOT NULL DEFAULT '{"breakfast":25,"lunch":35,"dinner":30,"snack":10}',
        add_activity_kcal INTEGER NOT NULL DEFAULT 1,
        diet TEXT NOT NULL DEFAULT '',
        allergies TEXT NOT NULL DEFAULT '',
        dislikes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE weights (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        weight_kg REAL NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        UNIQUE (user_id, date)
    );

    CREATE TABLE food_entries (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        meal TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
        name TEXT NOT NULL,
        quantity_g REAL,
        portion_label TEXT NOT NULL DEFAULT '',
        kcal REAL NOT NULL DEFAULT 0,
        protein_g REAL NOT NULL DEFAULT 0,
        carbs_g REAL NOT NULL DEFAULT 0,
        fat_g REAL NOT NULL DEFAULT 0,
        kcal_100g REAL,
        protein_100g REAL,
        carbs_100g REAL,
        fat_100g REAL,
        source TEXT NOT NULL DEFAULT 'manual',
        barcode TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_food_user_date ON food_entries(user_id, date);

    CREATE TABLE activities (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'other',
        name TEXT NOT NULL,
        duration_min REAL NOT NULL DEFAULT 0,
        kcal REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_activities_user_date ON activities(user_id, date);

    CREATE TABLE products (
        barcode TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        brand TEXT NOT NULL DEFAULT '',
        kcal_100g REAL NOT NULL,
        protein_100g REAL NOT NULL DEFAULT 0,
        carbs_100g REAL NOT NULL DEFAULT 0,
        fat_100g REAL NOT NULL DEFAULT 0,
        serving_g REAL,
        image_url TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'openfoodfacts',
        fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE pantry_items (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        quantity TEXT NOT NULL DEFAULT '',
        location TEXT NOT NULL DEFAULT 'frigo',
        category TEXT NOT NULL DEFAULT 'Autre',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_pantry_user ON pantry_items(user_id);

    CREATE TABLE saved_recipes (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        moment TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_recipes_user ON saved_recipes(user_id);

    CREATE TABLE ai_usage (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, day)
    );
    """,
    # v2 — thème de couleurs choisi par chaque utilisateur (JSON : accent, tinted, mode)
    """
    ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT '';
    """,
]


def set_path(path: Path | str) -> None:
    global _db_path
    _db_path = Path(path)


def connect() -> sqlite3.Connection:
    # isolation_level=None : autocommit (chaque requête est validée immédiatement) ;
    # les opérations multi-requêtes utilisent tx().
    conn = sqlite3.connect(_db_path, timeout=15, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    # lower() de SQLite ignore les accents (Œ/œ, É/é) : on fournit un casefold Unicode
    conn.create_function("casefold", 1, lambda v: v.casefold() if isinstance(v, str) else v, deterministic=True)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


def init_db() -> None:
    _db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        for index, script in enumerate(MIGRATIONS[version:], start=version + 1):
            conn.executescript("BEGIN;" + script + f"PRAGMA user_version = {index}; COMMIT;")
    finally:
        conn.close()


def get_db() -> Iterator[sqlite3.Connection]:
    """Dépendance FastAPI : une connexion (autocommit) par requête."""
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Transaction explicite pour les écritures multiples."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def row_to_dict(row: sqlite3.Row | None) -> dict | None:
    return dict(row) if row is not None else None


def rows_to_dicts(rows) -> list[dict]:
    return [dict(r) for r in rows]
