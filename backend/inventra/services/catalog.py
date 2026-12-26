"""Produkte, Barcodes, Kategorien, Marken, Händler, Lagerorte und Suche."""

import re
import unicodedata
import uuid
from collections import defaultdict
from collections.abc import Iterable
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, case, exists, func, or_, select, update

from .. import barcodes, nutrients
from ..context import Ctx
from ..errors import Conflict, Invalid, NotFound
from ..models import (
    Asset,
    Brand,
    Category,
    InventoryItem,
    Location,
    Product,
    ProductBarcode,
    ProductVariant,
    Recipe,
    StockLot,
    StockUnit,
    Supplier,
)
from ..units import normalize_unit
from . import expiry

EDITABLE = {
    "name", "kind", "brand_id", "category_id", "tracking", "unit", "content_amount", "content_unit", "default_location_id",
    "min_stock", "target_stock", "date_type", "warn_days", "default_shelf_days", "days_after_open", "days_after_freeze",
    "days_after_thaw", "image_id", "ingredients", "allergens", "nutrition", "nutriscore", "notes", "synonyms", "favorite", "archived",
}
SYNONYMS = [
    {"hackfleisch", "faschiertes", "gehacktes", "hack"}, {"paprika", "peperoni"}, {"quark", "topfen"},
    {"sahne", "obers", "rahm"}, {"brötchen", "semmel", "schrippe", "weck"}, {"kartoffel", "erdäpfel"},
    {"möhre", "karotte", "mohrrübe"}, {"tomate", "paradeiser"}, {"klopapier", "toilettenpapier", "wc-papier"},
    {"spüli", "spülmittel", "geschirrspülmittel"}, {"nudeln", "pasta"}, {"mineralwasser", "sprudel", "wasser"},
    {"küchenrolle", "küchenpapier", "haushaltsrolle"}, {"pilze", "champignons", "schwammerl"}, {"aubergine", "melanzani"},
]


def fold(text: str) -> str:
    """Kleinschreibung, Umlaute und Akzente vereinheitlicht: „Müsli“, „Muesli“ und „musli“ treffen sich."""
    text = text.lower().replace("ß", "ss")
    text = text.replace("ä", "a").replace("ö", "o").replace("ü", "u")
    text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    text = re.sub(r"(?<![aeiouq])([aou])e(?=[^aeiou\W])", r"\1", text)
    return re.sub(r"[^\w]+", " ", text).strip()


def expand(term: str) -> set[str]:
    folded = fold(term)
    result = {folded}
    for group in SYNONYMS:
        members = {fold(x) for x in group}
        if folded in members:
            result |= members
    return result


async def _refresh_search(ctx: Ctx, product: Product) -> None:
    brand = await ctx.db.get(Brand, product.brand_id) if product.brand_id else None
    category = await ctx.db.get(Category, product.category_id) if product.category_id else None
    parts = [product.name, brand.name if brand else "", category.name if category else "", product.synonyms]
    product.search_text = fold(" ".join(parts))


async def named(ctx: Ctx, model: type[Brand] | type[Supplier], name: str | None) -> Any:
    """Findet oder erstellt Marke bzw. Händler ohne Rücksicht auf Groß-/Kleinschreibung."""
    name = " ".join((name or "").split())[:120]
    if not name:
        return None
    row = await ctx.db.scalar(select(model).where(func.lower(model.name) == name.lower()))
    if row is None:
        row = model(household_id=ctx.hid, name=name)
        ctx.db.add(row)
        await ctx.db.flush()
    return row


async def get(ctx: Ctx, product_id: uuid.UUID) -> Product:
    product = await ctx.db.scalar(select(Product).where(Product.id == product_id))
    if product is None:
        raise NotFound("Dieses Produkt gibt es nicht.")
    return product


async def _check_refs(ctx: Ctx, values: dict[str, Any]) -> None:
    for key, model in (("brand_id", Brand), ("category_id", Category), ("default_location_id", Location), ("image_id", Asset)):
        ref = values.get(key)
        if ref and not await ctx.db.scalar(select(model.id).where(model.id == ref)):  # type: ignore[attr-defined]
            raise NotFound("Ein ausgewählter Eintrag existiert nicht mehr.")


