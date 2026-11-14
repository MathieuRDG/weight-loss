"""Frigo / placards, recettes et toutes les fonctions IA."""
from __future__ import annotations

import json
import sqlite3
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import ai, auth
from ..db import get_db, tx
from ..nutrition import clamp_per_100g, finalize_ingredients, macros_from_100g, totals
from ..services import MOMENT_LABELS, consume_ai_quota, day_summary, get_profile, pantry_lines

router = APIRouter(prefix="/api", tags=["cuisine"])

Moment = Literal["breakfast", "lunch", "dinner", "snack", "rest_of_day"]
Location = Literal["frigo", "placard", "congelateur"]


class PantryItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    quantity: str = Field("", max_length=60)
    location: Location = "frigo"
    category: str = Field("Autre", max_length=40)


class PantryBulk(BaseModel):
    items: list[PantryItemIn] = Field(max_length=200)
    replace: bool = False


class PantryPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    quantity: str | None = Field(None, max_length=60)
    location: Location | None = None
    category: str | None = Field(None, max_length=40)


class SavedRecipeIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    moment: str = Field("", max_length=20)
    data: dict


class MealAnalysisIn(BaseModel):
    image: str | None = Field(None, max_length=8_000_000)
    text: str | None = Field(None, max_length=2000)


class ImageIn(BaseModel):
    image: str = Field(max_length=8_000_000)


class PantryScanIn(BaseModel):
    images: list[str] = Field(min_length=1, max_length=4)


class RecipeRequest(BaseModel):
    date: date
    moment: Moment
    kcal: float | None = Field(None, ge=50, le=5000)
    wants: list[str] = Field(default_factory=list, max_length=20)
    avoid: list[str] = Field(default_factory=list, max_length=20)
    constraints: list[str] = Field(default_factory=list, max_length=20)
    wants_text: str = Field("", max_length=500)
    avoid_text: str = Field("", max_length=500)
    only_pantry: bool = False
    count: int = Field(3, ge=1, le=4)


class DishRequest(BaseModel):
    date: date
    moment: Moment
    dish: str = Field(min_length=2, max_length=200)
    kcal: float | None = Field(None, ge=50, le=5000)
    allow_light: bool = True
    notes: str = Field("", max_length=500)


# --- Inventaire ----------------------------------------------------------------


@router.get("/pantry")
def list_pantry(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        "SELECT id, name, quantity, location, category, created_at FROM pantry_items WHERE user_id = ? ORDER BY location, category, name",
        (user["id"],),
    ).fetchall()
    return [dict(r) for r in rows]


@router.post("/pantry")
def add_pantry(body: PantryBulk, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    added = updated = 0
    with tx(conn):
        if body.replace:
            conn.execute("DELETE FROM pantry_items WHERE user_id = ?", (user["id"],))
        for item in body.items:
            name = item.name.strip()
            existing = conn.execute(
                "SELECT id FROM pantry_items WHERE user_id = ? AND casefold(name) = casefold(?)", (user["id"], name)
            ).fetchone()
            if existing:
                conn.execute(
                    "UPDATE pantry_items SET quantity = ?, location = ?, category = ? WHERE id = ?",
                    (item.quantity, item.location, item.category, existing["id"]),
                )
                updated += 1
            else:
                conn.execute(
                    "INSERT INTO pantry_items (user_id, name, quantity, location, category) VALUES (?, ?, ?, ?, ?)",
                    (user["id"], name, item.quantity, item.location, item.category),
                )
                added += 1
    return {"ok": True, "added": added, "updated": updated}


@router.patch("/pantry/{item_id}")
def update_pantry(
    item_id: int, body: PantryPatch, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)
):
    row = conn.execute("SELECT * FROM pantry_items WHERE id = ? AND user_id = ?", (item_id, user["id"])).fetchone()
    if not row:
        raise HTTPException(404, "Aliment introuvable.")
    item = {**dict(row), **body.model_dump(exclude_none=True)}
    conn.execute(
        "UPDATE pantry_items SET name = :name, quantity = :quantity, location = :location, category = :category WHERE id = :id",
        item,
    )
    return {"ok": True}


