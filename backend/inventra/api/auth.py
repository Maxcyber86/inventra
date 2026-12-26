"""Ersteinrichtung, Anmeldung, Passkeys, OIDC, Einladungen und eigene Sitzungen."""

import base64
import hmac
import json
import secrets
import uuid
from datetime import timedelta
from typing import Any
from urllib.parse import urlencode, urlsplit

import httpx
import webauthn
from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .. import __version__
from ..config import get_settings
from ..db import session_scope, utcnow
from ..errors import AppError, Conflict, Forbidden, Invalid, NotFound, Unauthorized
from ..models import LoginSession, Membership, Passkey, User
from ..security import (
    get_state,
    hash_password,
    needs_rehash,
    new_token,
    pop_state,
    put_state,
    rate_limit,
    token_hash,
    verify_password,
)
from ..services import household as households
from .deps import CurrentUser, Db, TxRoute, check_origin, client_ip, cookie_name, household_dict

router = APIRouter(route_class=TxRoute, tags=["Anmeldung"])


async def open_session(db: AsyncSession, request: Request, response: Response, user: User, household_id: uuid.UUID | None = None) -> None:
    token = new_token()
    days = get_settings().session_days
    db.add(LoginSession(token_hash=token_hash(token), user_id=user.id, household_id=household_id, expires_at=utcnow() + timedelta(days=days), user_agent=request.headers.get("user-agent", "")[:300]))
    response.set_cookie(cookie_name(), token, max_age=days * 86400, httponly=True, secure=get_settings().secure_cookies, samesite="lax", path="/")


async def me(db: AsyncSession, user: User, household_id: uuid.UUID | None) -> dict[str, Any]:
    rows = (await db.scalars(select(Membership).where(Membership.user_id == user.id).order_by(Membership.created_at))).all()
    current = next((m for m in rows if m.household_id == household_id), rows[0] if rows else None)
    return {"user": {"id": user.id, "email": user.email, "name": user.name, "prefs": user.prefs, "has_password": user.password_hash is not None},
            "household": household_dict(current.household) if current else None, "role": current.role if current else None,
            "households": [{"id": m.household_id, "name": m.household.name, "role": m.role} for m in rows], "version": __version__}


class SetupIn(BaseModel):
    token: str = Field("", max_length=200)
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(max_length=200)
    household: str = Field(min_length=1, max_length=120)
    timezone: str = Field("Europe/Berlin", max_length=64)
    currency: str = Field("EUR", pattern="^[A-Z]{3}$")
    locale: str = Field("de-DE", max_length=10)


@router.get("/setup", summary="Einrichtungsstand")
async def setup_status(db: Db) -> dict[str, Any]:
    return {"needs_setup": not await db.scalar(select(User.id).limit(1)), "token_required": bool(get_settings().setup_token), "oidc": get_settings().oidc_label if get_settings().oidc_issuer else None, "version": __version__}


@router.post("/setup", status_code=201, summary="Ersten Administrator und Haushalt anlegen")
async def setup(data: SetupIn, request: Request, response: Response, db: Db) -> dict[str, Any]:
    check_origin(request)
    await rate_limit(f"setup:{client_ip(request)}", 20, 900)
    await db.execute(text("SELECT pg_advisory_xact_lock(4681273002)"))
    if await db.scalar(select(User.id).limit(1)):
        raise Conflict("Inventra ist bereits eingerichtet.", code="already_set_up")
    expected = get_settings().setup_token
    if get_settings().env == "production" and not expected:
        raise Forbidden("Auf dem Server fehlt INVENTRA_SETUP_TOKEN. Ohne diesen Schutz ist keine Ersteinrichtung möglich.", code="setup_token_missing")
    if expected and not hmac.compare_digest(expected, data.token):
        raise Forbidden("Der Einrichtungslink ist unvollständig. Nutze den Link aus der Installationsausgabe.", code="setup_token")
    user = await households.create_user(db, data.email, data.name, data.password)
    household = await households.create_household(db, user, data.household, timezone=data.timezone, currency=data.currency, locale=data.locale)
    await open_session(db, request, response, user, household.id)
    return await me(db, user, household.id)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@router.post("/auth/login", summary="Mit E-Mail und Passwort anmelden")