async def create(ctx: Ctx, values: dict[str, Any], *, codes: Iterable[str] = (), sources: dict[str, str] | None = None,
                 external_ref: dict[str, Any] | None = None) -> Product:
    ctx.require_write()
    brand_name = values.pop("brand", None)
    unknown = set(values) - EDITABLE - {"nutrition_from_label"}
    if unknown:
        raise Invalid(f"Unbekannte Felder: {', '.join(sorted(unknown))}")
    values["name"] = " ".join(str(values.get("name", "")).split())
    if not values["name"]:
        raise Invalid("Das Produkt braucht einen Namen.", field="name")
    if brand_name:
        values["brand_id"] = (await named(ctx, Brand, brand_name)).id
    await _check_refs(ctx, values)
    if values.get("unit"):
        values["unit"] = normalize_unit(values["unit"])
    if values.get("content_unit"):
        values["content_unit"] = normalize_unit(values["content_unit"])
    if values.get("kind") == "household":
        values.setdefault("date_type", "none")
        values.setdefault("tracking", "quantity")
    from_label = values.pop("nutrition_from_label", None) or []
    if values.get("nutrition"):
        values["nutrition"] = nutrients.clean(values["nutrition"])
    product = Product(household_id=ctx.hid, **values)
    given = {k: "manual" for k, v in values.items() if v not in (None, "", [], {})}
    product.field_sources = given | (sources or {})
    if from_label:
        product.field_sources = product.field_sources | {"nutrition_values": {k: "label" if k in from_label else product.field_sources.get("nutrition", "manual") for k in product.nutrition}}
    product.external_ref = external_ref or {}
    ctx.db.add(product)
    await ctx.db.flush()
    await _refresh_search(ctx, product)
    for code in codes:
        if code:
            await add_barcode(ctx, product.id, code)
    ctx.audit("product.create", "product", product.id, name=product.name)
    await ctx.changed("products", "dashboard")
    return product


def nutrition_sources(product: Product) -> dict[str, str]:
    """Herkunft je Nährstoff. Produkte aus älteren Versionen kennen nur eine Quelle für alle Werte."""
    single = product.field_sources.get("nutrition", "manual")
    detailed = product.field_sources.get("nutrition_values") or {}
    return {k: detailed.get(k, single) for k in product.nutrition}


async def update_product(ctx: Ctx, product_id: uuid.UUID, changes: dict[str, Any]) -> Product:
    ctx.require_write()
    product = await get(ctx, product_id)
    origins = nutrition_sources(product)
    from_label = set(changes.pop("nutrition_from_label", None) or [])
    if "nutrition" in changes:
        changes["nutrition"] = nutrients.clean(changes["nutrition"])
        origins = {k: "label" if k in from_label else origins.get(k, "manual") if product.nutrition.get(k) == v else "manual" for k, v in changes["nutrition"].items()}
    if "brand" in changes:
        brand = await named(ctx, Brand, changes.pop("brand"))
        changes["brand_id"] = brand.id if brand else None
    await _check_refs(ctx, changes)
    if "unit" in changes and normalize_unit(changes["unit"]) != product.unit:
        if await ctx.db.scalar(select(StockLot.id).where(StockLot.product_id == product.id).limit(1)):
            raise Conflict("Die Bestandseinheit ist nach der ersten Buchung fest. Lege bei Bedarf ein neues Produkt an.")
        changes["unit"] = normalize_unit(changes["unit"])
    if "name" in changes and not str(changes["name"]).strip():
        raise Invalid("Das Produkt braucht einen Namen.", field="name")
    if changes.get("archived") and await ctx.db.scalar(
        select(StockLot.id).where(StockLot.product_id == product.id, StockLot.quantity > 0).limit(1)
    ):
        raise Conflict("Das Produkt hat noch Bestand und lässt sich deshalb nicht archivieren.")
    touched: dict[str, Any] = {}
    for key, value in changes.items():
        if key not in EDITABLE:
            raise Invalid(f"„{key}“ lässt sich nicht ändern.")
        if getattr(product, key) != value:
            touched[key] = value
            setattr(product, key, value)
    product.field_sources = product.field_sources | {k: "manual" for k in touched}
    if "nutrition" in changes:
        product.field_sources = product.field_sources | {"nutrition_values": origins}
    await _refresh_search(ctx, product)
    if touched.keys() & {"days_after_open", "days_after_freeze", "days_after_thaw", "date_type"}:
        lots = (await ctx.db.scalars(select(StockLot).where(StockLot.product_id == product.id, StockLot.quantity > 0))).all()
        for lot in lots:
            lot.expires_on, lot.expires_basis = expiry.effective(product, lot)
    if touched:
        ctx.audit("product.update", "product", product.id, fields=sorted(touched))
        await ctx.changed("products", "stock", "dashboard")
    await ctx.db.flush()
    return product


