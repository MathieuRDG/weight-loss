"""Calculs nutritionnels : métabolisme de base, dépense, objectifs, macros, activités.

Références :
- Métabolisme de base : équation de Mifflin-St Jeor (1990), la plus fiable chez l'adulte.
- Dépense totale (TDEE) = métabolisme de base × facteur d'activité (PAL).
- 1 kg de masse grasse ≈ 7 700 kcal.
- Planchers de sécurité usuels : 1 200 kcal/j (femme), 1 500 kcal/j (homme) sans suivi médical.
- Protéines en déficit : 1,6 à 2,2 g/kg pour préserver la masse maigre (calculé sur un
  poids de référence plafonné à IMC 25 pour éviter des valeurs excessives).
"""
from __future__ import annotations

import json
import math
from datetime import date, timedelta

KCAL_PER_KG = 7700.0
MEALS = ("breakfast", "lunch", "dinner", "snack")
MEAL_LABELS = {
    "breakfast": "Petit-déjeuner",
    "lunch": "Déjeuner",
    "dinner": "Dîner",
    "snack": "Collation",
}
DEFAULT_MEAL_SPLIT = {"breakfast": 25, "lunch": 35, "dinner": 30, "snack": 10}

ACTIVITY_LEVELS = {
    "sedentary": (1.2, "Sédentaire", "Travail assis, très peu de marche"),
    "light": (1.375, "Légèrement actif", "Marche régulière ou 1–3 séances de sport / semaine"),
    "moderate": (1.55, "Modérément actif", "3–5 séances de sport / semaine"),
    "active": (1.725, "Très actif", "6–7 séances / semaine ou métier physique"),
    "very_active": (1.9, "Extrêmement actif", "Métier très physique + entraînement quotidien"),
}

MIN_KCAL = {"female": 1200, "male": 1500}

# Valeurs MET (Compendium of Physical Activities, valeurs moyennes)
ACTIVITY_TYPES = {
    "walk": ("Marche", 3.5),
    "brisk_walk": ("Marche rapide", 4.3),
    "run": ("Course à pied", 9.0),
    "bike": ("Vélo", 7.0),
    "swim": ("Natation", 7.0),
    "strength": ("Musculation", 5.0),
    "hiit": ("HIIT / Cross-training", 8.0),
    "yoga": ("Yoga / Pilates", 3.0),
    "football": ("Sport collectif", 7.0),
    "racket": ("Tennis / Padel", 7.0),
    "hike": ("Randonnée", 6.0),
    "dance": ("Danse", 5.0),
    "housework": ("Ménage / Jardinage", 3.5),
    "other": ("Autre activité", 4.0),
}


def parse_date(value: str | date) -> date:
    if isinstance(value, date):
        return value
    return date.fromisoformat(value)


def age_on(birth_date: str | date, on: date) -> int:
    b = parse_date(birth_date)
    years = on.year - b.year - ((on.month, on.day) < (b.month, b.day))
    return max(years, 0)


def bmr_mifflin(sex: str, weight_kg: float, height_cm: float, age: int) -> float:
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age
    return base + 5 if sex == "male" else base - 161


def bmi(weight_kg: float, height_cm: float) -> float:
    h = height_cm / 100
    return weight_kg / (h * h) if h > 0 else 0.0


def parse_meal_split(raw: str | dict | None) -> dict[str, float]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            raw = None
    split = {m: float((raw or {}).get(m, DEFAULT_MEAL_SPLIT[m]) or 0) for m in MEALS}
    total = sum(split.values())
    if total <= 0:
        split = {m: float(v) for m, v in DEFAULT_MEAL_SPLIT.items()}
        total = 100.0
    return {m: v * 100 / total for m, v in split.items()}


