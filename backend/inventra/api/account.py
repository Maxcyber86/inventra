"""Haushalt, Mitglieder, Zugriffstokens, Benachrichtigungen, Automatisierungen, Freigaben, Import und Export."""

import logging
import uuid
from datetime import timedelta
from typing import Annotated, Any, Literal
from zoneinfo import available_timezones

from fastapi import APIRouter, File, Query, Request, Response, UploadFile
from pydantic import AnyHttpUrl, BaseModel, EmailStr, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from .. import tools
from ..config import get_settings
from ..context import ALL_SCOPES, SCOPES_READ
from ..db import utcnow, uuid7
from ..errors import Conflict, Forbidden, Invalid, NotFound
from ..models import (
    ApiToken,
    AuditEvent,
    Automation,
    Invitation,
    Notification,
    OAuthClient,
    OAuthGrant,
    PendingAction,
    PushSubscription,
    User,
)
from ..security import get_secret, new_token, pop_state, rate_limit, set_secret, token_hash
from ..services import automations, housekeeping, notifications, transfer
from ..services import household as households
from .deps import Admin, C, Personal, TxRoute, household_dict, throttle
from .inventory import Limit, Offset

log = logging.getLogger("inventra.client")
router = APIRouter(route_class=TxRoute)


# --- Haushalt --------------------------------------------------------------------------------------


class RetentionIn(BaseModel):
    receipt_days: int = Field(365, ge=7, le=3650)
    capture_days: int = Field(7, ge=1, le=365)
    conversation_days: int = Field(180, ge=1, le=3650)


class AiModelsIn(BaseModel):
    fast: str = Field("", max_length=60, pattern=r"^(claude-[a-z0-9.-]+)?$")
    vision: str = Field("", max_length=60, pattern=r"^(claude-[a-z0-9.-]+)?$")
    chat: str = Field("", max_length=60, pattern=r"^(claude-[a-z0-9.-]+)?$")
    expert: str = Field("", max_length=60, pattern=r"^(claude-[a-z0-9.-]+)?$")


class SettingsIn(BaseModel):
    warn_best_before: int | None = Field(None, ge=0, le=365)
    warn_use_by: int | None = Field(None, ge=0, le=60)
    dashboard_days: int | None = Field(None, ge=1, le=90)
    food_preferences: str | None = Field(None, max_length=1500)
    ai_enabled: bool | None = None
    ai_budget_usd: float | None = Field(None, ge=0, le=1000)
    ai_models: AiModelsIn | None = None
    mcp_direct_writes: bool | None = None
    webhook_private: bool | None = None
    retention: RetentionIn | None = None
    default_printer_auto: bool | None = Field(None, description="Etiketten nach dem Wareneingang automatisch drucken")


class HouseholdPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    timezone: str | None = Field(None, max_length=64)
    currency: str | None = Field(None, pattern="^[A-Z]{3}$")
    locale: str | None = Field(None, pattern="^[a-z]{2}-[A-Z]{2}$")
    modules: dict[str, bool] | None = None
    settings: SettingsIn | None = None
    anthropic_api_key: str | None = Field(None, max_length=300, description="Wird verschlüsselt gespeichert und nie wieder ausgegeben; leer entfernt ihn")


@router.get("/household", tags=["Haushalt"], summary="Haushalt und Einstellungen")
async def get_household(ctx: C) -> dict[str, Any]:
    from ..ai import client

    own_key = await get_secret(ctx.db, "anthropic_api_key")
    return household_dict(ctx.household) | {
        "ai": {"configured": bool(await client.api_key(ctx)), "key_source": "household" if own_key else "server" if get_settings().anthropic_api_key else None, "budget_usd": client.budget_limit(ctx), "spent_usd": await client.spent(ctx),
               "models": {t: client.model_for(ctx, t) for t in ("fast", "vision", "chat", "expert")}},
        "mcp_url": f"{get_settings().mcp_public_url}/mcp", "api_url": f"{get_settings().public_url}/api/v1", "email_enabled": bool(get_settings().smtp_host),
        "retention": housekeeping.retention(ctx)}


