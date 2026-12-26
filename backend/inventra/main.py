"""REST-API. Start: uvicorn inventra.main:app"""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, OperationalError
from starlette.exceptions import HTTPException

from . import __version__, logs
from .api import account, ai, auth, inventory, live, nutrition, planning, things
from .config import get_settings
from .db import dispose, session_scope
from .errors import AppError
from .queue import app as queue_app

log = logging.getLogger("inventra.api")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    logs.setup()
    async with queue_app.open_async():
        listener = asyncio.create_task(live.listen())
        yield
        listener.cancel()
    await dispose()


app = FastAPI(
    title="Inventra API", version=__version__, lifespan=lifespan, openapi_url="/api/v1/openapi.json", docs_url=None, redoc_url=None,
    description="Schnittstelle der Inventar- und Haushaltsverwaltung Inventra. Anmeldung mit einem Zugriffstoken: `Authorization: Bearer inv_…`. "
                "Fehler folgen RFC 9457 (application/problem+json). Schreibende Anfragen lassen sich mit `Idempotency-Key` gefahrlos wiederholen.",
)


def problem(status: int, code: str, detail: str, headers: dict[str, str] | None = None, **extra: Any) -> JSONResponse:
    return JSONResponse({"type": f"urn:inventra:error:{code}", "title": code, "code": code, "status": status, "detail": detail, **extra}, status, headers, media_type="application/problem+json")


@app.exception_handler(AppError)
async def app_error(_request: Request, exc: AppError) -> Response:
    headers = {"Retry-After": str(exc.extra["retry_after"])} if "retry_after" in exc.extra else None
    return problem(exc.status, exc.code, exc.message, headers, **{k: v for k, v in exc.extra.items() if v is not None})


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError) -> Response:
    errors = [{"field": ".".join(str(x) for x in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return problem(422, "invalid", "Bitte prüfe die Angaben: " + ", ".join(e["field"] or "Anfrage" for e in errors[:4]), errors=errors)


@app.exception_handler(HTTPException)
async def http_error(_request: Request, exc: HTTPException) -> Response:
    return problem(exc.status_code, "not_found" if exc.status_code == 404 else "http_error", "Diese Adresse gibt es nicht." if exc.status_code == 404 else str(exc.detail))


@app.exception_handler(IntegrityError)
async def integrity_error(_request: Request, exc: IntegrityError) -> Response:
    log.warning("Datenbankregel verletzt: %s", getattr(getattr(exc.orig, "diag", None), "constraint_name", "?"))
    return problem(409, "conflict", "Die Änderung widerspricht vorhandenen Daten. Bitte lade die Ansicht neu.")


@app.exception_handler(OperationalError)
async def database_error(_request: Request, exc: OperationalError) -> Response:
    log.error("Datenbankfehler: %s", type(exc.orig).__name__)
    return problem(503, "unavailable", "Die Datenbank ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.", {"Retry-After": "5"})


@app.exception_handler(Exception)
async def unexpected(_request: Request, exc: Exception) -> Response:
    log.exception("Unerwarteter Fehler", exc_info=exc)
    return problem(500, "internal", "Da ist etwas schiefgelaufen. Der Vorgang wurde nicht gespeichert.")


@app.middleware("http")
async def limits(request: Request, call_next: Any) -> Response:
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > (get_settings().max_upload_mb + 1) * 1024 * 1024:
        return problem(413, "too_large", f"Die Datei ist größer als {get_settings().max_upload_mb} MB.")
    response: Response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-store")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    return response


@app.get("/api/health", include_in_schema=False)
async def health() -> dict[str, str]:
    async with session_scope(unscoped=True) as db:
        await db.execute(text("SELECT 1"))
    return {"status": "ok", "version": __version__}


for module in (auth, inventory, planning, things, account, ai, nutrition, live):
    app.include_router(module.router, prefix="/api/v1")