async def login(data: LoginIn, request: Request, response: Response, db: Db) -> dict[str, Any]:
    check_origin(request)
    email = data.email.strip().lower()
    await rate_limit(f"login-ip:{client_ip(request)}", 30, 900)
    await rate_limit(f"login:{email}", 10, 900)
    user = await db.scalar(select(User).where(User.email == email))
    if not verify_password(user.password_hash if user else None, data.password) or user is None or not user.is_active:
        raise Unauthorized("E-Mail-Adresse oder Passwort stimmt nicht.", code="invalid_credentials")
    assert user.password_hash
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(data.password)
    await open_session(db, request, response, user)
    return await me(db, user, None)


@router.post("/auth/logout", status_code=204, summary="Abmelden")
async def logout(request: Request, response: Response, db: Db) -> None:
    check_origin(request)
    if token := request.cookies.get(cookie_name()):
        await db.execute(delete(LoginSession).where(LoginSession.token_hash == token_hash(token)))
    response.delete_cookie(cookie_name(), path="/", secure=get_settings().secure_cookies, httponly=True, samesite="lax")


@router.get("/auth/me", summary="Eigenes Konto und Haushalt")
async def get_me(who: CurrentUser, db: Db) -> dict[str, Any]:
    return await me(db, who[0], who[1].household_id)


class HouseholdIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.post("/auth/households", status_code=201, summary="Weiteren Haushalt anlegen")
async def new_household(data: HouseholdIn, who: CurrentUser, db: Db) -> dict[str, Any]:
    count = await db.scalar(select(func.count(Membership.id)).where(Membership.user_id == who[0].id)) or 0
    if count >= 10:
        raise Conflict("Mehr als zehn Haushalte sind nicht vorgesehen.")
    household = await households.create_household(db, who[0], data.name)
    who[1].household_id = household.id
    return await me(db, who[0], household.id)


@router.post("/auth/households/{household_id}/select", summary="Haushalt wechseln")
async def select_household(household_id: uuid.UUID, who: CurrentUser, db: Db) -> dict[str, Any]:
    if not await db.scalar(select(Membership.id).where(Membership.user_id == who[0].id, Membership.household_id == household_id)):
        raise NotFound("Diesen Haushalt gibt es nicht.")
    who[1].household_id = household_id
    return await me(db, who[0], household_id)


