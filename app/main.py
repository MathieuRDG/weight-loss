"""Application FastAPI : API + interface web (PWA)."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config, db
from .ai import AIError
from .routers import auth_routes, journal, kitchen, profile, weights

STATIC_DIR = Path(__file__).parent / "static"
log = logging.getLogger("balance")


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init_db()
    log.info("Balance %s — données : %s — IA : %s", config.VERSION, config.DB_PATH.parent,
             config.CLAUDE_MODEL if config.ai_enabled() else "désactivée (ANTHROPIC_API_KEY absente)")
    yield


app = FastAPI(
    title="Balance",
    version=config.VERSION,
    description="Assistant de perte de poids auto-hébergé. Authentification : cookie de session ou `Authorization: Bearer <jeton>`.",
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)

for r in (auth_routes.router, profile.router, journal.router, weights.router, kitchen.router):
    app.include_router(r)


@app.exception_handler(AIError)
async def ai_error_handler(_: Request, exc: AIError):
    return JSONResponse(status_code=exc.status, content={"detail": exc.message})


CSP = (
    "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)


@app.middleware("http")
async def headers_middleware(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
    if path.startswith("/api/docs"):
        return response  # Swagger UI charge ses ressources depuis un CDN
    response.headers.setdefault("Content-Security-Policy", CSP)
    if path.startswith("/static/vendor/") or path.startswith("/static/icons/"):
        response.headers["Cache-Control"] = "public, max-age=604800"
    elif path.startswith("/static/") or path == "/":
        response.headers["Cache-Control"] = "no-cache"
    elif path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/api/health", include_in_schema=False)
def health():
    return {"status": "ok", "version": config.VERSION}


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    return FileResponse(STATIC_DIR / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC_DIR / "index.html")
