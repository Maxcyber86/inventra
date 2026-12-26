"""Haushaltsgegenstände: Inventarnummer, Garantie, Wartung, Belege und Fotos."""

import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, or_, select

from ..context import Ctx
from ..errors import Conflict, Invalid, NotFound
from ..models import Asset, Category, InventoryItem, ItemAsset, Location, NumberRange, Supplier
from . import catalog, files, numbers

FIELDS = {"name", "category_id", "location_id", "manufacturer", "model", "serial", "purchased_on", "price", "warranty_until", "condition",
          "status", "lent_to", "custom", "notes", "maintenance_days", "maintained_on", "image_id"}


async def get(ctx: Ctx, item_id: uuid.UUID) -> InventoryItem:
    row = await ctx.db.scalar(select(InventoryItem).where(InventoryItem.id == item_id))
    if row is None:
        raise NotFound("Diesen Gegenstand gibt es nicht.")
    return row


async def _range_for(ctx: Ctx, category_id: Any) -> str:
    """Nummernkreis mit dem Namen der Kategorie, zum Beispiel Werkzeug, sonst der allgemeine Haushaltskreis."""
    if category_id is None:
        return "household"
    return await ctx.db.scalar(select(NumberRange.key).join(Category, func.lower(Category.name) == func.lower(NumberRange.label)).where(Category.id == category_id)) or "household"


async def save(ctx: Ctx, values: dict[str, Any], item_id: uuid.UUID | None = None) -> InventoryItem:
    ctx.require_write()
    number, range_key, supplier = values.pop("number", None), values.pop("range_key", None), values.pop("supplier", None)
    has_supplier = supplier is not None
    if item_id:
        item = await get(ctx, item_id)
        if number and number.strip().upper() != item.number:
            previous, item.number = item.number, await numbers.claim(ctx, number)
            ctx.audit("item.number", "item", item.id, previous=previous, number=item.number)
    else:
        if number:
            number = await numbers.claim(ctx, number)
        else:
            number = (await numbers.allocate(ctx, range_key or await _range_for(ctx, values.get("category_id"))))[0]
        item = InventoryItem(household_id=ctx.hid, number=number, name="", custom={}, manufacturer="", model="", notes="")
        ctx.db.add(item)
    for key, model in (("category_id", Category), ("location_id", Location), ("image_id", Asset)):
        if values.get(key) and not await ctx.db.scalar(select(model.id).where(model.id == values[key])):  # type: ignore[attr-defined]
            raise NotFound("Ein ausgewählter Eintrag existiert nicht mehr.")
    for key, value in values.items():
        if key not in FIELDS:
            raise Invalid(f"„{key}“ lässt sich nicht ändern.")
        setattr(item, key, value)
    if has_supplier:
        row = await catalog.named(ctx, Supplier, supplier)
        item.supplier_id = row.id if row else None
    item.name = " ".join((item.name or "").split())
    if not item.name:
        raise Invalid("Der Gegenstand braucht einen Namen.", field="name")
    if item.maintenance_days:
        base = item.maintained_on or item.purchased_on or ctx.today
        item.next_maintenance = base + timedelta(days=item.maintenance_days)
    else:
        item.next_maintenance = None
    item.search_text = catalog.fold(" ".join(filter(None, [item.name, item.manufacturer, item.model, item.number, *map(str, item.custom.values())])))
    await ctx.db.flush()
    ctx.audit("item.update" if item_id else "item.create", "item", item.id, name=item.name)
    await ctx.changed("items", "dashboard")
    return item


