"""Suivi du poids : historique, tendance lissée et statistiques."""
from __future__ import annotations

import sqlite3
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import auth
from ..db import get_db
from ..nutrition import bmi, parse_date, trend_series
from ..services import get_profile

router = APIRouter(prefix="/api", tags=["poids"])


class WeightIn(BaseModel):
    date: date
    weight_kg: float = Field(ge=20, le=400)
    note: str = Field("", max_length=200)


def _weekly_rate(trend: list[tuple[str, float]], days: int = 28) -> float | None:
    """Pente (kg/semaine) de la tendance sur les `days` derniers jours (régression linéaire)."""
    if len(trend) < 2:
        return None
    last = parse_date(trend[-1][0])
    pts = [((parse_date(d) - last).days, w) for d, w in trend if (last - parse_date(d)).days <= days]
    if len(pts) < 2 or pts[-1][0] - pts[0][0] < 6:
        return None
    n = len(pts)
    mx = sum(x for x, _ in pts) / n
    my = sum(y for _, y in pts) / n
    den = sum((x - mx) ** 2 for x, _ in pts)
    if den == 0:
        return None
    slope = sum((x - mx) * (y - my) for x, y in pts) / den
    return round(slope * 7, 2)


@router.get("/weights")
def list_weights(user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    rows = [
        dict(r)
        for r in conn.execute(
            "SELECT id, date, weight_kg, note FROM weights WHERE user_id = ? ORDER BY date", (user["id"],)
        )
    ]
    profile = get_profile(conn, user["id"])
    trend = trend_series([(r["date"], r["weight_kg"]) for r in rows])
    stats: dict = {}
    if rows:
        current = rows[-1]["weight_kg"]
        start = profile["start_weight_kg"] if profile else rows[0]["weight_kg"]
        goal = profile["goal_weight_kg"] if profile else None
        rate = _weekly_rate(trend)
        eta = None
        if goal is not None and rate and rate < 0 and trend[-1][1] > goal:
            weeks = (trend[-1][1] - goal) / -rate
            if weeks < 520:
                eta = (parse_date(trend[-1][0]) + timedelta(days=round(weeks * 7))).isoformat()
        stats = {
            "current": current,
            "trend": trend[-1][1],
            "start": start,
            "goal": goal,
            "lost": round(start - current, 1),
            "to_go": round(current - goal, 1) if goal is not None else None,
            "progress_pct": round(min(max((start - current) / (start - goal) * 100, 0), 100), 1)
            if goal is not None and start != goal
            else None,
            "min": min(r["weight_kg"] for r in rows),
            "max": max(r["weight_kg"] for r in rows),
            "bmi": round(bmi(current, profile["height_cm"]), 1) if profile else None,
            "weekly_rate": rate,
            "eta": eta,
        }
    return {
        "entries": rows,
        "trend": [{"date": d, "value": v} for d, v in trend],
        "stats": stats,
        "height_cm": profile["height_cm"] if profile else None,
    }


@router.post("/weights")
def upsert_weight(body: WeightIn, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    conn.execute(
        """INSERT INTO weights (user_id, date, weight_kg, note) VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, date) DO UPDATE SET weight_kg = excluded.weight_kg, note = excluded.note""",
        (user["id"], body.date.isoformat(), round(body.weight_kg, 2), body.note.strip()),
    )
    return {"ok": True}


@router.delete("/weights/{weight_id}")
def delete_weight(weight_id: int, user: dict = Depends(auth.current_user), conn: sqlite3.Connection = Depends(get_db)):
    cur = conn.execute("DELETE FROM weights WHERE id = ? AND user_id = ?", (weight_id, user["id"]))
    if cur.rowcount == 0:
        raise HTTPException(404, "Pesée introuvable.")
    return {"ok": True}
