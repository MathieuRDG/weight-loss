"""Recherche de produits par code-barres (Open Food Facts) avec cache local."""
from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timedelta, timezone

import httpx2

from . import config

_FIELDS = "product_name,product_name_fr,generic_name_fr,brands,nutriments,serving_quantity,image_front_small_url,quantity"
BARCODE_RE = re.compile(r"^\d{6,14}$")


class ProductLookupError(Exception):
    pass


def _num(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def parse_product(barcode: str, product: dict) -> dict | None:
    n = product.get("nutriments") or {}
    kcal = _num(n.get("energy-kcal_100g"))
    if kcal is None:
        kj = _num(n.get("energy-kj_100g")) or _num(n.get("energy_100g"))
        kcal = kj / 4.184 if kj is not None else None
    if kcal is None:
        return None
    name = (product.get("product_name_fr") or product.get("product_name") or product.get("generic_name_fr") or "").strip()
    brand = (product.get("brands") or "").split(",")[0].strip()
    return {
        "barcode": barcode,
        "name": name or f"Produit {barcode}",
        "brand": brand,
        "kcal_100g": round(kcal, 1),
        "protein_100g": round(_num(n.get("proteins_100g")) or 0, 1),
        "carbs_100g": round(_num(n.get("carbohydrates_100g")) or 0, 1),
        "fat_100g": round(_num(n.get("fat_100g")) or 0, 1),
        "serving_g": _num(product.get("serving_quantity")),
        "image_url": product.get("image_front_small_url") or "",
        "source": "openfoodfacts",
    }


def get_cached(conn: sqlite3.Connection, barcode: str) -> dict | None:
    row = conn.execute("SELECT * FROM products WHERE barcode = ?", (barcode,)).fetchone()
    if not row:
        return None
    product = dict(row)
    if product["source"] == "openfoodfacts":
        fetched = datetime.fromisoformat(product["fetched_at"]).replace(tzinfo=timezone.utc)
        if datetime.now(timezone.utc) - fetched > timedelta(days=config.PRODUCT_CACHE_DAYS):
            return None
    return product


def save_product(conn: sqlite3.Connection, p: dict) -> None:
    conn.execute(
        """INSERT INTO products (barcode, name, brand, kcal_100g, protein_100g, carbs_100g, fat_100g,
                                 serving_g, image_url, source, fetched_at)
           VALUES (:barcode, :name, :brand, :kcal_100g, :protein_100g, :carbs_100g, :fat_100g,
                   :serving_g, :image_url, :source, datetime('now'))
           ON CONFLICT(barcode) DO UPDATE SET name=excluded.name, brand=excluded.brand,
               kcal_100g=excluded.kcal_100g, protein_100g=excluded.protein_100g,
               carbs_100g=excluded.carbs_100g, fat_100g=excluded.fat_100g,
               serving_g=excluded.serving_g, image_url=excluded.image_url,
               source=excluded.source, fetched_at=excluded.fetched_at""",
        {"serving_g": None, "image_url": "", "brand": "", **p},
    )


async def fetch_remote(barcode: str) -> dict | None:
    url = f"{config.OFF_BASE_URL}/api/v2/product/{barcode}.json"
    try:
        async with httpx2.AsyncClient(timeout=12, headers={"User-Agent": config.OFF_USER_AGENT}) as http:
            resp = await http.get(url, params={"fields": _FIELDS})
    except httpx2.HTTPError as exc:
        raise ProductLookupError(f"Open Food Facts injoignable : {exc.__class__.__name__}") from exc
    if resp.status_code == 404:
        return None
    if resp.status_code >= 400:
        raise ProductLookupError(f"Open Food Facts a répondu {resp.status_code}")
    data = resp.json()
    if not data.get("product") or data.get("status") in (0, "failure"):
        return None
    return parse_product(barcode, data["product"])
