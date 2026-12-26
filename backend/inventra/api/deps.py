"""Anmeldung, Transaktionsgrenze, Idempotenz und Berechtigungen für alle REST-Endpunkte."""

import hashlib
import json
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Callable, Coroutine
from datetime import timedelta
from typing import Annotated, Any
from urllib.parse import urlsplit

from fastapi import Depends, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from python_multipart.multipart import parse_options_header
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..context import ALL_SCOPES, Ctx
from ..db import scope_to, session_scope, utcnow
from ..errors import Conflict, Forbidden, Invalid, RateLimited, Unauthorized
from ..models import ApiToken, Household, IdempotencyKey, LoginSession, Membership, User
from ..queue import enqueue
from ..security import token_hash

SAFE = {"GET", "HEAD", "OPTIONS"}
# Antworten mit einmalig sichtbaren Werten (Tokens, Passwort- und Einladungslinks) werden nie gespeichert
SECRET_RESULTS = ("/api/v1/tokens", "/api/v1/members")
_hits: dict[str, deque[float]] = defaultdict(deque)


def cookie_name() -> str:
    return "__Host-inventra" if get_settings().secure_cookies else "inventra_session"


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "-"


def throttle(key: str, limit: int, seconds: int) -> None:
    """Schnelle Begrenzung im Prozess für allgemeine Zugriffe; Anmeldungen nutzen die Begrenzung in der Datenbank."""
    now, hits = time.monotonic(), _hits[key]
    while hits and hits[0] < now - seconds:
        hits.popleft()
    if len(hits) >= limit:
        raise RateLimited("Zu viele Anfragen. Bitte kurz warten.", retry_after=seconds)
    hits.append(now)
    if len(_hits) > 5000:
        for stale in [k for k, v in _hits.items() if not v or v[-1] < now - 3600]:
            del _hits[stale]


class TxRoute(APIRoute):
    """Eine Anfrage ist eine Transaktion. Der Commit erfolgt, bevor die Antwort den Client erreicht."""

    def __init__(self, path: str, endpoint: Callable[..., Any], **kwargs: Any) -> None:
        # Ohne Antwortmodell gibt FastAPI Dezimalwerte als Zahlen statt als Zeichenketten aus
        kwargs["response_model"] = None
        super().__init__(path, endpoint, **kwargs)

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        original = super().get_route_handler()

        async def handler(request: Request) -> Response:
            if request.headers.get("idempotency-key") and request.method not in SAFE:
                # Bei Datei-Uploads liest FastAPI den Datenstrom selbst; vorher gelesen bleibt er für die Prüfsumme erhalten
                await request.body()
            async with session_scope() as db:
                request.state.db, request.state.ctx = db, None
                try:
                    response = await original(request)
                except Replay as replay:
                    return replay.response
                ctx: Ctx | None = request.state.ctx
                key: IdempotencyKey | None = getattr(request.state, "idempotency", None)
                if key is not None:
                    body = bytes(response.body) if hasattr(response, "body") else b""
                    is_json = response.headers.get("content-type", "").startswith("application/json")
                    key.status, key.response = response.status_code, {"body": json.loads(body)} if body and is_json else {}
            for name, kwargs in ctx.after_commit if ctx else []:
                await enqueue(name, queue="print" if name == "print_job" else "default", **kwargs)
            return response

        return handler


class Replay(Exception):
    def __init__(self, response: Response) -> None:
        self.response = response


async def database(request: Request) -> AsyncSession:
    return request.state.db


def check_origin(request: Request) -> None:
    """CSRF-Schutz für Cookie-Anmeldungen: eigene Kopfzeile und gleiche Herkunft."""
    if request.method in SAFE:
        return
    if request.headers.get("x-requested-with") != "inventra":
        raise Forbidden("Die Anfrage wurde aus Sicherheitsgründen abgelehnt.", code="csrf")
    origin = request.headers.get("origin")
    expected = urlsplit(get_settings().public_url)
    if origin and origin != f"{expected.scheme}://{expected.netloc}":
        raise Forbidden("Die Anfrage kommt von einer fremden Seite.", code="csrf")


async def login_session(request: Request, db: AsyncSession) -> LoginSession:
    token = request.cookies.get(cookie_name())
    row = await db.scalar(select(LoginSession).where(LoginSession.token_hash == token_hash(token))) if token else None
    if row is None or row.expires_at < utcnow():
        raise Unauthorized("Bitte melde dich an.")
    if row.last_seen_at < utcnow() - timedelta(minutes=10):
        row.last_seen_at = utcnow()
        row.expires_at = utcnow() + timedelta(days=get_settings().session_days)
    return row


async def current_user(request: Request, db: Annotated[AsyncSession, Depends(database)]) -> tuple[User, LoginSession]:
    """Angemeldeter Benutzer, auch ohne ausgewählten Haushalt. Nur Cookie-Anmeldung."""
    check_origin(request)
    row = await login_session(request, db)
    user = await db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise Unauthorized("Dieses Konto ist gesperrt.")
    return user, row


