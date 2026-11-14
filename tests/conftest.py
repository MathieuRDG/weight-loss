import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture
def client(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app import auth, config, db
    from app.main import app

    db.set_path(tmp_path / "test.db")
    monkeypatch.setattr(config, "ALLOW_REGISTRATION", True)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    auth._FAILS.clear()
    with TestClient(app) as c:
        yield c


PROFILE = {
    "display_name": "Test",
    "sex": "male",
    "birth_date": "1990-01-01",
    "height_cm": 180,
    "start_weight_kg": 90,
    "goal_weight_kg": 80,
    "activity_level": "light",
    "weekly_loss_kg": 0.5,
}


@pytest.fixture
def user(client):
    r = client.post("/api/auth/register", json={"username": "alice", "password": "motdepasse1"})
    assert r.status_code == 200, r.text
    r = client.put("/api/profile", json=PROFILE)
    assert r.status_code == 200, r.text
    return client
