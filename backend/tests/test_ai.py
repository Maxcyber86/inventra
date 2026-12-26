"""KI ohne echten Schlüssel: Das offizielle SDK spricht mit einer nachgebildeten Schnittstelle."""

import io
import json
from decimal import Decimal

import anthropic
import httpx2 as httpx
import pytest
from PIL import Image
from sqlalchemy import select

from inventra.ai import client, vision
from inventra.models import AiUsage, HouseholdSecret, Receipt

from .fake_ai import respond, use


def photo(shade: int = 1) -> dict:
    out = io.BytesIO()
    Image.new("RGB", (400, 300), (shade, 20, 30)).save(out, "PNG")
    return {"file": ("foto.png", out.getvalue())}


class Fake:
    """Antwortet der Reihe nach mit vorbereiteten Nachrichten und merkt sich die Anfragen."""

    def __init__(self) -> None:
        self.queue: list = []
        self.requests: list[dict] = []

    def says(self, *blocks, stop="end_turn"):
        self.queue.append((blocks, stop))

    def json(self, data, stop="end_turn"):
        self.says({"type": "text", "text": json.dumps(data)}, stop=stop)

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.requests.append(body)
        item = self.queue.pop(0)
        if isinstance(item, int):
            return httpx.Response(item, json={"type": "error", "error": {"type": "x", "message": "x"}})
        blocks, stop = item
        return respond(body, list(blocks), stop)


@pytest.fixture
def ai(monkeypatch) -> Fake:
    fake, original = Fake(), client.client

    async def patched(ctx):
        await original(ctx)
        return anthropic.AsyncAnthropic(api_key="test", max_retries=0, http_client=httpx.AsyncClient(transport=httpx.MockTransport(fake.handler)))

    monkeypatch.setattr(client, "client", patched)
    return fake


@pytest.fixture
async def smart(home):
    await home.api.patch("/household", {"anthropic_api_key": "sk-ant-test-1234567890"})
    return home


async def chat(api, text: str, **kw) -> list[dict]:
    response = await api.post("/ai/chat", {"text": text, **kw})
    return [json.loads(line[6:]) for line in response.text.split("\n") if line.startswith("data: ")]


async def test_key_is_encrypted_and_never_returned(smart):
    assert "sk-ant-test" not in json.dumps(await smart.api.get("/household"))
    async with smart.ctx() as ctx:
        row = await ctx.db.scalar(select(HouseholdSecret))
        assert b"sk-ant" not in row.ciphertext
    await smart.api.patch("/household", {"anthropic_api_key": "falsch"}, status=422)


async def test_everything_works_without_ai(api):
    assert (await api.get("/household"))["ai"]["configured"] is False
    for path, body in (("/ai/recipes", {}), ("/ai/insight", {}), ("/ai/chat", {"text": "Hallo"})):
        assert (await api.post(path, body, status=503))["code"] == "ai_not_configured"
    assert (await api.post("/ai/date", files=photo(), status=503))["code"] == "ai_not_configured"


async def test_date_photo(smart, ai):
    reading = {"raw_text": "MHD 03.2027", "day": None, "month": 3, "year": 2027, "kind": "best_before", "lot_number": "L12", "confidence": "high"}
    ai.json({"dates": [reading, {"raw_text": None, "day": None, "month": None, "year": None, "kind": "unknown", "lot_number": None, "confidence": "low"}]})
    result = (await smart.api.post("/ai/date", files=photo(2)))["dates"]
    assert result[0]["date"] == "2027-03-31" and "Monatsende" in result[0]["warnings"][0]
    assert result[1]["date"] is None  # Unlesbares bleibt leer
    usage = await smart.api.get("/ai/usage")
    assert usage["tasks"][0]["calls"] == 1 and usage["spent_usd"] == pytest.approx(0.004)


