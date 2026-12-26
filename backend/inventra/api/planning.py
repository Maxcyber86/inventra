"""Einkäufe, Kassenzettel, Einkaufslisten, Rezepte und Essensplan."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select

from ..errors import Conflict, Invalid, NotFound
from ..models import Asset, Receipt, ShoppingItem, ShoppingList, Supplier
from ..services import files, purchasing, recipe_import, recipes, shopping, stock
from .deps import C, TxRoute
from .inventory import DateType, Limit, Offset, Q, clean, operation

router = APIRouter(route_class=TxRoute)
Amount = Annotated[Decimal, Field(ge=-1_000_000, le=1_000_000)]


# --- Einkäufe --------------------------------------------------------------------------------------


class NewProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    brand: str | None = Field(None, max_length=120)
    kind: Literal["food", "household"] = "food"
    category_id: uuid.UUID | None = None
    unit: str = Field("Stk", max_length=12)
    content_amount: Decimal | None = Field(None, gt=0)
    content_unit: str | None = Field(None, max_length=12)
    default_location_id: uuid.UUID | None = None
    date_type: DateType | None = None
    image_id: uuid.UUID | None = None


class PurchaseLineIn(BaseModel):
    kind: Literal["product", "deposit", "discount", "other"] = "product"
    text: str = Field("", max_length=200)
    product_id: uuid.UUID | None = None
    new_product: NewProductIn | None = None
    barcode: str | None = Field(None, max_length=300)
    quantity: Annotated[Decimal, Field(gt=0, le=100_000)] = Decimal(1)
    unit: str | None = Field(None, max_length=12)
    total: Amount | None = None
    location_id: uuid.UUID | None = None
    printed_on: date | None = None
    date_type: DateType | None = None


class PurchaseIn(BaseModel):
    lines: list[PurchaseLineIn] = Field(min_length=1, max_length=300)
    supplier: str | None = Field(None, max_length=120)
    supplier_id: uuid.UUID | None = None
    purchased_on: date | None = None
    total: Annotated[Decimal, Field(ge=0, le=1_000_000)] | None = None
    note: str = Field("", max_length=2000)
    receipt_id: uuid.UUID | None = None


@router.get("/purchases", tags=["Einkäufe"], summary="Einkäufe")
async def list_purchases(ctx: C, limit: Limit = 50, offset: Offset = 0) -> list[dict[str, Any]]:
    return await purchasing.listing(ctx, limit, offset)


@router.post("/purchases", status_code=201, tags=["Einkäufe"], summary="Einkauf vollständig einbuchen")
async def create_purchase(ctx: C, data: PurchaseIn) -> dict[str, Any]:
    lines = []
    for line in data.lines:
        value = line.model_dump(exclude={"new_product"})
        if line.new_product:
            value["new_product"] = {k: v for k, v in line.new_product.model_dump().items() if v is not None}
        lines.append(value)
    purchase = await purchasing.book(ctx, lines, supplier_id=data.supplier_id, supplier=data.supplier, purchased_on=data.purchased_on, total=data.total, note=data.note, receipt_id=data.receipt_id)
    from ..models import StockLot

    lots = list(await ctx.db.scalars(select(StockLot.id).where(StockLot.purchase_id == purchase.id)))
    return {"id": purchase.id, "operation_id": purchase.operation_id, "lot_ids": lots}


@router.get("/purchases/{purchase_id}", tags=["Einkäufe"], summary="Einkauf")
async def get_purchase(ctx: C, purchase_id: uuid.UUID) -> dict[str, Any]:
    return await purchasing.detail(ctx, purchase_id)


@router.post("/purchases/{purchase_id}/reverse", status_code=204, tags=["Einkäufe"], summary="Einkauf stornieren")
async def reverse_purchase(ctx: C, purchase_id: uuid.UUID) -> None:
    await purchasing.reverse(ctx, purchase_id)


# --- Kassenzettel ----------------------------------------------------------------------------------


def receipt_dict(r: Receipt) -> dict[str, Any]:
    return {"id": r.id, "status": r.status, "error": r.error, "asset_id": r.asset_id, "parsed": {k: v for k, v in r.parsed.items() if not k.startswith("_") and k != "fingerprint"}, "created_at": r.created_at}


@router.get("/receipts", tags=["Kassenzettel"], summary="Offene Kassenzettel")
async def list_receipts(ctx: C) -> list[dict[str, Any]]:
    return [receipt_dict(r) for r in await ctx.db.scalars(select(Receipt).where(Receipt.status.in_(("pending", "ready", "failed"))).order_by(Receipt.created_at.desc()).limit(50))]


@router.post("/receipts", status_code=202, tags=["Kassenzettel"], summary="Kassenzettel hochladen und auslesen")
async def upload_receipt(ctx: C, file: Annotated[UploadFile, File()], force: bool = False) -> dict[str, Any]:
    from ..ai import client
    from ..config import get_settings

    await client.client(ctx)  # früh melden, wenn KI nicht eingerichtet ist
    data = await file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    asset = await files.store(ctx, data, "receipt", filename=file.filename or "")
    same = await ctx.db.scalar(select(Receipt).where(Receipt.image_hash == asset.sha256, Receipt.status.in_(("booked", "ready", "pending"))).limit(1))
    if same and same.status == "booked" and not force:
        await files.remove(ctx, asset)
        raise Conflict(f"Dieses Foto wurde am {same.updated_at:%d.%m.%Y} bereits eingebucht.", code="receipt_duplicate", receipt_id=str(same.id))
    if same and same.status != "booked":
        await files.remove(ctx, asset)
        return receipt_dict(same)
    row = Receipt(household_id=ctx.hid, asset_id=asset.id, image_hash=asset.sha256, status="pending", parsed={}, error="", created_by=ctx.uid)
    ctx.db.add(row)
    await ctx.db.flush()
    ctx.later("read_receipt", receipt_id=str(row.id), household_id=str(ctx.hid), user_id=str(ctx.uid) if ctx.uid else None)
    await ctx.changed("receipts")
    await ctx.db.refresh(row)
    return receipt_dict(row)


async def _receipt(ctx: Any, receipt_id: uuid.UUID) -> Receipt:
    row = await ctx.db.scalar(select(Receipt).where(Receipt.id == receipt_id))
    if row is None:
        raise NotFound("Diesen Kassenzettel gibt es nicht.")
    return row


@router.get("/receipts/{receipt_id}", tags=["Kassenzettel"], summary="Ausgelesener Kassenzettel")
async def get_receipt(ctx: C, receipt_id: uuid.UUID) -> dict[str, Any]:
    return receipt_dict(await _receipt(ctx, receipt_id))


@router.post("/receipts/{receipt_id}/retry", status_code=202, tags=["Kassenzettel"], summary="Erneut auslesen")
async def retry_receipt(ctx: C, receipt_id: uuid.UUID) -> dict[str, Any]:
    row = await _receipt(ctx, receipt_id)
    if row.status not in ("failed", "ready"):
        raise Conflict("Dieser Kassenzettel wird gerade gelesen oder ist bereits gebucht.")
    row.status, row.error = "pending", ""
    ctx.later("read_receipt", receipt_id=str(row.id), household_id=str(ctx.hid), user_id=str(ctx.uid) if ctx.uid else None)
    await ctx.changed("receipts")
    return receipt_dict(row)


@router.delete("/receipts/{receipt_id}", status_code=204, tags=["Kassenzettel"], summary="Kassenzettel verwerfen")
async def discard_receipt(ctx: C, receipt_id: uuid.UUID) -> None:
    row = await _receipt(ctx, receipt_id)
    if row.status == "booked":
        raise Conflict("Gebuchte Kassenzettel bleiben mit dem Einkauf verbunden.")
    asset = await ctx.db.scalar(select(Asset).where(Asset.id == row.asset_id)) if row.asset_id else None
    await ctx.db.delete(row)
    await ctx.db.flush()
    if asset:
        await files.remove(ctx, asset)
    await ctx.changed("receipts")


# --- Einkaufslisten --------------------------------------------------------------------------------


class ListIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    supplier_id: uuid.UUID | None = None
    sort: int = Field(100, ge=0, le=10_000)
    archived: bool = False


async def _supplier(ctx: Any, supplier_id: uuid.UUID | None) -> None:
    if supplier_id and not await ctx.db.scalar(select(Supplier.id).where(Supplier.id == supplier_id)):
        raise NotFound("Diesen Händler gibt es nicht.")


@router.get("/shopping/lists", tags=["Einkaufslisten"], summary="Einkaufslisten")
async def shopping_lists(ctx: C) -> list[dict[str, Any]]:
    return await shopping.lists(ctx)


@router.post("/shopping/lists", status_code=201, tags=["Einkaufslisten"], summary="Einkaufsliste anlegen")
async def create_list(ctx: C, data: ListIn) -> dict[str, Any]:
    await _supplier(ctx, data.supplier_id)
    row = ShoppingList(household_id=ctx.hid, **data.model_dump())
    ctx.db.add(row)
    await ctx.db.flush()
    await ctx.changed("shopping")
    return {"id": row.id, "open": 0, **data.model_dump()}


@router.put("/shopping/lists/{list_id}", tags=["Einkaufslisten"], summary="Einkaufsliste ändern oder archivieren")
async def update_list(ctx: C, list_id: uuid.UUID, data: ListIn) -> dict[str, Any]:
    row = await shopping.get_list(ctx, list_id)
    await _supplier(ctx, data.supplier_id)
    if data.archived and len(await shopping.lists(ctx)) <= 1:
        raise Conflict("Mindestens eine Einkaufsliste muss bestehen bleiben.")
    for key, value in data.model_dump().items():
        setattr(row, key, value)
    await ctx.changed("shopping")
    return {"id": row.id, **data.model_dump()}


@router.get("/shopping/lists/{list_id}/items", tags=["Einkaufslisten"], summary="Einträge")
async def list_items(ctx: C, list_id: uuid.UUID) -> list[dict[str, Any]]:
    return await shopping.items(ctx, list_id)


class ShoppingItemIn(BaseModel):
    name: str = Field("", max_length=200)
    product_id: uuid.UUID | None = None
    quantity: Q = Decimal(1)
    unit: str | None = Field(None, max_length=12)
    note: str = Field("", max_length=500)
    priority: bool = False
    category_id: uuid.UUID | None = None
    recur_days: int | None = Field(None, ge=1, le=365)


def item_dict(i: ShoppingItem) -> dict[str, Any]:
    return {"id": i.id, "list_id": i.list_id, "name": i.name, "quantity": i.quantity, "unit": i.unit, "note": i.note, "priority": i.priority, "product_id": i.product_id, "checked": i.checked_at is not None}


@router.post("/shopping/lists/{list_id}/items", status_code=201, tags=["Einkaufslisten"], summary="Eintrag hinzufügen")
async def add_item(ctx: C, list_id: uuid.UUID, data: ShoppingItemIn) -> dict[str, Any]:
    return item_dict(await shopping.add(ctx, list_id=list_id, **data.model_dump()))


class ShoppingItemPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    quantity: Q | None = None
    unit: str | None = Field(None, max_length=12)
    note: str | None = Field(None, max_length=500)
    priority: bool | None = None
    category_id: uuid.UUID | None = None
    recur_days: int | None = Field(None, ge=1, le=365)
    list_id: uuid.UUID | None = None
    checked: bool | None = None


@router.patch("/shopping/items/{item_id}", tags=["Einkaufslisten"], summary="Eintrag ändern oder abhaken")
async def update_item(ctx: C, item_id: uuid.UUID, data: ShoppingItemPatch) -> dict[str, Any]:
    values = {k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None or k in ("category_id", "recur_days")}
    if values.get("category_id"):
        from ..models import Category

        if not await ctx.db.scalar(select(Category.id).where(Category.id == values["category_id"])):
            raise NotFound("Diese Kategorie gibt es nicht.")
    return item_dict(await shopping.update_item(ctx, item_id, values))


@router.delete("/shopping/items/{item_id}", status_code=204, tags=["Einkaufslisten"], summary="Eintrag entfernen")
async def delete_item(ctx: C, item_id: uuid.UUID) -> None:
    await shopping.remove(ctx, item_id)


@router.get("/shopping/suggestions", tags=["Einkaufslisten"], summary="Vorschläge aus Mindestbestand und Verbrauch")
async def suggestions(ctx: C) -> list[dict[str, Any]]:
    return await shopping.suggestions(ctx)


class CheckoutLine(BaseModel):
    item_id: uuid.UUID
    skip: bool = False
    product_id: uuid.UUID | None = None
    quantity: Q | None = None
    unit: str | None = Field(None, max_length=12)
    total: Annotated[Decimal, Field(ge=0, le=1_000_000)] | None = None
    location_id: uuid.UUID | None = None
    printed_on: date | None = None


class CheckoutIn(BaseModel):
    lines: list[CheckoutLine] = Field(min_length=1, max_length=300)
    supplier: str | None = Field(None, max_length=120)
    purchased_on: date | None = None


@router.post("/shopping/lists/{list_id}/checkout", status_code=201, tags=["Einkaufslisten"], summary="Abgehaktes als Wareneingang buchen")
async def checkout(ctx: C, list_id: uuid.UUID, data: CheckoutIn) -> dict[str, Any]:
    from ..services import catalog

    supplier = await catalog.named(ctx, Supplier, data.supplier) if data.supplier else None
    return await shopping.checkout(ctx, list_id, [x.model_dump() for x in data.lines], supplier_id=supplier.id if supplier else None, purchased_on=data.purchased_on)


@router.post("/shopping/lists/{list_id}/clear", tags=["Einkaufslisten"], summary="Abgehaktes ohne Buchung ausblenden")
async def clear(ctx: C, list_id: uuid.UUID) -> dict[str, int]:
    return {"cleared": await shopping.clear_checked(ctx, list_id)}


# --- Rezepte ---------------------------------------------------------------------------------------


class IngredientIn(BaseModel):
    name: str = Field(max_length=200)
    quantity: Annotated[Decimal, Field(gt=0, le=1_000_000)] | None = None
    unit: str = Field("", max_length=12)
    note: str = Field("", max_length=200)
    product_id: uuid.UUID | None = None
    auto_link: bool = True


class RecipePatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, max_length=4000)
    servings: int | None = Field(None, ge=1, le=100)
    prep_minutes: int | None = Field(None, ge=0, le=10_000)
    cook_minutes: int | None = Field(None, ge=0, le=10_000)
    category: str | None = Field(None, max_length=80)
    steps: list[Annotated[str, Field(max_length=4000)]] | None = Field(None, max_length=80)
    image_id: uuid.UUID | None = None
    source_url: str | None = Field(None, max_length=1000, pattern="^https?://")
    source: Literal["manual", "import", "ai"] | None = None
    favorite: bool | None = None
    rating: int | None = Field(None, ge=1, le=5)
    notes: str | None = Field(None, max_length=8000)
    ingredients: list[IngredientIn] | None = Field(None, max_length=150)


class RecipeIn(RecipePatch):
    title: str = Field(min_length=1, max_length=200)
    servings: int = Field(2, ge=1, le=100)


REQUIRED = ("title", "description", "servings", "category", "steps", "source", "favorite", "notes", "ingredients")


async def _recipe_values(ctx: Any, data: RecipePatch) -> dict[str, Any]:
    values = {k: v for k, v in clean(data).items() if not (v is None and k in REQUIRED)}
    if values.get("image_id"):
        (await files.get(ctx, values["image_id"])).expires_at = None
    return values


@router.get("/recipes", tags=["Rezepte"], summary="Rezepte mit Bestandsabgleich")
async def list_recipes(ctx: C, q: str = Query("", max_length=120), favorite: bool | None = None, category: str = Query("", max_length=80)) -> list[dict[str, Any]]:
    return await recipes.listing(ctx, q, favorite, category)


@router.post("/recipes", status_code=201, tags=["Rezepte"], summary="Rezept anlegen")
async def create_recipe(ctx: C, data: RecipeIn) -> dict[str, Any]:
    row = await recipes.save(ctx, await _recipe_values(ctx, data))
    return await recipes.detail(ctx, row.id)


class UrlIn(BaseModel):
    url: str = Field(min_length=8, max_length=1000)


@router.post("/recipes/import-url", tags=["Rezepte"], summary="Rezept von einer Webseite lesen (Entwurf)")
async def import_url(ctx: C, data: UrlIn) -> dict[str, Any]:
    from .deps import throttle

    throttle(f"recipe-import:{ctx.hid}", 20, 600)
    return await recipe_import.fetch(ctx, data.url)


@router.get("/recipes/{recipe_id}", tags=["Rezepte"], summary="Rezept, auf Wunsch umgerechnet")
async def get_recipe(ctx: C, recipe_id: uuid.UUID, servings: int | None = Query(None, ge=1, le=100)) -> dict[str, Any]:
    return await recipes.detail(ctx, recipe_id, servings)


@router.patch("/recipes/{recipe_id}", tags=["Rezepte"], summary="Rezept ändern")
async def update_recipe(ctx: C, recipe_id: uuid.UUID, data: RecipePatch) -> dict[str, Any]:
    await recipes.save(ctx, await _recipe_values(ctx, data), recipe_id)
    return await recipes.detail(ctx, recipe_id)


@router.delete("/recipes/{recipe_id}", status_code=204, tags=["Rezepte"], summary="Rezept löschen")
async def delete_recipe(ctx: C, recipe_id: uuid.UUID) -> None:
    row = await recipes.get(ctx, recipe_id)
    ctx.audit("recipe.delete", "recipe", row.id, title=row.title)
    await ctx.db.delete(row)
    await ctx.changed("recipes", "mealplan")


class RecipeShopIn(BaseModel):
    servings: int | None = Field(None, ge=1, le=100)
    list_id: uuid.UUID | None = None
    ingredient_ids: list[uuid.UUID] | None = Field(None, max_length=150)


@router.post("/recipes/{recipe_id}/shop", tags=["Rezepte"], summary="Fehlende Zutaten auf die Einkaufsliste")
async def shop_recipe(ctx: C, recipe_id: uuid.UUID, data: RecipeShopIn) -> dict[str, int]:
    lines = await recipes.coverage(ctx, await recipes.get(ctx, recipe_id), data.servings)
    if data.ingredient_ids is not None:
        lines = [x for x in lines if x["id"] in data.ingredient_ids]
    return {"added": await shopping.add_missing_for_recipe(ctx, lines, data.list_id)}


class CookLine(BaseModel):
    product_id: uuid.UUID
    quantity: Q
    unit: str | None = Field(None, max_length=12)


class CookIn(BaseModel):
    recipe_id: uuid.UUID | None = None
    plan_id: uuid.UUID | None = None
    lines: list[CookLine] = Field(default_factory=list, max_length=150)


@router.post("/recipes/cook", status_code=201, tags=["Rezepte"], summary="Gekocht: tatsächlichen Verbrauch buchen")
async def cook(ctx: C, data: CookIn) -> dict[str, Any]:
    op = await recipes.cook(ctx, data.recipe_id, [x.model_dump() for x in data.lines], data.plan_id)
    return operation(op) if isinstance(op, stock.Operation) else {"operation_id": None, "lots": []}


# --- Essensplan ------------------------------------------------------------------------------------


class MealIn(BaseModel):
    day: date
    slot: Literal["breakfast", "lunch", "dinner", "snack"] = "dinner"
    recipe_id: uuid.UUID | None = None
    title: str | None = Field(None, max_length=200)
    servings: int | None = Field(None, ge=1, le=100)
    note: str | None = Field(None, max_length=1000)


class MealPatch(BaseModel):
    day: date | None = None
    slot: Literal["breakfast", "lunch", "dinner", "snack"] | None = None
    recipe_id: uuid.UUID | None = None
    title: str | None = Field(None, max_length=200)
    servings: int | None = Field(None, ge=1, le=100)
    note: str | None = Field(None, max_length=1000)


def meal_dict(m: Any) -> dict[str, Any]:
    return {"id": m.id, "day": m.day, "slot": m.slot, "recipe_id": m.recipe_id, "title": m.title, "servings": m.servings, "note": m.note, "cooked": m.cooked_at is not None}


@router.get("/mealplan", tags=["Essensplan"], summary="Geplante Mahlzeiten")
async def mealplan(ctx: C, start: date, days: int = Query(7, ge=1, le=62)) -> list[dict[str, Any]]:
    return await recipes.plan(ctx, start, start + timedelta(days=days - 1))


@router.post("/mealplan", status_code=201, tags=["Essensplan"], summary="Mahlzeit einplanen")
async def add_meal(ctx: C, data: MealIn) -> dict[str, Any]:
    return meal_dict(await recipes.plan_save(ctx, data.model_dump()))


@router.patch("/mealplan/{entry_id}", tags=["Essensplan"], summary="Mahlzeit verschieben oder ändern")
async def update_meal(ctx: C, entry_id: uuid.UUID, data: MealPatch) -> dict[str, Any]:
    return meal_dict(await recipes.plan_save(ctx, data.model_dump(exclude_unset=True), entry_id))


@router.delete("/mealplan/{entry_id}", status_code=204, tags=["Essensplan"], summary="Mahlzeit entfernen")
async def delete_meal(ctx: C, entry_id: uuid.UUID) -> None:
    await recipes.plan_remove(ctx, entry_id)


@router.get("/mealplan/missing", tags=["Essensplan"], summary="Fehlende Zutaten im Zeitraum")
async def missing(ctx: C, start: date, days: int = Query(7, ge=1, le=62)) -> list[dict[str, Any]]:
    return await recipes.plan_missing(ctx, start, start + timedelta(days=days - 1))


class PlanShopIn(BaseModel):
    start: date
    days: int = Field(7, ge=1, le=62)
    list_id: uuid.UUID | None = None


@router.post("/mealplan/shop", tags=["Essensplan"], summary="Fehlende Zutaten der Woche auf die Einkaufsliste")
async def shop_plan(ctx: C, data: PlanShopIn) -> dict[str, int]:
    lines = await recipes.plan_missing(ctx, data.start, data.start + timedelta(days=data.days - 1))
    if not lines:
        raise Invalid("Für diesen Zeitraum fehlt nichts.")
    return {"added": await shopping.add_missing_for_recipe(ctx, lines, data.list_id)}