async def merge(ctx: Ctx, keep_id: uuid.UUID, remove_id: uuid.UUID) -> Product:
    """Führt zwei Produkte zusammen. Bestände, Journal und Barcodes wandern zum verbleibenden Produkt."""
    from ..models import PurchaseLine, ReceiptAlias, RecipeIngredient, ShoppingItem, StockMovement
    from .stock import lock_product

    ctx.require_write()
    if keep_id == remove_id:
        raise Invalid("Bitte zwei verschiedene Produkte wählen.")
    for pid in sorted((keep_id, remove_id)):
        await lock_product(ctx, pid)
    keep, gone = await get(ctx, keep_id), await get(ctx, remove_id)
    if keep.unit != gone.unit:
        raise Conflict("Die Produkte werden in verschiedenen Einheiten geführt und lassen sich nicht zusammenführen.")
    for model in (StockLot, StockMovement, ProductBarcode, PurchaseLine, ReceiptAlias, RecipeIngredient, ShoppingItem):
        await ctx.db.execute(update(model).where(model.product_id == gone.id).values(product_id=keep.id))
    names = set(await ctx.db.scalars(select(ProductVariant.name).where(ProductVariant.product_id == keep.id)))
    for variant in await ctx.db.scalars(select(ProductVariant).where(ProductVariant.product_id == gone.id)):
        if variant.name in names:
            variant.name = f"{variant.name} ({gone.name})"[:80]
        variant.product_id = keep.id
    keep.synonyms = " ".join(filter(None, [keep.synonyms, gone.name]))
    keep.image_id = keep.image_id or gone.image_id
    gone.archived, gone.name = True, f"{gone.name} (zusammengeführt)"[:200]
    await _refresh_search(ctx, keep)
    ctx.audit("product.merge", "product", keep.id, removed=str(gone.id))
    await ctx.changed("products", "stock", "dashboard")
    await ctx.db.flush()
    return keep


async def add_barcode(ctx: Ctx, product_id: uuid.UUID, raw: str, variant_id: uuid.UUID | None = None) -> ProductBarcode:
    ctx.require_write()
    code = barcodes.parse(raw).code[:80]
    if len(code) < 4:
        raise Invalid("Der Barcode ist zu kurz.")
    row = await ctx.db.scalar(select(ProductBarcode).where(ProductBarcode.code == code))
    if row and row.product_id != product_id:
        other = await get(ctx, row.product_id)
        if not other.archived:
            raise Conflict(f"Der Barcode gehört bereits zu „{other.name}“.", code="barcode_taken", product_id=str(other.id))
        row.product_id = product_id
    if row is None:
        row = ProductBarcode(household_id=ctx.hid, product_id=product_id, code=code)
        ctx.db.add(row)
    row.variant_id = variant_id
    await ctx.db.flush()
    return row


async def by_code(ctx: Ctx, code: str) -> tuple[Product, ProductVariant | None] | None:
    row = await ctx.db.scalar(select(ProductBarcode).where(ProductBarcode.code == code))
    if row is None:
        return None
    product = await get(ctx, row.product_id)
    return product, await ctx.db.get(ProductVariant, row.variant_id) if row.variant_id else None


# --- Ansicht mit Bestand ---------------------------------------------------------------------------


def match_clause(term: str, column: Any) -> Any:
    """Alle Wörter müssen vorkommen (als Teilwort, Synonym oder mit Tippfehler)."""
    clauses = []
    for word in term.split():
        options = [column.contains(x, autoescape=True) for x in expand(word)]
        if len(fold(word)) >= 4:
            options.append(func.word_similarity(fold(word), column) >= 0.5)
        clauses.append(or_(*options))
    return and_(*clauses) if clauses else True


