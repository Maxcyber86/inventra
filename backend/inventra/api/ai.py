"""KI-Funktionen: Assistent, Fotoerkennung, Rezeptideen, Wochenplan, Auswertung."""

import json
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..ai import assistant, client, cooking, insights, vision
from ..config import get_settings
from ..context import Ctx
from ..db import session_scope
from ..errors import Unauthorized
from ..jsonutil import plain
from ..models import AiUsage, Household, User
from ..services import files
from .deps import C, Personal, TxRoute, membership, throttle

router = APIRouter(route_class=TxRoute, tags=["KI"])


async def _photo(ctx: Any, file: UploadFile) -> tuple[Any, bytes]:
    """Verkleinert das Bild und entfernt Metadaten, bevor es an die KI geht."""
    throttle(f"ai:{ctx.hid}", 40, 600)
    await client.client(ctx)
    raw = await file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    asset = await files.store(ctx, raw, "capture", filename=file.filename or "")
    return await files.read(ctx, asset.id)


@router.post("/ai/date", summary="Haltbarkeitsdatum von einem Foto lesen")
async def read_date(ctx: C, file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    asset, data = await _photo(ctx, file)
    return {"image_id": asset.id, "dates": await vision.read_dates(ctx, data, asset.mime)}


@router.post("/ai/products", summary="Produkte auf einem Foto erkennen")
async def recognize(ctx: C, file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    asset, data = await _photo(ctx, file)
    return {"image_id": asset.id, "products": await vision.recognize_products(ctx, data, asset.mime)}


class DraftIn(BaseModel):
    text: str = Field("", max_length=300)
    image_id: uuid.UUID | None = None


@router.post("/ai/product-draft", summary="Stammdaten vorschlagen")
async def product_draft(ctx: C, data: DraftIn) -> dict[str, Any]:
    throttle(f"ai:{ctx.hid}", 40, 600)
    image = None
    if data.image_id:
        asset, content = await files.read(ctx, data.image_id)
        image = (content, asset.mime)
    return await vision.draft_product(ctx, data.text, image)


class IdeasIn(BaseModel):
    count: int = Field(3, ge=1, le=6)
    servings: int = Field(2, ge=1, le=20)
    wish: str = Field("", max_length=500)


@router.post("/ai/recipes", summary="Rezeptideen aus dem Bestand")
async def recipe_ideas(ctx: C, data: IdeasIn) -> list[dict[str, Any]]:
    throttle(f"ai:{ctx.hid}", 40, 600)
    return await cooking.suggest(ctx, count=data.count, servings=data.servings, wish=data.wish)


class WeekIn(BaseModel):
    start: date
    days: int = Field(7, ge=1, le=14)
    servings: int = Field(2, ge=1, le=20)
    wish: str = Field("", max_length=500)


@router.post("/ai/week-plan", summary="Wochenplan vorschlagen")
async def week_plan(ctx: C, data: WeekIn) -> list[dict[str, Any]]:
    throttle(f"ai:{ctx.hid}", 40, 600)
    return await cooking.plan_week(ctx, data.start, data.days, data.servings, data.wish)


class QuestionIn(BaseModel):
    question: str = Field("", max_length=500)


@router.post("/ai/insight", summary="Auswertung in Worten")
async def insight(ctx: C, data: QuestionIn) -> dict[str, str]:
    throttle(f"ai:{ctx.hid}", 40, 600)
    return {"text": await insights.analyse(ctx, data.question)}


@router.post("/ai/check", summary="Schlüssel und Modell prüfen")
async def check(ctx: C) -> dict[str, Any]:
    ctx.require_admin()
    api = await client.client(ctx)
    try:
        model = await api.models.retrieve(client.model_for(ctx, "fast"))
    except Exception as exc:
        raise client.translate(exc) from exc
    return {"ok": True, "model": model.id}


@router.get("/ai/usage", summary="Verbrauch und Kosten")
async def usage(ctx: C) -> dict[str, Any]:
    start = client.month_start(ctx)
    rows = await ctx.db.execute(select(AiUsage.task, AiUsage.model, func.count(), func.sum(AiUsage.input_tokens + AiUsage.cache_read_tokens + AiUsage.cache_write_tokens), func.sum(AiUsage.output_tokens), func.sum(AiUsage.cost_usd))
                                .where(AiUsage.created_at >= start, AiUsage.ok.is_(True)).group_by(AiUsage.task, AiUsage.model).order_by(func.sum(AiUsage.cost_usd).desc()))
    month = func.to_char(func.timezone(ctx.household.timezone, AiUsage.created_at), "YYYY-MM")
    months = await ctx.db.execute(select(month, func.sum(AiUsage.cost_usd)).group_by(month).order_by(month.desc()).limit(12))
    return {"budget_usd": client.budget_limit(ctx), "spent_usd": await client.spent(ctx), "tasks": [{"task": t, "model": m, "calls": n, "input_tokens": i, "output_tokens": o, "cost_usd": c} for t, m, n, i, o, c in rows],
            "months": [{"month": m, "cost_usd": c} for m, c in months]}


# --- Assistent -------------------------------------------------------------------------------------


@router.get("/ai/conversations", summary="Gespräche")
async def conversations(ctx: C) -> list[dict[str, Any]]:
    return await assistant.conversations(ctx)


@router.get("/ai/conversations/{conversation_id}", summary="Verlauf eines Gesprächs")
async def conversation(ctx: C, conversation_id: uuid.UUID) -> list[dict[str, Any]]:
    return await assistant.messages(ctx, conversation_id)


@router.delete("/ai/conversations/{conversation_id}", status_code=204, summary="Gespräch löschen")
async def delete_conversation(ctx: Personal, conversation_id: uuid.UUID) -> None:
    await ctx.db.delete(await assistant.get(ctx, conversation_id))


class ChatIn(BaseModel):
    text: str = Field("", max_length=8000)
    conversation_id: uuid.UUID | None = None
    image_ids: list[uuid.UUID] = Field(default_factory=list, max_length=4)
    tier: Literal["chat", "expert"] = "chat"


@router.post("/ai/chat", summary="Nachricht an den Assistenten; Antwort als Server-Sent Events", response_class=StreamingResponse)
async def chat(ctx: Personal, data: ChatIn, request: Request) -> StreamingResponse:
    throttle(f"chat:{ctx.uid}", 30, 600)
    await client.client(ctx)
    conversation_id = await assistant.start(ctx, data.conversation_id, data.text.strip(), data.image_ids)
    hid, uid, scopes = ctx.hid, ctx.uid, ctx.scopes
    assert uid

    @asynccontextmanager
    async def open_ctx() -> AsyncIterator[Ctx]:
        """Frische Transaktion je Runde; Rolle und Mitgliedschaft werden dabei erneut geprüft."""
        async with session_scope(hid) as db:
            member = await membership(db, uid, hid)
            user, household = await db.get(User, uid), await db.get(Household, hid)
            if member is None or user is None or household is None or not user.is_active:
                raise Unauthorized("Du gehörst nicht mehr zu diesem Haushalt.")
            yield Ctx(db=db, household=household, user=user, role=member.role, source="ai", scopes=scopes, client="Assistent")

    async def events() -> AsyncIterator[str]:
        yield _event({"type": "start", "conversation_id": str(conversation_id)})
        async for event in assistant.reply(open_ctx, conversation_id, data.tier):
            yield _event(plain(event))

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


def _event(data: dict[str, Any]) -> str:
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"
