"""MCP-Server über HTTP: Anmeldung per OAuth, Rechte, Freigaben, Wiederholungen."""

import asyncio
import base64
import hashlib
import json
from collections.abc import AsyncIterator
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from inventra.mcp_server import create_app

BASE = "https://mcp.test"
VERIFIER = "v" * 60
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=").decode()


@pytest.fixture(scope="module")
async def mcp() -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(with_queue=False)  # die Warteschlange hat im Test bereits die API geöffnet
    ready, stop = asyncio.Event(), asyncio.Event()

    async def serve() -> None:
        async with app.router.lifespan_context(app):
            ready.set()
            await stop.wait()

    task = asyncio.create_task(serve())
    await ready.wait()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=BASE) as client:
        yield client
    stop.set()
    await task


async def rpc(client, token, method, params=None, status=200):
    headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json", "MCP-Protocol-Version": "2025-06-18"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    response = await client.post("/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}})
    assert response.status_code == status, response.text
    return response.json().get("result", response.json()) if status == 200 else response


async def tool(client, token, name, args):
    result = await rpc(client, token, "tools/call", {"name": name, "arguments": args})
    text = result["content"][0]["text"]
    return text if result.get("isError") else json.loads(text)


async def connect(mcp, home, redirect="https://claude.ai/api/mcp/auth_callback", write=True, registered=None) -> dict:
    client = (await mcp.post("/register", json={"redirect_uris": [registered or redirect], "client_name": "Claude", "token_endpoint_auth_method": "none"})).json()
    query = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": redirect, "code_challenge": CHALLENGE, "code_challenge_method": "S256", "state": "s1", "resource": f"{BASE}/mcp"}
    response = await mcp.get("/authorize", params=query)
    assert response.status_code == 302, response.text
    request_id = parse_qs(urlsplit(response.headers["location"]).query)["anfrage"][0]
    info = await home.api.get(f"/oauth/requests/{request_id}")
    assert info["client_name"] == "Claude" and info["redirect_host"] == urlsplit(redirect).hostname
    target = (await home.api.post(f"/oauth/requests/{request_id}", {"approve": True, "write": write}))["redirect"]
    await home.api.post(f"/oauth/requests/{request_id}", {"approve": True}, status=404)
    answer = parse_qs(urlsplit(target).query)
    assert target.startswith(redirect) and answer["state"] == ["s1"]
    return {"client_id": client["client_id"], "code": answer["code"][0], "redirect_uri": redirect}


async def redeem(mcp, c, **kw) -> httpx.Response:
    return await mcp.post("/token", data={"grant_type": "authorization_code", "code": c["code"], "client_id": c["client_id"], "redirect_uri": c["redirect_uri"], "code_verifier": VERIFIER, "resource": f"{BASE}/mcp"} | kw)


async def test_anonymous_is_rejected(mcp):
    response = await rpc(mcp, None, "tools/list", status=401)
    assert "resource_metadata=" in response.headers["www-authenticate"]
    await rpc(mcp, "inva_falsch", "tools/list", status=401)
    meta = (await mcp.get("/.well-known/oauth-protected-resource/mcp")).json()
    assert meta["resource"] == f"{BASE}/mcp"
    server = (await mcp.get("/.well-known/oauth-authorization-server")).json()
    assert server["code_challenge_methods_supported"] == ["S256"] and "registration_endpoint" in server
    assert (await mcp.get("/health")).json()["status"] == "ok"


async def test_oauth_flow_and_rotation(mcp, home):
    c = await connect(mcp, home)
    assert (await redeem(mcp, c, code_verifier="w" * 60)).status_code == 400
    c = await connect(mcp, home)
    first = (await redeem(mcp, c)).json()
    assert (await redeem(mcp, c)).json()["error"] == "invalid_grant"
    assert len((await rpc(mcp, first["access_token"], "tools/list"))["tools"]) >= 28
    refresh = {"grant_type": "refresh_token", "client_id": c["client_id"], "refresh_token": first["refresh_token"]}
    second = (await mcp.post("/token", data=refresh)).json()
    assert second["refresh_token"] != first["refresh_token"]
    await rpc(mcp, first["access_token"], "tools/list", status=401)
    await rpc(mcp, second["access_token"], "tools/list")
    grant = next(x for x in (await home.api.get("/tokens"))["connections"] if x["name"] == "Claude")
    await home.api.delete(f"/tokens/{grant['id']}", status=204)
    remaining = (await home.api.get("/tokens"))["connections"]
    for g in remaining:
        await home.api.delete(f"/tokens/{g['id']}", status=204)
    await rpc(mcp, second["access_token"], "tools/list", status=401)
    dead = await mcp.post("/token", data=refresh | {"refresh_token": second["refresh_token"]})
    assert dead.status_code == 400 and dead.json()["error"] == "invalid_grant"


