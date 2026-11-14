"""Profil utilisateur, objectifs calculés, métadonnées et export."""
from __future__ import annotations

import json
import sqlite3
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator

from .. import ai, auth, config
from ..db import get_db, rows_to_dicts
from ..nutrition import ACTIVITY_LEVELS, ACTIVITY_TYPES, MEAL_LABELS, MEALS
from ..services import MOMENT_LABELS, get_profile, targets_for

router = APIRouter(prefix="/api", tags=["profil"])


class MealSplit(BaseModel):
    breakfast: float = Field(25, ge=0, le=100)
    lunch: float = Field(35, ge=0, le=100)
    dinner: float = Field(30, ge=0, le=100)
    snack: float = Field(10, ge=0, le=100)


class ProfileIn(BaseModel):
    display_name: str = Field("", max_length=60)
    sex: Literal["male", "female"]
    birth_date: date
    height_cm: float = Field(ge=100, le=250)
    start_weight_kg: float = Field(ge=25, le=400)
    goal_weight_kg: float = Field(ge=25, le=400)
    activity_level: Literal["sedentary", "light", "moderate", "active", "very_active"] = "light"
    weekly_loss_kg: float = Field(0.5, ge=0, le=1.0)
    protein_g_per_kg: float = Field(1.8, ge=0.8, le=2.5)
    fat_pct: float = Field(30, ge=15, le=45)
    custom_kcal: float | None = Field(None, ge=800, le=6000)
    meal_split: MealSplit = MealSplit()
    add_activity_kcal: bool = True
    diet: str = Field("", max_length=300)
    allergies: str = Field("", max_length=300)
    dislikes: str = Field("", max_length=500)

    @field_validator("birth_date")
    @classmethod
    def plausible_age(cls, v: date) -> date:
        today = date.today()
        age = today.year - v.year - ((today.month, today.day) < (v.month, v.day))
        if not 14 <= age <= 110:
            raise ValueError("Âge entre 14 et 110 ans requis")
        return v


def _profile_out(profile: dict | None) -> dict | None:
    if not profile:
        return None
    out = dict(profile)
    out["meal_split"] = json.loads(out["meal_split"])
    out["add_activity_kcal"] = bool(out["add_activity_kcal"])
    return out


@router.get("/profile")
def read_profile(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    profile = get_profile(conn, user["id"])
    if not profile:
        return {"profile": None, "targets": None}
    _, targets = targets_for(conn, user["id"])
    return {"profile": _profile_out(profile), "targets": targets}


@router.put("/profile")
def save_profile(body: ProfileIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    data = body.model_dump()
    data["birth_date"] = body.birth_date.isoformat()
    data["meal_split"] = json.dumps(body.meal_split.model_dump())
    data["add_activity_kcal"] = int(body.add_activity_kcal)
    data["user_id"] = user["id"]
    conn.execute(
        """INSERT INTO profiles (user_id, display_name, sex, birth_date, height_cm, start_weight_kg, goal_weight_kg,
                activity_level, weekly_loss_kg, protein_g_per_kg, fat_pct, custom_kcal, meal_split,
                add_activity_kcal, diet, allergies, dislikes, updated_at)
           VALUES (:user_id, :display_name, :sex, :birth_date, :height_cm, :start_weight_kg, :goal_weight_kg,
                :activity_level, :weekly_loss_kg, :protein_g_per_kg, :fat_pct, :custom_kcal, :meal_split,
                :add_activity_kcal, :diet, :allergies, :dislikes, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name, sex=excluded.sex,
                birth_date=excluded.birth_date, height_cm=excluded.height_cm,
                start_weight_kg=excluded.start_weight_kg, goal_weight_kg=excluded.goal_weight_kg,
                activity_level=excluded.activity_level, weekly_loss_kg=excluded.weekly_loss_kg,
                protein_g_per_kg=excluded.protein_g_per_kg, fat_pct=excluded.fat_pct,
                custom_kcal=excluded.custom_kcal, meal_split=excluded.meal_split,
                add_activity_kcal=excluded.add_activity_kcal, diet=excluded.diet,
                allergies=excluded.allergies, dislikes=excluded.dislikes, updated_at=excluded.updated_at""",
        data,
    )
    # première pesée = poids de départ
    has_weight = conn.execute("SELECT 1 FROM weights WHERE user_id = ? LIMIT 1", (user["id"],)).fetchone()
    if not has_weight:
        conn.execute(
            "INSERT INTO weights (user_id, date, weight_kg, note) VALUES (?, ?, ?, 'Poids de départ')",
            (user["id"], date.today().isoformat(), body.start_weight_kg),
        )
    return read_profile(user, conn)


@router.get("/meta")
def meta():
    return {
        "version": config.VERSION,
        "ai_enabled": config.ai_enabled(),
        "model": config.CLAUDE_MODEL,
        "meals": [{"key": m, "label": MEAL_LABELS[m]} for m in MEALS],
        "moments": [{"key": k, "label": v} for k, v in MOMENT_LABELS.items()],
        "activity_levels": [
            {"key": k, "factor": f, "label": label, "help": help_} for k, (f, label, help_) in ACTIVITY_LEVELS.items()
        ],
        "activity_types": [{"key": k, "label": label, "met": met} for k, (label, met) in ACTIVITY_TYPES.items()],
        "pantry_categories": ai.PANTRY_CATEGORIES,
    }


@router.get("/export")
def export(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    uid = user["id"]
    q = lambda sql: rows_to_dicts(conn.execute(sql, (uid,)))  # noqa: E731
    return {
        "exported_at": date.today().isoformat(),
        "username": user["username"],
        "profile": _profile_out(get_profile(conn, uid)),
        "weights": q("SELECT date, weight_kg, note FROM weights WHERE user_id = ? ORDER BY date"),
        "food_entries": q("SELECT * FROM food_entries WHERE user_id = ? ORDER BY date, id"),
        "activities": q("SELECT * FROM activities WHERE user_id = ? ORDER BY date, id"),
        "pantry": q("SELECT name, quantity, location, category FROM pantry_items WHERE user_id = ?"),
        "saved_recipes": q("SELECT title, moment, data, created_at FROM saved_recipes WHERE user_id = ?"),
    }