def compute_targets(profile: dict, current_weight: float | None, today: date | None = None) -> dict:
    """Calcule métabolisme, dépense, déficit, objectif calorique et macros."""
    today = today or date.today()
    weight = float(current_weight or profile["start_weight_kg"])
    height = float(profile["height_cm"])
    sex = profile["sex"]
    age = age_on(profile["birth_date"], today)
    goal = float(profile["goal_weight_kg"])
    level = profile.get("activity_level") or "light"
    factor = ACTIVITY_LEVELS.get(level, ACTIVITY_LEVELS["light"])[0]
    warnings: list[str] = []

    bmr = bmr_mifflin(sex, weight, height, age)
    tdee = bmr * factor

    to_lose = max(weight - goal, 0.0)
    weekly = float(profile.get("weekly_loss_kg") or 0)
    if to_lose <= 0.05:
        weekly = 0.0
    requested_deficit = weekly * KCAL_PER_KG / 7

    floor = MIN_KCAL.get(sex, 1200)
    custom = profile.get("custom_kcal")
    if custom:
        target = float(custom)
        if target < floor:
            warnings.append(
                f"Objectif personnalisé sous le minimum recommandé ({floor} kcal) : à faire uniquement avec un suivi médical."
            )
    else:
        target = tdee - requested_deficit
        if target < floor:
            target = float(floor)
            warnings.append(
                f"Déficit limité pour ne pas descendre sous {floor} kcal/jour (minimum recommandé sans suivi médical)."
            )
    if target < bmr and not warnings:
        warnings.append("L'objectif est inférieur à ton métabolisme de base : privilégie un rythme plus doux si tu as faim ou es fatigué·e.")
    if tdee > 0 and (tdee - target) / tdee > 0.25:
        warnings.append("Déficit supérieur à 25 % de ta dépense : rythme agressif, surveille énergie, sommeil et perte musculaire.")

    deficit = tdee - target
    weekly_effective = max(deficit, 0) * 7 / KCAL_PER_KG

    # Macros
    ref_weight = min(weight, 25 * (height / 100) ** 2)
    protein_g = float(profile.get("protein_g_per_kg") or 1.8) * ref_weight
    protein_g = min(protein_g, target * 0.40 / 4)  # max 40 % des calories
    fat_pct = float(profile.get("fat_pct") or 30)
    fat_g = target * fat_pct / 100 / 9
    carbs_g = max((target - protein_g * 4 - fat_g * 9) / 4, 0.0)

    split = parse_meal_split(profile.get("meal_split"))
    meals = {
        m: {
            "label": MEAL_LABELS[m],
            "pct": round(split[m], 1),
            "kcal": round(target * split[m] / 100),
        }
        for m in MEALS
    }

    eta = None
    if weekly_effective > 0 and to_lose > 0:
        weeks = to_lose / weekly_effective
        eta = (today + timedelta(days=math.ceil(weeks * 7))).isoformat()

    return {
        "age": age,
        "weight_kg": round(weight, 1),
        "bmi": round(bmi(weight, height), 1),
        "bmr": round(bmr),
        "activity_factor": factor,
        "tdee": round(tdee),
        "requested_weekly_loss_kg": weekly,
        "deficit": round(deficit),
        "weekly_loss_kg": round(weekly_effective, 2),
        "kcal": round(target),
        "protein_g": round(protein_g),
        "carbs_g": round(carbs_g),
        "fat_g": round(fat_g),
        "meals": meals,
        "to_lose_kg": round(to_lose, 1),
        "goal_date": eta,
        "min_kcal": floor,
        "warnings": warnings,
    }


def activity_kcal(type_key: str, duration_min: float, weight_kg: float) -> float:
    """Calories *nettes* dépensées (MET − 1, le métabolisme de repos étant déjà compté)."""
    met = ACTIVITY_TYPES.get(type_key, ACTIVITY_TYPES["other"])[1]
    return max(met - 1, 0) * weight_kg * duration_min / 60


# ---------------------------------------------------------------------------
# Aliments / recettes