async def listing(ctx: Ctx, *, term: str = "", category_id: uuid.UUID | None = None, location_id: uuid.UUID | None = None,
                  status: str | None = None, due: str | None = None, sort: str = "name", limit: int = 200, offset: int = 0) -> tuple[list[dict[str, Any]], int]:
    stmt = (select(InventoryItem, Category, Location.name, Supplier.name).outerjoin(Category, Category.id == InventoryItem.category_id)
            .outerjoin(Location, Location.id == InventoryItem.location_id).outerjoin(Supplier, Supplier.id == InventoryItem.supplier_id))
    if term.strip():
        stmt = stmt.where(or_(catalog.match_clause(term, InventoryItem.search_text), InventoryItem.number.contains(term.strip().upper(), autoescape=True),
                              InventoryItem.serial.icontains(term.strip(), autoescape=True)))
    if category_id:
        stmt = stmt.where(InventoryItem.category_id == category_id)
    if location_id:
        stmt = stmt.where(InventoryItem.location_id == location_id)
    stmt = stmt.where(InventoryItem.status == status) if status else stmt.where(InventoryItem.status != "disposed")
    if due == "warranty":
        stmt = stmt.where(InventoryItem.warranty_until.between(ctx.today, ctx.today + timedelta(days=60)))
    elif due == "maintenance":
        stmt = stmt.where(InventoryItem.next_maintenance <= ctx.today + timedelta(days=14))
    total = await ctx.db.scalar(select(func.count()).select_from(stmt.with_only_columns(InventoryItem.id).subquery())) or 0
    order = {"name": func.lower(InventoryItem.name), "number": InventoryItem.number, "created": InventoryItem.created_at.desc(),
             "price": InventoryItem.price.desc().nulls_last()}.get(sort, func.lower(InventoryItem.name))
    rows = await ctx.db.execute(stmt.order_by(order, InventoryItem.id).limit(limit).offset(offset))
    return [_dict(i) | {"category": c.name if c else None, "category_icon": c.icon if c else None, "location": loc, "supplier": s} for i, c, loc, s in rows], total


def _dict(item: InventoryItem) -> dict[str, Any]:
    return {k: getattr(item, k) for k in ("id", "number", "next_maintenance", "created_at", "updated_at", "supplier_id", *FIELDS)}


async def detail(ctx: Ctx, item_id: uuid.UUID) -> dict[str, Any]:
    item = await get(ctx, item_id)
    category = await ctx.db.scalar(select(Category).where(Category.id == item.category_id)) if item.category_id else None
    location = await ctx.db.scalar(select(Location.name).where(Location.id == item.location_id)) if item.location_id else None
    supplier = await ctx.db.scalar(select(Supplier.name).where(Supplier.id == item.supplier_id)) if item.supplier_id else None
    rows = await ctx.db.execute(select(ItemAsset, Asset).join(Asset, Asset.id == ItemAsset.asset_id).where(ItemAsset.item_id == item.id).order_by(Asset.created_at))
    return _dict(item) | {"category": category.name if category else None, "category_icon": category.icon if category else None, "location": location,
                          "supplier": supplier, "assets": [{"id": a.id, "kind": link.kind, "filename": a.filename, "mime": a.mime, "size": a.size,
                                                            "created_at": a.created_at} for link, a in rows]}


async def attach(ctx: Ctx, item_id: uuid.UUID, asset_id: uuid.UUID, kind: str) -> None:
    ctx.require_write()
    item, asset = await get(ctx, item_id), await files.get(ctx, asset_id)
    if kind not in ("photo", "receipt", "document"):
        raise Invalid("Unbekannte Art von Anhang.")
    asset.expires_at = None
    ctx.db.add(ItemAsset(household_id=ctx.hid, item_id=item.id, asset_id=asset.id, kind=kind))
    if kind == "photo" and not item.image_id:
        item.image_id = asset.id
    await ctx.changed("items")


async def detach(ctx: Ctx, item_id: uuid.UUID, asset_id: uuid.UUID) -> None:
    ctx.require_write()
    item = await get(ctx, item_id)
    link = await ctx.db.scalar(select(ItemAsset).where(ItemAsset.item_id == item.id, ItemAsset.asset_id == asset_id))
    if link is None:
        raise NotFound("Dieser Anhang gehört nicht zum Gegenstand.")
    if item.image_id == asset_id:
        item.image_id = None
    await ctx.db.delete(link)
    await ctx.db.flush()
    await files.remove(ctx, await files.get(ctx, asset_id))
    await ctx.changed("items")


async def delete(ctx: Ctx, item_id: uuid.UUID) -> None:
    ctx.require_admin()
    item = await get(ctx, item_id)
    if item.status != "disposed":
        raise Conflict("Setze den Gegenstand zuerst auf „Ausgemustert“.")
    ctx.audit("item.delete", "item", item.id, name=item.name, number=item.number)
    await ctx.db.delete(item)
    await ctx.changed("items", "dashboard")


async def ranges(ctx: Ctx) -> list[NumberRange]:
    return list(await ctx.db.scalars(select(NumberRange).order_by(NumberRange.prefix)))
