"""Automatisierungen.

Der Zeitplaner wertet die Regeln minütlich aus. Ereignisse kommen aus dem Buchungsjournal und aus den
Beständen, nicht aus flüchtigen Signalen; ein Neustart verliert deshalb nichts. Jedes Ereignis trägt
einen Schlüssel, der in automation_run eindeutig ist und doppelte Ausführung verhindert.
"""

import hashlib
import hmac
import json
import logging
import uuid
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from ..context import Ctx
from ..db import utcnow, uuid7
from ..errors import AppError, Invalid, NotFound
from ..models import Automation, AutomationRun, Household, InventoryItem, Product, StockLot, StockMovement
from ..security import get_secret, new_token, set_secret
from . import analytics, catalog, notifications, shopping

log = logging.getLogger("inventra.automation")

TRIGGERS = {
    "product_added": "Produkt eingebucht", "product_frozen": "Produkt eingefroren", "product_opened": "Produkt geöffnet",
    "stock_low": "Mindestbestand unterschritten", "best_before_near": "MHD rückt näher", "use_by_near": "Verbrauchsdatum rückt näher",
    "warranty_expiring": "Garantie läuft aus", "maintenance_due": "Wartung fällig", "schedule": "Zeitplan",
}
ACTIONS = {
    "notify": "Benachrichtigen", "shopping_add": "Auf die Einkaufsliste setzen", "print_label": "Etikett drucken",
    "ai_analysis": "KI-Auswertung erstellen", "report": "Wochenbericht senden", "webhook": "Webhook aufrufen",
}
MOVES = {"product_added": "intake", "product_frozen": "freeze", "product_opened": "open"}
DEFAULTS: list[tuple[str, str, dict[str, Any], str, dict[str, Any]]] = [
    ("Lebensmittel laufen bald ab", "best_before_near", {}, "notify", {}),
    ("Verbrauchsdatum fast erreicht", "use_by_near", {}, "notify", {}),
    ("Mindestbestand unterschritten", "stock_low", {}, "notify", {}),
    ("Garantie läuft aus", "warranty_expiring", {"days": 30}, "notify", {}),
    ("Wartung fällig", "maintenance_due", {}, "notify", {}),
]


@dataclass
class Event:
    key: str
    text: str
    link: str = "/"
    product_id: uuid.UUID | None = None
    lot_id: uuid.UUID | None = None
    data: dict[str, Any] = field(default_factory=dict)


def seed(ctx_household: Household, user_id: uuid.UUID | None) -> list[Automation]:
    return [Automation(household_id=ctx_household.id, name=n, trigger=t, conditions=c, action=a, config=k, created_by=user_id, active=True) for n, t, c, a, k in DEFAULTS]


def _validate(trigger: str, conditions: dict[str, Any], action: str, config: dict[str, Any]) -> None:
    if trigger not in TRIGGERS or action not in ACTIONS:
        raise Invalid("Unbekannter Auslöser oder unbekannte Aktion.")
    if trigger == "schedule":
        try:
            time.fromisoformat(str(conditions.get("time", "")))
        except ValueError as exc:
            raise Invalid("Der Zeitplan braucht eine Uhrzeit.", field="time") from exc
        if any(d not in range(7) for d in conditions.get("weekdays", [])):
            raise Invalid("Ungültiger Wochentag.")
        if action in ("print_label", "shopping_add") and not (action == "shopping_add" and config.get("name")):
            raise Invalid("Diese Aktion braucht einen Auslöser mit Produktbezug.")
    if action in ("print_label",) and trigger in ("stock_low", "warranty_expiring", "maintenance_due"):
        raise Invalid("Zu diesem Auslöser gibt es keinen Bestand, für den ein Etikett gedruckt werden könnte.")
    if action == "shopping_add" and trigger in ("warranty_expiring", "maintenance_due"):
        raise Invalid("Diese Aktion braucht einen Auslöser mit Produktbezug.")
    if action == "webhook" and not str(config.get("url", "")).startswith(("https://", "http://")):
        raise Invalid("Der Webhook braucht eine vollständige Adresse.", field="url")
    days = conditions.get("days")
    if days is not None and not (isinstance(days, int) and 0 <= days <= 365):
        raise Invalid("Die Tage müssen zwischen 0 und 365 liegen.", field="days")


async def get(ctx: Ctx, automation_id: uuid.UUID) -> Automation:
    row = await ctx.db.scalar(select(Automation).where(Automation.id == automation_id))
    if row is None:
        raise NotFound("Diese Automatisierung gibt es nicht.")
    return row