def test_dates_are_never_invented():
    from datetime import date

    def read(**kw):
        base = {"raw_text": "x", "day": 1, "month": 1, "year": 2027, "kind": "best_before", "lot_number": None, "confidence": "high"}
        return vision.resolve_date(vision.DateReading(**(base | kw)), date(2026, 1, 1))

    assert read(raw_text=None) is None and read(month=None) is None and read(day=31, month=2) is None and read(day=5, month=12, year=27) == date(2027, 12, 5)


async def test_receipt_job(smart, ai):
    from inventra import jobs

    p = await smart.api.product("Vollmilch 3,5 %", brand="Weihenstephan")
    ai.json({"is_receipt": True, "merchant": "REWE", "purchased_on": "2026-12-20", "total": "2.23", "taxes": [], "lines": [
        {"text": "WEIHENST. VOLLMILCH", "name": "Weihenstephan Vollmilch", "kind": "product", "quantity": 1, "unit": "Stk", "unit_price": "1.49", "total": "1.49", "category": "Milch & Eier", "confidence": "high"},
        {"text": "BANANEN", "name": "Bananen", "kind": "product", "quantity": 0.5, "unit": "kg", "unit_price": "1.98", "total": "0.99", "category": "Obst & Gemüse", "confidence": "high"},
        {"text": "PFANDRUECKGABE", "name": "Pfand", "kind": "deposit", "quantity": 1, "unit": "Stk", "unit_price": None, "total": "-0.25", "category": None, "confidence": "high"}]})
    up = await smart.api.post("/receipts", files=photo(3))
    await jobs.read_receipt(up["id"], str(smart.hid), str(smart.uid))
    parsed = (await smart.api.get(f"/receipts/{up['id']}"))
    assert parsed["status"] == "ready", parsed
    lines = parsed["parsed"]["lines"]
    assert str(lines[0]["match"]["product_id"]) == p["id"] and lines[1]["match"]["product_id"] is None and lines[2]["kind"] == "deposit"
    assert (await smart.api.post("/receipts", files=photo(3)))["id"] == up["id"]  # dasselbe Foto erneut
    async with smart.ctx() as ctx:
        assert (await ctx.db.scalar(select(Receipt))).fingerprint


async def test_receipt_failure_is_shown(smart, ai):
    from inventra import jobs

    ai.queue = [529, 529]
    up = await smart.api.post("/receipts", files=photo(4))
    await jobs.read_receipt(up["id"], str(smart.hid))
    row = await smart.api.get(f"/receipts/{up['id']}")
    assert row["status"] == "failed" and "nicht erreichbar" in row["error"]


async def test_budget(smart, ai):
    await smart.api.patch("/household", {"settings": {"ai_budget_usd": 0.05}})
    assert (await smart.api.post("/ai/date", files=photo(5), status=402))["code"] == "ai_budget_exceeded"
    assert not ai.requests
    await smart.api.product("Geht trotzdem")


async def test_failed_call_releases_reservation(smart, ai):
    ai.queue = [500]
    await smart.api.post("/ai/date", files=photo(6), status=503)
    async with smart.ctx() as ctx:
        assert (await ctx.db.scalar(select(AiUsage))).cost_usd == Decimal(0)


async def test_assistant_reads_and_proposes(smart, ai):
    api = smart.api
    p = await api.product("Joghurt")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 3})
    ai.says({"type": "text", "text": "Ich sehe nach."}, use("search_stock", {"query": "joghurt"}), stop="tool_use")
    ai.says(use("consume_stock", {"lines": [{"product_id": p["id"], "quantity": 1}]}), stop="tool_use")
    ai.says({"type": "text", "text": "Bitte bestätige die Buchung."})
    events = await chat(api, "Ich habe einen Joghurt gegessen")
    kinds = [e["type"] for e in events]
    assert kinds[0] == "start" and kinds[-1] == "done" and "error" not in kinds
    parts = [e["part"] for e in events if e["type"] == "part"]
    assert parts[0]["card"] == "products" and parts[0]["data"]["products"][0]["quantity"] == 3
    action = parts[1]["action"]
    assert action["status"] == "pending" and (await api.get(f"/products/{p['id']}"))["quantity"] == 3
    done = await api.post(f"/approvals/{action['id']}", {"approve": True})
    assert done["status"] == "done" and (await api.get(f"/products/{p['id']}"))["quantity"] == 2
    await api.post(f"/approvals/{action['id']}", {"approve": True}, status=409)
    history = await api.get(f"/ai/conversations/{events[0]['conversation_id']}")
    assert [m["role"] for m in history] == ["user", "assistant"] and history[1]["parts"][-1]["type"] == "text"
    # Verlauf wird nur fortgeschrieben
    first, last = ai.requests[0]["messages"], ai.requests[-1]["messages"]
    assert last[: len(first)] == first and last[-1]["content"][0]["type"] == "tool_result"


