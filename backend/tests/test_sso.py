"""Single Sign-on gegen einen nachgestellten Anbieter, der echte signierte Tokens ausstellt."""

import time
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from joserfc import jwt
from joserfc.jwk import RSAKey

from inventra.api import auth
from inventra.config import get_settings

from .conftest import browser, new_home

ISSUER = "https://sso.test"


class Provider:
    def __init__(self) -> None:
        self.key = RSAKey.generate_key(2048, {"kid": "eins"})
        self.signer = self.key
        self.claims: dict = {}
        self.form: dict = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        match request.url.path:
            case "/.well-known/openid-configuration":
                return httpx.Response(200, json={"issuer": ISSUER, "authorization_endpoint": f"{ISSUER}/auth", "token_endpoint": f"{ISSUER}/token", "jwks_uri": f"{ISSUER}/keys"})
            case "/keys":
                return httpx.Response(200, json={"keys": [self.key.as_dict(private=False)]})
            case "/token":
                self.form = parse_qs(request.content.decode())
                return httpx.Response(200, json={"id_token": jwt.encode({"alg": "RS256", "kid": "eins"}, self.claims, self.signer)})
        return httpx.Response(404)


@pytest.fixture
def provider(monkeypatch) -> Provider:
    fake = Provider()
    monkeypatch.setattr(auth, "httpx", SimpleNamespace(AsyncClient=lambda **kw: httpx.AsyncClient(transport=httpx.MockTransport(fake))))
    for name, value in {"oidc_issuer": ISSUER, "oidc_client_id": "inventra", "oidc_client_secret": "geheim"}.items():
        monkeypatch.setattr(get_settings(), name, value)
    return fake


async def sign_in(provider: Provider, client: httpx.AsyncClient, *, drop_cookie: bool = False, **claims) -> str:
    start = await client.get("/api/v1/auth/oidc/start")
    asked = {k: v[0] for k, v in parse_qs(urlsplit(start.headers["location"]).query).items()}
    assert asked["code_challenge_method"] == "S256" and asked["redirect_uri"].endswith("/api/v1/auth/oidc/callback")
    provider.claims = {"iss": ISSUER, "aud": "inventra", "sub": "42", "exp": int(time.time()) + 300, "nonce": asked["nonce"]} | claims
    if drop_cookie:
        client.cookies.clear()
    done = await client.get("/api/v1/auth/oidc/callback", params={"state": asked["state"], "code": "abc"})
    assert done.status_code == 302
    return done.headers["location"]


@pytest.fixture
async def email() -> str:
    return (await (await new_home()).api.get("/auth/me"))["user"]["email"]


async def test_links_verified_address_and_signs_in(provider, email):
    client = browser()
    assert "fehler" not in await sign_in(provider, client, email=email.upper(), email_verified=True)
    assert provider.form["code_verifier"]
    assert (await client.get("/api/v1/auth/me")).json()["user"]["email"] == email
    # Danach zählt die Kennung beim Anbieter, nicht mehr die Adresse
    again = browser()
    assert "fehler" not in await sign_in(provider, again, email="neu@example.org", email_verified=False)
    assert (await again.get("/api/v1/auth/me")).json()["user"]["email"] == email


@pytest.mark.parametrize("claims", [
    {"email_verified": False}, {}, {"email_verified": True, "nonce": "falsch"}, {"email_verified": True, "aud": "andere"},
    {"email_verified": True, "iss": "https://fremd.test"}, {"email_verified": True, "exp": 1}])
async def test_rejects_unproven_identities(provider, email, claims):
    client = browser()
    assert "fehler" in await sign_in(provider, client, **{"sub": email, "email": email} | claims)
    assert (await client.get("/api/v1/auth/me")).status_code == 401


async def test_rejects_foreign_signature_and_foreign_browser(provider, email):
    good = {"sub": email, "email": email, "email_verified": True}
    assert "fehler" in await sign_in(provider, browser(), drop_cookie=True, **good)
    provider.signer = RSAKey.generate_key(2048, {"kid": "eins"})
    assert "fehler" in await sign_in(provider, browser(), **good)


async def test_unknown_person_gets_no_account(provider):
    assert "fehler" in await sign_in(provider, browser(), sub="fremd", email="fremd@example.org", email_verified=True)