async def save(ctx: Ctx, values: dict[str, Any], automation_id: uuid.UUID | None = None) -> tuple[Automation, str | None]:
    """Liefert bei neuen Webhooks zusätzlich einmalig das Signaturgeheimnis."""
    ctx.require_write()
    if values.get("action") == "webhook" or automation_id:
        ctx.require_admin()
    row = await get(ctx, automation_id) if automation_id else Automation(household_id=ctx.hid, id=uuid7(), name="", trigger="", action="", conditions={}, config={}, active=True, created_by=ctx.uid)
    for key in ("name", "trigger", "conditions", "action", "config", "active"):
        if values.get(key) is not None:
            setattr(row, key, values[key])
    row.name = " ".join((row.name or "").split())[:120] or TRIGGERS.get(row.trigger, "Automatisierung")
    _validate(row.trigger, row.conditions, row.action, row.config)
    if automation_id is None:
        ctx.db.add(row)
        await ctx.db.flush()
    secret = None
    if row.action == "webhook" and not await get_secret(ctx.db, f"webhook:{row.id}"):
        secret = new_token("whsec_")
        await set_secret(ctx.db, ctx.hid, f"webhook:{row.id}", secret)
    ctx.audit("automation.save", "automation", row.id, name=row.name)
    await ctx.changed("automations")
    return row, secret


async def remove(ctx: Ctx, automation_id: uuid.UUID) -> None:
    ctx.require_admin()
    row = await get(ctx, automation_id)
    await set_secret(ctx.db, ctx.hid, f"webhook:{row.id}", None)
    await ctx.db.delete(row)
    ctx.audit("automation.delete", "automation", automation_id, name=row.name)
    await ctx.changed("automations")


def _filters(cond: dict[str, Any]) -> list[Any]:
    out = []
    if cond.get("kind"):
        out.append(Product.kind == cond["kind"])
    if cond.get("category_id"):
        out.append(Product.category_id == uuid.UUID(cond["category_id"]))
    if cond.get("product_id"):
        out.append(Product.id == uuid.UUID(cond["product_id"]))
    return out


async def _events(ctx: Ctx, a: Automation) -> list[Event]:
    cond = a.conditions
    if a.trigger in MOVES:
        since = max(a.created_at, utcnow() - timedelta(days=1))
        reversal = StockMovement.__table__.alias("rev")
        stmt = (select(StockMovement, Product).join(Product, Product.id == StockMovement.product_id)
                .where(StockMovement.kind == MOVES[a.trigger], StockMovement.occurred_at > since, *_filters(cond),
                       ~select(reversal.c.id).where(reversal.c.reverses_id == StockMovement.id).exists()).order_by(StockMovement.occurred_at).limit(500))
        if cond.get("location_id"):
            stmt = stmt.where(StockMovement.to_location_id == uuid.UUID(cond["location_id"]))
        return [Event(f"move:{m.id}", f"{p.name}, {(m.moved_quantity or m.quantity).normalize():f} {p.unit}", f"/inventar/{p.id}", p.id, m.lot_id)
                for m, p in await ctx.db.execute(stmt)]
    if a.trigger in ("best_before_near", "use_by_near"):
        wanted = "use_by" if a.trigger == "use_by_near" else "best_before"
        rows = await catalog.lots(ctx, expiring_within=cond.get("days", 60), limit=500)
        result = []
        for lot in rows:
            if lot["kind"] != "food" or (lot["date_type"] == "use_by") != (wanted == "use_by"):
                continue
            if cond.get("days") is None and lot["expiry_status"] not in ("soon", "expired", "unsafe"):
                continue  # ohne eigene Angabe gelten die Warnfristen von Produkt und Kategorie
            if cond.get("location_id") and str(lot["location_id"]) != cond["location_id"]:
                continue
            if cond.get("product_id") and str(lot["product_id"]) != cond["product_id"]:
                continue
            left = lot["days_left"]
            when = "heute" if left == 0 else "morgen" if left == 1 else f"in {left} Tagen" if left > 0 else f"seit {-left} Tag{'en' if left < -1 else ''} überschritten"
            result.append(Event(f"exp:{lot['id']}:{lot['expires_on']}", f"{lot['product_name']} ({when})", f"/inventar/{lot['product_id']}?lot={lot['id']}", lot["product_id"], lot["id"], {"days_left": left}))
        return result
    if a.trigger == "stock_low":
        rows, _ = await catalog.overview(ctx, state="low", kind=cond.get("kind"), limit=500)
        last: dict[Any, Any] = dict((await ctx.db.execute(select(StockMovement.product_id, func.max(StockMovement.occurred_at)).where(StockMovement.kind == "intake").group_by(StockMovement.product_id))).all())
        return [Event(f"low:{p['id']}:{last.get(p['id'], '-')}", f"{p['name']}: noch {p['quantity'].normalize():f} {p['unit']}", f"/inventar/{p['id']}", p["id"],
                      data={"quantity": str(max((p["target_stock"] or p["min_stock"]) - p["quantity"], Decimal(1)))})
                for p in rows if not cond.get("category_id") or str(p["category_id"]) == cond["category_id"]]
    if a.trigger in ("warranty_expiring", "maintenance_due"):
        column = InventoryItem.warranty_until if a.trigger == "warranty_expiring" else InventoryItem.next_maintenance
        limit = ctx.today + timedelta(days=cond.get("days", 30 if a.trigger == "warranty_expiring" else 0))
        due_items = select(InventoryItem).where(InventoryItem.status == "active", column.is_not(None), column <= limit)
        if a.trigger == "warranty_expiring":
            due_items = due_items.where(column >= ctx.today)
        events = []
        for item in await ctx.db.scalars(due_items):
            due = item.warranty_until if a.trigger == "warranty_expiring" else item.next_maintenance
            assert due
            events.append(Event(f"{a.trigger}:{item.id}:{due}", f"{item.name} ({due:%d.%m.%Y})", f"/gegenstaende/{item.id}"))
        return events
    now = datetime.now(ZoneInfo(ctx.household.timezone))
    weekdays = cond.get("weekdays") or list(range(7))
    due_at = datetime.combine(now.date(), time.fromisoformat(cond["time"]), now.tzinfo)
    if now.weekday() in weekdays and due_at <= now < due_at + timedelta(hours=6) and a.created_at <= due_at:
        return [Event(f"time:{now.date()}", TRIGGERS["schedule"])]
    return []


