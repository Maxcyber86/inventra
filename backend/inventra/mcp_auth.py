"""OAuth 2.1 für den MCP-Server: dynamische Registrierung, PKCE, kurzlebige Zugriffstokens, rotierende Refresh-Tokens.

Die Zustimmung erteilt der Benutzer in der Inventra-Oberfläche; dort ist er bereits angemeldet.
"""

import secrets
import time
from datetime import timedelta
from typing import Any
from urllib.parse import urlsplit

from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    OAuthAuthorizationServerProvider,
    RefreshToken,
    RegistrationError,
    TokenError,
)
from mcp.shared.auth import InvalidRedirectUriError, OAuthClientInformationFull, OAuthToken
from pydantic import AnyUrl
from sqlalchemy import select

from .config import get_settings
from .context import ALL_SCOPES
from .db import session_scope, utcnow
from .errors import RateLimited
from .models import ApiToken, Membership, OAuthClient, OAuthGrant
from .security import new_token, put_state, rate_limit, token_hash

ACCESS_MINUTES = 60
REFRESH_DAYS = 60
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


def resource_url() -> str:
    return f"{get_settings().mcp_public_url.rstrip('/')}/mcp"


def _loopback(uri: str) -> tuple[str, str] | None:
    parts = urlsplit(uri)
    return (parts.hostname or "", parts.path) if parts.scheme == "http" and parts.hostname in LOOPBACK else None


class Client(OAuthClientInformationFull):
    def validate_redirect_uri(self, redirect_uri: AnyUrl | None) -> AnyUrl:
        """Lokale Anwendungen wählen bei jedem Start einen freien Port (RFC 8252, Abschnitt 7.3)."""
        try:
            return super().validate_redirect_uri(redirect_uri)
        except InvalidRedirectUriError:
            wanted = _loopback(str(redirect_uri)) if redirect_uri else None
            if redirect_uri and wanted and any(_loopback(str(u)) == wanted for u in self.redirect_uris or []):
                return redirect_uri
            raise


