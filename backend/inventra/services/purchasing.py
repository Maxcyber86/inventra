"""Einkäufe und Kassenzettel: Buchung mehrerer Positionen in einer Transaktion, Schutz vor Doppelimport."""

import hashlib
import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select

from ..context import Ctx
from ..errors import Conflict, Invalid, NotFound
from ..models import Product, Purchase, PurchaseLine, Receipt, ReceiptAlias, Supplier
from . import catalog, stock


def fingerprint(supplier: str, purchased_on: date | str | None, total: Any, lines: list[dict[str, Any]]) -> str | None:
    """Erkennt denselben Bon auch auf einem neuen Foto: Händler, Datum, Summe und sortierte Einzelpreise."""
    if not purchased_on or total in (None, ""):
        return None
    prices = sorted(f"{Decimal(str(x['total'])):.2f}" for x in lines if x.get("total") not in (None, "") and x.get("kind", "product") == "product")
    basis = "|".join([catalog.fold(supplier or "").split(" ")[0], str(purchased_on), f"{Decimal(str(total)):.2f}", *prices])
    return hashlib.sha256(basis.encode()).hexdigest()


async def find_duplicate(ctx: Ctx, receipt: Receipt) -> Receipt | None:
    stmt = select(Receipt).where(Receipt.id != receipt.id, Receipt.status == "booked")
    if receipt.image_hash:
        found = await ctx.db.scalar(stmt.where(Receipt.image_hash == receipt.image_hash).limit(1))
        if found:
            return found
    return await ctx.db.scalar(stmt.where(Receipt.fingerprint == receipt.fingerprint).limit(1)) if receipt.fingerprint else None


async def match_line(ctx: Ctx, text: str, supplier_id: uuid.UUID | None) -> dict[str, Any]:
    """Ordnet einen Bontext zu: erst gelernte Zuordnung, dann Ähnlichkeit. Unsicheres bleibt als Vorschlag markiert."""
    folded = catalog.fold(text)
    alias = await ctx.db.scalar(select(ReceiptAlias).where(ReceiptAlias.text == folded, ReceiptAlias.supplier_id == supplier_id))
    if alias:
        product = await catalog.get(ctx, alias.product_id)
        if not product.archived:
            return {"product_id": product.id, "product_name": product.name, "confidence": 1.0, "alternatives": []}
    score = func.greatest(func.similarity(Product.search_text, folded), func.word_similarity(folded, Product.search_text) * 0.9)
    rows = (await ctx.db.execute(
        select(Product.id, Product.name, score.label("s")).where(Product.archived.is_(False), score > 0.28).order_by(score.desc()).limit(4))).all()
    if not rows:
        return {"product_id": None, "product_name": None, "confidence": 0.0, "alternatives": []}
    best = rows[0]
    sure = best.s >= 0.55
    return {"product_id": best.id if sure else None, "product_name": best.name if sure else None, "confidence": round(float(best.s), 2),
            "alternatives": [{"product_id": r.id, "name": r.name, "confidence": round(float(r.s), 2)} for r in rows]}


async def book(ctx: Ctx, lines: list[dict[str, Any]], *, supplier_id: uuid.UUID | None = None, supplier: str | None = None,
               purchased_on: date | None = None, total: Decimal | None = None, note: str = "", receipt_id: uuid.UUID | None = None) -> Purchase:
    """Alles oder nichts. Sperrt den Bon, damit zwei gleichzeitige Bestätigungen nicht doppelt buchen."""
    ctx.require_write()
    receipt = None
    if receipt_id:
        receipt = await ctx.db.scalar(select(Receipt).where(Receipt.id == receipt_id).with_for_update().execution_options(populate_existing=True))
        if receipt is None:
            raise NotFound("Diesen Kassenzettel gibt es nicht.")
        if receipt.status == "booked":
            raise Conflict("Dieser Kassenzettel wurde bereits eingebucht.", code="receipt_duplicate")
    if not lines:
        raise Invalid("Der Einkauf enthält keine Positionen.")
    if supplier and not supplier_id:
        row = await catalog.named(ctx, Supplier, supplier)
        supplier_id = row.id if row else None
    if supplier_id and not await ctx.db.scalar(select(Supplier.id).where(Supplier.id == supplier_id)):
        raise NotFound("Diesen Händler gibt es nicht.")
    purchased_on = purchased_on or ctx.today
    if purchased_on > ctx.today:
        raise Invalid("Das Einkaufsdatum liegt in der Zukunft.")
    if receipt:
        name = await ctx.db.scalar(select(Supplier.name).where(Supplier.id == supplier_id)) if supplier_id else ""
        receipt.fingerprint = fingerprint(name or "", purchased_on, total, lines)
        if duplicate := await find_duplicate(ctx, receipt):
            raise Conflict(f"Dieser Einkauf wurde am {duplicate.updated_at:%d.%m.%Y} bereits eingebucht.", code="receipt_duplicate", receipt_id=str(duplicate.id))
    op = stock.Operation()
    purchase = Purchase(household_id=ctx.hid, supplier_id=supplier_id, receipt_id=receipt_id, purchased_on=purchased_on,
                        total=total, note=note, operation_id=op.id, user_id=ctx.uid)
    ctx.db.add(purchase)
    await ctx.db.flush()
    booked = Decimal(0)
    # Produkte in fester Reihenfolge sperren, damit parallele Einkäufe sich nicht gegenseitig blockieren
    for line in sorted(lines, key=lambda x: str(x.get("product_id") or "")):
        kind = line.get("kind", "product")
        quantity = Decimal(line.get("quantity") or 1)
        line_total = Decimal(line["total"]) if line.get("total") is not None else None
        if kind == "product":
            product_id = line.get("product_id")
            if not product_id and line.get("new_product"):
                product_id = (await catalog.create(ctx, dict(line["new_product"]), codes=[line.get("barcode") or ""])).id
            if not product_id:
                raise Invalid(f"„{line.get('text', 'Position')}“ ist noch keinem Produkt zugeordnet.")
            before = len(op.movements)
            await stock.intake(ctx, product_id, quantity, unit=line.get("unit"), location_id=line.get("location_id"),
                               printed_on=line.get("printed_on"), date_type=line.get("date_type"), purchased_on=purchased_on, supplier_id=supplier_id,
                               purchase_id=purchase.id, serials=line.get("serials") or (), operation=op)
            added = op.movements[before:]
            if line_total is not None:
                unit_price = (line_total / sum((m.quantity for m in added), Decimal(0))).quantize(Decimal("0.0001"))
                for move in added:
                    move.unit_price = unit_price
                    lot = next(x for x in op.lots if x.id == move.lot_id)
                    lot.unit_price = unit_price
            if receipt and line.get("text"):
                await learn_alias(ctx, line["text"], supplier_id, product_id)
        else:
            product_id = None
        if line_total is not None:
            booked += line_total
        ctx.db.add(PurchaseLine(household_id=ctx.hid, purchase_id=purchase.id, product_id=product_id, kind=kind,
                                text=str(line.get("text") or "")[:200], quantity=quantity, total=line_total))
    if purchase.total is None and booked:
        purchase.total = booked
    if receipt:
        receipt.status = "booked"
    ctx.audit("purchase.book", "purchase", purchase.id, lines=len(lines))
    await ctx.db.flush()
    await ctx.changed("purchases", *stock.TOPICS)
    return purchase