def macros_from_100g(item: dict, grams: float) -> dict:
    f = grams / 100
    return {
        "kcal": round((item.get("kcal_100g") or 0) * f, 1),
        "protein_g": round((item.get("protein_100g") or 0) * f, 1),
        "carbs_g": round((item.get("carbs_100g") or 0) * f, 1),
        "fat_g": round((item.get("fat_100g") or 0) * f, 1),
    }


def clamp_per_100g(item: dict) -> dict:
    """Bornes physiques : kcal ≤ 900/100 g, chaque macro ≤ 100 g/100 g."""
    item["kcal_100g"] = min(max(float(item.get("kcal_100g") or 0), 0), 900)
    for key in ("protein_100g", "carbs_100g", "fat_100g"):
        item[key] = min(max(float(item.get(key) or 0), 0), 100)
    return item


def round_grams(g: float) -> float:
    if g < 20:
        return max(round(g), 1)
    if g < 200:
        return round(g / 5) * 5
    return round(g / 10) * 10


def totals(items: list[dict]) -> dict:
    out = {"kcal": 0.0, "protein_g": 0.0, "carbs_g": 0.0, "fat_g": 0.0, "quantity_g": 0.0}
    for it in items:
        for k in ("kcal", "protein_g", "carbs_g", "fat_g"):
            out[k] += float(it.get(k) or 0)
        out["quantity_g"] += float(it.get("quantity_g") or 0)
    return {k: round(v, 1) for k, v in out.items()}


def finalize_ingredients(ingredients: list[dict], target_kcal: float | None = None) -> dict:
    """Recalcule les macros de chaque ingrédient et ajuste les quantités au budget.

    Les quantités « scalables » sont multipliées par un même facteur pour que le total
    tombe sur l'objectif (si l'écart dépasse 4 %). Les ingrédients non scalables (sel,
    épices…) restent fixes.
    """
    for ing in ingredients:
        clamp_per_100g(ing)
        ing["quantity_g"] = max(float(ing.get("quantity_g") or 0), 0)
        ing["original_quantity_g"] = ing["quantity_g"]
        ing.update(macros_from_100g(ing, ing["quantity_g"]))

    factor = 1.0
    if target_kcal and target_kcal > 0:
        total = sum(i["kcal"] for i in ingredients)
        fixed = sum(i["kcal"] for i in ingredients if not i.get("scalable", True))
        variable = total - fixed
        if total > 0 and variable > 0 and abs(total - target_kcal) / target_kcal > 0.04:
            factor = (target_kcal - fixed) / variable
            factor = min(max(factor, 0.4), 2.5)
            for ing in ingredients:
                if ing.get("scalable", True):
                    ing["quantity_g"] = round_grams(ing["quantity_g"] * factor)
                    ing.update(macros_from_100g(ing, ing["quantity_g"]))

    for ing in ingredients:
        orig = ing.pop("original_quantity_g")
        # le libellé (« 2 œufs ») n'est plus fiable si la quantité a beaucoup bougé
        if orig > 0 and abs(ing["quantity_g"] - orig) / orig > 0.1:
            ing["display_quantity"] = ""
    return {"ingredients": ingredients, "totals": totals(ingredients), "scale_factor": round(factor, 3)}


def trend_series(points: list[tuple[str, float]]) -> list[tuple[str, float]]:
    """Moyenne mobile exponentielle pondérée par le temps (méthode « Hacker's Diet », 10 %/jour)."""
    out: list[tuple[str, float]] = []
    prev_value: float | None = None
    prev_date: date | None = None
    for d_str, w in points:
        d = parse_date(d_str)
        if prev_value is None or prev_date is None:
            prev_value = w
        else:
            days = max((d - prev_date).days, 1)
            alpha = 1 - 0.9 ** days
            prev_value = prev_value + alpha * (w - prev_value)
        prev_date = d
        out.append((d_str, round(prev_value, 2)))
    return out