class Provider(OAuthAuthorizationServerProvider[AuthorizationCode, RefreshToken, AccessToken]):
    async def get_client(self, client_id: str) -> Client | None:
        async with session_scope(unscoped=True) as db:
            row = await db.get(OAuthClient, client_id[:80])
            return Client.model_validate(row.data) if row else None

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        try:
            await rate_limit("oauth-register", 60, 3600)
        except RateLimited as exc:
            raise RegistrationError("invalid_client_metadata", exc.message) from exc
        uris = [str(u) for u in client_info.redirect_uris or []]
        if not uris or len(uris) > 10 or any(len(u) > 500 or not (u.startswith("https://") or _loopback(u)) for u in uris):
            raise RegistrationError("invalid_redirect_uri", "Erlaubt sind https-Adressen und lokale Adressen.")
        client_info.scope = " ".join(ALL_SCOPES)
        if client_info.client_name:
            client_info.client_name = client_info.client_name[:120]
        async with session_scope(unscoped=True) as db:
            db.add(OAuthClient(client_id=client_info.client_id, data=client_info.model_dump(mode="json", exclude_none=True)))

    async def authorize(self, client: OAuthClientInformationFull, params: AuthorizationParams) -> str:
        if params.resource and params.resource.rstrip("/") != resource_url():
            raise AuthorizeError("invalid_target", "Unbekannte Ressource.")
        request_id = secrets.token_urlsafe(32)
        async with session_scope(unscoped=True) as db:
            await put_state(db, f"oauth:{request_id}", {
                "client_id": client.client_id, "state": params.state, "scopes": [s for s in params.scopes or ALL_SCOPES if s in ALL_SCOPES], "code_challenge": params.code_challenge,
                "redirect_uri": str(params.redirect_uri), "redirect_uri_provided_explicitly": params.redirect_uri_provided_explicitly, "resource": resource_url()}, minutes=15)
        return f"{get_settings().public_url}/verbinden?anfrage={request_id}"

    async def load_authorization_code(self, client: OAuthClientInformationFull, authorization_code: str) -> AuthorizationCode | None:
        async with session_scope(unscoped=True) as db:
            row = await db.scalar(select(OAuthGrant).where(OAuthGrant.code_hash == token_hash(authorization_code), OAuthGrant.client_id == client.client_id, OAuthGrant.revoked_at.is_(None)))
            if row is None or not row.code_data or not row.code_expires_at:
                return None
            return AuthorizationCode(code=authorization_code, scopes=row.scopes, expires_at=row.code_expires_at.timestamp(), client_id=row.client_id, resource=row.resource, subject=str(row.user_id),
                                     code_challenge=row.code_data["code_challenge"], redirect_uri=AnyUrl(row.code_data["redirect_uri"]), redirect_uri_provided_explicitly=row.code_data["redirect_uri_provided_explicitly"])

    async def exchange_authorization_code(self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode) -> OAuthToken:
        async with session_scope(unscoped=True) as db:
            row = await db.scalar(select(OAuthGrant).where(OAuthGrant.code_hash == token_hash(authorization_code.code)).with_for_update())
            if row is None or row.revoked_at or not row.code_expires_at or row.code_expires_at < utcnow():
                raise TokenError("invalid_grant", "Der Code ist ungültig oder abgelaufen.")
            row.code_hash, row.code_data, row.code_expires_at = None, None, None
            return self._issue(row)

    def _issue(self, row: OAuthGrant) -> OAuthToken:
        access, refresh = new_token("inva_"), new_token("invr_")
        row.previous_refresh_hash, row.refresh_hash = row.refresh_hash, token_hash(refresh)
        row.access_hash, row.access_expires_at = token_hash(access), utcnow() + timedelta(minutes=ACCESS_MINUTES)
        row.refresh_expires_at, row.last_used_at = utcnow() + timedelta(days=REFRESH_DAYS), utcnow()
        return OAuthToken(access_token=access, token_type="Bearer", expires_in=ACCESS_MINUTES * 60, scope=" ".join(row.scopes), refresh_token=refresh)  # noqa: S106

    async def load_refresh_token(self, client: OAuthClientInformationFull, refresh_token: str) -> RefreshToken | None:
        digest = token_hash(refresh_token)
        async with session_scope(unscoped=True) as db:
            row = await db.scalar(select(OAuthGrant).where(OAuthGrant.client_id == client.client_id, (OAuthGrant.refresh_hash == digest) | (OAuthGrant.previous_refresh_hash == digest)))
            if row is None or row.revoked_at or not row.refresh_expires_at or row.refresh_expires_at < utcnow():
                return None
            if row.refresh_hash != digest and (row.last_used_at is None or row.last_used_at < utcnow() - timedelta(minutes=2)):
                row.revoked_at = utcnow()  # Wiederverwendung eines alten Tokens: Verbindung vorsorglich sperren
                return None
            return RefreshToken(token=refresh_token, client_id=row.client_id, scopes=row.scopes, expires_at=int(row.refresh_expires_at.timestamp()), resource=row.resource, subject=str(row.user_id))

    async def exchange_refresh_token(self, client: OAuthClientInformationFull, refresh_token: RefreshToken, scopes: list[str]) -> OAuthToken:
        digest = token_hash(refresh_token.token)
        async with session_scope(unscoped=True) as db:
            row = await db.scalar(select(OAuthGrant).where((OAuthGrant.refresh_hash == digest) | (OAuthGrant.previous_refresh_hash == digest)).with_for_update())
            if row is None or row.revoked_at:
                raise TokenError("invalid_grant", "Die Verbindung wurde beendet.")
            return self._issue(row)

    async def load_access_token(self, token: str) -> AccessToken | None:
        """Akzeptiert OAuth-Zugriffstokens und persönliche API-Tokens (inv_…)."""
        digest, now = token_hash(token), utcnow()
        async with session_scope(unscoped=True) as db:
            row: Any
            if token.startswith("inv_"):
                row = await db.scalar(select(ApiToken).where(ApiToken.token_hash == digest))
                expires, name, client_id = (row.expires_at, row.name, f"token:{row.id}") if row else (None, "", "")
            else:
                row = await db.scalar(select(OAuthGrant).where(OAuthGrant.access_hash == digest))
                expires, name, client_id = (row.access_expires_at, row.client_name, row.client_id) if row else (None, "", "")
            if row is None or row.revoked_at or (expires and expires < now):
                return None
            member = await db.scalar(select(Membership).where(Membership.user_id == row.user_id, Membership.household_id == row.household_id))
            if member is None or not member.user.is_active:
                return None
            if row.last_used_at is None or row.last_used_at < now - timedelta(minutes=5):
                row.last_used_at = now
            return AccessToken(token=token, client_id=client_id, scopes=row.scopes, expires_at=int(expires.timestamp()) if expires else int(time.time()) + 86400, resource=resource_url(), subject=str(row.user_id),
                               claims={"household": str(row.household_id), "client_name": name})

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        digest = token_hash(token.token)
        async with session_scope(unscoped=True) as db:
            row = await db.scalar(select(OAuthGrant).where((OAuthGrant.access_hash == digest) | (OAuthGrant.refresh_hash == digest)))
            if row:
                row.revoked_at = utcnow()