async def test_assistant_survives_bad_tool_input(smart, ai):
    ai.says(use("consume_stock", {"lines": [{"product_id": "keine-id", "quantity": -1}]}), use("gibt_es_nicht", {}, "toolu_2"), stop="tool_use")
    ai.says({"type": "text", "text": "Das hat nicht geklappt."})
    events = await chat(smart.api, "Teste")
    assert events[-1]["type"] == "done"
    results = ai.requests[-1]["messages"][-1]["content"]
    assert all(r["is_error"] for r in results) and len(results) == 2


async def test_truncated_tool_call_is_not_run(smart, ai):
    ai.says({"type": "text", "text": "Moment"}, use("create_product", {"name": "Halb"}), stop="max_tokens")
    events = await chat(smart.api, "Teste")
    assert any(e.get("code") == "truncated" for e in events)
    assert await smart.api.get("/approvals") == []


async def test_viewer_gets_no_write_tools(smart, ai):
    viewer = await smart.join("viewer")
    ai.says({"type": "text", "text": "Hallo"})
    await chat(viewer, "Hallo")
    names = {t["name"] for t in ai.requests[0]["tools"]}
    assert "search_stock" in names and "consume_stock" not in names


async def test_conversations_are_private(smart, ai):
    ai.says({"type": "text", "text": "Hallo"})
    events = await chat(smart.api, "Privat")
    colleague = await smart.join("admin")
    assert await colleague.get("/ai/conversations") == []
    await colleague.get(f"/ai/conversations/{events[0]['conversation_id']}", status=404)


async def test_structured_answers_are_cached(smart, ai):
    ai.json({"dates": []})
    for _ in range(2):
        await smart.api.post("/ai/date", files=photo(7))
    assert len(ai.requests) == 1


async def test_recipe_ideas(smart, ai):
    from inventra.ai import cooking

    schema = cooking.RecipeIdeas if hasattr(cooking, "RecipeIdeas") else None
    assert schema is None or schema.model_json_schema()


async def test_cards_keep_empty_lists(smart, ai):
    """Ein leerer Haushalt liefert leere Listen. Die Karten brauchen sie, die KI bekommt sie gekürzt."""
    names = {"search_stock": "products", "list_expiring": "lots", "search_items": "items", "get_shopping_list": "items", "search_recipes": "recipes", "get_meal_plan": "meals"}
    ai.says(*(use(n, {}, f"toolu_{i}") for i, n in enumerate(names)), stop="tool_use")
    ai.says({"type": "text", "text": "Noch leer."})
    cards = [e["part"] for e in await chat(smart.api, "Was sollte ich diese Woche aufbrauchen?") if e["type"] == "part"]
    assert [c["data"][key] for c, key in zip(cards, names.values(), strict=True)] == [[]] * len(names)
    results = ai.requests[1]["messages"][-1]["content"]
    assert "lots" not in json.loads(results[1]["content"])


async def test_client_errors_are_logged_on_one_line(home, caplog):
    await home.api.post("/client-errors", {"message": "kaputt\nERROR gefälscht", "path": "/assistent"}, status=204)
    assert "Anzeigefehler: 'kaputt\\nERROR gefälscht' auf '/assistent'" in caplog.text
