"""Journal alimentaire : bilan du jour, aliments, activités, produits (code-barres)."""
from __future__ import annotations

import datetime as dt
import sqlite3
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import auth, openfoodfacts
from ..db import get_db, rows_to_dicts, tx
from ..nutrition import ACTIVITY_TYPES, activity_kcal, macros_from_100g
from ..services import day_summary, require_profile, weight_on

router = APIRouter(prefix="/api", tags=["journal"])

Meal = Literal["breakfast", "lunch", "dinner", "snack"]
Source = Literal["manual", "photo", "text", "barcode", "recipe", "dish", "recent", "api", "label"]


class FoodItem(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    quantity_g: float | None = Field(None, ge=0, le=10000)
    portion_label: str = Field("", max_length=100)
    kcal: float | None = Field(None, ge=0, le=20000)
    protein_g: float | None = Field(None, ge=0, le=2000)
    carbs_g: float | None = Field(None, ge=0, le=2000)
    fat_g: float | None = Field(None, ge=0, le=2000)
    kcal_100g: float | None = Field(None, ge=0, le=900)
    protein_100g: float | None = Field(None, ge=0, le=100)
    carbs_100g: float | None = Field(None, ge=0, le=100)
    fat_100g: float | None = Field(None, ge=0, le=100)
    source: Source = "manual"
    barcode: str | None = Field(None, max_length=20)


class EntryIn(FoodItem):
    date: date
    meal: Meal


class BulkEntries(BaseModel):
    date: date
    meal: Meal
    items: list[FoodItem] = Field(min_length=1, max_length=50)


class EntryPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    meal: Meal | None = None
    date: dt.date | None = None
    quantity_g: float | None = Field(None, ge=0, le=10000)
    kcal: float | None = Field(None, ge=0, le=20000)
    protein_g: float | None = Field(None, ge=0, le=2000)
    carbs_g: float | None = Field(None, ge=0, le=2000)
    fat_g: float | None = Field(None, ge=0, le=2000)


class ActivityIn(BaseModel):
    date: date
    type: str = Field("other", max_length=30)
    name: str = Field("", max_length=100)
    duration_min: float = Field(0, ge=0, le=1440)
    kcal: float | None = Field(None, ge=0, le=10000)


class ProductIn(BaseModel):
    barcode: str = Field(pattern=r"^\d{6,14}$")
    name: str = Field(min_length=1, max_length=200)
    brand: str = Field("", max_length=100)
    kcal_100g: float = Field(ge=0, le=900)
    protein_100g: float = Field(0, ge=0, le=100)
    carbs_100g: float = Field(0, ge=0, le=100)
    fat_100g: float = Field(0, ge=0, le=100)
    serving_g: float | None = Field(None, ge=0, le=5000)


def _normalize(item: FoodItem) -> dict:
    """Complète l'entrée : valeurs calculées depuis /100 g, ou /100 g déduites des totaux."""
    d = item.model_dump()
    per100 = d["kcal_100g"] is not None
    qty = d["quantity_g"]
    if per100:
        for k in ("protein_100g", "carbs_100g", "fat_100g"):
            d[k] = d[k] or 0.0
        if qty is None:
            qty = d["quantity_g"] = 100.0
        d.update(macros_from_100g(d, qty))
    else:
        if d["kcal"] is None:
            raise HTTPException(422, f"« {d['name']} » : calories ou valeurs pour 100 g requises.")
        for k in ("protein_g", "carbs_g", "fat_g"):
            d[k] = d[k] or 0.0
        if qty and qty > 0:
            f = 100 / qty
            d["kcal_100g"] = round(d["kcal"] * f, 2)
            d["protein_100g"] = round(d["protein_g"] * f, 2)
            d["carbs_100g"] = round(d["carbs_g"] * f, 2)
            d["fat_100g"] = round(d["fat_g"] * f, 2)
    return d


_INSERT = """INSERT INTO food_entries (user_id, date, meal, name, quantity_g, portion_label, kcal, protein_g, carbs_g,
        fat_g, kcal_100g, protein_100g, carbs_100g, fat_100g, source, barcode)
    VALUES (:user_id, :date, :meal, :name, :quantity_g, :portion_label, :kcal, :protein_g, :carbs_g, :fat_g,
        :kcal_100g, :protein_100g, :carbs_100g, :fat_100g, :source, :barcode)"""


@router.get("/day/{day}")
def get_day(day: date, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    return day_summary(conn, user["id"], day.isoformat())


@router.post("/entries")
def add_entry(body: EntryIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    d = _normalize(body)
    d.update(user_id=user["id"], date=body.date.isoformat(), meal=body.meal)
    cur = conn.execute(_INSERT, d)
    return {"ok": True, "id": cur.lastrowid}


@router.post("/entries/bulk")
def add_entries(body: BulkEntries, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = []
    for item in body.items:
        d = _normalize(item)
        d.update(user_id=user["id"], date=body.date.isoformat(), meal=body.meal)
        rows.append(d)
    with tx(conn):
        conn.executemany(_INSERT, rows)
    return {"ok": True, "count": len(rows)}


@router.patch("/entries/{entry_id}")
def update_entry(
    entry_id: int, body: EntryPatch, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)
):
    row = conn.execute("SELECT * FROM food_entries WHERE id = ? AND user_id = ?", (entry_id, user["id"])).fetchone()
    if not row:
        raise HTTPException(404, "Entrée introuvable.")
    e = dict(row)
    patch = body.model_dump(exclude_unset=True)
    direct = {k: patch[k] for k in ("kcal", "protein_g", "carbs_g", "fat_g") if patch.get(k) is not None}
    for k in ("name", "meal"):
        if patch.get(k):
            e[k] = patch[k]
    if patch.get("date"):
        e["date"] = patch["date"].isoformat()
    if patch.get("quantity_g") is not None:
        e["quantity_g"] = patch["quantity_g"]
    if direct:
        e.update(direct)
        q = e["quantity_g"]
        if q:
            f = 100 / q
            e["kcal_100g"], e["protein_100g"] = e["kcal"] * f, e["protein_g"] * f
            e["carbs_100g"], e["fat_100g"] = e["carbs_g"] * f, e["fat_g"] * f
        else:
            e["kcal_100g"] = e["protein_100g"] = e["carbs_100g"] = e["fat_100g"] = None
    elif e["kcal_100g"] is not None and e["quantity_g"] is not None:
        e.update(macros_from_100g(e, e["quantity_g"]))
    conn.execute(
        """UPDATE food_entries SET name=:name, meal=:meal, date=:date, quantity_g=:quantity_g, kcal=:kcal,
               protein_g=:protein_g, carbs_g=:carbs_g, fat_g=:fat_g, kcal_100g=:kcal_100g,
               protein_100g=:protein_100g, carbs_100g=:carbs_100g, fat_100g=:fat_100g
           WHERE id=:id""",
        e,
    )
    return {"ok": True}


@router.delete("/entries/{entry_id}")
def delete_entry(entry_id: int, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    cur = conn.execute("DELETE FROM food_entries WHERE id = ? AND user_id = ?", (entry_id, user["id"]))
    if cur.rowcount == 0:
        raise HTTPException(404, "Entrée introuvable.")
    return {"ok": True}


@router.post("/day/{day}/copy-from/{source_day}")
def copy_day(
    day: date,
    source_day: date,
    meal: Meal | None = None,
    user: dict = Depends(auth.current_user),
    conn: sqlite3.Connection = Depends(get_db),
):
    """Recopie les aliments d'un autre jour (tout le jour ou un seul repas)."""
    sql = """INSERT INTO food_entries (user_id, date, meal, name, quantity_g, portion_label, kcal, protein_g, carbs_g,
                fat_g, kcal_100g, protein_100g, carbs_100g, fat_100g, source, barcode)
             SELECT user_id, ?, meal, name, quantity_g, portion_label, kcal, protein_g, carbs_g, fat_g,
                kcal_100g, protein_100g, carbs_100g, fat_100g, source, barcode
             FROM food_entries WHERE user_id = ? AND date = ?"""
    params: list = [day.isoformat(), user["id"], source_day.isoformat()]
    if meal:
        sql += " AND meal = ?"
        params.append(meal)
    cur = conn.execute(sql, params)
    return {"ok": True, "count": cur.rowcount}


@router.get("/foods/recent")
def recent_foods(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT name, quantity_g, portion_label, kcal, protein_g, carbs_g, fat_g, kcal_100g, protein_100g,
                  carbs_100g, fat_100g, barcode, MAX(created_at) AS last_used, COUNT(*) AS times
           FROM food_entries WHERE user_id = ? GROUP BY casefold(name) ORDER BY last_used DESC LIMIT 60""",
        (user["id"],),
    ).fetchall()
    return rows_to_dicts(rows)


# --- Activités -----------------------------------------------------------------


@router.post("/activities")
def add_activity(body: ActivityIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    profile = require_profile(conn, user["id"])
    type_key = body.type if body.type in ACTIVITY_TYPES else "other"
    kcal = body.kcal
    if kcal is None:
        weight = weight_on(conn, user["id"], body.date.isoformat()) or profile["start_weight_kg"]
        kcal = activity_kcal(type_key, body.duration_min, weight)
    name = body.name.strip() or ACTIVITY_TYPES[type_key][0]
    cur = conn.execute(
        "INSERT INTO activities (user_id, date, type, name, duration_min, kcal) VALUES (?, ?, ?, ?, ?, ?)",
        (user["id"], body.date.isoformat(), type_key, name, body.duration_min, round(kcal)),
    )
    return {"ok": True, "id": cur.lastrowid, "kcal": round(kcal)}


@router.delete("/activities/{activity_id}")
def delete_activity(activity_id: int, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    cur = conn.execute("DELETE FROM activities WHERE id = ? AND user_id = ?", (activity_id, user["id"]))
    if cur.rowcount == 0:
        raise HTTPException(404, "Activité introuvable.")
    return {"ok": True}


# --- Produits (code-barres) ------------------------------------------------------


@router.get("/products/{barcode}")
async def get_product(barcode: str, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    barcode = barcode.strip()
    if not openfoodfacts.BARCODE_RE.match(barcode):
        raise HTTPException(400, "Code-barres invalide.")
    cached = openfoodfacts.get_cached(conn, barcode)
    if cached:
        return {"found": True, "product": cached}
    try:
        product = await openfoodfacts.fetch_remote(barcode)
    except openfoodfacts.ProductLookupError as exc:
        stale = conn.execute("SELECT * FROM products WHERE barcode = ?", (barcode,)).fetchone()
        if stale:
            return {"found": True, "product": dict(stale)}
        raise HTTPException(502, str(exc))
    if not product:
        return {"found": False, "barcode": barcode}
    openfoodfacts.save_product(conn, product)
    return {"found": True, "product": product}


@router.post("/products")
def create_product(body: ProductIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    product = {**body.model_dump(), "image_url": "", "source": "user"}
    openfoodfacts.save_product(conn, product)
    return {"ok": True, "product": product}
