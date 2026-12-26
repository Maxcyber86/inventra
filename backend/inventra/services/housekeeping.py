"""Aufbewahrungsfristen, Bereinigung und Zustand der Datensicherung."""

import json
from datetime import timedelta
from typing import Any

import anyio
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..context import Ctx
from ..db import utcnow
from ..models import (
    AiConversation,
    Asset,
    AutomationRun,
    EphemeralState,
    IdempotencyKey,
    InventoryItem,
    ItemAsset,
    LoginSession,
    Notification,
    OAuthClient,
    OAuthGrant,
    PendingAction,
    PrintJob,
    Product,
    Receipt,
    Recipe,
)
from . import files

RETENTION = {"receipt_days": 365, "capture_days": 7, "conversation_days": 180}


def retention(ctx: Ctx) -> dict[str, int]:
    return RETENTION | (ctx.household.settings.get("retention") or {})


async def clean_household(ctx: Ctx) -> int:
    """Löscht abgelaufene und verwaiste Dateien sowie alte Verläufe."""
    keep, now, removed = retention(ctx), utcnow(), 0
    used = (select(Product.image_id).where(Product.image_id.is_not(None), Product.household_id == ctx.hid)
            .union(select(Recipe.image_id).where(Recipe.image_id.is_not(None), Recipe.household_id == ctx.hid),
                   select(InventoryItem.image_id).where(InventoryItem.image_id.is_not(None), InventoryItem.household_id == ctx.hid),
                   select(ItemAsset.asset_id).where(ItemAsset.household_id == ctx.hid)))
    stale = select(Asset).where(Asset.id.not_in(used), Asset.created_at < now - timedelta(days=1), (
        (Asset.expires_at < now) | ((Asset.purpose == "receipt") & (Asset.created_at < now - timedelta(days=keep["receipt_days"])))
        | ((Asset.purpose == "capture") & (Asset.created_at < now - timedelta(days=keep["capture_days"])))
        | ((Asset.purpose == "chat") & (Asset.created_at < now - timedelta(days=keep["conversation_days"] + 30)))
        | (Asset.purpose.in_(("product", "recipe", "item", "document")) & (Asset.created_at < now - timedelta(days=30)))))
    for asset in (await ctx.db.scalars(stale.limit(500))).all():
        await files.remove(ctx, asset)
        removed += 1
    await ctx.db.execute(delete(Receipt).where(Receipt.status.in_(("pending", "ready", "failed", "discarded")), Receipt.created_at < now - timedelta(days=30)))
    await ctx.db.execute(delete(AiConversation).where(AiConversation.updated_at < now - timedelta(days=keep["conversation_days"])))
    await ctx.db.execute(delete(PendingAction).where(PendingAction.created_at < now - timedelta(days=90)))
    await ctx.db.execute(delete(Notification).where(Notification.created_at < now - timedelta(days=90)))
    await ctx.db.execute(delete(AutomationRun).where(AutomationRun.created_at < now - timedelta(days=400)))
    await ctx.db.execute(delete(PrintJob).where(PrintJob.created_at < now - timedelta(days=180)))
    await ctx.db.execute(delete(IdempotencyKey).where(IdempotencyKey.created_at < now - timedelta(days=2)))
    return removed


async def clean_global(db: AsyncSession) -> None:
    now = utcnow()
    await db.execute(delete(EphemeralState).where(EphemeralState.expires_at < now))
    await db.execute(delete(LoginSession).where(LoginSession.expires_at < now))
    await db.execute(text("DELETE FROM rate_bucket WHERE (\"window\" + 1)::bigint * split_part(key, ':', -1)::int < extract(epoch FROM now())"))
    await db.execute(delete(OAuthGrant).where(OAuthGrant.access_hash.is_(None), OAuthGrant.created_at < now - timedelta(days=1)))
    await db.execute(delete(OAuthClient).where(OAuthClient.created_at < now - timedelta(days=30), OAuthClient.client_id.not_in(select(OAuthGrant.client_id))))


async def backup_status() -> dict[str, Any]:
    path = anyio.Path(get_settings().backup_status_file)
    try:
        return {"available": True, **json.loads(await path.read_text())}
    except (OSError, ValueError):
        return {"available": False}
