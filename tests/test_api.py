import pytest

from tests.conftest import PROFILE


def test_first_user_is_admin_and_registration_can_close(client, monkeypatch):
    from app import config

    r = client.post("/api/auth/register", json={"username": "admin", "password": "motdepasse1"})
    assert r.json()["user"]["is_admin"] is True
    monkeypatch.setattr(config, "ALLOW_REGISTRATION", False)
    client.post("/api/auth/logout")
    r = client.post("/api/auth/register", json={"username": "bob", "password": "motdepasse1"})
    assert r.status_code == 403
    assert client.get("/api/auth/status").json()["registration_open"] is False


def test_login_logout_and_bad_password(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "motdepasse1"})
    client.post("/api/auth/logout")
    assert client.get("/api/profile").status_code == 401
    assert client.post("/api/auth/login", json={"username": "alice", "password": "nope"}).status_code == 401
    assert client.post("/api/auth/login", json={"username": "ALICE", "password": "motdepasse1"}).status_code == 200
    assert client.get("/api/profile").status_code == 200


def test_profile_creates_initial_weight_and_targets(user):
    data = user.get("/api/profile").json()
    assert data["targets"]["kcal"] > 1500
    weights = user.get("/api/weights").json()
    assert len(weights["entries"]) == 1 and weights["entries"][0]["weight_kg"] == 90


def test_entries_day_summary_and_edit(user):
    day = "2026-11-14"
    r = user.post("/api/entries", json={"date": day, "meal": "breakfast", "name": "Avoine", "quantity_g": 50,
                                        "kcal_100g": 370, "protein_100g": 13, "carbs_100g": 60, "fat_100g": 7})
    entry_id = r.json()["id"]
    user.post("/api/entries", json={"date": day, "meal": "lunch", "name": "Sandwich", "kcal": 450, "quantity_g": 200})
    s = user.get(f"/api/day/{day}").json()
    assert s["eaten"]["kcal"] == pytest.approx(185 + 450)
    assert s["remaining"]["kcal"] == pytest.approx(s["goals"]["kcal"] - 635)
    sandwich = s["meals"]["lunch"]["entries"][0]
    assert sandwich["kcal_100g"] == pytest.approx(225)  # déduit des totaux
    # changer la quantité recalcule depuis les valeurs /100 g
    user.patch(f"/api/entries/{entry_id}", json={"quantity_g": 100, "meal": "snack"})
    s = user.get(f"/api/day/{day}").json()
    assert s["meals"]["snack"]["entries"][0]["kcal"] == pytest.approx(370)
    assert s["meals"]["breakfast"]["entries"] == []


def test_entry_requires_calories(user):
    r = user.post("/api/entries", json={"date": "2026-11-14", "meal": "lunch", "name": "?"})
    assert r.status_code == 422


def test_activity_adds_to_budget(user):
    day = "2026-11-14"
    before = user.get(f"/api/day/{day}").json()["goals"]["kcal"]
    r = user.post("/api/activities", json={"date": day, "type": "run", "duration_min": 30})
    assert r.json()["kcal"] == 360  # (9-1) × 90 × 0,5
    after = user.get(f"/api/day/{day}").json()
    assert after["goals"]["kcal"] == before + 360
    assert after["burned"] == 360


def test_copy_day(user):
    user.post("/api/entries", json={"date": "2026-11-13", "meal": "breakfast", "name": "Café", "kcal": 20})
    r = user.post("/api/day/2026-11-14/copy-from/2026-11-13?meal=breakfast")
    assert r.json()["count"] == 1
    assert user.get("/api/day/2026-11-14").json()["eaten"]["kcal"] == 20


def test_weights_upsert_and_stats(user):
    user.post("/api/weights", json={"date": "2026-10-01", "weight_kg": 92})
    user.post("/api/weights", json={"date": "2026-10-15", "weight_kg": 91})
    user.post("/api/weights", json={"date": "2026-10-15", "weight_kg": 90.5})  # remplace
    data = user.get("/api/weights").json()
    dates = [e["date"] for e in data["entries"]]
    assert dates.count("2026-10-15") == 1
    assert data["stats"]["goal"] == 80


