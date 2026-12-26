"""Tests laufen gegen ein echtes PostgreSQL (INVENTRA_TEST_DATABASE_URL); die Datenbank wird dabei neu angelegt."""

import os
import secrets
import tempfile
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

URL = os.environ.get("INVENTRA_TEST_DATABASE_URL", "postgresql+psycopg://inventra:inventra@127.0.0.1:5433/inventra_test")
for key in list(os.environ):
    if key.startswith("INVENTRA_"):
        del os.environ[key]
os.environ |= {
    "INVENTRA_DATABASE_URL": URL, "INVENTRA_SECRET_KEY": "test-" + "x" * 40, "INVENTRA_DATA_DIR": tempfile.mkdtemp(prefix="inventra-test-"), "INVENTRA_ENV": "production", "INVENTRA_SETUP_TOKEN": "einrichtung-test",
    "INVENTRA_PUBLIC_URL": "http://testserver", "INVENTRA_MCP_PUBLIC_URL": "https://mcp.test"}

import httpx  # noqa: E402
import psycopg  # noqa: E402
import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

from inventra.api.deps import cookie_name  # noqa: E402
from inventra.context import Ctx  # noqa: E402
from inventra.db import scope_to, session_scope, utcnow  # noqa: E402
from inventra.main import app  # noqa: E402
from inventra.models import Household, LoginSession, Membership, User  # noqa: E402
from inventra.security import new_token, token_hash  # noqa: E402
from inventra.services import household as households  # noqa: E402

PASSWORD = "Sehr-sicher-4711"
HEADERS = {"X-Requested-With": "inventra", "Origin": "http://testserver"}


def pytest_configure() -> None:
    plain = URL.replace("postgresql+psycopg://", "postgresql://")
    base, name = plain.rsplit("/", 1)
    with psycopg.connect(f"{base}/postgres", autocommit=True) as db:
        db.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        db.execute(f'CREATE DATABASE "{name}"')
    command.upgrade(Config(str(Path(__file__).parent.parent / "alembic.ini")), "head")


@pytest.fixture(scope="session", autouse=True)
async def running() -> AsyncIterator[None]:
    async with app.router.lifespan_context(app):
        yield


def browser(token: str | None = None) -> httpx.AsyncClient:
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://testserver", headers=HEADERS)
    if token:
        client.cookies.set(cookie_name(), token)
    return client


class Api:
    """Dünner Aufsatz auf httpx: prüft den Statuscode und liefert den Inhalt."""

    def __init__(self, client: httpx.AsyncClient) -> None:
        self.http = client

    async def __call__(self, method: str, path: str, body=None, *, status: int | None = None, **kw):
        response = await self.http.request(method, f"/api/v1{path}", json=body, **kw)
        if status is None:
            assert response.status_code < 400, f"{method} {path}: {response.status_code} {response.text}"
        else:
            assert response.status_code == status, f"{method} {path}: {response.status_code} {response.text}"
        if response.status_code == 204:
            return None
        return response.json() if response.headers.get("content-type", "").startswith(("application/json", "application/problem")) else response

    async def get(self, path: str, **kw):
        return await self("GET", path, **kw)

    async def post(self, path: str, body=None, **kw):
        return await self("POST", path, body if body is not None or "files" in kw else {}, **kw)

    async def patch(self, path: str, body=None, **kw):
        return await self("PATCH", path, body, **kw)

    async def put(self, path: str, body=None, **kw):
        return await self("PUT", path, body, **kw)

    async def delete(self, path: str, **kw):
        return await self("DELETE", path, **kw)

    async def meta(self) -> dict:
        return await self.get("/meta")

    async def location(self, name: str) -> str:
        return next(x["id"] for x in (await self.meta())["locations"] if x["name"] == name)

    async def product(self, name: str | None = None, **values) -> dict:
        return await self.post("/products", {"name": name or f"Produkt {secrets.token_hex(3)}", **values})


@dataclass
class Home:
    hid: uuid.UUID
    uid: uuid.UUID
    api: Api
    join: Callable[[str], Awaitable[Api]]

    def ctx(self, **kw):
        return open_ctx(self.hid, self.uid, **kw)


class open_ctx:
    def __init__(self, hid: uuid.UUID, uid: uuid.UUID | None, **kw) -> None:
        self.hid, self.uid, self.kw = hid, uid, kw

    async def __aenter__(self) -> Ctx:
        self.scope = session_scope(self.hid)
        db = await self.scope.__aenter__()
        household, user = await db.get(Household, self.hid), await db.get(User, self.uid) if self.uid else None
        assert household
        return Ctx(db=db, household=household, user=user, **{"role": "admin", **self.kw})

    async def __aexit__(self, *exc):
        return await self.scope.__aexit__(*exc)


async def member(hid: uuid.UUID, role: str) -> tuple[uuid.UUID, Api]:
    token = new_token()
    async with session_scope(unscoped=True) as db:
        user = await households.create_user(db, f"{secrets.token_hex(5)}@example.org", f"Person {role}", None)
        db.add(Membership(user_id=user.id, household_id=hid, role=role))
        db.add(LoginSession(token_hash=token_hash(token), user_id=user.id, household_id=hid, expires_at=utcnow().replace(year=2099)))
    return user.id, Api(browser(token))


async def new_home(name: str = "Testhaushalt") -> Home:
    token = new_token()
    async with session_scope() as db:
        user = await households.create_user(db, f"{secrets.token_hex(5)}@example.org", "Test Admin", None)
        household = await households.create_household(db, user, name)
        scope_to(db, household.id)
        db.add(LoginSession(token_hash=token_hash(token), user_id=user.id, household_id=household.id, expires_at=utcnow().replace(year=2099)))

    async def join(role: str) -> Api:
        return (await member(household.id, role))[1]

    return Home(household.id, user.id, Api(browser(token)), join)


@pytest.fixture
async def home() -> Home:
    return await new_home()


@pytest.fixture
async def other() -> Home:
    return await new_home("Nachbarn")


@pytest.fixture
def api(home: Home) -> Api:
    return home.api