@router.patch("/household", tags=["Haushalt"], summary="Haushalt ändern")
async def update_household(ctx: Admin, data: HouseholdPatch) -> dict[str, Any]:
    h = ctx.household
    if data.timezone and data.timezone not in available_timezones():
        raise Invalid("Diese Zeitzone gibt es nicht.", field="timezone")
    for key in ("name", "timezone", "currency", "locale"):
        if getattr(data, key):
            setattr(h, key, getattr(data, key))
    if data.modules is not None:
        unknown = set(data.modules) - set(households.MODULES)
        if unknown:
            raise Invalid("Unbekanntes Modul.")
        h.modules = h.modules | data.modules
    if data.settings is not None:
        h.settings = h.settings | data.settings.model_dump(exclude_unset=True, exclude_none=True)
    if data.anthropic_api_key is not None:
        key = data.anthropic_api_key.strip()
        if key and not key.startswith("sk-ant-"):
            raise Invalid("Das ist kein gültiger Anthropic-Schlüssel. Er beginnt mit sk-ant-.", field="anthropic_api_key")
        await set_secret(ctx.db, ctx.hid, "anthropic_api_key", key or None)
        ctx.audit("household.ai_key", "household", ctx.hid, change="set" if key else "removed")
    ctx.audit("household.update", "household", ctx.hid, fields=sorted(data.model_dump(exclude_unset=True, exclude={"anthropic_api_key"})))
    await ctx.db.flush()
    await ctx.changed("settings", "dashboard")
    return await get_household(ctx)


# --- Mitglieder ------------------------------------------------------------------------------------


@router.get("/members", tags=["Haushalt"], summary="Mitglieder und offene Einladungen")
async def members(ctx: C) -> dict[str, Any]:
    rows = await households.members(ctx)
    invites: Any = await ctx.db.scalars(select(Invitation).where(Invitation.accepted_at.is_(None), Invitation.expires_at > utcnow()).order_by(Invitation.created_at)) if ctx.role == "admin" else []
    extra = await households.account_details(ctx) if ctx.role == "admin" else {}
    return {"members": [{"user_id": m.user_id, "name": m.user.name, "email": m.user.email, "role": m.role, "you": m.user_id == ctx.uid, "since": m.created_at, "active": m.user.is_active,
                         **({"has_password": m.user.password_hash is not None, "sso": m.user.oidc_subject is not None} | extra[m.user_id] if extra else {})} for m in rows],
            "invitations": [{"id": i.id, "email": i.email, "role": i.role, "expires_at": i.expires_at} for i in invites]}


class InviteIn(BaseModel):
    role: Literal["admin", "member", "viewer"] = "member"
    email: EmailStr | None = None


@router.post("/members/invitations", status_code=201, tags=["Haushalt"], summary="Einladungslink erzeugen")
async def invite(ctx: Admin, data: InviteIn) -> dict[str, Any]:
    row, token = await households.invite(ctx, data.role, data.email)
    return {"id": row.id, "url": f"{get_settings().public_url}/einladung/{token}", "expires_at": row.expires_at}


@router.delete("/members/invitations/{invitation_id}", status_code=204, tags=["Haushalt"], summary="Einladung zurückziehen")
async def revoke_invitation(ctx: Admin, invitation_id: uuid.UUID) -> None:
    await ctx.db.execute(delete(Invitation).where(Invitation.id == invitation_id))


class MemberIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    role: Literal["admin", "member", "viewer"] = "member"


def _password_url(token: str) -> str:
    return f"{get_settings().public_url}/passwort/{token}"


@router.post("/members", status_code=201, tags=["Haushalt"], summary="Nutzer anlegen; das Passwort setzt die Person über einen Einmallink")
async def create_member(ctx: Admin, data: MemberIn) -> dict[str, Any]:
    _interactive(ctx)
    user, token = await households.create_member(ctx, data.name, data.email, data.role)
    return {"user_id": user.id, "url": _password_url(token), "expires_at": utcnow() + timedelta(hours=72)}


@router.post("/members/{user_id}/password-link", status_code=201, tags=["Haushalt"], summary="Einmallink zum Setzen eines neuen Passworts")
async def password_link(ctx: Admin, user_id: uuid.UUID) -> dict[str, Any]:
    _interactive(ctx)
    return {"url": _password_url(await households.reset_password(ctx, user_id)), "expires_at": utcnow() + timedelta(hours=72)}


@router.post("/members/{user_id}/sign-out", status_code=204, tags=["Haushalt"], summary="Person auf allen Geräten abmelden")
async def sign_out_member(ctx: Admin, user_id: uuid.UUID) -> None:
    _interactive(ctx)
    await households.sign_out_member(ctx, user_id)


class ActiveIn(BaseModel):
    active: bool