def test_users_are_isolated(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "motdepasse1"})
    client.put("/api/profile", json=PROFILE)
    r = client.post("/api/entries", json={"date": "2026-11-14", "meal": "lunch", "name": "Secret", "kcal": 500})
    alice_entry = r.json()["id"]
    client.post("/api/auth/logout")
    client.post("/api/auth/register", json={"username": "bob", "password": "motdepasse1"})
    client.put("/api/profile", json={**PROFILE, "sex": "female"})
    assert client.get("/api/day/2026-11-14").json()["eaten"]["kcal"] == 0
    assert client.delete(f"/api/entries/{alice_entry}").status_code == 404
    assert client.patch(f"/api/entries/{alice_entry}", json={"kcal": 1}).status_code == 404
    assert client.get("/api/admin/users").status_code == 403


def test_api_token(user):
    token = user.post("/api/auth/api-token").json()["token"]
    user.post("/api/auth/logout")
    user.cookies.clear()
    assert user.get("/api/weights").status_code == 401
    r = user.post("/api/weights", json={"date": "2026-11-14", "weight_kg": 89.2},
                  headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert user.get("/api/weights", headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_admin_manages_users(user):
    r = user.post("/api/admin/users", json={"username": "bob", "password": "motdepasse1"})
    bob = r.json()["id"]
    assert any(u["username"] == "bob" for u in user.get("/api/admin/users").json())
    assert user.post(f"/api/admin/users/{bob}/password", json={"new_password": "autrepass1"}).status_code == 200
    assert user.delete(f"/api/admin/users/{bob}").status_code == 200


def test_pantry_merge_and_replace(user):
    user.post("/api/pantry", json={"items": [{"name": "Œufs", "quantity": "6"}, {"name": "Lait", "location": "frigo"}]})
    r = user.post("/api/pantry", json={"items": [{"name": "œufs", "quantity": "4"}]})
    assert r.json() == {"ok": True, "added": 0, "updated": 1}
    assert len(user.get("/api/pantry").json()) == 2
    user.post("/api/pantry", json={"items": [{"name": "Riz", "location": "placard"}], "replace": True})
    assert [p["name"] for p in user.get("/api/pantry").json()] == ["Riz"]


def test_ai_disabled_returns_503(user):
    r = user.post("/api/ai/meal", json={"text": "une pomme"})
    assert r.status_code == 503


@pytest.fixture
def fake_ai(monkeypatch):
    from app import ai

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    calls = []

    async def fake(system, content, schema, max_tokens=16000):
        calls.append({"system": system, "content": content, "schema": schema})
        if schema is ai.MEAL_SCHEMA:
            return {"dish_name": "Pomme", "confidence": "high", "notes": "", "items": [
                {"name": "Pomme", "quantity_g": 150, "portion_label": "1 pomme", "kcal_100g": 52,
                 "protein_100g": 0.3, "carbs_100g": 14, "fat_100g": 0.2}]}
        ing = {"name": "Pâtes", "quantity_g": 100, "display_quantity": "", "kcal_100g": 360, "protein_100g": 12,
               "carbs_100g": 72, "fat_100g": 1.5, "in_pantry": True, "scalable": True}
        recipe = {"title": "Pâtes", "description": "", "prep_min": 5, "cook_min": 10, "equipment": [], "tags": [],
                  "ingredients": [ing], "steps": ["Cuire"], "tips": ""}
        if schema is ai.RECIPES_SCHEMA:
            return {"recipes": [recipe]}
        if schema is ai.DISH_SCHEMA:
            return {"recipe": recipe, "notes": "ok"}
        raise AssertionError("schéma inattendu")

    monkeypatch.setattr(ai, "_structured_call", fake)
    return calls


def test_ai_meal_computes_totals(user, fake_ai):
    r = user.post("/api/ai/meal", json={"text": "une pomme"})
    assert r.status_code == 200
    assert r.json()["totals"]["kcal"] == pytest.approx(78)


def test_ai_recipes_scaled_to_budget_and_context(user, fake_ai):
    user.post("/api/pantry", json={"items": [{"name": "Pâtes penne"}]})
    user.put("/api/profile", json={**PROFILE, "allergies": "arachides"})
    r = user.post("/api/ai/recipes", json={"date": "2026-11-14", "moment": "dinner", "kcal": 540,
                                           "wants": ["Chocolat"], "constraints": ["Sans four"]})
    assert r.status_code == 200, r.text
    assert r.json()["recipes"][0]["totals"]["kcal"] == pytest.approx(540, rel=0.03)
    prompt = fake_ai[-1]["content"][0]["text"]
    assert "Pâtes penne" in prompt and "arachides" in prompt and "Sans four" in prompt and "Chocolat" in prompt


def test_ai_dish_uses_meal_budget(user, fake_ai):
    r = user.post("/api/ai/dish", json={"date": "2026-11-14", "moment": "lunch", "dish": "Pâtes carbonara"})
    assert r.status_code == 200
    body = r.json()
    lunch_target = user.get("/api/day/2026-11-14").json()["meals"]["lunch"]["target_kcal"]
    assert body["budget"]["kcal"] == lunch_target
    assert body["recipe"]["totals"]["kcal"] == pytest.approx(lunch_target, rel=0.04)


def test_ai_daily_quota(user, fake_ai, monkeypatch):
    from app import config

    monkeypatch.setattr(config, "AI_DAILY_LIMIT", 2)
    assert user.post("/api/ai/meal", json={"text": "a"}).status_code == 200
    assert user.post("/api/ai/meal", json={"text": "b"}).status_code == 200
    assert user.post("/api/ai/meal", json={"text": "c"}).status_code == 429


def test_image_validation():
    from app import ai

    with pytest.raises(ai.AIError):
        ai.image_block("data:text/plain;base64,aGVsbG8=")
    block = ai.image_block("data:image/jpeg;base64,/9j/4AAQ")
    assert block["source"]["media_type"] == "image/jpeg"


def test_static_and_security_headers(client):
    r = client.get("/")
    assert r.status_code == 200 and "Balance" in r.text
    assert "default-src 'self'" in r.headers["content-security-policy"]
    assert client.get("/manifest.webmanifest").status_code == 200


def test_theme_is_saved_per_user(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "motdepasse1"})
    assert client.get("/api/auth/status").json()["user"]["theme"] is None
    r = client.put("/api/auth/theme", json={"accent": "#E64980", "tinted": True, "mode": "dark"})
    assert r.json()["theme"] == {"accent": "#e64980", "tinted": True, "mode": "dark"}
    assert client.get("/api/auth/status").json()["user"]["theme"]["accent"] == "#e64980"
    assert client.put("/api/auth/theme", json={"accent": "rose"}).status_code == 422
    assert client.put("/api/auth/theme", json={"accent": "#e64980", "mode": "neon"}).status_code == 422
    client.post("/api/auth/logout")
    client.post("/api/auth/register", json={"username": "bob", "password": "motdepasse1"})
    assert client.get("/api/auth/status").json()["user"]["theme"] is None


def test_migration_from_v1_keeps_data(tmp_path):
    import sqlite3

    from app import db

    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    conn.executescript("BEGIN;" + db.MIGRATIONS[0] + "PRAGMA user_version = 1; COMMIT;")
    conn.execute("INSERT INTO users (username, password_hash) VALUES ('old', 'x')")
    conn.commit()
    conn.close()
    db.set_path(path)
    db.init_db()
    conn = db.connect()
    assert conn.execute("PRAGMA user_version").fetchone()[0] == len(db.MIGRATIONS)
    assert conn.execute("SELECT username, theme FROM users").fetchone()[:] == ("old", "")
    conn.close()