async def overview(ctx: Ctx, *, ids: list[uuid.UUID] | None = None, term: str = "", kind: str | None = None,
                   location_id: uuid.UUID | None = None, category_id: uuid.UUID | None = None, state: str | None = None,
                   favorite: bool | None = None, in_stock: bool | None = None, archived: bool = False,
                   sort: str = "name", limit: int = 100, offset: int = 0) -> tuple[list[dict[str, Any]], int]:
    today = ctx.today
    lots = select(
        StockLot.product_id,
        func.sum(StockLot.quantity).label("quantity"),
        func.min(StockLot.expires_on).label("next_expiry"),
        func.count(StockLot.id).label("lots"),
        func.sum(StockLot.quantity * StockLot.unit_price).label("value"),
    ).where(StockLot.quantity > 0, StockLot.household_id == ctx.hid)
    if location_id:
        lots = lots.where(StockLot.location_id == location_id)
    agg = lots.group_by(StockLot.product_id).subquery()
    quantity = func.coalesce(agg.c.quantity, 0)
    stmt: Any = (
        select(Product, quantity.label("quantity"), agg.c.next_expiry, func.coalesce(agg.c.lots, 0), agg.c.value,
               Brand.name.label("brand"), Category)
        .outerjoin(agg, agg.c.product_id == Product.id)
        .outerjoin(Brand, Brand.id == Product.brand_id)
        .outerjoin(Category, Category.id == Product.category_id)
        .where(Product.archived.is_(archived))
    )
    if ids is not None:
        stmt = stmt.where(Product.id.in_(ids))
    rank: Any = None
    if term.strip():
        code = barcodes.normalize(term)
        folded = fold(term)
        stmt = stmt.where(or_(
            match_clause(term, Product.search_text),
            exists().where(ProductBarcode.product_id == Product.id, ProductBarcode.code == code),
            exists().where(StockUnit.lot_id == StockLot.id, StockLot.product_id == Product.id, StockUnit.number == term.strip().upper()),
        ))
        rank = case((Product.search_text.startswith(folded, autoescape=True), 2), else_=0) + func.similarity(Product.search_text, folded)
    if kind:
        stmt = stmt.where(Product.kind == kind)
    if category_id:
        stmt = stmt.where(Product.category_id == category_id)
    if favorite is not None:
        stmt = stmt.where(Product.favorite.is_(favorite))
    if in_stock is True or location_id:
        stmt = stmt.where(quantity > 0)
    elif in_stock is False:
        stmt = stmt.where(quantity == 0)
    if state == "low":
        stmt = stmt.where(Product.min_stock > 0, quantity < Product.min_stock)
    elif state in ("expired", "soon"):
        days = func.coalesce(Product.warn_days, Category.warn_days,
                             case((Product.date_type == "use_by", int(ctx.household.settings.get("warn_use_by", 2))),
                                  else_=int(ctx.household.settings.get("warn_best_before", 7))))
        left = agg.c.next_expiry - today
        stmt = stmt.where(left < 0) if state == "expired" else stmt.where(left >= 0, left <= days)
    total = await ctx.db.scalar(select(func.count()).select_from(stmt.with_only_columns(Product.id).order_by(None).subquery())) or 0
    orders: dict[str, list[Any]] = {
        "name": [func.lower(Product.name)],
        "expiry": [agg.c.next_expiry.asc().nulls_last(), func.lower(Product.name)],
        "quantity": [quantity.desc(), func.lower(Product.name)],
        "recent": [Product.last_used_at.desc().nulls_last(), Product.created_at.desc()],
        "created": [Product.created_at.desc()],
        "value": [agg.c.value.desc().nulls_last()],
    }
    if sort not in orders:
        raise Invalid("Unbekannte Sortierung.")
    order: list[Any] = [rank.desc(), *orders["name"]] if rank is not None and sort == "name" else orders[sort]
    rows = (await ctx.db.execute(stmt.order_by(*order, Product.id).limit(limit).offset(offset))).all()
    places = await _places(ctx, [r[0].id for r in rows])
    return [_row(ctx, r, places) for r in rows], total


