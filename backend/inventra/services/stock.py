"""Bestandsführung.

Grundregeln:
- Jede Änderung läuft über dieses Modul und erzeugt eine Journalzeile (StockMovement).
- Das Produkt wird vor jeder Buchung gesperrt. Parallele Buchungen auf dasselbe Produkt laufen
  damit nacheinander; der Bestand kann nicht negativ werden.
- Alles, was ein Benutzer in einem Schritt auslöst, teilt sich eine operation_id und lässt sich
  gemeinsam stornieren.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select

from ..context import Ctx
from ..db import utcnow, uuid7
from ..errors import Conflict, Invalid, NotFound
from ..models import Location, Product, StockLot, StockMovement, StockUnit, Supplier
from ..units import q, require_stock_quantity
from . import expiry, numbers

SNAPSHOT = ("quantity", "location_id", "printed_on", "expires_on", "expires_basis", "date_type", "opened_on", "frozen_on", "thawed_on")
_DATES = {"printed_on", "expires_on", "opened_on", "frozen_on", "thawed_on"}
TOPICS = ("stock", "products", "dashboard")


@dataclass
class Operation:
    id: uuid.UUID = field(default_factory=uuid7)
    lots: list[StockLot] = field(default_factory=list)
    movements: list[StockMovement] = field(default_factory=list)
    product: Product | None = None


def _snapshot(lot: StockLot) -> dict[str, Any]:
    return {k: (str(v) if (v := getattr(lot, k)) is not None else None) for k in SNAPSHOT}


async def lock_product(ctx: Ctx, product_id: uuid.UUID) -> Product:
    product = await ctx.db.scalar(
        select(Product).where(Product.id == product_id).with_for_update().execution_options(populate_existing=True)
    )
    if product is None:
        raise NotFound("Dieses Produkt gibt es nicht.")
    return product


async def _lot(ctx: Ctx, lot_id: uuid.UUID) -> tuple[Product, StockLot]:
    product_id = await ctx.db.scalar(select(StockLot.product_id).where(StockLot.id == lot_id))
    if product_id is None:
        raise NotFound("Dieser Bestand existiert nicht.")
    product = await lock_product(ctx, product_id)
    lot = await ctx.db.scalar(
        select(StockLot).where(StockLot.id == lot_id).execution_options(populate_existing=True)
    )
    assert lot is not None
    return product, lot


async def _check_location(ctx: Ctx, location_id: uuid.UUID | None) -> Location | None:
    if location_id is None:
        return None
    location = await ctx.db.scalar(select(Location).where(Location.id == location_id))
    if location is None:
        raise NotFound("Diesen Lagerort gibt es nicht.")
    return location


def _record(ctx: Ctx, op: Operation, lot: StockLot, kind: str, delta: Decimal, before: dict[str, Any], **kw: Any) -> StockMovement:
    lot.version = (lot.version or 0) + 1
    move = StockMovement(
        household_id=ctx.hid, operation_id=op.id, kind=kind, product_id=lot.product_id, lot_id=lot.id,
        quantity=delta, before=before, lot_version=lot.version, unit_price=lot.unit_price,
        user_id=ctx.uid, source=ctx.source, **kw,
    )
    ctx.db.add(move)
    op.movements.append(move)
    if lot not in op.lots:
        op.lots.append(lot)
    return move


async def _finish(ctx: Ctx, op: Operation, product: Product) -> Operation:
    product.last_used_at = utcnow()
    op.product = product
    await ctx.db.flush()
    await ctx.changed(*TOPICS)
    return op


def _split(ctx: Ctx, lot: StockLot, quantity: Decimal) -> StockLot:
    """Trennt eine Teilmenge als eigene Charge ab (für Umlagern, Einfrieren, Öffnen von Teilmengen)."""
    part = StockLot(
        id=uuid7(), household_id=ctx.hid, product_id=lot.product_id, location_id=lot.location_id, quantity=Decimal(0),
        initial_quantity=quantity, unit_price=lot.unit_price, date_type=lot.date_type, printed_on=lot.printed_on,
        expires_on=lot.expires_on, expires_basis=lot.expires_basis, produced_on=lot.produced_on,
        purchased_on=lot.purchased_on, opened_on=lot.opened_on, frozen_on=lot.frozen_on, thawed_on=lot.thawed_on,
        lot_number=lot.lot_number, supplier_id=lot.supplier_id, purchase_id=lot.purchase_id, note=lot.note, version=0,
    )
    part.unit = None
    ctx.db.add(part)
    return part


async def intake(
    ctx: Ctx,
    product_id: uuid.UUID,
    quantity: Decimal,
    *,
    unit: str | None = None,
    location_id: uuid.UUID | None = None,
    printed_on: date | None = None,
    date_type: str | None = None,
    unit_price: Decimal | None = None,
    purchased_on: date | None = None,
    produced_on: date | None = None,
    frozen_on: date | None = None,
    opened_on: date | None = None,
    lot_number: str | None = None,
    supplier_id: uuid.UUID | None = None,
    purchase_id: uuid.UUID | None = None,
    note: str = "",
    serials: Sequence[str] = (),
    unit_numbers: Sequence[str] = (),
    individually: bool | None = None,
    operation: Operation | None = None,
) -> Operation:
    ctx.require_write()
    product = await lock_product(ctx, product_id)
    if product.archived:
        raise Conflict("Das Produkt ist archiviert. Aktiviere es zuerst wieder.")
    amount = require_stock_quantity(Decimal(quantity), unit, product)
    location = await _check_location(ctx, location_id or product.default_location_id)
    if supplier_id and not await ctx.db.scalar(select(Supplier.id).where(Supplier.id == supplier_id)):
        raise NotFound("Diesen Händler gibt es nicht.")
    if unit_price is not None and unit_price < 0:
        raise Invalid("Der Preis darf nicht negativ sein.")
    op = operation or Operation()
    single = individually if individually is not None else product.tracking in ("unit", "serial")
    if product.tracking == "serial" and len([s for s in serials if s.strip()]) != int(amount):
        raise Invalid("Bei diesem Produkt braucht jede Einheit eine Seriennummer.")
    if single:
        if amount != amount.to_integral_value() or amount > 200:
            raise Invalid("Einzeln gekennzeichnete Packungen brauchen eine ganze Stückzahl bis 200.")
        count = int(amount)
        manual = [await numbers.claim(ctx, n) for n in unit_numbers if n.strip()]
        if len(set(manual)) != len(manual) or len(manual) > count:
            raise Invalid("Die Inventarnummern sind doppelt oder passen nicht zur Menge.")
        issued = manual + (await numbers.allocate(ctx, "food" if product.kind == "food" else "household", count - len(manual)))
        portions = [Decimal(1)] * count
    else:
        issued, portions = [], [amount]

    purchased_on = purchased_on or ctx.today
    basis = "printed"
    if printed_on is None and product.default_shelf_days and product.date_type != "none":
        from datetime import timedelta

        printed_on, basis = purchased_on + timedelta(days=product.default_shelf_days), "rule"
    if frozen_on is None and location is not None and location.kind == "freezer" and product.kind == "food":
        frozen_on = ctx.today
    for index, portion in enumerate(portions):
        lot = StockLot(
            id=uuid7(), household_id=ctx.hid, product_id=product.id, location_id=location.id if location else None,
            quantity=portion, initial_quantity=portion, unit_price=unit_price, date_type=date_type or product.date_type,
            printed_on=printed_on, expires_basis=basis, purchased_on=purchased_on, produced_on=produced_on,
            frozen_on=frozen_on, opened_on=opened_on, lot_number=lot_number or None, supplier_id=supplier_id,
            purchase_id=purchase_id, note=note, version=0,
        )
        lot.expires_on, lot.expires_basis = expiry.effective(product, lot)
        lot.unit = None
        ctx.db.add(lot)
        await ctx.db.flush()
        if single:
            serial = serials[index].strip() if index < len(serials) else ""
            lot.unit = StockUnit(household_id=ctx.hid, lot_id=lot.id, number=issued[index], serial=serial or None)
        _record(ctx, op, lot, "intake", portion, {}, to_location_id=lot.location_id)
    return await _finish(ctx, op, product)


def _order(strategy: str) -> list[Any]:
    fifo = [StockLot.purchased_on.asc().nulls_last(), StockLot.created_at]
    if strategy == "fifo":
        return fifo
    # FEFO: Angebrochenes zuerst, dann nach Ablaufdatum
    return [StockLot.opened_on.is_(None), StockLot.expires_on.asc().nulls_last(), *fifo]


async def take(
    ctx: Ctx,
    product_id: uuid.UUID,
    quantity: Decimal,
    *,
    unit: str | None = None,
    kind: str = "consume",
    lot_id: uuid.UUID | None = None,
    location_id: uuid.UUID | None = None,
    strategy: str = "fefo",
    reason: str = "",
    operation: Operation | None = None,
) -> Operation:
    """Verbrauch (consume) oder Entsorgung (waste)."""
    ctx.require_write()
    if kind not in ("consume", "waste"):
        raise Invalid("Unbekannte Buchungsart.")
    product = await lock_product(ctx, product_id)
    amount = require_stock_quantity(Decimal(quantity), unit, product)
    stmt = select(StockLot).where(StockLot.product_id == product_id, StockLot.quantity > 0)
    if lot_id:
        stmt = stmt.where(StockLot.id == lot_id)
    if location_id:
        stmt = stmt.where(StockLot.location_id == location_id)
    lots = (await ctx.db.scalars(stmt.order_by(*_order(strategy)).execution_options(populate_existing=True))).all()
    if kind == "consume" and not lot_id:
        # Überschrittenes Verbrauchsdatum nie automatisch als verzehrt buchen
        safe = [x for x in lots if not (x.date_type == "use_by" and x.expires_on and x.expires_on < ctx.today)]
        if sum((x.quantity for x in safe), Decimal(0)) < amount <= sum((x.quantity for x in lots), Decimal(0)):
            raise Conflict(
                "Ein Teil des Bestands hat das Verbrauchsdatum überschritten. Bitte entsorge ihn oder wähle die Charge ausdrücklich aus.",
                code="use_by_passed",
            )
        lots = safe
    available = sum((x.quantity for x in lots), Decimal(0))
    if available < amount:
        raise Conflict(
            f"Nur {available.normalize():f} {product.unit} verfügbar.", code="insufficient_stock", available=str(available)
        )
    op = operation or Operation()
    rest = amount
    for lot in lots:
        if rest <= 0:
            break
        part = min(rest, lot.quantity)
        before = _snapshot(lot)
        lot.quantity = q(lot.quantity - part)
        _record(ctx, op, lot, kind, -part, before, from_location_id=lot.location_id, reason=reason)
        rest = q(rest - part)
    return await _finish(ctx, op, product)


async def _partial(ctx: Ctx, op: Operation, product: Product, lot: StockLot, quantity: Decimal | None, unit: str | None) -> StockLot:
    """Liefert die Charge, auf die ein Vorgang wirkt: die ganze oder eine abgetrennte Teilmenge."""
    if lot.quantity <= 0:
        raise Conflict("Von dieser Charge ist nichts mehr da.")
    if quantity is None:
        return lot
    amount = require_stock_quantity(Decimal(quantity), unit, product)
    if amount > lot.quantity:
        raise Conflict(f"Nur {lot.quantity.normalize():f} {product.unit} in dieser Charge.", code="insufficient_stock")
    if amount == lot.quantity:
        return lot
    part = _split(ctx, lot, amount)
    await ctx.db.flush()
    before_source, before_part = _snapshot(lot), _snapshot(part)
    lot.quantity = q(lot.quantity - amount)
    part.quantity = amount
    _record(ctx, op, lot, "split", -amount, before_source, reason="Teilmenge abgetrennt")
    _record(ctx, op, part, "split", amount, before_part, reason="Teilmenge abgetrennt")
    return part


async def transfer(
    ctx: Ctx, lot_id: uuid.UUID, to_location_id: uuid.UUID, quantity: Decimal | None = None, unit: str | None = None,
    operation: Operation | None = None,
) -> Operation:
    ctx.require_write()
    product, lot = await _lot(ctx, lot_id)
    target = await _check_location(ctx, to_location_id)
    assert target is not None
    if lot.location_id == target.id:
        raise Conflict("Der Bestand liegt bereits dort.")
    source = await _check_location(ctx, lot.location_id)
    op = operation or Operation()
    part = await _partial(ctx, op, product, lot, quantity, unit)
    before = _snapshot(part)
    origin, part.location_id = part.location_id, target.id
    kind = "transfer"
    if product.kind == "food":  # Gefrierschrank-Wechsel friert ein bzw. taut auf
        if target.kind == "freezer" and (part.frozen_on is None or part.thawed_on):
            part.frozen_on, part.thawed_on, kind = ctx.today, None, "freeze"
        elif source is not None and source.kind == "freezer" and target.kind != "freezer" and part.frozen_on:
            part.thawed_on, kind = ctx.today, "thaw"
        part.expires_on, part.expires_basis = expiry.effective(product, part)
    _record(ctx, op, part, kind, Decimal(0), before, moved_quantity=part.quantity, from_location_id=origin, to_location_id=target.id)
    return await _finish(ctx, op, product)


async def change_state(
    ctx: Ctx, lot_id: uuid.UUID, state: str, *, on: date | None = None, quantity: Decimal | None = None,
    unit: str | None = None, location_id: uuid.UUID | None = None, operation: Operation | None = None,
) -> Operation:
    """open, freeze oder thaw; optional nur für eine Teilmenge und mit Umlagerung."""
    ctx.require_write()
    if state not in ("open", "freeze", "thaw"):
        raise Invalid("Unbekannter Zustand.")
    product, lot = await _lot(ctx, lot_id)
    await _check_location(ctx, location_id)
    if state == "thaw" and not lot.frozen_on:
        raise Conflict("Diese Charge ist nicht eingefroren.")
    if state == "freeze" and lot.frozen_on and not lot.thawed_on:
        raise Conflict("Diese Charge ist bereits eingefroren.")
    if state == "open" and lot.opened_on:
        raise Conflict("Diese Charge ist bereits geöffnet.")
    op = operation or Operation()
    part = await _partial(ctx, op, product, lot, quantity, unit)
    before, origin, when = _snapshot(part), part.location_id, on or ctx.today
    if state == "open":
        part.opened_on = when
    elif state == "freeze":
        part.frozen_on, part.thawed_on = when, None
    else:
        part.thawed_on = when
    if location_id:
        part.location_id = location_id
    part.expires_on, part.expires_basis = expiry.effective(product, part)
    _record(ctx, op, part, state, Decimal(0), before, moved_quantity=part.quantity, from_location_id=origin, to_location_id=part.location_id)
    return await _finish(ctx, op, product)


async def adjust(ctx: Ctx, lot_id: uuid.UUID, counted: Decimal, reason: str = "", operation: Operation | None = None) -> Operation:
    """Inventurkorrektur auf den gezählten Wert."""
    ctx.require_write()
    if counted < 0:
        raise Invalid("Der gezählte Bestand darf nicht negativ sein.")
    product, lot = await _lot(ctx, lot_id)
    op, counted = operation or Operation(), q(counted)
    if counted != lot.quantity:
        before, delta = _snapshot(lot), counted - lot.quantity
        lot.quantity = counted
        _record(ctx, op, lot, "adjust", delta, before, reason=reason or "Inventur")
    elif lot not in op.lots:
        op.lots.append(lot)
    return await _finish(ctx, op, product)


async def edit_lot(ctx: Ctx, lot_id: uuid.UUID, changes: dict[str, Any]) -> Operation:
    """Korrigiert Angaben zur Charge (Datum, Preis, Notiz), ohne die Menge zu ändern."""
    ctx.require_write()
    product, lot = await _lot(ctx, lot_id)
    allowed = {"printed_on", "date_type", "unit_price", "purchased_on", "produced_on", "lot_number", "note", "supplier_id",
               "opened_on", "frozen_on", "thawed_on"}
    before = _snapshot(lot)
    for key, value in changes.items():
        if key not in allowed:
            raise Invalid(f"„{key}“ lässt sich hier nicht ändern.")
        setattr(lot, key, value)
    if "printed_on" in changes:
        lot.expires_basis = "printed"
    lot.expires_on, lot.expires_basis = expiry.effective(product, lot)
    op = Operation()
    _record(ctx, op, lot, "edit", Decimal(0), before, reason=", ".join(sorted(changes)))
    return await _finish(ctx, op, product)


RESTORES = ("open", "freeze", "thaw", "transfer", "edit")  # ihr Storno stellt auch Angaben der Charge wieder her


async def reverse(ctx: Ctx, operation_id: uuid.UUID) -> Operation:
    """Storniert einen Vorgang vollständig durch Gegenbuchungen oder gar nicht."""
    ctx.require_write()
    stmt = select(StockMovement).where(StockMovement.operation_id == operation_id)
    preview = (await ctx.db.scalars(stmt)).all()
    if not preview:
        raise NotFound("Diesen Vorgang gibt es nicht.")
    for product_id in sorted({m.product_id for m in preview}):  # feste Reihenfolge verhindert Deadlocks
        await lock_product(ctx, product_id)
    if any(m.kind == "reversal" for m in preview):
        raise Conflict("Eine Stornierung lässt sich nicht erneut stornieren.")
    if await ctx.db.scalar(select(StockMovement.id).where(StockMovement.reverses_id.in_([m.id for m in preview])).limit(1)):
        raise Conflict("Der Vorgang wurde bereits storniert.", code="already_reversed")
    op, product = Operation(), None
    restores = {m.lot_id for m in preview if m.kind in RESTORES}
    # Je Charge rückwärts nach ihrem Stand: Kennungen aus derselben Millisekunde haben keine verlässliche Reihenfolge
    for move in sorted(preview, key=lambda m: (m.lot_id, m.lot_version), reverse=True):
        lot = await ctx.db.scalar(select(StockLot).where(StockLot.id == move.lot_id).execution_options(populate_existing=False))
        assert lot is not None
        product = await ctx.db.scalar(select(Product).where(Product.id == move.product_id))
        before = _snapshot(lot)
        new_quantity = q(lot.quantity - move.quantity)
        if new_quantity < 0:
            raise Conflict("Der Bestand wurde seitdem weiter verbraucht; der Vorgang lässt sich nicht mehr stornieren.")
        if lot.id in restores and lot not in op.lots and lot.version != move.lot_version:
            raise Conflict("Diese Charge wurde seitdem verändert; der Vorgang lässt sich nicht mehr stornieren.")
        if move.kind in RESTORES:
            for key in SNAPSHOT:
                if key == "quantity":
                    continue
                raw = move.before.get(key)
                value: Any = raw
                if raw is not None and key in _DATES:
                    value = date.fromisoformat(raw)
                elif raw is not None and key == "location_id":
                    value = uuid.UUID(raw)
                setattr(lot, key, value)
        lot.quantity = new_quantity
        _record(
            ctx, op, lot, "reversal", -move.quantity, before, moved_quantity=move.moved_quantity,
            from_location_id=move.to_location_id, to_location_id=move.from_location_id, reverses_id=move.id,
            reason=f"Storno: {move.kind}",
        )
    assert product is not None
    ctx.audit("stock.reverse", "operation", operation_id)
    return await _finish(ctx, op, product)


async def merge_quantity(ctx: Ctx, product_id: uuid.UUID) -> Decimal:
    total = await ctx.db.scalar(select(func.coalesce(func.sum(StockLot.quantity), 0)).where(StockLot.product_id == product_id))
    return Decimal(total or 0)
