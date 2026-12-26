"""Anthropic-Anbindung: Modellwahl, Budget, Verbrauchserfassung, Fehlerübersetzung."""

import base64
import hashlib
import logging
from datetime import datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import anthropic
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select, text

from ..config import get_settings
from ..context import Ctx
from ..db import session_scope
from ..errors import AppError
from ..models import AiUsage
from ..security import get_secret

log = logging.getLogger("inventra.ai")

# USD je Million Tokens: Eingabe, Ausgabe, Cache lesen, Cache schreiben. Stand 12/2026, in den Einstellungen überschreibbar.
PRICES: dict[str, tuple[str, str, str, str]] = {
    "claude-haiku-5-5": ("0.10", "0.50", "0.01", "0.125"),
    "claude-haiku-4-5": ("1", "5", "0.10", "1.25"),
    "claude-sonnet-5-6": ("2", "10", "0.10", "2.5"),
    "claude-sonnet-5-5": ("2", "10", "0.20", "2.5"),
    "claude-opus-5-6": ("4", "20", "0.20", "5"),
    "claude-opus-5-5": ("4", "20", "0.40", "5"),
}
FALLBACK_PRICE = ("10", "50", "1", "12.5")  # unbekanntes Modell: vorsichtig hoch ansetzen
# Vorab reservierte Obergrenze je Aufruf, damit parallele Aufrufe das Budget nicht überziehen
RESERVE = {"fast": Decimal("0.01"), "vision": Decimal("0.08"), "chat": Decimal("0.10"), "expert": Decimal("0.25")}


class AiUnavailable(AppError):
    status = 503
    code = "ai_unavailable"


class AiBudgetExceeded(AppError):
    status = 402
    code = "ai_budget_exceeded"


def model_for(ctx: Ctx, tier: str) -> str:
    s = get_settings()
    default = {"fast": s.ai_model_fast, "vision": s.ai_model_vision, "chat": s.ai_model_chat, "expert": s.ai_model_expert}[tier]
    return str((ctx.household.settings.get("ai_models") or {}).get(tier) or default)


async def api_key(ctx: Ctx) -> str | None:
    return await get_secret(ctx.db, "anthropic_api_key") or get_settings().anthropic_api_key or None


async def client(ctx: Ctx) -> anthropic.AsyncAnthropic:
    key = await api_key(ctx)
    if not ctx.household.settings.get("ai_enabled", True):
        raise AiUnavailable("Die KI-Funktionen sind in den Einstellungen ausgeschaltet.", code="ai_disabled")
    if not key:
        raise AiUnavailable("Es ist noch kein Anthropic-Schlüssel hinterlegt. Ein Administrator kann ihn unter Einstellungen → KI eintragen.", code="ai_not_configured")
    return anthropic.AsyncAnthropic(api_key=key, base_url=get_settings().anthropic_base_url or None, timeout=120.0, max_retries=2)


def budget_limit(ctx: Ctx) -> Decimal:
    return Decimal(str(ctx.household.settings.get("ai_budget_usd", get_settings().ai_monthly_budget_usd)))


def month_start(ctx: Ctx) -> datetime:
    return datetime.now(ZoneInfo(ctx.household.timezone)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)


async def spent(ctx: Ctx) -> Decimal:
    return Decimal(await ctx.db.scalar(select(func.coalesce(func.sum(AiUsage.cost_usd), 0)).where(AiUsage.created_at >= month_start(ctx))) or 0)


async def reserve(ctx: Ctx, tier: str, task: str) -> Any:
    """Bucht die Obergrenze vor dem Aufruf in eigener Transaktion; settle() ersetzt sie durch den echten Betrag."""
    amount = RESERVE[tier]
    async with session_scope(ctx.hid) as db:
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"ai-budget:{ctx.hid}"})
        used = Decimal(await db.scalar(select(func.coalesce(func.sum(AiUsage.cost_usd), 0)).where(AiUsage.created_at >= month_start(ctx))) or 0)
        if used + amount > budget_limit(ctx):
            raise AiBudgetExceeded(f"Das KI-Budget von {budget_limit(ctx):.2f} USD für diesen Monat ist ausgeschöpft. Alle anderen Funktionen laufen normal weiter.")
        row = AiUsage(household_id=ctx.hid, user_id=ctx.uid, task=task, model=model_for(ctx, tier), cost_usd=amount, ok=False)
        db.add(row)
        await db.flush()
        return row.id


def cost(model: str, usage: Any) -> Decimal:
    base = next((v for k, v in PRICES.items() if model.startswith(k)), FALLBACK_PRICE)
    pin, pout, pread, pwrite = (Decimal(x) for x in base)
    total = (usage.input_tokens * pin + usage.output_tokens * pout + (usage.cache_read_input_tokens or 0) * pread + (usage.cache_creation_input_tokens or 0) * pwrite)
    return (total / 1_000_000).quantize(Decimal("0.000001"))