async def _places(ctx: Ctx, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[dict[str, Any]]]:
    if not ids:
        return {}
    rows = await ctx.db.execute(
        select(StockLot.product_id, Location.id, Location.name, func.sum(StockLot.quantity))
        .outerjoin(Location, Location.id == StockLot.location_id)
        .where(StockLot.product_id.in_(ids), StockLot.quantity > 0)
        .group_by(StockLot.product_id, Location.id, Location.name).order_by(Location.name)
    )
    result: dict[uuid.UUID, list[dict[str, Any]]] = defaultdict(list)
    for pid, lid, name, amount in rows:
        result[pid].append({"id": lid, "name": name or "Ohne Lagerort", "quantity": amount})
    return result


def _row(ctx: Ctx, row: Any, places: dict[uuid.UUID, list[dict[str, Any]]]) -> dict[str, Any]:
    product, quantity, next_expiry, lots, value, brand, category = row
    warn = expiry.warn_days(product, category, product.date_type, ctx.household)
    low = product.min_stock > 0 and quantity < product.min_stock
    return {
        "id": product.id, "name": product.name, "kind": product.kind, "brand": brand,
        "category_id": product.category_id, "category": category.name if category else None,
        "category_icon": category.icon if category else None, "image_id": product.image_id, "unit": product.unit,
        "content_amount": product.content_amount, "content_unit": product.content_unit, "tracking": product.tracking,
        "quantity": Decimal(quantity), "lots": lots, "value": value, "min_stock": product.min_stock,
        "target_stock": product.target_stock, "low": low, "out": quantity == 0, "favorite": product.favorite,
        "date_type": product.date_type, "next_expiry": next_expiry,
        "expiry_status": expiry.status(next_expiry, product.date_type, "printed", ctx.today, warn),
        "locations": places.get(product.id, []), "default_location_id": product.default_location_id,
        "last_used_at": product.last_used_at,
    }


async def lots(ctx: Ctx, *, product_id: uuid.UUID | None = None, location_id: uuid.UUID | None = None,
               lot_ids: list[uuid.UUID] | None = None, expiring_within: int | None = None, include_empty: bool = False,
               limit: int = 500) -> list[dict[str, Any]]:
    from datetime import timedelta

    stmt = (
        select(StockLot, Product, Category, Location.name, Supplier.name)
        .join(Product, Product.id == StockLot.product_id)
        .outerjoin(Category, Category.id == Product.category_id)
        .outerjoin(Location, Location.id == StockLot.location_id)
        .outerjoin(Supplier, Supplier.id == StockLot.supplier_id)
        .order_by(StockLot.expires_on.asc().nulls_last(), StockLot.purchased_on, StockLot.created_at).limit(limit)
    )
    if not include_empty:
        stmt = stmt.where(StockLot.quantity > 0)
    if product_id:
        stmt = stmt.where(StockLot.product_id == product_id)
    if location_id:
        stmt = stmt.where(StockLot.location_id == location_id)
    if lot_ids is not None:
        stmt = stmt.where(StockLot.id.in_(lot_ids))
    if expiring_within is not None:
        stmt = stmt.where(StockLot.expires_on <= ctx.today + timedelta(days=expiring_within))
    result = []
    for lot, product, category, location, supplier in (await ctx.db.execute(stmt)).all():
        warn = expiry.warn_days(product, category, lot.date_type, ctx.household)
        result.append({
            "id": lot.id, "product_id": product.id, "product_name": product.name, "product_image_id": product.image_id,
            "kind": product.kind, "unit": product.unit, "content_amount": product.content_amount, "content_unit": product.content_unit,
            "category_icon": category.icon if category else None,
            "quantity": lot.quantity, "initial_quantity": lot.initial_quantity, "unit_price": lot.unit_price,
            "location_id": lot.location_id, "location": location, "date_type": lot.date_type, "printed_on": lot.printed_on,
            "expires_on": lot.expires_on, "expires_basis": lot.expires_basis,
            "days_left": (lot.expires_on - ctx.today).days if lot.expires_on else None,
            "expiry_status": expiry.status(lot.expires_on, lot.date_type, lot.expires_basis, ctx.today, warn),
            "produced_on": lot.produced_on, "purchased_on": lot.purchased_on, "opened_on": lot.opened_on,
            "frozen_on": lot.frozen_on, "thawed_on": lot.thawed_on, "frozen": bool(lot.frozen_on and not lot.thawed_on),
            "lot_number": lot.lot_number, "supplier": supplier, "supplier_id": lot.supplier_id, "note": lot.note,
            "number": lot.unit.number if lot.unit else None, "serial": lot.unit.serial if lot.unit else None,
            "created_at": lot.created_at,
        })
    return result


