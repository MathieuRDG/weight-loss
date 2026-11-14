"""Intégration Claude (API Anthropic) : vision repas, frigo, étiquettes, recettes.

Toutes les réponses sont contraintes par un schéma JSON (structured outputs). Le modèle
fournit des grammes et des valeurs pour 100 g ; les totaux sont recalculés côté serveur
(arithmétique exacte, ajustement au budget calorique).
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import re
from typing import Any

import anthropic

from . import config

log = logging.getLogger("balance.ai")

_client: anthropic.AsyncAnthropic | None = None

# Modèles qui acceptent le repli serveur `fallbacks: "default"`
_FALLBACK_PREFIXES = ("claude-opus-5", "claude-sonnet-5-5", "claude-fable-5", "claude-mythos-5")

MAX_IMAGE_BYTES = 5 * 1024 * 1024
_DATA_URL_RE = re.compile(r"^data:(image/(?:jpeg|png|webp|gif));base64,(.+)$", re.S)


class AIError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.message = message
        self.status = status


def client() -> anthropic.AsyncAnthropic:
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic(timeout=config.CLAUDE_TIMEOUT, max_retries=2)
    return _client


def image_block(data_url: str) -> dict:
    """Convertit une data-URL (envoyée par le navigateur) en bloc image Claude."""
    m = _DATA_URL_RE.match(data_url.strip())
    if not m:
        raise AIError("Image invalide (JPEG, PNG ou WebP attendu).", 400)
    media_type, data = m.group(1), re.sub(r"\s+", "", m.group(2))
    try:
        raw = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError):
        raise AIError("Image corrompue.", 400)
    if len(raw) > MAX_IMAGE_BYTES:
        raise AIError("Image trop lourde (5 Mo max).", 400)
    return {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": data}}


def _use_fallbacks() -> bool:
    if config.CLAUDE_FALLBACKS in {"0", "false", "no", "off"}:
        return False
    if config.CLAUDE_FALLBACKS in {"1", "true", "yes", "on"}:
        return True
    return config.CLAUDE_MODEL.startswith(_FALLBACK_PREFIXES)


async def _structured_call(system: str, content: list[dict], schema: dict, max_tokens: int = 16000) -> dict:
    if not config.ai_enabled():
        raise AIError("IA non configurée : ajoute ANTHROPIC_API_KEY dans la configuration du serveur.", 503)

    output_config: dict[str, Any] = {"format": {"type": "json_schema", "schema": schema}}
    if config.CLAUDE_EFFORT:
        output_config["effort"] = config.CLAUDE_EFFORT
    params: dict[str, Any] = {
        "model": config.CLAUDE_MODEL,
        "max_tokens": max_tokens,
        "system": system,
        "messages": [{"role": "user", "content": content}],
        "output_config": output_config,
    }
    if _use_fallbacks():
        params["betas"] = ["server-side-fallback-2026-07-01"]
        params["fallbacks"] = "default"

    try:
        response = await client().beta.messages.create(**params)
    except anthropic.AuthenticationError:
        raise AIError("Clé API Anthropic invalide.", 503)
    except anthropic.PermissionDeniedError:
        raise AIError("La clé API n'a pas accès à ce modèle.", 503)
    except anthropic.NotFoundError:
        raise AIError(f"Modèle introuvable : {config.CLAUDE_MODEL}.", 503)
    except anthropic.RateLimitError:
        raise AIError("Limite de requêtes Anthropic atteinte, réessaie dans une minute.", 429)
    except anthropic.BadRequestError as exc:
        log.warning("Requête refusée par l'API : %s", exc)
        raise AIError("Requête refusée par l'API (image illisible ou paramètre invalide).", 400)
    except anthropic.APITimeoutError:
        raise AIError("L'IA a mis trop de temps à répondre, réessaie.", 504)
    except anthropic.APIConnectionError:
        raise AIError("Impossible de joindre l'API Anthropic (réseau).", 502)
    except anthropic.APIStatusError as exc:
        log.warning("Erreur API Anthropic %s : %s", exc.status_code, exc)
        raise AIError("Erreur temporaire de l'API Anthropic, réessaie.", 502)

    if response.stop_reason == "refusal":
        raise AIError("L'IA a refusé de traiter cette demande.", 422)
    if response.stop_reason == "max_tokens":
        raise AIError("Réponse de l'IA tronquée, réessaie avec une demande plus simple.", 502)
    text = next((b.text for b in response.content if b.type == "text"), None)
    if not text:
        raise AIError("Réponse vide de l'IA.", 502)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        log.warning("JSON invalide renvoyé par l'IA : %s", text[:500])
        raise AIError("Réponse illisible de l'IA, réessaie.", 502)


# ---------------------------------------------------------------------------
# Schémas JSON

_PER100 = {
    "kcal_100g": {"type": "number", "description": "kcal pour 100 g"},
    "protein_100g": {"type": "number", "description": "protéines (g) pour 100 g"},
    "carbs_100g": {"type": "number", "description": "glucides (g) pour 100 g"},
    "fat_100g": {"type": "number", "description": "lipides (g) pour 100 g"},
}

MEAL_SCHEMA = {
    "type": "object",
    "properties": {
        "dish_name": {"type": "string"},
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "quantity_g": {"type": "number"},
                    "portion_label": {"type": "string"},
                    **_PER100,
                },
                "required": ["name", "quantity_g", "portion_label", *_PER100.keys()],
                "additionalProperties": False,
            },
        },
        "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
        "notes": {"type": "string"},
    },
    "required": ["dish_name", "items", "confidence", "notes"],
    "additionalProperties": False,
}

LABEL_SCHEMA = {
    "type": "object",
    "properties": {
        "found": {"type": "boolean"},
        "name": {"type": "string"},
        "brand": {"type": "string"},
        "serving_g": {"type": "number", "description": "taille d'une portion en g, 0 si inconnue"},
        **_PER100,
        "notes": {"type": "string"},
    },
    "required": ["found", "name", "brand", "serving_g", *_PER100.keys(), "notes"],
    "additionalProperties": False,
}

PANTRY_CATEGORIES = [
    "Fruits & légumes",
    "Viandes & poissons",
    "Produits laitiers & œufs",
    "Féculents & céréales",
    "Légumineuses",
    "Conserves & bocaux",
    "Épicerie sucrée",
    "Condiments & sauces",
    "Boissons",
    "Surgelés",
    "Autre",
]

PANTRY_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "quantity": {"type": "string"},
                    "location": {"type": "string", "enum": ["frigo", "placard", "congelateur"]},
                    "category": {"type": "string", "enum": PANTRY_CATEGORIES},
                },
                "required": ["name", "quantity", "location", "category"],
                "additionalProperties": False,
            },
        },
        "notes": {"type": "string"},
    },
    "required": ["items", "notes"],
    "additionalProperties": False,
}

_INGREDIENT = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "quantity_g": {"type": "number", "description": "poids en grammes, dans l'état où il est pesé"},
        "display_quantity": {"type": "string", "description": "équivalent lisible, ex « 2 œufs », « 1 c. à soupe »"},
        **_PER100,
        "in_pantry": {"type": "boolean"},
        "scalable": {"type": "boolean", "description": "false pour sel, épices, levure, eau…"},
    },
    "required": ["name", "quantity_g", "display_quantity", *_PER100.keys(), "in_pantry", "scalable"],
    "additionalProperties": False,
}

_RECIPE = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "description": {"type": "string"},
        "prep_min": {"type": "integer"},
        "cook_min": {"type": "integer"},
        "equipment": {"type": "array", "items": {"type": "string"}},
        "tags": {"type": "array", "items": {"type": "string"}},
        "ingredients": {"type": "array", "items": _INGREDIENT},
        "steps": {"type": "array", "items": {"type": "string"}},
        "tips": {"type": "string"},
    },
    "required": ["title", "description", "prep_min", "cook_min", "equipment", "tags", "ingredients", "steps", "tips"],
    "additionalProperties": False,
}

RECIPES_SCHEMA = {
    "type": "object",
    "properties": {"recipes": {"type": "array", "items": _RECIPE}},
    "required": ["recipes"],
    "additionalProperties": False,
}

DISH_SCHEMA = {
    "type": "object",
    "properties": {"recipe": _RECIPE, "notes": {"type": "string"}},
    "required": ["recipe", "notes"],
    "additionalProperties": False,
}

# ---------------------------------------------------------------------------
# Prompts

NUTRITION_SYSTEM = """Tu es un diététicien expert de l'estimation visuelle des portions et des valeurs nutritionnelles (tables CIQUAL / USDA). Tu réponds en français.