async def report_text(ctx: Ctx) -> str:
    week = await analytics.consumption(ctx, 7)
    lots = await catalog.lots(ctx, expiring_within=7, limit=200)
    _, low = await catalog.overview(ctx, state="low", limit=1)
    used, thrown = sum(w["consume"] for w in week["weeks"]), sum(w["waste"] for w in week["weeks"])
    names = ", ".join(dict.fromkeys(x["product_name"] for x in lots[:5]))
    parts = [f"{used} Entnahmen, {thrown} Entsorgungen in den letzten sieben Tagen.", f"{len(lots)} Bestände laufen in den nächsten sieben Tagen ab" + (f": {names}." if names else "."),
             f"{low} Produkte liegen unter dem Mindestbestand."]
    return "\n".join(parts)


async def _act(ctx: Ctx, a: Automation, events: list[Event], run_key: str) -> str:
    cfg = a.config
    if a.action in ("notify", "report", "ai_analysis"):
        kind = {"stock_low": "stock", "best_before_near": "expiry", "use_by_near": "expiry", "warranty_expiring": "warranty", "maintenance_due": "warranty"}.get(a.trigger, "automation")
        if a.action == "report":
            title, body, link = cfg.get("title") or "Wochenbericht", await report_text(ctx), "/analysen"
        elif a.action == "ai_analysis":
            from ..ai import insights

            title, body, link = cfg.get("title") or a.name, await insights.analyse(ctx, str(cfg.get("prompt", "")), [e.text for e in events]), "/analysen"
        else:
            title = cfg.get("title") or a.name
            shown = [e.text for e in events[:6] if a.trigger != "schedule"]
            body = str(cfg.get("message") or "") + ("\n" if cfg.get("message") and shown else "") + "\n".join(shown)
            if len(events) > 6:
                body += f"\nund {len(events) - 6} weitere"
            link = events[0].link if len(events) == 1 else {"expiry": "/inventar?status=bald", "stock": "/inventar?status=niedrig", "warranty": "/gegenstaende"}.get(kind, "/")
        count = await notifications.send(ctx, kind=kind, title=title, body=body, link=link, dedupe=f"auto:{a.id}:{run_key}")
        return f"{count} Benachrichtigung{'en' if count != 1 else ''}"
    if a.action == "shopping_add":
        list_id = uuid.UUID(cfg["list_id"]) if cfg.get("list_id") else None
        open_ids = {i["product_id"] for x in await shopping.lists(ctx) for i in await shopping.items(ctx, x["id"]) if not i["checked"]}
        added = 0
        if a.trigger == "schedule":
            await shopping.add(ctx, list_id=list_id, name=cfg["name"], quantity=Decimal(str(cfg.get("quantity", 1))), source="recurring")
            return "1 Eintrag"
        for e in {e.product_id: e for e in events}.values():
            if e.product_id not in open_ids:
                await shopping.add(ctx, list_id=list_id, product_id=e.product_id, quantity=Decimal(e.data.get("quantity", "1")), source="stock")
                added += 1
        return f"{added} Einträge auf der Einkaufsliste"
    if a.action == "print_label":
        from . import labels

        lot_ids = [e.lot_id for e in events if e.lot_id]
        existing = [x for x in lot_ids if await ctx.db.scalar(select(StockLot.id).where(StockLot.id == x, StockLot.quantity > 0))]
        if not existing:
            return "Kein Bestand mehr vorhanden"
        job = await labels.create_job(ctx, lot_ids=existing, template_id=uuid.UUID(cfg["template_id"]) if cfg.get("template_id") else None,
                                      printer_id=uuid.UUID(cfg["printer_id"]) if cfg.get("printer_id") else None, copies=int(cfg.get("copies", 1)))
        if job.printer_id:
            ctx.later("print_job", job_id=str(job.id), household_id=str(ctx.hid))
        return f"{len(existing)} Etiketten"
    ctx.later("webhook", household_id=str(ctx.hid), automation_id=str(a.id), key=run_key,
              events=[{"text": e.text, "link": e.link, "product_id": str(e.product_id) if e.product_id else None, "lot_id": str(e.lot_id) if e.lot_id else None} for e in events[:100]])
    return "Webhook eingereiht"