# --- Globale Suche ---------------------------------------------------------------------------------


async def search(ctx: Ctx, term: str, limit: int = 8) -> list[dict[str, Any]]:
    from ..models import Purchase

    term = term.strip()
    if len(term) < 2:
        return []
    out: list[dict[str, Any]] = []
    products, _ = await overview(ctx, term=term, limit=limit)
    # Wortanfang im Namen vor Treffer im Namen vor Treffer über Kategorie, Marke oder Notiz
    needle = term.lower()
    products.sort(key=lambda p: 0 if any(w.startswith(needle) for w in p["name"].lower().split()) else 1 if needle in p["name"].lower() else 2)
    for p in products:
        out.append({"type": "product", "id": p["id"], "title": p["name"], "image_id": p["image_id"],
                    "subtitle": " · ".join(filter(None, [p["brand"], f"{p['quantity'].normalize():f} {'Stück' if p['unit'] == 'Stk' else p['unit']}"])), "link": f"/inventar/{p['id']}"})
    upper = term.upper()
    units = await ctx.db.execute(
        select(StockUnit, StockLot.product_id, Product.name).join(StockLot, StockLot.id == StockUnit.lot_id)
        .join(Product, Product.id == StockLot.product_id)
        .where(or_(StockUnit.number.contains(upper, autoescape=True), StockUnit.serial.icontains(term, autoescape=True))).limit(limit))
    for unit, pid, name in units:
        out.append({"type": "unit", "id": unit.id, "title": unit.number, "subtitle": name, "link": f"/inventar/{pid}?lot={unit.lot_id}"})
    items = await ctx.db.scalars(
        select(InventoryItem).where(or_(
            match_clause(term, InventoryItem.search_text), InventoryItem.number.contains(upper, autoescape=True),
            InventoryItem.serial.icontains(term, autoescape=True), InventoryItem.notes.icontains(term, autoescape=True))).limit(limit))
    for item in items:
        out.append({"type": "item", "id": item.id, "title": item.name, "subtitle": item.number, "image_id": item.image_id, "link": f"/gegenstaende/{item.id}"})
    for loc in await ctx.db.scalars(select(Location).where(Location.name.icontains(term, autoescape=True)).limit(limit)):
        out.append({"type": "location", "id": loc.id, "title": loc.name, "subtitle": "Lagerort", "link": f"/lagerorte?ort={loc.id}"})
    for cat in await ctx.db.scalars(select(Category).where(Category.name.icontains(term, autoescape=True)).limit(limit)):
        out.append({"type": "category", "id": cat.id, "title": cat.name, "subtitle": "Kategorie", "link": f"/inventar?kategorie={cat.id}"})
    for rec in await ctx.db.scalars(select(Recipe).where(or_(Recipe.title.icontains(term, autoescape=True), Recipe.notes.icontains(term, autoescape=True))).limit(limit)):
        out.append({"type": "recipe", "id": rec.id, "title": rec.title, "subtitle": "Rezept", "image_id": rec.image_id, "link": f"/rezepte/{rec.id}"})
    purchases = await ctx.db.execute(
        select(Purchase, Supplier.name).outerjoin(Supplier, Supplier.id == Purchase.supplier_id)
        .where(or_(Supplier.name.icontains(term, autoescape=True), Purchase.note.icontains(term, autoescape=True)))
        .order_by(Purchase.purchased_on.desc()).limit(4))
    for purchase, supplier in purchases:
        out.append({"type": "purchase", "id": purchase.id, "title": f"Einkauf {supplier or ''}".strip(),
                    "subtitle": purchase.purchased_on.strftime("%d.%m.%Y"), "link": f"/wareneingang/einkauf/{purchase.id}"})
    return out