@router.put("/members/{user_id}/active", status_code=204, tags=["Haushalt"], summary="Konto sperren oder entsperren")
async def set_member_active(ctx: Admin, user_id: uuid.UUID, data: ActiveIn) -> None:
    _interactive(ctx)
    await households.set_active(ctx, user_id, data.active)


class RoleIn(BaseModel):
    role: Literal["admin", "member", "viewer"]


@router.patch("/members/{user_id}", tags=["Haushalt"], summary="Rolle ändern")
async def change_role(ctx: Admin, user_id: uuid.UUID, data: RoleIn) -> dict[str, Any]:
    await households.set_role(ctx, user_id, data.role)
    return {"user_id": user_id, "role": data.role}


@router.delete("/members/{user_id}", status_code=204, tags=["Haushalt"], summary="Mitglied entfernen oder Haushalt verlassen")
async def remove_member(ctx: Personal, user_id: uuid.UUID) -> None:
    await households.set_role(ctx, user_id, None)


# --- Zugriffstokens und verbundene Anwendungen --------------------------------------------------------


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    write: bool = False
    days: int | None = Field(None, ge=1, le=3650)


def _interactive(ctx: Any) -> None:
    if ctx.source != "ui":
        raise Forbidden("Das ist nur in der Inventra-Oberfläche möglich.")


@router.get("/tokens", tags=["Zugriff"], summary="Eigene Zugriffstokens und verbundene Anwendungen")
async def list_tokens(ctx: Personal) -> dict[str, Any]:
    tokens = await ctx.db.scalars(select(ApiToken).where(ApiToken.user_id == ctx.uid, ApiToken.revoked_at.is_(None)).order_by(ApiToken.created_at))
    grants = await ctx.db.scalars(select(OAuthGrant).where(OAuthGrant.user_id == ctx.uid, OAuthGrant.revoked_at.is_(None), OAuthGrant.refresh_hash.is_not(None)).order_by(OAuthGrant.created_at))
    return {"tokens": [{"id": t.id, "name": t.name, "prefix": t.prefix, "scopes": t.scopes, "created_at": t.created_at, "expires_at": t.expires_at, "last_used_at": t.last_used_at} for t in tokens],
            "connections": [{"id": g.id, "name": g.client_name, "scopes": g.scopes, "created_at": g.created_at, "last_used_at": g.last_used_at} for g in grants]}


@router.post("/tokens", status_code=201, tags=["Zugriff"], summary="Zugriffstoken erzeugen; der Wert wird nur einmal angezeigt")
async def create_token(ctx: Personal, data: TokenIn) -> dict[str, Any]:
    _interactive(ctx)
    if data.write:
        ctx.require_write()
    token = new_token("inv_")
    row = ApiToken(household_id=ctx.hid, user_id=ctx.uid, name=data.name, prefix=token[:10], token_hash=token_hash(token), scopes=ALL_SCOPES if data.write else [SCOPES_READ],
                   expires_at=utcnow() + timedelta(days=data.days) if data.days else None)
    ctx.db.add(row)
    await ctx.db.flush()
    ctx.audit("token.create", "token", row.id, name=data.name, scopes=row.scopes)
    return {"id": row.id, "token": token, "scopes": row.scopes}


@router.delete("/tokens/{token_id}", status_code=204, tags=["Zugriff"], summary="Token oder Verbindung widerrufen")
async def revoke_token(ctx: Personal, token_id: uuid.UUID) -> None:
    _interactive(ctx)
    for model in (ApiToken, OAuthGrant):
        await ctx.db.execute(update(model).where(model.id == token_id, model.user_id == ctx.uid).values(revoked_at=utcnow()))
    ctx.audit("token.revoke", "token", token_id)


# --- OAuth-Freigabe für MCP-Clients ------------------------------------------------------------------


async def _oauth_request(ctx: Any, request_id: str) -> tuple[dict[str, Any], OAuthClient]:
    from ..security import get_state

    state = await get_state(ctx.db, f"oauth:{request_id}")
    client = await ctx.db.get(OAuthClient, state["client_id"]) if state else None
    if not state or client is None:
        raise NotFound("Diese Verbindungsanfrage ist abgelaufen. Bitte starte sie in der Anwendung erneut.")
    return state, client