async def test_loopback_port_may_change(mcp, home):
    c = await connect(mcp, home, "http://localhost:51234/callback", registered="http://localhost:3000/callback")
    assert (await redeem(mcp, c)).status_code == 200
    bad = await mcp.post("/register", json={"redirect_uris": ["http://boese.example/cb"], "client_name": "X"})
    assert bad.status_code == 400


async def test_denied_consent(mcp, home):
    client = (await mcp.post("/register", json={"redirect_uris": ["https://claude.ai/cb"], "client_name": "Claude", "token_endpoint_auth_method": "none"})).json()
    response = await mcp.get("/authorize", params={"response_type": "code", "client_id": client["client_id"], "redirect_uri": "https://claude.ai/cb", "code_challenge": CHALLENGE, "code_challenge_method": "S256"})
    request_id = parse_qs(urlsplit(response.headers["location"]).query)["anfrage"][0]
    assert "access_denied" in (await home.api.post(f"/oauth/requests/{request_id}", {"approve": False}))["redirect"]


async def token(home, write: bool) -> str:
    return (await home.api.post("/tokens", {"name": "Skript", "write": write}))["token"]


async def test_tools_respect_tenant_and_scope(mcp, home, other):
    p = await home.api.product("Geheimnis")
    mine, foreign = await token(home, False), await token(other, True)
    assert (await tool(mcp, mine, "search_stock", {}))["total"] == 1
    assert (await tool(mcp, foreign, "search_stock", {}))["total"] == 0
    assert "gibt es nicht" in await tool(mcp, foreign, "get_product", {"product_id": p["id"]})
    denied = await tool(mcp, mine, "add_stock", {"product_id": p["id"], "quantity": 1})
    assert isinstance(denied, str)
    assert await home.api.get("/approvals") == []


async def test_writes_need_approval_and_are_idempotent(mcp, home):
    p, key = await home.api.product("Käse"), await token(home, True)
    args = {"product_id": p["id"], "quantity": 2, "idempotency_key": "k1"}
    first, again = await tool(mcp, key, "add_stock", args), await tool(mcp, key, "add_stock", args)
    assert first["status"] == "approval_required" and first["action_id"] == again["action_id"]
    assert "anderen" in str(await tool(mcp, key, "add_stock", args | {"quantity": 3})) or "andere" in str(await tool(mcp, key, "add_stock", args | {"quantity": 3}))
    assert (await home.api.get(f"/products/{p['id']}"))["quantity"] == 0
    assert (await tool(mcp, key, "get_approval_status", {"action_id": first["action_id"]}))["status"] == "pending"
    await home.api.post(f"/approvals/{first['action_id']}", {"approve": True})
    assert (await tool(mcp, key, "get_approval_status", {"action_id": first["action_id"]}))["status"] == "done"
    assert (await home.api.get(f"/products/{p['id']}"))["quantity"] == 2
    audit = await home.api.get("/audit?source=mcp")
    assert audit


async def test_direct_writes_exclude_sensitive_tools(mcp, home):
    p, key = await home.api.product("Tee"), await token(home, True)
    await home.api.patch("/household", {"settings": {"mcp_direct_writes": True}})
    assert (await tool(mcp, key, "add_stock", {"product_id": p["id"], "quantity": 2}))["status"] == "done"
    assert (await tool(mcp, key, "waste_stock", {"product_id": p["id"], "quantity": 1}))["status"] == "approval_required"
    assert (await home.api.get(f"/products/{p['id']}"))["quantity"] == 2


async def test_removed_member_loses_access(mcp, home):
    member = await home.join("member")
    created = await member.post("/tokens", {"name": "x"})
    await rpc(mcp, created["token"], "tools/list")
    me = next(m for m in (await home.api.get("/members"))["members"] if m["role"] == "member")
    await home.api.delete(f"/members/{me['user_id']}", status=204)
    await rpc(mcp, created["token"], "tools/list", status=401)


async def test_resources_and_prompts(mcp, home):
    key = await token(home, False)
    await home.api.product("Reis")
    names = {r["uri"] for r in (await rpc(mcp, key, "resources/list"))["resources"]}
    assert "inventra://bestand" in names
    content = await rpc(mcp, key, "resources/read", {"uri": "inventra://einkaufsliste"})
    assert "Einkauf" in content["contents"][0]["text"]
    prompt = await rpc(mcp, key, "prompts/get", {"name": "inventur", "arguments": {"lagerort": "Keller"}})
    assert "Keller" in prompt["messages"][0]["content"]["text"]