class ProfileIn(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    email: EmailStr | None = None
    prefs: dict[str, Any] | None = None
    current_password: str | None = Field(None, max_length=200)
    new_password: str | None = Field(None, max_length=200)


@router.patch("/auth/me", summary="Eigenes Konto ändern")
async def update_me(data: ProfileIn, who: CurrentUser, db: Db) -> dict[str, Any]:
    user, session = who
    if data.name:
        user.name = data.name
    if data.prefs is not None:
        if len(json.dumps(data.prefs)) > 20_000:
            raise Invalid("Die Einstellungen sind zu umfangreich.")
        user.prefs = user.prefs | data.prefs
    if data.email or data.new_password:
        await rate_limit(f"password:{user.id}", 10, 900)
        if user.password_hash and not verify_password(user.password_hash, data.current_password or ""):
            raise Forbidden("Das aktuelle Passwort stimmt nicht.", code="invalid_credentials", field="current_password")
    if data.email and data.email.lower() != user.email:
        if await db.scalar(select(User.id).where(User.email == data.email.lower())):
            raise Conflict("Diese E-Mail-Adresse wird bereits verwendet.", field="email")
        user.email = data.email.lower()
    if data.new_password:
        user.password_hash = hash_password(data.new_password)
        await db.execute(delete(LoginSession).where(LoginSession.user_id == user.id, LoginSession.id != session.id))
    await db.flush()
    return await me(db, user, session.household_id)


@router.get("/auth/sessions", summary="Angemeldete Geräte")
async def sessions(who: CurrentUser, db: Db) -> list[dict[str, Any]]:
    rows = await db.scalars(select(LoginSession).where(LoginSession.user_id == who[0].id, LoginSession.expires_at > utcnow()).order_by(LoginSession.last_seen_at.desc()))
    return [{"id": s.id, "user_agent": s.user_agent, "created_at": s.created_at, "last_seen_at": s.last_seen_at, "current": s.id == who[1].id} for s in rows]


@router.delete("/auth/sessions/{session_id}", status_code=204, summary="Gerät abmelden")
async def end_session(session_id: uuid.UUID, who: CurrentUser, db: Db) -> None:
    await db.execute(delete(LoginSession).where(LoginSession.id == session_id, LoginSession.user_id == who[0].id))


# --- Passkeys --------------------------------------------------------------------------------------


def _rp() -> tuple[str, str]:
    parts = urlsplit(get_settings().public_url)
    return parts.hostname or "localhost", f"{parts.scheme}://{parts.netloc}"


@router.get("/auth/passkeys", summary="Eigene Passkeys")
async def passkeys(who: CurrentUser, db: Db) -> list[dict[str, Any]]:
    return [{"id": p.id, "name": p.name, "created_at": p.created_at, "last_used_at": p.last_used_at} for p in await db.scalars(select(Passkey).where(Passkey.user_id == who[0].id).order_by(Passkey.created_at))]


@router.post("/auth/passkeys/options", summary="Passkey-Registrierung beginnen")
async def passkey_options(who: CurrentUser, db: Db) -> dict[str, Any]:
    known = await db.scalars(select(Passkey.credential_id).where(Passkey.user_id == who[0].id))
    options = webauthn.generate_registration_options(
        rp_id=_rp()[0], rp_name="Inventra", user_id=who[0].id.bytes, user_name=who[0].email, user_display_name=who[0].name, exclude_credentials=[PublicKeyCredentialDescriptor(id=x) for x in known],
        authenticator_selection=AuthenticatorSelectionCriteria(resident_key=ResidentKeyRequirement.REQUIRED, user_verification=UserVerificationRequirement.REQUIRED))
    await put_state(db, f"passkey-new:{who[1].id}", {"challenge": base64.b64encode(options.challenge).decode()}, minutes=5)
    return json.loads(webauthn.options_to_json(options))


class PasskeyIn(BaseModel):
    credential: dict[str, Any]
    name: str = Field("Passkey", max_length=80)


@router.post("/auth/passkeys", status_code=201, summary="Passkey speichern")
async def passkey_create(data: PasskeyIn, who: CurrentUser, db: Db) -> dict[str, Any]:
    state = await pop_state(f"passkey-new:{who[1].id}")
    if not state:
        raise Invalid("Die Registrierung ist abgelaufen. Bitte erneut starten.")
    rp_id, origin = _rp()
    try:
        done = webauthn.verify_registration_response(credential=data.credential, expected_challenge=base64.b64decode(state["challenge"]), expected_rp_id=rp_id, expected_origin=origin, require_user_verification=True)
    except Exception as exc:
        raise Invalid("Der Passkey konnte nicht geprüft werden.") from exc
    row = Passkey(user_id=who[0].id, credential_id=done.credential_id, public_key=done.credential_public_key, sign_count=done.sign_count, name=data.name.strip() or "Passkey")
    db.add(row)
    await db.flush()
    return {"id": row.id, "name": row.name}


@router.delete("/auth/passkeys/{passkey_id}", status_code=204, summary="Passkey löschen")
async def passkey_delete(passkey_id: uuid.UUID, who: CurrentUser, db: Db) -> None:
    others = await db.scalar(select(func.count(Passkey.id)).where(Passkey.user_id == who[0].id, Passkey.id != passkey_id)) or 0
    if not who[0].password_hash and not others and not who[0].oidc_subject:
        raise Conflict("Das ist dein einziger Zugang. Lege zuerst ein Passwort oder einen weiteren Passkey an.")
    await db.execute(delete(Passkey).where(Passkey.id == passkey_id, Passkey.user_id == who[0].id))


@router.post("/auth/passkey-login/options", summary="Anmeldung mit Passkey beginnen")
async def passkey_login_options(request: Request, db: Db) -> dict[str, Any]:
    check_origin(request)
    await rate_limit(f"passkey-ip:{client_ip(request)}", 60, 900)
    options = webauthn.generate_authentication_options(rp_id=_rp()[0], user_verification=UserVerificationRequirement.REQUIRED)
    state = secrets.token_urlsafe(24)
    await put_state(db, f"passkey-login:{state}", {"challenge": base64.b64encode(options.challenge).decode()}, minutes=5)
    return {"state": state, "options": json.loads(webauthn.options_to_json(options))}


class PasskeyLoginIn(BaseModel):
    state: str = Field(max_length=100)
    credential: dict[str, Any]


@router.post("/auth/passkey-login", summary="Mit Passkey anmelden")
async def passkey_login(data: PasskeyLoginIn, request: Request, response: Response, db: Db) -> dict[str, Any]:
    check_origin(request)
    state = await pop_state(f"passkey-login:{data.state}")
    failed = Unauthorized("Die Anmeldung mit Passkey hat nicht geklappt.", code="invalid_credentials")
    if not state:
        raise failed
    try:
        raw_id = webauthn.base64url_to_bytes(str(data.credential.get("rawId") or data.credential.get("id") or ""))
    except Exception as exc:
        raise failed from exc
    row = await db.scalar(select(Passkey).where(Passkey.credential_id == raw_id).with_for_update())
    user = await db.get(User, row.user_id) if row else None
    if row is None or user is None or not user.is_active:
        raise failed
    rp_id, origin = _rp()
    try:
        done = webauthn.verify_authentication_response(credential=data.credential, expected_challenge=base64.b64decode(state["challenge"]), expected_rp_id=rp_id, expected_origin=origin,
                                                       credential_public_key=row.public_key, credential_current_sign_count=row.sign_count, require_user_verification=True)
    except Exception as exc:
        raise failed from exc
    row.sign_count, row.last_used_at = done.new_sign_count, utcnow()
    await open_session(db, request, response, user)
    return await me(db, user, None)


# --- Passwort über Einmallink ------------------------------------------------------------------------


@router.get("/auth/password/{token}", summary="Passwort-Link prüfen")
async def password_state(token: str, request: Request, db: Db) -> dict[str, Any]:
    await rate_limit(f"invite-ip:{client_ip(request)}", 60, 900)
    state = await get_state(db, f"password:{token_hash(token).hex()}")
    user = await db.get(User, uuid.UUID(state["user_id"])) if state else None
    if user is None or not user.is_active:
        raise NotFound("Dieser Link ist ungültig oder abgelaufen. Bitte die Verwaltung deines Haushalts um einen neuen.")
    return {"name": user.name, "email": user.email, "first": user.password_hash is None}


class NewPasswordIn(BaseModel):
    password: str = Field(max_length=200)


@router.post("/auth/password/{token}", summary="Neues Passwort setzen und anmelden")
async def password_set(token: str, data: NewPasswordIn, request: Request, response: Response, db: Db) -> dict[str, Any]:
    check_origin(request)
    await rate_limit(f"invite-ip:{client_ip(request)}", 60, 900)
    user = await households.set_password(db, token, data.password)
    await open_session(db, request, response, user)
    await db.flush()
    return await me(db, user, None)


# --- Einladungen -----------------------------------------------------------------------------------


@router.get("/auth/invitations/{token}", summary="Einladung ansehen")
async def invitation(token: str, request: Request) -> dict[str, Any]:
    from ..models import Household

    await rate_limit(f"invite-ip:{client_ip(request)}", 60, 900)
    async with session_scope(unscoped=True) as db:
        row = await households.find_invitation(db, token)
        household = await db.get(Household, row.household_id)
        return {"household": household.name if household else "", "role": row.role, "email": row.email, "expires_at": row.expires_at}


class AcceptIn(BaseModel):
    name: str | None = Field(None, max_length=120)
    email: EmailStr | None = None
    password: str | None = Field(None, max_length=200)


@router.post("/auth/invitations/{token}", summary="Einladung annehmen")
async def accept_invitation(token: str, data: AcceptIn, request: Request, response: Response, db: Db) -> dict[str, Any]:
    """Angemeldete Benutzer treten bei; alle anderen legen dabei ein Konto an."""
    check_origin(request)
    await rate_limit(f"invite-ip:{client_ip(request)}", 60, 900)
    db.info["unscoped"] = True
    try:
        user, session = await _optional_user(request, db)
        if user is None:
            if not (data.name and data.email and data.password):
                raise Invalid("Bitte Name, E-Mail-Adresse und Passwort angeben.")
            user = await households.create_user(db, data.email, data.name, data.password)
        household_id = await households.accept(db, token, user)
        if session:
            session.household_id = household_id
        else:
            await open_session(db, request, response, user, household_id)
        return await me(db, user, household_id)
    finally:
        db.info["unscoped"] = False


async def _optional_user(request: Request, db: AsyncSession) -> tuple[User | None, LoginSession | None]:
    from .deps import login_session

    try:
        row = await login_session(request, db)
    except Unauthorized:
        return None, None
    return await db.get(User, row.user_id), row


# --- OpenID Connect --------------------------------------------------------------------------------


async def _discovery(client: httpx.AsyncClient) -> dict[str, Any]:
    issuer = get_settings().oidc_issuer.rstrip("/")
    if not issuer:
        raise NotFound("Single Sign-on ist nicht eingerichtet.")
    response = await client.get(f"{issuer}/.well-known/openid-configuration")
    response.raise_for_status()
    return response.json()


@router.get("/auth/oidc/start", summary="Single Sign-on beginnen", include_in_schema=False)
async def oidc_start(db: Db) -> Response:
    import hashlib

    s = get_settings()
    async with httpx.AsyncClient(timeout=10) as client:
        meta = await _discovery(client)
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    await put_state(db, f"oidc:{state}", {"nonce": nonce, "verifier": verifier}, minutes=10)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    query = urlencode({"client_id": s.oidc_client_id, "response_type": "code", "scope": "openid email profile", "redirect_uri": f"{s.public_url}/api/v1/auth/oidc/callback", "state": state, "nonce": nonce,
                       "code_challenge": challenge, "code_challenge_method": "S256"})
    redirect = RedirectResponse(f"{meta['authorization_endpoint']}?{query}", 302)
    redirect.set_cookie("inventra_oidc", state, max_age=600, httponly=True, secure=s.secure_cookies, samesite="lax", path="/api/v1/auth/oidc")
    return redirect


@router.get("/auth/oidc/callback", include_in_schema=False)
async def oidc_callback(request: Request, db: Db, state: str = "", code: str = "") -> Response:
    s = get_settings()
    redirect = RedirectResponse(s.public_url, 302)
    try:
        user = await _oidc_user(request, db, state, code)
    except AppError as exc:
        return RedirectResponse(f"{s.public_url}/anmelden?{urlencode({'fehler': exc.message})}", 302)
    except Exception:
        return RedirectResponse(f"{s.public_url}/anmelden?{urlencode({'fehler': 'Die Anmeldung über Single Sign-on hat nicht geklappt.'})}", 302)
    await open_session(db, request, redirect, user)
    redirect.delete_cookie("inventra_oidc", path="/api/v1/auth/oidc")
    return redirect


async def _oidc_user(request: Request, db: AsyncSession, state: str, code: str) -> User:
    from joserfc import jwt
    from joserfc.jwk import KeySet

    s = get_settings()
    saved = await pop_state(f"oidc:{state}")
    if not saved or not code or not hmac.compare_digest(request.cookies.get("inventra_oidc", ""), state):
        raise Unauthorized("Die Anmeldung ist abgelaufen. Bitte erneut versuchen.")
    async with httpx.AsyncClient(timeout=10) as client:
        meta = await _discovery(client)
        response = await client.post(meta["token_endpoint"], auth=(s.oidc_client_id, s.oidc_client_secret), data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": f"{s.public_url}/api/v1/auth/oidc/callback", "code_verifier": saved["verifier"]})
        response.raise_for_status()
        keys = KeySet.import_key_set((await client.get(meta["jwks_uri"])).json())
    token = jwt.decode(response.json()["id_token"], keys, algorithms=["RS256", "ES256", "PS256", "EdDSA"])
    jwt.JWTClaimsRegistry(leeway=30, iss={"essential": True, "value": meta["issuer"]}, aud={"essential": True, "value": s.oidc_client_id}, exp={"essential": True},
                          nonce={"essential": True, "value": saved["nonce"]}).validate(token.claims)
    subject = f"{meta['issuer']}|{token.claims['sub']}"[:255]
    user = await db.scalar(select(User).where(User.oidc_subject == subject))
    email = str(token.claims.get("email") or "").lower()
    if user is None and email and token.claims.get("email_verified") is True:
        user = await db.scalar(select(User).where(User.email == email))
        if user:
            if user.oidc_subject:
                raise Forbidden("Dieses Konto ist bereits mit einer anderen Anmeldung verknüpft.")
            user.oidc_subject = subject
    if user is None:
        raise Forbidden("Für diese Anmeldung gibt es noch kein Inventra-Konto. Bitte lass dich zuerst einladen.")
    if not user.is_active:
        raise Forbidden("Dieses Konto ist gesperrt.")
    return user
