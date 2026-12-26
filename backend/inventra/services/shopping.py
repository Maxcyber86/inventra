"""Einkaufslisten: Abhaken, Vorschläge aus Beständen, Überführung in den Wareneingang."""

import uuid
from datetime import timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select

from ..context import Ctx
from ..db import utcnow
from ..errors import Conflict, Invalid, NotFound
from ..models import Category, Product, ShoppingItem, ShoppingList
from ..units import normalize_unit, to_stock_quantity
from . import catalog


async def lists(ctx: Ctx) -> list[dict[str, Any]]:
    open_items = select(ShoppingItem.list_id, func.count().label("n")).where(
        ShoppingItem.checked_at.is_(None), ShoppingItem.household_id == ctx.hid).group_by(ShoppingItem.list_id).subquery()
    rows = await ctx.db.execute(
        select(ShoppingList, func.coalesce(open_items.c.n, 0)).outerjoin(open_items, open_items.c.list_id == ShoppingList.id)
        .where(ShoppingList.archived.is_(False)).order_by(ShoppingList.sort, ShoppingList.name))
    return [{"id": x.id, "name": x.name, "supplier_id": x.supplier_id, "sort": x.sort, "open": n} for x, n in rows]


async def get_list(ctx: Ctx, list_id: uuid.UUID | None) -> ShoppingList:
    stmt = select(ShoppingList).where(ShoppingList.archived.is_(False)).order_by(ShoppingList.sort, ShoppingList.created_at)
    row = await ctx.db.scalar(stmt.where(ShoppingList.id == list_id) if list_id else stmt.limit(1))
    if row is None:
        raise NotFound("Diese Einkaufsliste gibt es nicht.")
    return row


async def items(ctx: Ctx, list_id: uuid.UUID) -> list[dict[str, Any]]:
    await get_list(ctx, list_id)
    category = func.coalesce(ShoppingItem.category_id, Product.category_id)
    rows = await ctx.db.execute(
        select(ShoppingItem, Product, Category).outerjoin(Product, Product.id == ShoppingItem.product_id)
        .outerjoin(Category, Category.id == category)
        .where(ShoppingItem.list_id == list_id, ShoppingItem.booked_at.is_(None))
        .order_by(ShoppingItem.checked_at.desc().nulls_first(), ShoppingItem.priority.desc(),
                  func.coalesce(Category.aisle_order, 999), func.lower(ShoppingItem.name)))
    return [{
        "id": i.id, "list_id": i.list_id, "product_id": i.product_id, "name": i.name, "quantity": i.quantity, "unit": i.unit,
        "note": i.note, "priority": i.priority, "recur_days": i.recur_days, "source": i.source, "checked": i.checked_at is not None,
        "checked_at": i.checked_at, "image_id": p.image_id if p else None, "category_id": c.id if c else None,
        "category": c.name if c else None, "category_icon": c.icon if c else None, "aisle_order": c.aisle_order if c else 999,
    } for i, p, c in rows]