@router.get("/oauth/requests/{request_id}", tags=["Zugriff"], summary="Verbindungsanfrage einer Anwendung", include_in_schema=False)
async def oauth_request(ctx: Personal, request_id: str) -> dict[str, Any]:
    from urllib.parse import urlsplit

    _interactive(ctx)
    state, client = await _oauth_request(ctx, request_id)
    return {"client_name": client.data.get("client_name") or "Unbekannte Anwendung", "redirect_host": urlsplit(state["redirect_uri"]).hostname, "scopes": state["scopes"], "household": ctx.household.name,
            "direct_writes": bool(ctx.household.settings.get("mcp_direct_writes")), "can_write": ctx.can_write}


class ConsentIn(BaseModel):
    approve: bool
    write: bool = False


@router.post("/oauth/requests/{request_id}", tags=["Zugriff"], summary="Verbindungsanfrage entscheiden", include_in_schema=False)
async def oauth_decide(ctx: Personal, request_id: str, data: ConsentIn) -> dict[str, str]:
    from mcp.server.auth.provider import construct_redirect_uri

    _interactive(ctx)
    state, client = await _oauth_request(ctx, request_id)
    if await pop_state(f"oauth:{request_id}") is None:
        raise Conflict("Über diese Anfrage wurde bereits entschieden.")
    if not data.approve:
        return {"redirect": construct_redirect_uri(state["redirect_uri"], error="access_denied", state=state["state"])}
    scopes = [s for s in state["scopes"] if s == SCOPES_READ or (data.write and ctx.can_write)]
    code = new_token()
    name = str(client.data.get("client_name") or "Unbekannte Anwendung")[:200]
    row = OAuthGrant(household_id=ctx.hid, user_id=ctx.uid, client_id=client.client_id, client_name=name, scopes=scopes or [SCOPES_READ], resource=state.get("resource"), code_hash=token_hash(code),
                     code_data={k: state[k] for k in ("redirect_uri", "redirect_uri_provided_explicitly", "code_challenge")}, code_expires_at=utcnow() + timedelta(minutes=5))
    ctx.db.add(row)
    await ctx.db.flush()
    ctx.audit("oauth.grant", "grant", row.id, client=name, scopes=row.scopes)
    return {"redirect": construct_redirect_uri(state["redirect_uri"], code=code, state=state["state"])}


# --- Freigaben -------------------------------------------------------------------------------------


@router.get("/approvals", tags=["Freigaben"], summary="Vorgeschlagene Aktionen von KI und MCP")
async def approvals(ctx: Personal, status: Literal["pending", "all"] = "pending") -> list[dict[str, Any]]:
    stmt = select(PendingAction).where(PendingAction.user_id == ctx.uid).order_by(PendingAction.created_at.desc()).limit(100)
    if status == "pending":
        stmt = stmt.where(PendingAction.status == "pending", PendingAction.expires_at > utcnow())
    return [tools.action_dict(a) for a in await ctx.db.scalars(stmt)]


class DecisionIn(BaseModel):
    approve: bool


@router.post("/approvals/{action_id}", tags=["Freigaben"], summary="Aktion bestätigen oder ablehnen")
async def decide(ctx: C, action_id: uuid.UUID, data: DecisionIn) -> dict[str, Any]:
    return tools.action_dict(await tools.decide(ctx, action_id, data.approve))


# --- Benachrichtigungen ----------------------------------------------------------------------------


