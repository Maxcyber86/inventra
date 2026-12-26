"""Produkte, Bestand, Lagerorte, Scan und Suche."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from .. import barcodes
from ..errors import Conflict, Invalid, NotFound
from ..models import (
    Brand,
    Category,
    Location,
    Product,
    ProductBarcode,
    ProductVariant,
    SavedFilter,
    StockLot,
    Supplier,
)
from ..services import analytics, catalog, files, labels, nutrition, productdata, stock
from ..units import UNITS
from .deps import C, Personal, TxRoute

router = APIRouter(route_class=TxRoute)
Q = Annotated[Decimal, Field(gt=0, le=1_000_000, decimal_places=4)]
Price = Annotated[Decimal, Field(ge=0, le=1_000_000)]
Limit = Annotated[int, Query(ge=1, le=500)]
Offset = Annotated[int, Query(ge=0)]
DateType = Literal["best_before", "use_by", "none"]


def page(rows: list[Any], total: int, limit: int, offset: int) -> dict[str, Any]:
    return {"items": rows, "total": total, "limit": limit, "offset": offset}


def operation(op: stock.Operation) -> dict[str, Any]:
    return {"operation_id": op.id, "lots": [{"id": x.id, "product_id": x.product_id, "quantity": x.quantity, "location_id": x.location_id, "expires_on": x.expires_on, "number": x.unit.number if x.unit else None} for x in op.lots]}


# --- Produkte --------------------------------------------------------------------------------------


class ProductIn(BaseModel):
    name: str | None = Field(None, max_length=200)
    brand: str | None = Field(None, max_length=120)
    kind: Literal["food", "household"] | None = None
    category_id: uuid.UUID | None = None
    tracking: Literal["quantity", "lot", "unit", "serial"] | None = None
    unit: str | None = Field(None, max_length=12)
    content_amount: Decimal | None = Field(None, gt=0, le=1_000_000)
    content_unit: str | None = Field(None, max_length=12)
    default_location_id: uuid.UUID | None = None
    min_stock: Decimal | None = Field(None, ge=0, le=1_000_000)
    target_stock: Decimal | None = Field(None, ge=0, le=1_000_000)
    date_type: DateType | None = None
    warn_days: int | None = Field(None, ge=0, le=3650)
    default_shelf_days: int | None = Field(None, ge=0, le=36500)
    days_after_open: int | None = Field(None, ge=0, le=3650)
    days_after_freeze: int | None = Field(None, ge=0, le=3650)
    days_after_thaw: int | None = Field(None, ge=0, le=60)
    image_id: uuid.UUID | None = None
    ingredients: str | None = Field(None, max_length=8000)
    allergens: list[Annotated[str, Field(max_length=60)]] | None = Field(None, max_length=40)
    nutrition: dict[Annotated[str, Field(max_length=40)], Annotated[float, Field(ge=0, le=100_000)]] | None = Field(None, max_length=40, description="Werte je 100 g oder 100 ml, Schlüssel und Einheiten siehe /nutrition/reference")
    nutrition_from_label: list[Annotated[str, Field(max_length=40)]] | None = Field(None, max_length=40, description="Nährstoffe, die vom Foto der Nährwerttabelle übernommen wurden")
    notes: str | None = Field(None, max_length=8000)
    synonyms: str | None = Field(None, max_length=1000)
    favorite: bool | None = None
    archived: bool | None = None


class ProductCreate(ProductIn):
    name: str = Field(min_length=1, max_length=200)
    barcodes: list[Annotated[str, Field(max_length=300)]] = Field(default_factory=list, max_length=20)
    external_code: str | None = Field(None, max_length=80, description="Barcode, dessen Daten aus Open Food Facts bzw. Open Products Facts übernommen werden")


NOT_NULL = {"name", "kind", "tracking", "unit", "min_stock", "date_type", "ingredients", "allergens", "nutrition", "notes", "synonyms", "favorite", "archived"}


def clean(data: BaseModel, *exclude: str) -> dict[str, Any]:
    values = data.model_dump(exclude_unset=True, exclude=set(exclude))
    return {k: v for k, v in values.items() if not (v is None and k in NOT_NULL)}


@router.get("/products", tags=["Produkte"], summary="Produkte mit Bestand")
async def list_products(
    ctx: C, q: str = Query("", max_length=120), kind: Literal["food", "household"] | None = None, location_id: uuid.UUID | None = None, category_id: uuid.UUID | None = None,
    state: Literal["low", "soon", "expired"] | None = None, favorite: bool | None = None, in_stock: bool | None = None, archived: bool = False,
    sort: Literal["name", "expiry", "quantity", "recent", "created", "value"] = "name", limit: Limit = 100, offset: Offset = 0,
) -> dict[str, Any]:
    rows, total = await catalog.overview(ctx, term=q, kind=kind, location_id=location_id, category_id=category_id, state=state, favorite=favorite, in_stock=in_stock, archived=archived, sort=sort, limit=limit, offset=offset)
    return page(rows, total, limit, offset)


@router.post("/products", status_code=201, tags=["Produkte"], summary="Produkt anlegen")
async def create_product(ctx: C, data: ProductCreate) -> dict[str, Any]:
    values = {k: v for k, v in clean(data, "barcodes", "external_code").items() if v is not None}
    if data.external_code:
        found = await productdata.lookup(data.external_code)
        if found["found"]:
            product = await productdata.create_from(ctx, found["code"], found["data"], values)
            for code in data.barcodes:
                await catalog.add_barcode(ctx, product.id, code)
            return await _detail(ctx, product.id)
        data.barcodes.append(data.external_code)
    product = await catalog.create(ctx, values, codes=data.barcodes)
    return await _detail(ctx, product.id)


async def _detail(ctx: Any, product_id: uuid.UUID) -> dict[str, Any]:
    product = await catalog.get(ctx, product_id)
    rows, _ = await catalog.overview(ctx, ids=[product_id], archived=product.archived, limit=1)
    codes = await ctx.db.execute(select(ProductBarcode, ProductVariant.name, ProductVariant.amount).outerjoin(ProductVariant, ProductVariant.id == ProductBarcode.variant_id).where(ProductBarcode.product_id == product_id))
    variants = await ctx.db.scalars(select(ProductVariant).where(ProductVariant.product_id == product_id).order_by(ProductVariant.amount))
    attribution = None
    if product.image_id:
        attribution = (await files.get(ctx, product.image_id)).attribution
    extra = {k: getattr(product, k) for k in ("warn_days", "default_shelf_days", "days_after_open", "days_after_freeze", "days_after_thaw", "ingredients", "allergens", "nutrition", "nutriscore",
                                              "notes", "synonyms", "archived", "field_sources", "external_ref", "brand_id", "created_at", "updated_at")}
    return rows[0] | extra | {"nutrients": nutrition.product_values(product), "image_attribution": attribution, "barcodes": [{"id": b.id, "code": b.code, "variant": n, "amount": a} for b, n, a in codes], "variants": [{"id": v.id, "name": v.name, "amount": v.amount} for v in variants]}


@router.get("/products/{product_id}", tags=["Produkte"], summary="Produkt")
async def get_product(ctx: C, product_id: uuid.UUID) -> dict[str, Any]:
    return await _detail(ctx, product_id)


@router.patch("/products/{product_id}", tags=["Produkte"], summary="Produkt ändern")
async def update_product(ctx: C, product_id: uuid.UUID, data: ProductIn) -> dict[str, Any]:
    await catalog.update_product(ctx, product_id, clean(data))
    return await _detail(ctx, product_id)


class MergeIn(BaseModel):
    remove_id: uuid.UUID


@router.post("/products/{product_id}/merge", tags=["Produkte"], summary="Doppeltes Produkt zusammenführen")
async def merge_products(ctx: C, product_id: uuid.UUID, data: MergeIn) -> dict[str, Any]:
    await catalog.merge(ctx, product_id, data.remove_id)
    return await _detail(ctx, product_id)


class BarcodeIn(BaseModel):
    code: str = Field(min_length=4, max_length=300)
    variant_id: uuid.UUID | None = None


@router.post("/products/{product_id}/barcodes", status_code=201, tags=["Produkte"], summary="Barcode zuordnen")
async def add_barcode(ctx: C, product_id: uuid.UUID, data: BarcodeIn) -> dict[str, Any]:
    await catalog.get(ctx, product_id)
    if data.variant_id and not await ctx.db.scalar(select(ProductVariant.id).where(ProductVariant.id == data.variant_id, ProductVariant.product_id == product_id)):
        raise NotFound("Dieses Gebinde gibt es nicht.")
    await catalog.add_barcode(ctx, product_id, data.code, data.variant_id)
    await ctx.changed("products")
    return await _detail(ctx, product_id)


@router.delete("/products/{product_id}/barcodes/{barcode_id}", status_code=204, tags=["Produkte"], summary="Barcode entfernen")
async def remove_barcode(ctx: C, product_id: uuid.UUID, barcode_id: uuid.UUID) -> None:
    row = await ctx.db.scalar(select(ProductBarcode).where(ProductBarcode.id == barcode_id, ProductBarcode.product_id == product_id))
    if row:
        await ctx.db.delete(row)
        await ctx.changed("products")


class VariantIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    amount: Q


@router.post("/products/{product_id}/variants", status_code=201, tags=["Produkte"], summary="Gebinde anlegen, z. B. Sixpack")
async def add_variant(ctx: C, product_id: uuid.UUID, data: VariantIn) -> dict[str, Any]:
    await catalog.get(ctx, product_id)
    if await ctx.db.scalar(select(ProductVariant.id).where(ProductVariant.product_id == product_id, ProductVariant.name == data.name)):
        raise Conflict("Dieses Gebinde gibt es bereits.")
    ctx.db.add(ProductVariant(household_id=ctx.hid, product_id=product_id, name=data.name, amount=data.amount))
    await ctx.db.flush()
    return await _detail(ctx, product_id)


@router.delete("/products/{product_id}/variants/{variant_id}", status_code=204, tags=["Produkte"], summary="Gebinde entfernen")
async def remove_variant(ctx: C, product_id: uuid.UUID, variant_id: uuid.UUID) -> None:
    row = await ctx.db.scalar(select(ProductVariant).where(ProductVariant.id == variant_id, ProductVariant.product_id == product_id))
    if row:
        await ctx.db.delete(row)


@router.post("/products/{product_id}/refresh", tags=["Produkte"], summary="Externe Produktdaten aktualisieren")
async def refresh_product(ctx: C, product_id: uuid.UUID) -> dict[str, Any]:
    product = await catalog.get(ctx, product_id)
    code = product.external_ref.get("code") or await ctx.db.scalar(select(ProductBarcode.code).where(ProductBarcode.product_id == product_id).limit(1))
    if not code:
        raise Invalid("Ohne Barcode lassen sich keine externen Daten abrufen.")
    changed = await productdata.refresh_product(ctx, product, code)
    return {"changed": changed, "product": await _detail(ctx, product_id)}


@router.get("/products/{product_id}/lots", tags=["Bestand"], summary="Chargen eines Produkts")
async def product_lots(ctx: C, product_id: uuid.UUID, include_empty: bool = False) -> list[dict[str, Any]]:
    return await catalog.lots(ctx, product_id=product_id, include_empty=include_empty)


@router.get("/products/{product_id}/insights", tags=["Auswertungen"], summary="Preisverlauf, Bestandsverlauf und Reichweite")
async def product_insights(ctx: C, product_id: uuid.UUID, days: int = Query(180, ge=14, le=730)) -> dict[str, Any]:
    await catalog.get(ctx, product_id)
    return {"prices": await analytics.prices(ctx, product_id), "history": await analytics.stock_history(ctx, product_id, days),
            "forecast": next((f for f in await analytics.forecast(ctx) if f["product_id"] == product_id), None)}


# --- Bestand ---------------------------------------------------------------------------------------


class IntakeIn(BaseModel):
    product_id: uuid.UUID
    quantity: Q
    unit: str | None = Field(None, max_length=12)
    location_id: uuid.UUID | None = None
    printed_on: date | None = Field(None, description="Aufgedrucktes MHD oder Verbrauchsdatum, siehe date_type")
    date_type: DateType | None = None
    unit_price: Price | None = None
    purchased_on: date | None = None
    produced_on: date | None = None
    frozen_on: date | None = None
    lot_number: str | None = Field(None, max_length=80)
    supplier: str | None = Field(None, max_length=120)
    note: str = Field("", max_length=2000)
    serials: list[Annotated[str, Field(max_length=120)]] = Field(default_factory=list, max_length=200)
    unit_numbers: list[Annotated[str, Field(max_length=60)]] = Field(default_factory=list, max_length=200)
    individually: bool | None = Field(None, description="Jede Packung mit eigener Inventarnummer führen")


@router.post("/stock/intake", status_code=201, tags=["Bestand"], summary="Wareneingang buchen")
async def intake(ctx: C, data: IntakeIn) -> dict[str, Any]:
    values = data.model_dump(exclude={"supplier"})
    supplier = await catalog.named(ctx, Supplier, data.supplier) if data.supplier else None
    return operation(await stock.intake(ctx, values.pop("product_id"), values.pop("quantity"), supplier_id=supplier.id if supplier else None, **values))


class TakeLine(BaseModel):
    product_id: uuid.UUID
    quantity: Q
    unit: str | None = Field(None, max_length=12)
    lot_id: uuid.UUID | None = None
    location_id: uuid.UUID | None = None


class TakeIn(BaseModel):
    lines: list[TakeLine] = Field(min_length=1, max_length=200)
    kind: Literal["consume", "waste"] = "consume"
    strategy: Literal["fefo", "fifo"] = "fefo"
    reason: str = Field("", max_length=300)


@router.post("/stock/take", status_code=201, tags=["Bestand"], summary="Verbrauch oder Entsorgung buchen")
async def take(ctx: C, data: TakeIn) -> dict[str, Any]:
    op = stock.Operation()
    for line in sorted(data.lines, key=lambda x: str(x.product_id)):
        await stock.take(ctx, line.product_id, line.quantity, unit=line.unit, kind=data.kind, lot_id=line.lot_id, location_id=line.location_id, strategy=data.strategy, reason=data.reason, operation=op)
    return operation(op)


class TransferIn(BaseModel):
    lot_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    location_id: uuid.UUID
    quantity: Q | None = None
    unit: str | None = Field(None, max_length=12)


@router.post("/stock/transfer", status_code=201, tags=["Bestand"], summary="Umlagern")
async def transfer(ctx: C, data: TransferIn) -> dict[str, Any]:
    if data.quantity and len(data.lot_ids) > 1:
        raise Invalid("Teilmengen lassen sich nur für eine einzelne Charge angeben.")
    op = stock.Operation()
    for lot_id in sorted(data.lot_ids):
        await stock.transfer(ctx, lot_id, data.location_id, data.quantity, data.unit, operation=op)
    return operation(op)


class StateIn(BaseModel):
    lot_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    state: Literal["open", "freeze", "thaw"]
    on: date | None = None
    quantity: Q | None = None
    location_id: uuid.UUID | None = None


@router.post("/stock/state", status_code=201, tags=["Bestand"], summary="Öffnen, einfrieren oder auftauen")
async def state(ctx: C, data: StateIn) -> dict[str, Any]:
    if data.quantity and len(data.lot_ids) > 1:
        raise Invalid("Teilmengen lassen sich nur für eine einzelne Charge angeben.")
    op = stock.Operation()
    for lot_id in sorted(data.lot_ids):
        await stock.change_state(ctx, lot_id, data.state, on=data.on, quantity=data.quantity, location_id=data.location_id, operation=op)
    return operation(op)


class CountLine(BaseModel):
    lot_id: uuid.UUID
    counted: Decimal = Field(ge=0, le=1_000_000)


class CountIn(BaseModel):
    lines: list[CountLine] = Field(min_length=1, max_length=500)
    reason: str = Field("", max_length=300)


@router.post("/stock/count", status_code=201, tags=["Bestand"], summary="Inventur buchen")
async def count(ctx: C, data: CountIn) -> dict[str, Any]:
    op = stock.Operation()
    for line in sorted(data.lines, key=lambda x: x.lot_id):
        await stock.adjust(ctx, line.lot_id, line.counted, data.reason, operation=op)
    return operation(op) | {"changed": len(op.movements)}


@router.post("/stock/operations/{operation_id}/reverse", status_code=201, tags=["Bestand"], summary="Vorgang stornieren")
async def reverse(ctx: C, operation_id: uuid.UUID) -> dict[str, Any]:
    return operation(await stock.reverse(ctx, operation_id))


@router.get("/stock/lots", tags=["Bestand"], summary="Chargen")
async def list_lots(ctx: C, location_id: uuid.UUID | None = None, expiring_within: int | None = Query(None, ge=0, le=3650), limit: Limit = 200) -> list[dict[str, Any]]:
    return await catalog.lots(ctx, location_id=location_id, expiring_within=expiring_within, limit=limit)


@router.get("/stock/lots/{lot_id}", tags=["Bestand"], summary="Charge mit Verlauf")
async def get_lot(ctx: C, lot_id: uuid.UUID) -> dict[str, Any]:
    rows = await catalog.lots(ctx, lot_ids=[lot_id], include_empty=True)
    if not rows:
        raise NotFound("Dieser Bestand existiert nicht.")
    return rows[0] | {"movements": await analytics.movements(ctx, lot_id=lot_id, limit=50)}


class LotPatch(BaseModel):
    printed_on: date | None = None
    date_type: DateType | None = None
    unit_price: Price | None = None
    purchased_on: date | None = None
    produced_on: date | None = None
    opened_on: date | None = None
    frozen_on: date | None = None
    thawed_on: date | None = None
    lot_number: str | None = Field(None, max_length=80)
    note: str | None = Field(None, max_length=2000)


@router.patch("/stock/lots/{lot_id}", tags=["Bestand"], summary="Angaben zur Charge korrigieren")
async def edit_lot(ctx: C, lot_id: uuid.UUID, data: LotPatch) -> dict[str, Any]:
    values = data.model_dump(exclude_unset=True)
    values = {k: v for k, v in values.items() if not (v is None and k in ("date_type", "note"))}
    return operation(await stock.edit_lot(ctx, lot_id, values))


@router.get("/stock/movements", tags=["Bestand"], summary="Buchungsjournal")
async def list_movements(ctx: C, product_id: uuid.UUID | None = None, lot_id: uuid.UUID | None = None, limit: Limit = 50, offset: Offset = 0) -> list[dict[str, Any]]:
    return await analytics.movements(ctx, product_id=product_id, lot_id=lot_id, limit=limit, offset=offset)


# --- Scan und Suche --------------------------------------------------------------------------------


class ScanIn(BaseModel):
    code: str = Field(min_length=1, max_length=600)
    external: bool = Field(True, description="Bei unbekannten Barcodes externe Produktdatenbanken fragen")


@router.post("/scan", tags=["Scan"], summary="Barcode oder Etikett auflösen")
async def scan(ctx: Personal, data: ScanIn) -> dict[str, Any]:
    raw = data.code.strip()
    if own := await labels.resolve_scan(ctx, raw):
        if own["type"] == "lot":
            lots = await catalog.lots(ctx, lot_ids=[own["lot_id"]], include_empty=True)
            product, _ = await catalog.overview(ctx, ids=[own["product_id"]], limit=1)
            return own | {"lot": lots[0], "product": product[0] if product else None}
        from ..services import items

        return own | {"item": await items.detail(ctx, own["item_id"])}
    info = barcodes.parse(raw)
    hints = {"printed_on": info.use_by or info.best_before, "date_type": "use_by" if info.use_by else "best_before" if info.best_before else None,
             "lot_number": info.lot_number, "serial": info.serial, "produced_on": info.produced_on, "weight_kg": info.weight_kg}
    base = {"code": info.code, "is_gtin": info.is_gtin, "hints": {k: v for k, v in hints.items() if v is not None}}
    if known := await catalog.by_code(ctx, info.code):
        product, _ = await catalog.overview(ctx, ids=[known[0].id], archived=known[0].archived, limit=1)
        return base | {"type": "product", "product": product[0], "variant": {"name": known[1].name, "amount": known[1].amount} if known[1] else None, "lots": await catalog.lots(ctx, product_id=known[0].id)}
    external = await productdata.lookup(info.code) if data.external and info.is_gtin else {"found": False, "data": None, "unavailable": []}
    return base | {"type": "unknown", "external": external["data"], "unavailable": external["unavailable"]}


@router.get("/search", tags=["Suche"], summary="Globale Suche")
async def search(ctx: C, q: str = Query(max_length=120)) -> list[dict[str, Any]]:
    return await catalog.search(ctx, q)


@router.get("/dashboard", tags=["Auswertungen"], summary="Startseite")
async def dashboard(ctx: C) -> dict[str, Any]:
    return await analytics.dashboard(ctx)


@router.get("/analytics", tags=["Auswertungen"], summary="Auswertungen")
async def full_analytics(ctx: C, days: int = Query(180, ge=30, le=730)) -> dict[str, Any]:
    return {"summary": await analytics.summary(ctx), "spending": await analytics.spending(ctx, max(days // 30, 3)), "consumption": await analytics.consumption(ctx, min(days, 365)), "waste": await analytics.waste(ctx, days),
            "frequent": await analytics.frequent(ctx, days), "storage_time": await analytics.storage_time(ctx, days), "forecast": (await analytics.forecast(ctx))[:30], "locations": await analytics.stock_by_location(ctx)}


# --- Stammdaten ------------------------------------------------------------------------------------


@router.get("/meta", tags=["Stammdaten"], summary="Kategorien, Lagerorte, Händler, Marken, Einheiten")
async def meta(ctx: C) -> dict[str, Any]:
    from ..models import NumberRange

    return {
        "categories": [{"id": c.id, "name": c.name, "kind": c.kind, "icon": c.icon, "aisle_order": c.aisle_order, "warn_days": c.warn_days} for c in await ctx.db.scalars(select(Category).order_by(Category.kind, Category.aisle_order, Category.name))],
        "locations": [{"id": x.id, "name": x.name, "kind": x.kind, "parent_id": x.parent_id, "sort": x.sort, "note": x.note} for x in await ctx.db.scalars(select(Location).order_by(Location.sort, Location.name))],
        "suppliers": [{"id": i, "name": n} for i, n in await ctx.db.execute(select(Supplier.id, Supplier.name).order_by(func.lower(Supplier.name)))],
        "brands": [{"id": i, "name": n} for i, n in await ctx.db.execute(select(Brand.id, Brand.name).order_by(func.lower(Brand.name)))],
        "number_ranges": [{"id": r.id, "key": r.key, "label": r.label, "prefix": r.prefix, "digits": r.digits, "next_value": r.next_value} for r in await ctx.db.scalars(select(NumberRange).order_by(NumberRange.prefix))],
        "units": list(UNITS),
    }


@router.get("/locations", tags=["Stammdaten"], summary="Lagerorte mit Belegung")
async def locations(ctx: C) -> list[dict[str, Any]]:
    return await analytics.stock_by_location(ctx)


class LocationIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["fridge", "freezer", "pantry", "drinks", "room"] = "room"
    parent_id: uuid.UUID | None = None
    sort: int = Field(100, ge=0, le=10_000)
    note: str = Field("", max_length=2000)


async def _save_location(ctx: Any, data: LocationIn, row: Location | None) -> dict[str, Any]:
    name = " ".join(data.name.split())
    clash = await ctx.db.scalar(select(Location.id).where(func.lower(Location.name) == name.lower()))
    if clash and (row is None or clash != row.id):
        raise Conflict("Diesen Lagerort gibt es bereits.", field="name")
    parent = data.parent_id
    while parent:  # Kreise ausschließen
        if row and parent == row.id:
            raise Invalid("Ein Lagerort kann nicht in sich selbst liegen.")
        found = await ctx.db.scalar(select(Location).where(Location.id == parent))
        if found is None:
            raise NotFound("Den übergeordneten Lagerort gibt es nicht.")
        parent = found.parent_id
    if row is None:
        row = Location(household_id=ctx.hid, name=name)
        ctx.db.add(row)
    row.name, row.kind, row.parent_id, row.sort, row.note = name, data.kind, data.parent_id, data.sort, data.note
    await ctx.db.flush()
    await ctx.changed("settings", "stock")
    return {"id": row.id, "name": row.name, "kind": row.kind, "parent_id": row.parent_id, "sort": row.sort, "note": row.note}


@router.post("/locations", status_code=201, tags=["Stammdaten"], summary="Lagerort anlegen")
async def create_location(ctx: C, data: LocationIn) -> dict[str, Any]:
    return await _save_location(ctx, data, None)


async def _one(ctx: Any, model: Any, row_id: uuid.UUID) -> Any:
    row = await ctx.db.scalar(select(model).where(model.id == row_id))
    if row is None:
        raise NotFound("Diesen Eintrag gibt es nicht.")
    return row


@router.put("/locations/{location_id}", tags=["Stammdaten"], summary="Lagerort ändern")
async def update_location(ctx: C, location_id: uuid.UUID, data: LocationIn) -> dict[str, Any]:
    return await _save_location(ctx, data, await _one(ctx, Location, location_id))


@router.delete("/locations/{location_id}", status_code=204, tags=["Stammdaten"], summary="Leeren Lagerort löschen")
async def delete_location(ctx: C, location_id: uuid.UUID) -> None:
    from ..models import InventoryItem

    row = await _one(ctx, Location, location_id)
    if await ctx.db.scalar(select(StockLot.id).where(StockLot.location_id == row.id, StockLot.quantity > 0).limit(1)) or await ctx.db.scalar(select(InventoryItem.id).where(InventoryItem.location_id == row.id).limit(1)):
        raise Conflict("An diesem Ort liegt noch etwas. Lagere den Inhalt zuerst um.")
    ctx.audit("location.delete", "location", row.id, name=row.name)
    await ctx.db.delete(row)
    await ctx.changed("settings", "stock")


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["food", "household", "item"] = "food"
    icon: str = Field("package", max_length=40, pattern="^[a-z0-9-]+$")
    aisle_order: int = Field(100, ge=0, le=10_000)
    warn_days: int | None = Field(None, ge=0, le=3650)


async def _save_category(ctx: Any, data: CategoryIn, row: Category | None) -> dict[str, Any]:
    clash = await ctx.db.scalar(select(Category.id).where(func.lower(Category.name) == data.name.strip().lower(), Category.kind == data.kind))
    if clash and (row is None or clash != row.id):
        raise Conflict("Diese Kategorie gibt es bereits.", field="name")
    if row is None:
        row = Category(household_id=ctx.hid)
        ctx.db.add(row)
    for key, value in data.model_dump().items():
        setattr(row, key, value.strip() if key == "name" else value)
    await ctx.db.flush()
    await ctx.changed("settings", "products")
    return {"id": row.id, **data.model_dump()}


@router.post("/categories", status_code=201, tags=["Stammdaten"], summary="Kategorie anlegen")
async def create_category(ctx: C, data: CategoryIn) -> dict[str, Any]:
    return await _save_category(ctx, data, None)


@router.put("/categories/{category_id}", tags=["Stammdaten"], summary="Kategorie ändern")
async def update_category(ctx: C, category_id: uuid.UUID, data: CategoryIn) -> dict[str, Any]:
    return await _save_category(ctx, data, await _one(ctx, Category, category_id))


@router.delete("/categories/{category_id}", status_code=204, tags=["Stammdaten"], summary="Kategorie löschen; Produkte bleiben ohne Kategorie erhalten")
async def delete_category(ctx: C, category_id: uuid.UUID) -> None:
    await ctx.db.delete(await _one(ctx, Category, category_id))
    await ctx.changed("settings", "products")


class FilterIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    query: dict[str, Any]


@router.get("/filters", tags=["Stammdaten"], summary="Eigene gespeicherte Filter")
async def list_filters(ctx: C) -> list[dict[str, Any]]:
    return [{"id": f.id, "name": f.name, "query": f.query} for f in await ctx.db.scalars(select(SavedFilter).where(SavedFilter.user_id == ctx.uid).order_by(SavedFilter.name))]


@router.post("/filters", status_code=201, tags=["Stammdaten"], summary="Filter speichern")
async def save_filter(ctx: Personal, data: FilterIn) -> dict[str, Any]:
    if len(str(data.query)) > 2000:
        raise Invalid("Der Filter ist zu umfangreich.")
    row = SavedFilter(household_id=ctx.hid, user_id=ctx.uid, name=data.name, query=data.query)
    ctx.db.add(row)
    await ctx.db.flush()
    return {"id": row.id, "name": row.name, "query": row.query}


@router.delete("/filters/{filter_id}", status_code=204, tags=["Stammdaten"], summary="Filter löschen")
async def delete_filter(ctx: Personal, filter_id: uuid.UUID) -> None:
    row = await ctx.db.scalar(select(SavedFilter).where(SavedFilter.id == filter_id, SavedFilter.user_id == ctx.uid))
    if row:
        await ctx.db.delete(row)


# --- Dateien ---------------------------------------------------------------------------------------


@router.post("/files", status_code=201, tags=["Dateien"], summary="Bild oder Dokument hochladen")
async def upload(ctx: C, purpose: Literal["product", "recipe", "item", "document", "capture", "chat"], file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    from ..config import get_settings

    data = await file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    asset = await files.store(ctx, data, purpose, filename=file.filename or "")
    return {"id": asset.id, "mime": asset.mime, "size": asset.size, "width": asset.width, "height": asset.height, "filename": asset.filename}


@router.get("/files/{asset_id}", tags=["Dateien"], summary="Datei abrufen", response_class=Response)
async def download(ctx: C, asset_id: uuid.UUID, thumb: bool = False) -> Response:
    asset = await files.get(ctx, asset_id)
    small = thumb and asset.mime.startswith("image/")
    path = files.asset_path(ctx.hid, asset.id, ".thumb" if small else "")
    if not path.is_file():
        raise NotFound("Die Datei fehlt im Speicher.")
    headers = {"Cache-Control": "private, max-age=31536000, immutable", "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff"}
    disposition = "inline" if asset.mime.startswith("image/") else "attachment"
    return FileResponse(path, media_type=asset.mime, headers=headers, filename=asset.filename or f"{asset.id}", content_disposition_type=disposition)


@router.get("/suppliers/{supplier_id}/prices", tags=["Auswertungen"], summary="Zuletzt gezahlte Preise bei einem Händler")
async def supplier_prices(ctx: C, supplier_id: uuid.UUID) -> list[dict[str, Any]]:
    latest = select(StockLot.product_id, StockLot.unit_price, StockLot.purchased_on).where(StockLot.supplier_id == supplier_id, StockLot.unit_price.is_not(None)).distinct(StockLot.product_id).order_by(StockLot.product_id, StockLot.purchased_on.desc())
    names = {i: n for i, n in await ctx.db.execute(select(Product.id, Product.name))}
    return [{"product_id": p, "name": names.get(p), "price": price, "date": d} for p, price, d in await ctx.db.execute(latest)]