async def learn_alias(ctx: Ctx, text: str, supplier_id: uuid.UUID | None, product_id: uuid.UUID) -> None:
    folded = catalog.fold(text)[:200]
    if not folded:
        return
    row = await ctx.db.scalar(select(ReceiptAlias).where(ReceiptAlias.text == folded, ReceiptAlias.supplier_id == supplier_id))
    if row:
        row.product_id = product_id
    else:
        ctx.db.add(ReceiptAlias(household_id=ctx.hid, supplier_id=supplier_id, text=folded, product_id=product_id))
        await ctx.db.flush()


async def reverse(ctx: Ctx, purchase_id: uuid.UUID) -> None:
    purchase = await ctx.db.scalar(select(Purchase).where(Purchase.id == purchase_id).with_for_update())
    if purchase is None:
        raise NotFound("Diesen Einkauf gibt es nicht.")
    if purchase.operation_id and await ctx.db.scalar(select(func.count()).select_from(PurchaseLine).where(
            PurchaseLine.purchase_id == purchase.id, PurchaseLine.kind == "product")):
        await stock.reverse(ctx, purchase.operation_id)
    if purchase.receipt_id:  # Bon wieder freigeben, damit er korrigiert neu gebucht werden kann
        receipt = await ctx.db.scalar(select(Receipt).where(Receipt.id == purchase.receipt_id))
        if receipt:
            receipt.status = "ready"
    for lot in (await ctx.db.scalars(select(stock.StockLot).where(stock.StockLot.purchase_id == purchase.id))).all():
        lot.purchase_id = None
    await ctx.db.delete(purchase)
    ctx.audit("purchase.reverse", "purchase", purchase_id)
    await ctx.changed("purchases", *stock.TOPICS)


async def detail(ctx: Ctx, purchase_id: uuid.UUID) -> dict[str, Any]:
    row = (await ctx.db.execute(select(Purchase, Supplier.name).outerjoin(Supplier, Supplier.id == Purchase.supplier_id).where(Purchase.id == purchase_id))).first()
    if row is None:
        raise NotFound("Diesen Einkauf gibt es nicht.")
    purchase, supplier = row
    receipt = await ctx.db.scalar(select(Receipt).where(Receipt.id == purchase.receipt_id)) if purchase.receipt_id else None
    lines = await ctx.db.execute(select(PurchaseLine, Product.name, Product.unit).outerjoin(Product, Product.id == PurchaseLine.product_id)
                                 .where(PurchaseLine.purchase_id == purchase.id).order_by(PurchaseLine.id))
    return {"id": purchase.id, "supplier": supplier, "supplier_id": purchase.supplier_id, "purchased_on": purchase.purchased_on, "total": purchase.total,
            "note": purchase.note, "operation_id": purchase.operation_id, "receipt_asset_id": receipt.asset_id if receipt else None,
            "lines": [{"id": x.id, "kind": x.kind, "text": x.text, "quantity": x.quantity, "total": x.total, "product_id": x.product_id,
                       "product_name": name, "unit": unit} for x, name, unit in lines]}


async def listing(ctx: Ctx, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
    count = select(PurchaseLine.purchase_id, func.count().label("n")).where(
        PurchaseLine.kind == "product", PurchaseLine.household_id == ctx.hid).group_by(PurchaseLine.purchase_id).subquery()
    rows = await ctx.db.execute(
        select(Purchase, Supplier.name, func.coalesce(count.c.n, 0)).outerjoin(Supplier, Supplier.id == Purchase.supplier_id)
        .outerjoin(count, count.c.purchase_id == Purchase.id).order_by(Purchase.purchased_on.desc(), Purchase.created_at.desc()).limit(limit).offset(offset))
    return [{"id": p.id, "supplier": s, "purchased_on": p.purchased_on, "total": p.total, "lines": n, "has_receipt": p.receipt_id is not None} for p, s, n in rows]
