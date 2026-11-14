from datetime import date

import pytest

from app import nutrition as n


def test_bmr_mifflin_st_jeor():
    assert n.bmr_mifflin("male", 80, 180, 30) == pytest.approx(1780)
    assert n.bmr_mifflin("female", 65, 165, 30) == pytest.approx(1370.25)


def test_age_on_birthday_boundary():
    assert n.age_on("1990-06-15", date(2026, 6, 14)) == 35
    assert n.age_on("1990-06-15", date(2026, 6, 15)) == 36


def base_profile(**kw):
    p = {
        "sex": "male", "birth_date": "1996-01-01", "height_cm": 180, "start_weight_kg": 92,
        "goal_weight_kg": 80, "activity_level": "light", "weekly_loss_kg": 0.5,
        "protein_g_per_kg": 1.8, "fat_pct": 30, "custom_kcal": None, "meal_split": None,
    }
    p.update(kw)
    return p


def test_targets_deficit_and_macros_sum():
    t = n.compute_targets(base_profile(), 92, date(2026, 11, 14))
    assert t["deficit"] == 550
    assert t["kcal"] == t["tdee"] - 550
    kcal_from_macros = t["protein_g"] * 4 + t["carbs_g"] * 4 + t["fat_g"] * 9
    assert kcal_from_macros == pytest.approx(t["kcal"], abs=12)
    # protéines plafonnées au poids d'IMC 25 (81 kg) × 1,8
    assert t["protein_g"] == round(1.8 * 25 * 1.8**2)
    assert sum(m["kcal"] for m in t["meals"].values()) == pytest.approx(t["kcal"], abs=3)
    assert t["goal_date"] is not None


def test_floor_is_enforced_with_warning():
    p = base_profile(sex="female", height_cm=155, start_weight_kg=58, goal_weight_kg=50,
                     activity_level="sedentary", weekly_loss_kg=1.0)
    t = n.compute_targets(p, 58, date(2026, 11, 14))
    assert t["kcal"] == 1200
    assert any("1200" in w for w in t["warnings"])


def test_goal_reached_means_maintenance():
    t = n.compute_targets(base_profile(goal_weight_kg=95), 92, date(2026, 11, 14))
    assert t["deficit"] == 0
    assert t["kcal"] == t["tdee"]
    assert t["goal_date"] is None


def test_custom_kcal_override():
    t = n.compute_targets(base_profile(custom_kcal=1900), 92, date(2026, 11, 14))
    assert t["kcal"] == 1900


def test_meal_split_is_normalized():
    split = n.parse_meal_split({"breakfast": 1, "lunch": 1, "dinner": 1, "snack": 1})
    assert split == {m: 25 for m in n.MEALS}
    assert n.parse_meal_split("not json") == {k: float(v) for k, v in n.DEFAULT_MEAL_SPLIT.items()}


def test_finalize_ingredients_scales_to_target():
    ings = [
        {"name": "Pâtes", "quantity_g": 100, "kcal_100g": 360, "protein_100g": 12, "carbs_100g": 72, "fat_100g": 1.5, "scalable": True},
        {"name": "Sel", "quantity_g": 2, "kcal_100g": 0, "protein_100g": 0, "carbs_100g": 0, "fat_100g": 0, "scalable": False},
    ]
    out = n.finalize_ingredients(ings, 540)
    assert out["totals"]["kcal"] == pytest.approx(540, rel=0.03)
    assert out["ingredients"][1]["quantity_g"] == 2  # non scalable


def test_finalize_ingredients_clamps_absurd_values():
    out = n.finalize_ingredients([{"name": "x", "quantity_g": 10, "kcal_100g": 5000, "protein_100g": 300,
                                   "carbs_100g": -4, "fat_100g": 0, "scalable": True}])
    item = out["ingredients"][0]
    assert item["kcal_100g"] == 900 and item["protein_100g"] == 100 and item["carbs_100g"] == 0


def test_activity_kcal_is_net():
    # course MET 9 → (9-1) × 80 kg × 0,5 h = 320 kcal
    assert n.activity_kcal("run", 30, 80) == pytest.approx(320)


def test_trend_series_smooths():
    trend = n.trend_series([("2026-01-01", 90), ("2026-01-02", 92), ("2026-01-12", 88)])
    assert trend[0][1] == 90
    assert trend[1][1] == pytest.approx(90.2)
    assert 88 < trend[2][1] < 90.2