Règles :
- Décompose le repas en aliments distincts. Inclus les matières grasses de cuisson, sauces, fromages, boissons caloriques s'ils sont visibles ou très probables (les calories cachées font échouer les régimes).
- quantity_g : poids estimé de ce qui est réellement consommé, tel que servi (cuit si c'est cuit).
- Valeurs nutritionnelles pour 100 g de l'aliment dans l'état servi (riz cuit, pas riz cru).
- portion_label : description lisible (« 1 assiette creuse », « 2 tranches », « 1 c. à soupe »).
- Sur une photo, sers-toi des repères d'échelle (assiette ≈ 26 cm, couverts, main, emballages).
- Si l'utilisateur donne des précisions écrites, elles priment sur ton estimation visuelle.
- confidence : "high" si portions et aliments sont évidents, "low" si l'image est ambiguë.
- notes : une ou deux phrases sur les hypothèses importantes. Pas de leçon de morale.
- Si aucun aliment n'est identifiable, renvoie items vide et explique dans notes."""

LABEL_SYSTEM = """Tu lis des étiquettes alimentaires (tableau de valeurs nutritionnelles, emballage). Tu réponds en français.
- Extrais les valeurs POUR 100 g (ou 100 ml). Si seules les valeurs par portion sont lisibles, convertis-les avec la taille de portion.
- Énergie en kcal (si seuls les kJ sont lisibles, divise par 4,184).
- name : nom commercial du produit ; brand : la marque si visible, sinon chaîne vide.
- found=false si aucune valeur nutritionnelle n'est lisible (mets alors 0 partout)."""

PANTRY_SYSTEM = """Tu inventories des aliments à partir de photos de réfrigérateur, placards ou congélateur. Tu réponds en français.
- Liste chaque aliment identifiable une seule fois (fusionne les doublons entre les photos).
- name : nom générique court (« Yaourt nature », « Pâtes penne », « Œufs », « Lait demi-écrémé »). La marque seulement si utile.
- quantity : estimation lisible (« 6 », « ~500 g », « 1 bouteille 1 L », « entamé »). Ajoute « ? » si incertain.
- location : où se trouve l'aliment sur la photo.
- N'invente rien qui ne soit pas visible. Ignore ce qui n'est pas comestible.
- notes : une phrase si des zones sont illisibles, sinon chaîne vide."""

RECIPE_RULES = """Règles pour les recettes :
- Quantités pour UNE portion (celle de l'utilisateur), en grammes, dans l'état où l'ingrédient est pesé (cru pour les pâtes, le riz, la viande…). Valeurs nutritionnelles pour 100 g dans ce même état.
- Le total de la portion doit viser le budget calorique indiqué (±5 %), avec une bonne dose de protéines et de légumes pour la satiété.
- Respecte STRICTEMENT les allergies, le régime et les refus, ainsi que les contraintes de matériel (ex. « sans four » ⇒ aucune étape au four).
- Compte l'huile, le beurre, les sauces et le fromage dans les ingrédients.
- scalable=false pour sel, poivre, épices, herbes sèches, levure, bouillon cube, eau.
- display_quantity : équivalent pratique (« 2 œufs », « 1 c. à soupe », « 1 poignée »).
- Étapes courtes et concrètes, sans numérotation (elle est ajoutée par l'application).
- Des recettes réalistes, savoureuses, faisables en semaine. Pas de leçon de morale."""

RECIPE_SYSTEM = f"""Tu es un chef cuisinier et diététicien. Tu proposes des recettes à partir de ce que l'utilisateur a chez lui, adaptées à son budget calorique. Tu réponds en français.

{RECIPE_RULES}
- in_pantry=true uniquement si l'ingrédient (ou un équivalent évident) figure dans l'inventaire. Sel, poivre, eau et épices courantes sont considérés comme disponibles (in_pantry=true).
- Propose des recettes nettement différentes les unes des autres (techniques, saveurs, ingrédients principaux)."""

DISH_SYSTEM = f"""Tu es un chef cuisinier et diététicien. L'utilisateur sait ce qu'il veut manger : tu donnes la recette de CE plat (ne change pas de plat) avec les quantités exactes pour que sa portion rentre dans le budget calorique. Tu réponds en français.

{RECIPE_RULES}
- in_pantry : true si l'ingrédient figure dans l'inventaire fourni, sinon false.
- notes : explique brièvement comment tu as fait rentrer le plat dans le budget (ingrédients réduits, substitutions)."""


# ---------------------------------------------------------------------------
# Fonctions publiques


async def analyze_meal(image: str | None, text: str | None) -> dict:
    content: list[dict] = []
    if image:
        content.append(image_block(image))
    prompt = "Analyse ce repas et estime les quantités et valeurs nutritionnelles."
    if text:
        prompt += f"\n\nDescription / précisions de l'utilisateur :\n{text.strip()[:2000]}"
    content.append({"type": "text", "text": prompt})
    return await _structured_call(NUTRITION_SYSTEM, content, MEAL_SCHEMA)


async def read_label(image: str) -> dict:
    content = [image_block(image), {"type": "text", "text": "Lis cette étiquette nutritionnelle."}]
    return await _structured_call(LABEL_SYSTEM, content, LABEL_SCHEMA, max_tokens=8000)


async def scan_pantry(images: list[str]) -> dict:
    content: list[dict] = [image_block(img) for img in images]
    content.append({"type": "text", "text": f"Inventorie les aliments visibles sur ces {len(images)} photo(s)."})
    return await _structured_call(PANTRY_SYSTEM, content, PANTRY_SCHEMA)


def _context_text(ctx: dict) -> str:
    return json.dumps(ctx, ensure_ascii=False, indent=1)


async def suggest_recipes(ctx: dict) -> dict:
    text = (
        "Propose exactement {n} recettes pour ce moment de la journée, en respectant le contexte ci-dessous.\n\n"
        "Contexte (JSON) :\n{ctx}"
    ).format(n=ctx.get("count", 3), ctx=_context_text(ctx))
    return await _structured_call(RECIPE_SYSTEM, [{"type": "text", "text": text}], RECIPES_SCHEMA)


async def portion_dish(ctx: dict) -> dict:
    text = "Donne la recette et les quantités pour ce plat, selon le contexte ci-dessous.\n\nContexte (JSON) :\n" + _context_text(ctx)
    return await _structured_call(DISH_SYSTEM, [{"type": "text", "text": text}], DISH_SCHEMA)