async def run(ctx: Ctx, a: Automation) -> int:
    """Verarbeitet alle neuen Ereignisse einer Regel gebündelt. Gibt die Anzahl neuer Ereignisse zurück."""
    fresh = []
    for event in await _events(ctx, a):
        inserted = await ctx.db.execute(insert(AutomationRun).values(id=uuid7(), household_id=ctx.hid, automation_id=a.id, dedupe_key=event.key[:200], status="done", detail=event.text)
                                        .on_conflict_do_nothing(index_elements=["automation_id", "dedupe_key"]).returning(AutomationRun.id))
        if run_id := inserted.scalar_one_or_none():
            fresh.append((run_id, event))
    if not fresh:
        return 0
    key = hashlib.sha256("|".join(e.key for _, e in fresh).encode()).hexdigest()[:24]
    try:
        async with ctx.db.begin_nested():
            detail, status = await _act(ctx, a, [e for _, e in fresh], key), "done"
    except AppError as exc:
        detail, status = exc.message, "failed"
        log.warning("Automatisierung %s fehlgeschlagen: %s", a.id, exc.code)
    for run_id, event in fresh:
        row = await ctx.db.scalar(select(AutomationRun).where(AutomationRun.id == run_id))
        if row:
            row.status, row.detail = status, f"{event.text} · {detail}"[:1000]
    a.last_run_at = utcnow()
    await ctx.changed("automations")
    return len(fresh)


async def call_webhook(ctx: Ctx, automation_id: uuid.UUID, key: str, events: list[dict[str, Any]]) -> int:
    from .. import netguard

    a = await get(ctx, automation_id)
    body = json.dumps({"id": key, "automation": a.name, "trigger": a.trigger, "household": str(ctx.hid), "sent_at": utcnow().isoformat(), "events": events}, ensure_ascii=False).encode()
    secret = await get_secret(ctx.db, f"webhook:{a.id}") or ""
    status, _, _, _ = await netguard.request("POST", a.config["url"], allow_private=bool(ctx.household.settings.get("webhook_private", False)), max_bytes=100_000, content=body, redirects=0, headers={
        "Content-Type": "application/json", "X-Inventra-Signature": "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest(), "X-Inventra-Delivery": key})
    return status


async def history(ctx: Ctx, automation_id: uuid.UUID, limit: int = 30) -> list[AutomationRun]:
    await get(ctx, automation_id)
    return list(await ctx.db.scalars(select(AutomationRun).where(AutomationRun.automation_id == automation_id).order_by(AutomationRun.created_at.desc()).limit(limit)))