async def settle(ctx: Ctx, usage_id: Any, model: str, usage: Any | None) -> None:
    async with session_scope(ctx.hid) as db:
        row = await db.scalar(select(AiUsage).where(AiUsage.id == usage_id))
        if row is None:
            return
        if usage is None:
            row.cost_usd = Decimal(0)
            return
        row.model, row.ok = model, True
        row.input_tokens, row.output_tokens = usage.input_tokens, usage.output_tokens
        row.cache_read_tokens, row.cache_write_tokens = usage.cache_read_input_tokens or 0, usage.cache_creation_input_tokens or 0
        row.cost_usd = cost(model, usage)


def translate(exc: Exception) -> AppError:
    if isinstance(exc, AppError):
        return exc
    if isinstance(exc, anthropic.AuthenticationError | anthropic.PermissionDeniedError):
        return AiUnavailable("Der hinterlegte Anthropic-Schlüssel wird nicht akzeptiert. Bitte in den Einstellungen prüfen.", code="ai_key_invalid")
    if isinstance(exc, anthropic.NotFoundError):
        return AiUnavailable("Das eingestellte KI-Modell ist nicht verfügbar. Bitte in den Einstellungen prüfen.", code="ai_model_missing")
    if isinstance(exc, anthropic.RateLimitError):
        return AiUnavailable("Der KI-Dienst ist gerade ausgelastet. Bitte versuche es in einer Minute erneut.", code="ai_rate_limited")
    if isinstance(exc, anthropic.APIConnectionError | anthropic.APIStatusError):
        log.warning("Anthropic-Fehler: %s", type(exc).__name__)
        return AiUnavailable("Der KI-Dienst ist gerade nicht erreichbar. Du kannst alles auch von Hand erfassen.")
    if isinstance(exc, ValidationError | ValueError):
        return AiUnavailable("Die KI hat keine verwertbare Antwort geliefert. Bitte versuche es erneut.", code="ai_bad_output")
    log.exception("Unerwarteter KI-Fehler", exc_info=exc)
    return AiUnavailable("Die KI-Anfrage ist fehlgeschlagen.")


def image_block(data: bytes, mime: str) -> dict[str, Any]:
    kind = "document" if mime == "application/pdf" else "image"
    return {"type": kind, "source": {"type": "base64", "media_type": mime, "data": base64.standard_b64encode(data).decode()}}


async def structured[T: BaseModel](ctx: Ctx, tier: str, task: str, schema: type[T], system: str, content: list[dict[str, Any]], *,
                                  max_tokens: int = 8000, effort: str = "low") -> T:
    """Ein Aufruf mit garantiertem Schema. Identische Anfragen werden 24 Stunden aus dem Speicher beantwortet."""
    from ..security import get_state, put_state

    model = model_for(ctx, tier)
    digest = hashlib.sha256(repr((model, task, system, content)).encode()).hexdigest()[:40]
    cache_key = f"ai:{ctx.hid}:{digest}"
    async with session_scope(unscoped=True) as db:
        if hit := await get_state(db, cache_key):
            return schema.model_validate(hit)
    api = await client(ctx)
    usage_id = await reserve(ctx, tier, task)
    usage = None
    try:
        for attempt in (1, 2):
            response = await api.messages.parse(
                model=model, max_tokens=max_tokens, system=system, output_format=schema, output_config={"effort": effort},  # type: ignore[arg-type,typeddict-item]
                messages=[{"role": "user", "content": content}],  # type: ignore[misc,list-item]
            )
            usage = _merge(usage, response.usage)
            if response.stop_reason == "end_turn" and response.parsed_output is not None:
                result = response.parsed_output
                async with session_scope(unscoped=True) as db:
                    await put_state(db, cache_key, result.model_dump(mode="json"), minutes=24 * 60)
                return result
            if response.stop_reason == "refusal":
                raise AiUnavailable("Die KI hat diese Anfrage abgelehnt.", code="ai_refused")
            if attempt == 2 or response.stop_reason != "schema_enforcement_failed":
                break
        raise ValueError("keine verwertbare Ausgabe")
    except Exception as exc:
        raise translate(exc) from exc
    finally:
        await settle(ctx, usage_id, model, usage)


class _Usage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_input_tokens: int = 0
    cache_creation_input_tokens: int = 0


def _merge(a: Any, b: Any) -> _Usage:
    out = _Usage()
    for part in (a, b):
        if part is not None:
            for key in _Usage.model_fields:
                setattr(out, key, getattr(out, key) + (getattr(part, key) or 0))
    return out