@router.get("/notifications", tags=["Benachrichtigungen"], summary="Eigene Benachrichtigungen")
async def list_notifications(ctx: Personal, limit: Limit = 50, offset: Offset = 0) -> dict[str, Any]:
    rows = await ctx.db.scalars(select(Notification).where(Notification.user_id == ctx.uid, Notification.kind != notifications.DELETED).order_by(Notification.created_at.desc()).limit(limit).offset(offset))
    unread = await ctx.db.scalar(select(func.count(Notification.id)).where(Notification.user_id == ctx.uid, Notification.read_at.is_(None))) or 0
    waiting = await ctx.db.scalar(select(func.count(PendingAction.id)).where(PendingAction.user_id == ctx.uid, PendingAction.status == "pending", PendingAction.expires_at > utcnow(), PendingAction.source == "mcp")) or 0
    return {"unread": unread, "approvals": waiting, "items": [{"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "created_at": n.created_at, "read": n.read_at is not None} for n in rows]}


class ReadIn(BaseModel):
    ids: list[uuid.UUID] | None = Field(None, max_length=500, description="leer = alle")


@router.post("/notifications/read", status_code=204, tags=["Benachrichtigungen"], summary="Als gelesen markieren")
async def mark_read(ctx: Personal, data: ReadIn) -> None:
    stmt = update(Notification).where(Notification.user_id == ctx.uid, Notification.read_at.is_(None)).values(read_at=utcnow())
    await ctx.db.execute(stmt.where(Notification.id.in_(data.ids)) if data.ids is not None else stmt)
    await ctx.changed("notifications")


@router.post("/notifications/delete", tags=["Benachrichtigungen"], summary="Mitteilungen löschen")
async def delete_notifications(ctx: Personal, data: ReadIn) -> dict[str, int]:
    return {"deleted": await notifications.remove(ctx, data.ids)}


@router.get("/push/key", tags=["Benachrichtigungen"], summary="Öffentlicher Schlüssel für Web-Push")
async def push_key(ctx: Personal) -> dict[str, str]:
    return {"key": await notifications.vapid_public(ctx.db)}


class PushIn(BaseModel):
    endpoint: AnyHttpUrl
    keys: dict[Literal["p256dh", "auth"], Annotated[str, Field(max_length=200)]]


@router.post("/push/subscriptions", status_code=201, tags=["Benachrichtigungen"], summary="Dieses Gerät für Push anmelden")
async def subscribe(ctx: Personal, data: PushIn) -> dict[str, str]:
    endpoint = str(data.endpoint)
    if not notifications.push_endpoint_ok(endpoint):
        raise Invalid("Dieser Push-Dienst wird nicht unterstützt.")
    await ctx.db.execute(insert(PushSubscription).values(id=uuid7(), user_id=ctx.uid, endpoint=endpoint, keys=data.keys)
                         .on_conflict_do_update(index_elements=["endpoint"], set_={"user_id": ctx.uid, "keys": data.keys}))
    return {"status": "ok"}


class UnsubscribeIn(BaseModel):
    endpoint: str = Field(max_length=2000)


@router.post("/push/unsubscribe", status_code=204, tags=["Benachrichtigungen"], summary="Gerät abmelden")
async def unsubscribe(ctx: Personal, data: UnsubscribeIn) -> None:
    await ctx.db.execute(delete(PushSubscription).where(PushSubscription.endpoint == data.endpoint, PushSubscription.user_id == ctx.uid))


class PushTestIn(BaseModel):
    endpoint: str | None = Field(None, max_length=2000, description="Nur dieses Gerät, leer = alle eigenen Geräte")


@router.post("/push/test", tags=["Benachrichtigungen"], summary="Testnachricht senden")
async def push_test(ctx: Personal, data: PushTestIn) -> dict[str, Any]:
    await rate_limit(f"pushtest:{ctx.uid}", 10, 300)
    return await notifications.push_test(ctx, data.endpoint)


# --- Automatisierungen -----------------------------------------------------------------------------


class AutomationIn(BaseModel):
    name: str | None = Field(None, max_length=120)
    trigger: str | None = Field(None, max_length=30)
    conditions: dict[str, Any] | None = None
    action: str | None = Field(None, max_length=30)
    config: dict[str, Any] | None = None
    active: bool | None = None


def automation_dict(a: Automation) -> dict[str, Any]:
    return {"id": a.id, "name": a.name, "trigger": a.trigger, "conditions": a.conditions, "action": a.action, "config": a.config, "active": a.active, "last_run_at": a.last_run_at}


@router.get("/automations", tags=["Automatisierungen"], summary="Automatisierungen")
async def list_automations(ctx: C) -> dict[str, Any]:
    return {"automations": [automation_dict(a) for a in await ctx.db.scalars(select(Automation).order_by(func.lower(Automation.name)))], "triggers": automations.TRIGGERS, "actions": automations.ACTIONS}


@router.post("/automations", status_code=201, tags=["Automatisierungen"], summary="Automatisierung anlegen")
async def create_automation(ctx: C, data: AutomationIn) -> dict[str, Any]:
    row, secret = await automations.save(ctx, data.model_dump())
    return automation_dict(row) | {"webhook_secret": secret}


@router.patch("/automations/{automation_id}", tags=["Automatisierungen"], summary="Automatisierung ändern")
async def update_automation(ctx: C, automation_id: uuid.UUID, data: AutomationIn) -> dict[str, Any]:
    row, secret = await automations.save(ctx, data.model_dump(), automation_id)
    return automation_dict(row) | {"webhook_secret": secret}


@router.delete("/automations/{automation_id}", status_code=204, tags=["Automatisierungen"], summary="Automatisierung löschen")
async def delete_automation(ctx: Admin, automation_id: uuid.UUID) -> None:
    await automations.remove(ctx, automation_id)


@router.get("/automations/{automation_id}/runs", tags=["Automatisierungen"], summary="Letzte Ausführungen")
async def automation_runs(ctx: C, automation_id: uuid.UUID) -> list[dict[str, Any]]:
    return [{"id": r.id, "status": r.status, "detail": r.detail, "created_at": r.created_at} for r in await automations.history(ctx, automation_id)]


# --- Import, Export, Protokoll ----------------------------------------------------------------------

ImportKind = Literal["products", "stock", "items", "recipes"]


async def _import_file(file: UploadFile) -> bytes:
    data = await file.read(10_000_001)
    if len(data) > 10_000_000:
        raise Invalid("Die Datei ist größer als 10 MB.")
    return data


@router.post("/import/{kind}/preview", tags=["Import und Export"], summary="Import prüfen, ohne etwas zu speichern")
async def import_preview(ctx: C, kind: ImportKind, file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    return await transfer.preview(ctx, kind, await _import_file(file))


@router.post("/import/{kind}", status_code=201, tags=["Import und Export"], summary="Geprüften Import übernehmen")
async def import_commit(ctx: C, kind: ImportKind, file: Annotated[UploadFile, File()], skip_errors: bool = False) -> dict[str, Any]:
    return await transfer.commit(ctx, kind, await _import_file(file), skip_errors=skip_errors)


@router.get("/export/full", tags=["Import und Export"], summary="Vollständiger Export als ZIP", response_class=Response)
async def export_full(ctx: Admin) -> Response:
    data = await transfer.export_all(ctx)
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="Inventra-Export-{ctx.today.isoformat()}.zip"', "Cache-Control": "no-store"})


@router.get("/export/{kind}", tags=["Import und Export"], summary="CSV-Export", response_class=Response)
async def export_csv(ctx: C, kind: Literal["products", "stock", "items", "shopping"], list_id: uuid.UUID | None = None) -> Response:
    name = {"products": "Produkte", "stock": "Bestand", "items": "Gegenstaende", "shopping": "Einkaufsliste"}[kind]
    return Response(await transfer.export_csv(ctx, kind, list_id), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}-{ctx.today.isoformat()}.csv"', "Cache-Control": "no-store"})


@router.get("/audit", tags=["Haushalt"], summary="Protokoll")
async def audit(ctx: Admin, limit: Limit = 100, offset: Offset = 0, source: str | None = Query(None, max_length=12)) -> list[dict[str, Any]]:
    stmt = select(AuditEvent, User.name).outerjoin(User, User.id == AuditEvent.user_id).order_by(AuditEvent.created_at.desc()).limit(limit).offset(offset)
    if source:
        stmt = stmt.where(AuditEvent.source == source)
    return [{"id": e.id, "action": e.action, "entity": e.entity, "entity_id": e.entity_id, "source": e.source, "user": n, "data": e.data, "created_at": e.created_at} for e, n in await ctx.db.execute(stmt)]


class ClientError(BaseModel):
    message: str = Field(max_length=300)
    path: str = Field("", max_length=200)
    stack: str = Field("", max_length=2000)


@router.post("/client-errors", status_code=204, tags=["Haushalt"], summary="Anzeigefehler der Oberfläche melden", include_in_schema=False)
async def client_error(ctx: C, data: ClientError) -> None:
    throttle(f"client-error:{ctx.uid}", 20, 3600)
    log.warning("Anzeigefehler: %r auf %r, %r", data.message, data.path, data.stack)  # %r hält jede Meldung in einer Zeile


@router.get("/system", tags=["Haushalt"], summary="Systemzustand und Datensicherung")
async def system(ctx: Admin, request: Request) -> dict[str, Any]:
    from sqlalchemy import text

    from .. import __version__

    jobs = {s: n for s, n in await ctx.db.execute(text("SELECT status::text, count(*) FROM procrastinate_jobs GROUP BY 1"))}
    beat = await ctx.db.scalar(text("SELECT max(last_heartbeat) FROM procrastinate_workers"))
    return {"version": __version__, "backup": await housekeeping.backup_status(), "jobs": jobs, "worker_seen_at": beat, "database_bytes": await ctx.db.scalar(text("SELECT pg_database_size(current_database())"))}
