"""Configuration lue depuis les variables d'environnement."""
from __future__ import annotations

import os
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on", "oui"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


APP_NAME = "Balance"
VERSION = "1.0.0"

DATA_DIR = Path(os.getenv("BALANCE_DATA_DIR", "./data")).resolve()
DB_PATH = DATA_DIR / "balance.db"

HOST = os.getenv("BALANCE_HOST", "0.0.0.0")
PORT = _int("BALANCE_PORT", 8080)
# IPs autorisées à transmettre X-Forwarded-* (reverse proxy, cloudflared, Tailscale…)
FORWARDED_ALLOW_IPS = os.getenv("BALANCE_FORWARDED_ALLOW_IPS", "*")

# Inscription libre. Le tout premier compte peut toujours être créé (et devient admin).
ALLOW_REGISTRATION = _bool("BALANCE_ALLOW_REGISTRATION", False)
SESSION_DAYS = _int("BALANCE_SESSION_DAYS", 90)
# "auto" : cookie Secure si la requête arrive en HTTPS (direct ou via X-Forwarded-Proto)
COOKIE_SECURE = os.getenv("BALANCE_COOKIE_SECURE", "auto").lower()

# --- IA (Claude) ---
CLAUDE_MODEL = os.getenv("CLAUDE_MODEL", "claude-opus-5-5")
# low | medium | high | xhigh | max — vide pour ne pas envoyer le paramètre
CLAUDE_EFFORT = os.getenv("CLAUDE_EFFORT", "medium").strip()
CLAUDE_TIMEOUT = float(os.getenv("CLAUDE_TIMEOUT", "180"))
# Repli automatique côté serveur si le modèle refuse une requête (auto = seulement
# pour les modèles qui le supportent)
CLAUDE_FALLBACKS = os.getenv("CLAUDE_FALLBACKS", "auto").lower()
# Nombre max d'appels IA par utilisateur et par jour (0 = illimité)
AI_DAILY_LIMIT = _int("BALANCE_AI_DAILY_LIMIT", 60)

# --- Open Food Facts ---
OFF_BASE_URL = os.getenv("OFF_BASE_URL", "https://world.openfoodfacts.org")
OFF_USER_AGENT = os.getenv("OFF_USER_AGENT", f"{APP_NAME}-SelfHosted/{VERSION} (weight-loss assistant)")
PRODUCT_CACHE_DAYS = _int("BALANCE_PRODUCT_CACHE_DAYS", 30)


def ai_enabled() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"))