async def add(ctx: Ctx, *, list_id: uuid.UUID | None = None, name: str = "", product_id: uuid.UUID | None = None,
              quantity: Decimal = Decimal(1), unit: str | None = None, note: str = "", priority: bool = False,
              category_id: uuid.UUID | None = None, recur_days: int | None = None, source: str = "manual") -> ShoppingItem:
    ctx.require_write()
    target = await get_list(ctx, list_id)
    product = await catalog.get(ctx, product_id) if product_id else None
    name = " ".join(name.split())[:200] or (product.name if product else "")
    if not name:
        raise Invalid("Was soll auf die Liste?", field="name")
    if quantity <= 0:
        raise Invalid("Die Menge muss größer als null sein.")
    if product is None:  # exakter Namenstreffer verknüpft automatisch
        product = await ctx.db.scalar(select(Product).where(func.lower(Product.name) == name.lower(), Product.archived.is_(False)).limit(1))
    if category_id and not await ctx.db.scalar(select(Category.id).where(Category.id == category_id)):
        raise NotFound("Diese Kategorie gibt es nicht.")
    unit = normalize_unit(unit) or (product.unit if product else "Stk")
    same = select(ShoppingItem).where(ShoppingItem.list_id == target.id, ShoppingItem.checked_at.is_(None), ShoppingItem.unit == unit)
    same = same.where(ShoppingItem.product_id == product.id) if product else same.where(func.lower(ShoppingItem.name) == name.lower())
    item = await ctx.db.scalar(same.with_for_update().limit(1))
    if item:
        item.quantity += quantity
        item.priority, item.note = item.priority or priority, item.note or note
    else:
        item = ShoppingItem(household_id=ctx.hid, list_id=target.id, product_id=product.id if product else None, name=name,
                            quantity=quantity, unit=unit, note=note, priority=priority, category_id=category_id,
                            recur_days=recur_days, source=source, created_by=ctx.uid)
        ctx.db.add(item)
    await ctx.db.flush()
    await ctx.changed("shopping", "dashboard")
    return item


async def get_item(ctx: Ctx, item_id: uuid.UUID) -> ShoppingItem:
    item = await ctx.db.scalar(select(ShoppingItem).where(ShoppingItem.id == item_id).with_for_update())
    if item is None:
        raise NotFound("Dieser Eintrag ist nicht mehr auf der Liste.")
    return item


async def update_item(ctx: Ctx, item_id: uuid.UUID, changes: dict[str, Any]) -> ShoppingItem:
    ctx.require_write()
    item = await get_item(ctx, item_id)
    if "checked" in changes:
        checked = changes.pop("checked")
        item.checked_at, item.checked_by = (utcnow(), ctx.uid) if checked else (None, None)
    if changes.get("quantity") is not None and changes["quantity"] <= 0:
        raise Invalid("Die Menge muss größer als null sein.")
    if changes.get("list_id"):
        await get_list(ctx, changes["list_id"])
    for key in ("name", "quantity", "unit", "note", "priority", "category_id", "recur_days", "list_id"):
        if key in changes:
            setattr(item, key, changes[key])
    await ctx.db.flush()
    await ctx.changed("shopping", "dashboard")
    return item


async def remove(ctx: Ctx, item_id: uuid.UUID) -> None:
    ctx.require_write()
    await ctx.db.delete(await get_item(ctx, item_id))
    await ctx.changed("shopping", "dashboard")


async def suggestions(ctx: Ctx) -> list[dict[str, Any]]:
    """Unterschrittene Mindestbestände und absehbar leere Vorräte, die noch auf keiner Liste stehen."""
    from . import analytics

    listed = set(await ctx.db.scalars(select(ShoppingItem.product_id).where(
        ShoppingItem.checked_at.is_(None), ShoppingItem.product_id.is_not(None))))
    low, _ = await catalog.overview(ctx, state="low", limit=200)
    result = {p["id"]: {
        "product_id": p["id"], "name": p["name"], "image_id": p["image_id"], "unit": p["unit"],
        "quantity": max((p["target_stock"] or p["min_stock"]) - p["quantity"], Decimal(1)),
        "reason": f"Noch {p['quantity'].normalize():f} von mindestens {p['min_stock'].normalize():f} {p['unit']}", "basis": "min_stock",
    } for p in low if p["id"] not in listed}
    for f in await analytics.forecast(ctx, horizon_days=7):
        if f["product_id"] in listed or f["product_id"] in result or not f["reliable"]:
            continue
        result[f["product_id"]] = {
            "product_id": f["product_id"], "name": f["name"], "image_id": f["image_id"], "unit": f["unit"],
            "quantity": max(f["per_week"].quantize(Decimal(1)), Decimal(1)), "reason": f"Reicht voraussichtlich noch {f['days_left']} Tage",
            "basis": "forecast"}
    return list(result.values())