@router.delete("/pantry/{item_id}")
def delete_pantry(item_id: int, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("DELETE FROM pantry_items WHERE id = ? AND user_id = ?", (item_id, user["id"]))
    return {"ok": True}


@router.delete("/pantry")
def clear_pantry(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("DELETE FROM pantry_items WHERE user_id = ?", (user["id"],))
    return {"ok": True}


# --- Recettes sauvegardées ---------------------------------------------------------


@router.get("/recipes")
def list_recipes(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        "SELECT id, title, moment, data, created_at FROM saved_recipes WHERE user_id = ? ORDER BY created_at DESC",
        (user["id"],),
    ).fetchall()
    return [{**dict(r), "data": json.loads(r["data"])} for r in rows]


@router.post("/recipes")
def save_recipe(body: SavedRecipeIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    data = json.dumps(body.data, ensure_ascii=False)
    if len(data) > 100_000:
        raise HTTPException(413, "Recette trop volumineuse.")
    cur = conn.execute(
        "INSERT INTO saved_recipes (user_id, title, moment, data) VALUES (?, ?, ?, ?)",
        (user["id"], body.title, body.moment, data),
    )
    return {"ok": True, "id": cur.lastrowid}


@router.delete("/recipes/{recipe_id}")
def delete_recipe(recipe_id: int, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("DELETE FROM saved_recipes WHERE id = ? AND user_id = ?", (recipe_id, user["id"]))
    return {"ok": True}


# --- IA ----------------------------------------------------------------------------


def _finalize_food_items(items: list[dict]) -> list[dict]:
    out = []
    for it in items:
        clamp_per_100g(it)
        it["quantity_g"] = max(float(it.get("quantity_g") or 0), 0)
        it.update(macros_from_100g(it, it["quantity_g"]))
        out.append(it)
    return out


@router.post("/ai/meal")
async def ai_meal(body: MealAnalysisIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    if not body.image and not (body.text and body.text.strip()):
        raise HTTPException(400, "Envoie une photo ou une description du repas.")
    consume_ai_quota(conn, user["id"])
    result = await ai.analyze_meal(body.image, body.text)
    items = _finalize_food_items(result.get("items", []))
    return {**result, "items": items, "totals": totals(items)}


@router.post("/ai/label")
async def ai_label(body: ImageIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    consume_ai_quota(conn, user["id"])
    result = await ai.read_label(body.image)
    clamp_per_100g(result)
    return result


@router.post("/ai/pantry")
async def ai_pantry(body: PantryScanIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    consume_ai_quota(conn, user["id"])
    return await ai.scan_pantry(body.images)


def _budget(conn: sqlite3.Connection, user_id: int, day: date, moment: str, kcal: float | None) -> dict:
    summary = day_summary(conn, user_id, day.isoformat())
    budget = dict(summary["budgets"][moment])
    goals = summary["goals"]
    if kcal:
        f = kcal / goals["kcal"] if goals["kcal"] else 0
        budget = {
            "kcal": round(kcal),
            "protein_g": round(goals["protein_g"] * f),
            "carbs_g": round(goals["carbs_g"] * f),
            "fat_g": round(goals["fat_g"] * f),
        }
    if budget["kcal"] < 50:
        raise HTTPException(
            400, "Plus de budget calorique pour ce moment. Indique un nombre de calories manuellement si tu veux quand même une idée."
        )
    return budget


def _profile_constraints(profile: dict | None) -> dict:
    if not profile:
        return {}
    return {
        "regime_alimentaire": profile["diet"] or "aucun",
        "allergies_intolerances": profile["allergies"] or "aucune",
        "aliments_detestes": profile["dislikes"] or "aucun",
    }


def _finalize_recipe(recipe: dict, target_kcal: float) -> dict:
    result = finalize_ingredients(recipe.get("ingredients", []), target_kcal)
    recipe["ingredients"] = result["ingredients"]
    recipe["totals"] = result["totals"]
    recipe["target_kcal"] = round(target_kcal)
    return recipe


@router.post("/ai/recipes")
async def ai_recipes(body: RecipeRequest, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    budget = _budget(conn, user["id"], body.date, body.moment, body.kcal)
    profile = get_profile(conn, user["id"])
    pantry = pantry_lines(conn, user["id"])
    if not pantry and body.only_pantry:
        raise HTTPException(400, "Ton inventaire est vide : scanne ton frigo ou ajoute des aliments d'abord.")
    consume_ai_quota(conn, user["id"])
    moment_label = MOMENT_LABELS[body.moment]
    if body.moment == "rest_of_day":
        moment_label += " (un repas complet, ou un repas + une collation, pour finir la journée)"
    wants = [*body.wants, body.wants_text.strip()]
    avoid = [*body.avoid, body.avoid_text.strip()]
    ctx = {
        "moment": moment_label,
        "budget_kcal_par_portion": budget["kcal"],
        "objectif_macros_g": {"proteines": budget["protein_g"], "glucides": budget["carbs_g"], "lipides": budget["fat_g"]},
        "inventaire": pantry or ["(inventaire vide)"],
        "regle_ingredients": (
            "Utiliser UNIQUEMENT l'inventaire (+ sel, poivre, épices, eau, un filet d'huile)."
            if body.only_pantry
            else "Utiliser en priorité l'inventaire ; au maximum 2-3 ingrédients à acheter par recette (in_pantry=false)."
        ),
        "envies": [w for w in wants if w] or ["pas de préférence"],
        "ne_veut_pas": [a for a in avoid if a] or ["rien de particulier"],
        "contraintes": body.constraints or ["aucune"],
        **_profile_constraints(profile),
        "count": body.count,
    }
    result = await ai.suggest_recipes(ctx)
    recipes = [_finalize_recipe(r, budget["kcal"]) for r in result.get("recipes", [])]
    return {"budget": budget, "moment": body.moment, "recipes": recipes}


@router.post("/ai/dish")
async def ai_dish(body: DishRequest, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    budget = _budget(conn, user["id"], body.date, body.moment, body.kcal)
    profile = get_profile(conn, user["id"])
    consume_ai_quota(conn, user["id"])
    ctx = {
        "plat_souhaite": body.dish.strip(),
        "moment": MOMENT_LABELS[body.moment],
        "budget_kcal_par_portion": budget["kcal"],
        "objectif_macros_g": {"proteines": budget["protein_g"], "glucides": budget["carbs_g"], "lipides": budget["fat_g"]},
        "allegement": (
            "Autorisé : tu peux remplacer certains ingrédients par des versions plus légères (signale-le dans notes)."
            if body.allow_light
            else "Interdit : garde la recette traditionnelle, ajuste uniquement les quantités."
        ),
        "precisions_utilisateur": body.notes.strip() or "aucune",
        "inventaire": pantry_lines(conn, user["id"]) or ["(inventaire vide)"],
        **_profile_constraints(profile),
    }
    result = await ai.portion_dish(ctx)
    recipe = _finalize_recipe(result["recipe"], budget["kcal"])
    return {"budget": budget, "moment": body.moment, "recipe": recipe, "notes": result.get("notes", "")}