async def membership(db: AsyncSession, user_id: uuid.UUID, household_id: uuid.UUID | None) -> Membership | None:
    stmt = select(Membership).where(Membership.user_id == user_id)
    stmt = stmt.where(Membership.household_id == household_id) if household_id else stmt.order_by(Membership.created_at)
    return await db.scalar(stmt.limit(1))


async def build_ctx(request: Request, db: AsyncSession) -> Ctx:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        db.info["unscoped"] = True
        token = await db.scalar(select(ApiToken).where(ApiToken.token_hash == token_hash(header[7:].strip())))
        db.info["unscoped"] = False
        if token is None or token.revoked_at or (token.expires_at and token.expires_at < utcnow()):
            raise Unauthorized("Das Zugriffstoken ist ungültig oder abgelaufen.")
        throttle(f"token:{token.id}", 300, 60)
        member = await membership(db, token.user_id, token.household_id)
        if member is None or not member.user.is_active:
            raise Unauthorized("Das Zugriffstoken ist nicht mehr berechtigt.")
        scope_to(db, token.household_id)
        if token.last_used_at is None or token.last_used_at < utcnow() - timedelta(minutes=5):
            token.last_used_at = utcnow()
        return Ctx(db=db, household=member.household, user=member.user, role=member.role, source="api", scopes=frozenset(token.scopes) & frozenset(ALL_SCOPES), client=token.name)
    check_origin(request)
    row = await login_session(request, db)
    throttle(f"session:{row.id}", 900, 60)
    member = await membership(db, row.user_id, row.household_id) or await membership(db, row.user_id, None)
    if member is None:
        raise Forbidden("Du gehörst noch zu keinem Haushalt.", code="no_household")
    if not member.user.is_active:
        raise Unauthorized("Dieses Konto ist gesperrt.")
    if row.household_id != member.household_id:
        row.household_id = member.household_id
    scope_to(db, member.household_id)
    return Ctx(db=db, household=member.household, user=member.user, role=member.role, source="ui", session_id=row.id)


async def _idempotency(request: Request, ctx: Ctx) -> None:
    raw = request.headers.get("idempotency-key")
    if not raw or request.method in SAFE or request.url.path.startswith(SECRET_RESULTS):
        return
    if len(raw) > 120:
        raise Invalid("Der Idempotency-Key ist zu lang.")
    body = await request.body()
    _, options = parse_options_header(request.headers.get("content-type"))
    if boundary := options.get(b"boundary"):
        # Der Browser wählt die Trennmarke bei jedem Versuch neu
        body = body.replace(boundary, b"")
    digest = hashlib.sha256(f"{request.method} {request.url.path}?{request.url.query}\n".encode() + body).hexdigest()
    key = f"{ctx.hid}:{ctx.uid}:{raw}"
    # Eine gleichzeitige zweite Anfrage wartet hier auf den Commit der ersten
    created = await ctx.db.execute(insert(IdempotencyKey).values(key=key, household_id=ctx.hid, request_hash=digest).on_conflict_do_nothing(index_elements=["key"]).returning(IdempotencyKey.key))
    fresh = created.scalar_one_or_none() is not None
    row = await ctx.db.scalar(select(IdempotencyKey).where(IdempotencyKey.key == key))
    assert row is not None
    if fresh:
        request.state.idempotency = row
        return
    if row.request_hash != digest:
        raise Conflict("Dieser Idempotency-Key wurde bereits für eine andere Anfrage verwendet.", code="idempotency_mismatch")
    if row.status is None:
        raise Conflict("Diese Anfrage wird gerade verarbeitet.", code="idempotency_in_progress")
    stored = (row.response or {}).get("body")
    headers = {"Idempotent-Replay": "true"}
    raise Replay(JSONResponse(stored, row.status, headers) if stored is not None else Response(status_code=row.status, headers=headers))


async def personal(request: Request, db: Annotated[AsyncSession, Depends(database)]) -> Ctx:
    """Für Einstellungen der eigenen Person; auch Betrachter dürfen schreiben."""
    ctx = await build_ctx(request, db)
    request.state.ctx = ctx
    await _idempotency(request, ctx)
    return ctx


async def context(request: Request, ctx: Annotated[Ctx, Depends(personal)]) -> Ctx:
    if request.method not in SAFE:
        ctx.require_write()
    return ctx


async def admin(ctx: Annotated[Ctx, Depends(personal)]) -> Ctx:
    ctx.require_admin()
    return ctx


Db = Annotated[AsyncSession, Depends(database)]
C = Annotated[Ctx, Depends(context)]
Personal = Annotated[Ctx, Depends(personal)]
Admin = Annotated[Ctx, Depends(admin)]
CurrentUser = Annotated[tuple[User, LoginSession], Depends(current_user)]


def household_dict(h: Household) -> dict[str, Any]:
    return {"id": h.id, "name": h.name, "locale": h.locale, "timezone": h.timezone, "currency": h.currency, "modules": h.modules,
            "settings": {k: v for k, v in h.settings.items() if k != "nutrition"}}  # Personenprofile nur über /nutrition