async def checkout(ctx: Ctx, list_id: uuid.UUID, lines: list[dict[str, Any]], *, supplier_id: uuid.UUID | None, purchased_on: Any = None) -> dict[str, Any]:
    """Bucht abgehakte Einträge als Einkauf ein."""
    from . import purchasing

    ctx.require_write()
    rows = {i.id: i for i in await ctx.db.scalars(select(ShoppingItem).where(
        ShoppingItem.list_id == list_id, ShoppingItem.checked_at.is_not(None), ShoppingItem.booked_at.is_(None)).with_for_update())}
    booking = []
    for line in lines:
        item = rows.get(line["item_id"])
        if item is None:
            raise Conflict("Ein Eintrag wurde bereits eingebucht. Bitte die Liste neu laden.")
        if line.get("skip"):
            continue
        product_id = line.get("product_id") or item.product_id
        if not product_id:
            raise Invalid(f"„{item.name}“ ist noch keinem Produkt zugeordnet.")
        booking.append({"kind": "product", "text": item.name, "product_id": product_id,
                        "quantity": line.get("quantity") or item.quantity, "unit": line.get("unit") or item.unit,
                        "total": line.get("total"), "location_id": line.get("location_id"), "printed_on": line.get("printed_on")})
    purchase = await purchasing.book(ctx, booking, supplier_id=supplier_id, purchased_on=purchased_on) if booking else None
    for line in lines:
        item = rows[line["item_id"]]
        item.booked_at = utcnow()
        if line.get("product_id"):
            item.product_id = line["product_id"]
        if item.recur_days:
            pass  # der Zeitplaner legt den Eintrag nach Ablauf der Frist neu an
    await ctx.db.flush()
    await ctx.changed("shopping", "dashboard")
    return {"purchase_id": purchase.id if purchase else None, "operation_id": purchase.operation_id if purchase else None, "booked": len(booking)}


async def clear_checked(ctx: Ctx, list_id: uuid.UUID) -> int:
    ctx.require_write()
    rows = (await ctx.db.scalars(select(ShoppingItem).where(ShoppingItem.list_id == list_id, ShoppingItem.checked_at.is_not(None), ShoppingItem.booked_at.is_(None)))).all()
    for row in rows:
        row.booked_at = utcnow()
    await ctx.changed("shopping", "dashboard")
    return len(rows)


async def renew_recurring(ctx: Ctx) -> int:
    done = 0
    rows = (await ctx.db.scalars(select(ShoppingItem).where(ShoppingItem.recur_days.is_not(None), ShoppingItem.booked_at.is_not(None)))).all()
    for row in rows:
        assert row.recur_days and row.checked_at
        if row.checked_at + timedelta(days=row.recur_days) <= utcnow():
            await add(ctx, list_id=row.list_id, name=row.name, product_id=row.product_id, quantity=row.quantity, unit=row.unit,
                      note=row.note, category_id=row.category_id, recur_days=row.recur_days, source="recurring")
            row.recur_days = None
            done += 1
    return done


async def add_missing_for_recipe(ctx: Ctx, coverage: list[dict[str, Any]], list_id: uuid.UUID | None) -> int:
    count = 0
    for line in coverage:
        if line["status"] in ("missing", "partial", "unknown") and not line.get("optional"):
            quantity, unit, name = line["missing_quantity"] or line["quantity"] or Decimal(1), line["unit"] or "Stk", line["name"]
            product = await catalog.get(ctx, line["product_id"]) if line["product_id"] else None
            if product:
                converted = to_stock_quantity(Decimal(quantity), unit, product.unit, product.content_amount, product.content_unit)
                if converted is not None:
                    quantity, unit = converted.to_integral_value(rounding="ROUND_CEILING"), product.unit
            await add(ctx, list_id=list_id, name=name, product_id=line["product_id"], quantity=Decimal(quantity), unit=unit, source="recipe")
            count += 1
    return count
