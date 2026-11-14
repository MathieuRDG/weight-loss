"""Logique métier partagée entre les routes (profil, poids courant, bilan du jour, budgets)."""
from __future__ import annotations

import sqlite3
from datetime import date

from fastapi import HTTPException

from . import config
from .nutrition import MEAL_LABELS, MEALS, compute_targets, parse_date

MOMENT_LABELS = {**MEAL_LABELS, "rest_of_day": "Le reste de la journée"}


def get_profile(conn: sqlite3.Connection, user_id: int) -> dict | None:
    row = conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


def require_profile(conn: sqlite3.Connection, user_id: int) -> dict:
    profile = get_profile(conn, user_id)
    if not profile:
        raise HTTPException(status_code=409, detail="Complète d'abord ton profil.")
    return profile


def weight_on(conn: sqlite3.Connection, user_id: int, on: str | None = None) -> float | None:
    """Dernier poids connu à une date (ou le plus ancien si aucun avant)."""
    if on:
        row = conn.execute(
            "SELECT weight_kg FROM weights WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1",
            (user_id, on),
        ).fetchone()
        if row:
            return row["weight_kg"]
        row = conn.execute(
            "SELECT weight_kg FROM weights WHERE user_id = ? ORDER BY date ASC LIMIT 1", (user_id,)
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT weight_kg FROM weights WHERE user_id = ? ORDER BY date DESC LIMIT 1", (user_id,)
        ).fetchone()
    return row["weight_kg"] if row else None


def targets_for(conn: sqlite3.Connection, user_id: int, on: str | None = None) -> tuple[dict, dict]:
    profile = require_profile(conn, user_id)
    day = parse_date(on) if on else date.today()
    weight = weight_on(conn, user_id, day.isoformat()) or profile["start_weight_kg"]
    return profile, compute_targets(profile, weight, day)


def day_summary(conn: sqlite3.Connection, user_id: int, day: str) -> dict:
    profile, targets = targets_for(conn, user_id, day)
    entries = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM food_entries WHERE user_id = ? AND date = ? ORDER BY created_at, id", (user_id, day)
        )
    ]
    activities = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM activities WHERE user_id = ? AND date = ? ORDER BY created_at, id", (user_id, day)
        )
    ]
    burned = sum(a["kcal"] for a in activities)
    bonus = burned if profile["add_activity_kcal"] else 0
    budget_kcal = targets["kcal"] + bonus
    ratio = budget_kcal / targets["kcal"] if targets["kcal"] else 1

    meals: dict[str, dict] = {}
    for m in MEALS:
        items = [e for e in entries if e["meal"] == m]
        meals[m] = {
            "label": MEAL_LABELS[m],
            "target_kcal": round(targets["meals"][m]["kcal"] * ratio),
            "kcal": round(sum(e["kcal"] for e in items), 1),
            "protein_g": round(sum(e["protein_g"] for e in items), 1),
            "carbs_g": round(sum(e["carbs_g"] for e in items), 1),
            "fat_g": round(sum(e["fat_g"] for e in items), 1),
            "entries": items,
        }

    eaten = {k: round(sum(e[k] for e in entries), 1) for k in ("kcal", "protein_g", "carbs_g", "fat_g")}
    goals = {
        "kcal": round(budget_kcal),
        "protein_g": round(targets["protein_g"] * ratio),
        "carbs_g": round(targets["carbs_g"] * ratio),
        "fat_g": round(targets["fat_g"] * ratio),
    }
    remaining = {k: round(goals[k] - eaten[k], 1) for k in goals}

    day_left = max(goals["kcal"] - eaten["kcal"], 0)
    budgets: dict[str, dict] = {}
    for m in MEALS:
        meal_left = max(meals[m]["target_kcal"] - meals[m]["kcal"], 0)
        budgets[m] = _macro_budget(min(meal_left, day_left), goals)
    budgets["rest_of_day"] = _macro_budget(day_left, goals)

    return {
        "date": day,
        "targets": targets,
        "goals": goals,
        "eaten": eaten,
        "burned": round(burned),
        "activity_bonus": round(bonus),
        "remaining": remaining,
        "meals": meals,
        "activities": activities,
        "budgets": budgets,
        "weight_kg": weight_on(conn, user_id, day),
    }


def _macro_budget(kcal: float, goals: dict) -> dict:
    f = kcal / goals["kcal"] if goals["kcal"] else 0
    return {
        "kcal": round(kcal),
        "protein_g": round(goals["protein_g"] * f),
        "carbs_g": round(goals["carbs_g"] * f),
        "fat_g": round(goals["fat_g"] * f),
    }


def consume_ai_quota(conn: sqlite3.Connection, user_id: int) -> None:
    limit = config.AI_DAILY_LIMIT
    today = date.today().isoformat()
    conn.execute(
        """INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1)
           ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1""",
        (user_id, today),
    )
    if limit > 0:
        count = conn.execute(
            "SELECT count FROM ai_usage WHERE user_id = ? AND day = ?", (user_id, today)
        ).fetchone()["count"]
        if count > limit:
            raise HTTPException(status_code=429, detail=f"Limite quotidienne d'analyses IA atteinte ({limit}/jour).")


def pantry_lines(conn: sqlite3.Connection, user_id: int) -> list[str]:
    rows = conn.execute(
        "SELECT name, quantity, location FROM pantry_items WHERE user_id = ? ORDER BY location, name", (user_id,)
    ).fetchall()
    return [f"{r['name']}" + (f" ({r['quantity']})" if r["quantity"] else "") + f" — {r['location']}" for r in rows]
