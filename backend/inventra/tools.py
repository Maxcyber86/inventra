"""Werkzeuge für KI-Assistent und MCP.

Beide Kanäle nutzen dieselben Definitionen und dieselbe Geschäftslogik wie die REST-API. Schreibende
Werkzeuge erzeugen eine PendingAction; ausgeführt wird erst nach Freigabe durch den Benutzer. Die
Freigabe prüft der Server, sie lässt sich durch Text in Produktnamen oder Webseiten nicht umgehen.
"""

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from . import barcodes
from .context import Ctx
from .db import utcnow
from .errors import AppError, Conflict, Forbidden, Invalid, NotFound
from .jsonutil import compact, plain
from .models import Category, LabelTemplate, Location, PendingAction
from .services import (
    analytics,
    automations,
    catalog,
    items,
    labels,
    notifications,
    nutrition,
    productdata,
    recipes,
    shopping,
    stock,
)


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


Handler = Callable[[Ctx, Any], Awaitable[Any]]
Preview = Callable[[Ctx, Any], Awaitable[tuple[str, list[str]]]]
Positive = Annotated[float, Field(gt=0, le=100_000)]


@dataclass(frozen=True)
class Tool:
    name: str
    title: str
    description: str
    schema: type[Args]
    handler: Handler
    write: bool = False
    sensitive: bool = False
    preview: Preview | None = None
    card: str = ""  # Darstellung des Ergebnisses im Assistenten
    module: str = ""

    def json_schema(self) -> dict[str, Any]:
        schema = self.schema.model_json_schema()
        schema.pop("title", None)
        for prop in schema.get("properties", {}).values():
            prop.pop("title", None)
        return schema


TOOLS: dict[str, Tool] = {}


def tool(name: str, title: str, description: str, schema: type[Args], **kw: Any) -> Callable[[Handler], Handler]:
    def register(fn: Handler) -> Handler:
        TOOLS[name] = Tool(name, title, description, schema, fn, **kw)
        return fn

    return register


def available(ctx: Ctx) -> list[Tool]:
    modules = ctx.household.modules
    return [t for t in TOOLS.values() if (not t.write or ctx.can_write) and (not t.module or modules.get(t.module, True))]


# --- Hilfen ----------------------------------------------------------------------------------------


async def _ref(ctx: Ctx, model: type[Location] | type[Category], value: str | None, label: str) -> uuid.UUID | None:
    """Akzeptiert Kennung oder Namen."""
    if not value:
        return None
    try:
        row = await ctx.db.scalar(select(model.id).where(model.id == uuid.UUID(value)))
    except ValueError:
        row = await ctx.db.scalar(select(model.id).where(model.name.ilike(value.replace("%", r"\%"))))
    if row is None:
        names = ", ".join(await ctx.db.scalars(select(model.name).order_by(model.name)))
        raise NotFound(f"{label} „{value}“ gibt es nicht. Vorhanden: {names}")
    return row


def _amount(value: Decimal | float | None) -> str:
    return "" if value is None else f"{Decimal(str(value)).normalize():f}".replace(".", ",")


async def _product_line(ctx: Ctx, product_id: uuid.UUID, quantity: float, unit: str | None) -> str:
    product = await catalog.get(ctx, product_id)
    return f"{_amount(quantity)} {unit or product.unit} {product.name}"


async def _lot_name(ctx: Ctx, lot_id: uuid.UUID) -> dict[str, Any]:
    rows = await catalog.lots(ctx, lot_ids=[lot_id], include_empty=True)
    if not rows:
        raise NotFound("Dieser Bestand existiert nicht.")
    return rows[0]


def _short_product(p: dict[str, Any]) -> dict[str, Any]:
    return {k: p[k] for k in ("id", "name", "brand", "category", "quantity", "unit", "content_amount", "content_unit", "min_stock", "low", "next_expiry", "expiry_status", "locations", "favorite")}


def _short_lot(x: dict[str, Any]) -> dict[str, Any]:
    return {"lot_id": x["id"], "product_id": x["product_id"], "name": x["product_name"], "number": x["number"], **{k: x[k] for k in (
        "quantity", "unit", "content_amount", "content_unit", "location", "date_type", "expires_on", "days_left", "expiry_status", "opened_on", "frozen", "frozen_on")}}


# --- Lesen -----------------------------------------------------------------------------------------


class SearchStock(Args):
    query: str = Field("", max_length=120, description="Suchbegriff, Marke, Barcode oder Inventarnummer; leer für alle")
    location: str | None = Field(None, description="Name oder Kennung des Lagerorts")
    category: str | None = Field(None, description="Name oder Kennung der Kategorie")
    kind: Literal["food", "household"] | None = None
    state: Literal["in_stock", "low", "soon", "expired", "empty"] | None = Field(None, description="in_stock = vorhanden, low = unter Mindestbestand, soon = läuft bald ab, expired = Datum überschritten, empty = leer")
    limit: int = Field(25, ge=1, le=100)


@tool("search_stock", "Bestand durchsuchen", "Findet Produkte mit Gesamtmenge, Lagerorten und nächstem Ablaufdatum. Zuerst nutzen, um Produktkennungen zu erhalten.", SearchStock, card="products")
async def search_stock(ctx: Ctx, a: SearchStock) -> Any:
    rows, total = await catalog.overview(
        ctx, term=a.query, kind=a.kind, location_id=await _ref(ctx, Location, a.location, "Lagerort"), category_id=await _ref(ctx, Category, a.category, "Kategorie"),
        state=a.state if a.state in ("low", "soon", "expired") else None, in_stock={"in_stock": True, "empty": False}.get(a.state or ""), limit=a.limit)
    return {"total": total, "products": [_short_product(p) for p in rows]}


class ProductRef(Args):
    product_id: uuid.UUID


@tool("get_product", "Produkt anzeigen", "Stammdaten, einzelne Chargen mit Daten, letzte Buchungen und Preisverlauf eines Produkts.", ProductRef, card="product")
async def get_product(ctx: Ctx, a: ProductRef) -> Any:
    rows, _ = await catalog.overview(ctx, ids=[a.product_id], archived=False, limit=1)
    if not rows:
        raise NotFound("Dieses Produkt gibt es nicht.")
    product = await catalog.get(ctx, a.product_id)
    return {"product": _short_product(rows[0]) | {"allergens": product.allergens, "nutrition_per_100": {x["key"]: f"{x['value']:g} {x['unit']}" for x in nutrition.product_values(product)["values"]}, "notes": product.notes, "days_after_open": product.days_after_open},
            "lots": [_short_lot(x) for x in await catalog.lots(ctx, product_id=a.product_id)], "prices": (await analytics.prices(ctx, a.product_id))[-10:],
            "movements": [{k: m[k] for k in ("operation_id", "kind", "quantity", "moved_quantity", "unit", "occurred_at", "user", "reason", "reversed")} for m in await analytics.movements(ctx, product_id=a.product_id, limit=10)]}


class Expiring(Args):
    days: int = Field(7, ge=0, le=365, description="Zeitraum in Tagen; bereits abgelaufene Ware ist immer enthalten")
    location: str | None = None


@tool("list_expiring", "Ablaufende Lebensmittel", "Chargen nach Dringlichkeit. expiry_status unsafe bedeutet: Verbrauchsdatum überschritten, nicht mehr verzehren. expired bedeutet: MHD überschritten, vor Verzehr prüfen.", Expiring, card="lots", module="food")
async def list_expiring(ctx: Ctx, a: Expiring) -> Any:
    rows = await catalog.lots(ctx, expiring_within=a.days, location_id=await _ref(ctx, Location, a.location, "Lagerort"), limit=100)
    return {"today": ctx.today, "lots": [_short_lot(x) for x in rows]}


class Empty(Args):
    pass


@tool("list_locations", "Lagerorte", "Alle Lagerorte mit Anzahl der Produkte und ablaufender Ware.", Empty)
async def list_locations(ctx: Ctx, a: Empty) -> Any:
    return {"locations": await analytics.stock_by_location(ctx), "categories": [{"id": i, "name": n, "kind": k} for i, n, k in await ctx.db.execute(select(Category.id, Category.name, Category.kind).order_by(Category.name))]}


class BarcodeArgs(Args):
    code: str = Field(min_length=4, max_length=300)


@tool("lookup_barcode", "Barcode nachschlagen", "Sucht einen Barcode im eigenen Bestand und danach in Open Food Facts und Open Products Facts.", BarcodeArgs)
async def lookup_barcode(ctx: Ctx, a: BarcodeArgs) -> Any:
    info = barcodes.parse(a.code)
    if own := await labels.resolve_scan(ctx, a.code):
        return {"known": True, **own}
    if known := await catalog.by_code(ctx, info.code):
        return {"known": True, "product_id": known[0].id, "name": known[0].name}
    return {"known": False, "external": await productdata.lookup(info.code)}


class SearchItems(Args):
    query: str = Field("", max_length=120)
    location: str | None = None
    due: Literal["warranty", "maintenance"] | None = Field(None, description="warranty = Garantie endet in 60 Tagen, maintenance = Wartung fällig")
    limit: int = Field(25, ge=1, le=100)


@tool("search_items", "Gegenstände suchen", "Findet Geräte, Werkzeuge und andere dauerhafte Gegenstände mit Standort, Garantie und Seriennummer.", SearchItems, card="items", module="items")
async def search_items(ctx: Ctx, a: SearchItems) -> Any:
    rows, total = await items.listing(ctx, term=a.query, location_id=await _ref(ctx, Location, a.location, "Lagerort"), due=a.due, limit=a.limit)
    return {"total": total, "items": [{k: i[k] for k in ("id", "number", "name", "category", "location", "manufacturer", "model", "serial", "purchased_on", "price", "warranty_until", "next_maintenance", "condition", "status", "lent_to")} for i in rows]}


class ShoppingRef(Args):
    list_name: str | None = Field(None, description="Name der Einkaufsliste; leer für die erste Liste")


async def _list(ctx: Ctx, name: str | None) -> dict[str, Any]:
    rows = await shopping.lists(ctx)
    row = next((x for x in rows if not name or x["name"].lower() == name.lower()), None)
    if row is None:
        raise NotFound(f"Diese Einkaufsliste gibt es nicht. Vorhanden: {', '.join(x['name'] for x in rows)}")
    return row


@tool("get_shopping_list", "Einkaufsliste anzeigen", "Offene und abgehakte Einträge einer Einkaufsliste sowie begründete Vorschläge.", ShoppingRef, card="shopping", module="shopping")
async def get_shopping_list(ctx: Ctx, a: ShoppingRef) -> Any:
    target = await _list(ctx, a.list_name)
    return {"list": target["name"], "list_id": target["id"], "all_lists": [x["name"] for x in await shopping.lists(ctx)],
            "items": [{k: i[k] for k in ("id", "name", "quantity", "unit", "category", "note", "checked", "priority")} for i in await shopping.items(ctx, target["id"])], "suggestions": await shopping.suggestions(ctx)}


class SearchRecipes(Args):
    query: str = Field("", max_length=120)
    cookable: bool = Field(False, description="Nur Rezepte, für die höchstens zwei Zutaten fehlen")


@tool("search_recipes", "Rezepte suchen", "Eigene Rezepte mit Abgleich, wie viele Zutaten vorhanden sind.", SearchRecipes, card="recipes", module="recipes")
async def search_recipes(ctx: Ctx, a: SearchRecipes) -> Any:
    rows = await recipes.listing(ctx, a.query)
    if a.cookable:
        rows = sorted((r for r in rows if r["coverage"]["total"] and r["coverage"]["missing"] + r["coverage"]["unlinked"] <= 2), key=lambda r: (not r["uses_expiring"], r["coverage"]["missing"]))
    return {"recipes": [{k: r[k] for k in ("id", "title", "servings", "minutes", "category", "coverage", "uses_expiring", "favorite")} for r in rows[:30]]}


class RecipeRef(Args):
    recipe_id: uuid.UUID
    servings: int | None = Field(None, ge=1, le=100)


@tool("get_recipe", "Rezept anzeigen", "Zutaten auf die gewünschten Portionen umgerechnet, mit Verfügbarkeit im Bestand, und die Zubereitung.", RecipeRef, card="recipe", module="recipes")
async def get_recipe(ctx: Ctx, a: RecipeRef) -> Any:
    r = await recipes.detail(ctx, a.recipe_id, a.servings)
    return {k: r[k] for k in ("id", "title", "description", "scaled_servings", "prep_minutes", "cook_minutes", "ingredients", "steps", "coverage", "allergens", "allergens_complete", "source_url")}


class PlanRange(Args):
    start: date | None = None
    days: int = Field(7, ge=1, le=31)


@tool("get_meal_plan", "Essensplan anzeigen", "Geplante Mahlzeiten und die dafür fehlenden Zutaten.", PlanRange, card="mealplan", module="mealplan")
async def get_meal_plan(ctx: Ctx, a: PlanRange) -> Any:
    start = a.start or ctx.today
    end = start + timedelta(days=a.days - 1)
    return {"start": start, "end": end, "meals": await recipes.plan(ctx, start, end), "missing": [{k: m[k] for k in ("name", "missing_quantity", "unit", "status")} for m in await recipes.plan_missing(ctx, start, end)]}


def _own_profiles(ctx: Ctx) -> None:
    if ctx.role == "viewer":
        raise Forbidden("Personenprofile sehen nur Mitglieder dieses Haushalts.")


@tool("get_nutrition_profile", "Ernährungsprofil anzeigen", "Für wen gekocht wird: Altersgruppe, Energiebedarf, Tagesziele nach DGE, Allergien und Vorlieben. Vor jeder Ernährungsberatung und Menüplanung nutzen.", Empty, module="mealplan")
async def get_nutrition_profile(ctx: Ctx, a: Empty) -> Any:
    _own_profiles(ctx)
    rows = []
    for number, eater in enumerate(nutrition.eaters(ctx), 1):
        facts = nutrition.describe(eater)  # ohne Namen und Geburtsdatum
        rows.append({"person": f"Person {number}", "age_group": facts["age_group"], "sex": eater.sex, "daily_targets": eater.reference, "avoid": eater.avoid, "wishes": eater.wishes, "notice": facts["notice"]})
    return {"persons": rows, "household_preferences": str(ctx.household.settings.get("food_preferences", ""))[:1500],
            "hint": None if rows else "Es sind noch keine Personen angelegt. Das geht unter Essensplanung, Ernährung."}


class BalanceRange(Args):
    start: date | None = Field(None, description="Erster Tag, Standard heute")
    days: int = Field(7, ge=1, le=31)


@tool("get_nutrition_balance", "Nährstoffbilanz anzeigen", "Vom System berechnete Versorgung durch den Essensplan je Person in Prozent der DGE-Referenzwerte. status low = knapp, unknown = zu viele Zutaten ohne Nährwerte.", BalanceRange, module="mealplan")
async def get_nutrition_balance(ctx: Ctx, a: BalanceRange) -> Any:
    _own_profiles(ctx)
    start = a.start or ctx.today
    result = await nutrition.plan_balance(ctx, start, start + timedelta(days=a.days - 1))
    return {"meals": result["meals"], "not_counted": result["skipped"], "persons": [
        {"person": f"Person {i}", "age_group": p["age_group"], "notice": p["notice"], "nutrients": {r["label"]: {"percent": r["percent"], "status": r["status"]} for r in p["rows"]}} for i, p in enumerate(result["persons"], 1)]}


class AnalyticsArgs(Args):
    topic: Literal["summary", "spending", "waste", "consumption", "forecast", "frequent", "movements"]
    days: int = Field(90, ge=7, le=730)


@tool("get_analytics", "Auswertung", "Kennzahlen aus der Datenbank: Bestandswert, Ausgaben, Verschwendung, Verbrauch, Reichweite, häufige Käufe oder die letzten Buchungen.", AnalyticsArgs, card="analytics", module="analytics")
async def get_analytics(ctx: Ctx, a: AnalyticsArgs) -> Any:
    match a.topic:
        case "summary":
            result: Any = await analytics.summary(ctx)
        case "spending":
            result = await analytics.spending(ctx, max(a.days // 30, 1))
        case "waste":
            result = await analytics.waste(ctx, a.days)
        case "consumption":
            result = await analytics.consumption(ctx, a.days)
        case "forecast":
            result = (await analytics.forecast(ctx))[:40]
        case "frequent":
            result = await analytics.frequent(ctx, a.days)
        case _:
            result = [{k: m[k] for k in ("operation_id", "kind", "product_name", "quantity", "moved_quantity", "unit", "from", "to", "user", "source", "occurred_at", "reversed")} for m in await analytics.movements(ctx, limit=40)]
    return {"topic": a.topic, "days": a.days, "result": result}


@tool("list_automations", "Automatisierungen anzeigen", "Vorhandene Regeln mit Auslöser, Aktion und letztem Lauf.", Empty, module="automations")
async def list_automations(ctx: Ctx, a: Empty) -> Any:
    from .models import Automation

    return {"automations": [{"id": x.id, "name": x.name, "trigger": x.trigger, "conditions": x.conditions, "action": x.action, "active": x.active, "last_run_at": x.last_run_at}
                            for x in await ctx.db.scalars(select(Automation).order_by(Automation.name))], "triggers": automations.TRIGGERS, "actions": automations.ACTIONS}


# --- Schreiben -------------------------------------------------------------------------------------


class NewProduct(Args):
    name: str = Field(min_length=1, max_length=200)
    brand: str | None = Field(None, max_length=120)
    kind: Literal["food", "household"] = "food"
    category: str | None = None
    default_location: str | None = None
    unit: str = Field("Stk", description="Bestandseinheit, meist Stk")
    content_amount: float | None = Field(None, gt=0, description="Packungsinhalt, z. B. 500")
    content_unit: str | None = Field(None, description="z. B. g, ml")
    date_type: Literal["best_before", "use_by", "none"] = "best_before"
    min_stock: float = Field(0, ge=0)
    barcode: str | None = None


async def _new_product_values(ctx: Ctx, a: NewProduct) -> dict[str, Any]:
    values = a.model_dump(exclude={"category", "default_location", "barcode"}, exclude_none=True)
    for key in ("content_amount", "min_stock"):
        if key in values:
            values[key] = Decimal(str(values[key]))
    values["category_id"] = await _ref(ctx, Category, a.category, "Kategorie")
    values["default_location_id"] = await _ref(ctx, Location, a.default_location, "Lagerort")
    return {k: v for k, v in values.items() if v is not None}


async def _preview_new_product(ctx: Ctx, a: NewProduct) -> tuple[str, list[str]]:
    await _new_product_values(ctx, a)
    return f"Produkt „{a.name}“ anlegen", [x for x in (a.brand, a.category, f"{_amount(a.content_amount)} {a.content_unit or ''}".strip() if a.content_amount else "", f"Mindestbestand {_amount(a.min_stock)}" if a.min_stock else "") if x]


@tool("create_product", "Produkt anlegen", "Legt Stammdaten für ein neues Produkt an, ohne Bestand zu buchen. Vorher mit search_stock prüfen, ob es das Produkt schon gibt.", NewProduct, write=True, preview=_preview_new_product)
async def create_product(ctx: Ctx, a: NewProduct) -> Any:
    product = await catalog.create(ctx, await _new_product_values(ctx, a), codes=[a.barcode] if a.barcode else [])
    return {"product_id": product.id, "name": product.name}


class UpdateProduct(Args):
    product_id: uuid.UUID
    name: str | None = Field(None, min_length=1, max_length=200)
    brand: str | None = None
    category: str | None = None
    default_location: str | None = None
    min_stock: float | None = Field(None, ge=0)
    target_stock: float | None = Field(None, ge=0)
    days_after_open: int | None = Field(None, ge=0, le=3650)
    notes: str | None = Field(None, max_length=4000)
    favorite: bool | None = None


async def _preview_update(ctx: Ctx, a: UpdateProduct) -> tuple[str, list[str]]:
    product = await catalog.get(ctx, a.product_id)
    names = {"name": "Name", "brand": "Marke", "category": "Kategorie", "default_location": "Lagerort", "min_stock": "Mindestbestand", "target_stock": "Sollbestand", "days_after_open": "Tage nach Öffnen", "notes": "Notiz", "favorite": "Favorit"}
    return f"„{product.name}“ ändern", [f"{names[k]}: {v}" for k, v in a.model_dump(exclude={"product_id"}, exclude_none=True).items()]


@tool("update_product", "Produkt ändern", "Ändert Stammdaten eines Produkts. Mengen werden damit nicht verändert.", UpdateProduct, write=True, sensitive=True, preview=_preview_update)
async def update_product(ctx: Ctx, a: UpdateProduct) -> Any:
    values = a.model_dump(exclude={"product_id", "category", "default_location"}, exclude_none=True)
    for key in ("min_stock", "target_stock"):
        if key in values:
            values[key] = Decimal(str(values[key]))
    if a.category:
        values["category_id"] = await _ref(ctx, Category, a.category, "Kategorie")
    if a.default_location:
        values["default_location_id"] = await _ref(ctx, Location, a.default_location, "Lagerort")
    product = await catalog.update_product(ctx, a.product_id, values)
    return {"product_id": product.id, "name": product.name}


class AddStock(Args):
    product_id: uuid.UUID
    quantity: Positive
    unit: str | None = None
    location: str | None = Field(None, description="leer = Standardlagerort des Produkts")
    best_before: date | None = Field(None, description="Nur angeben, wenn der Benutzer ein Datum genannt hat. Niemals schätzen.")
    use_by: date | None = Field(None, description="Verbrauchsdatum, nur wenn ausdrücklich genannt")
    unit_price: float | None = Field(None, ge=0)


async def _preview_add(ctx: Ctx, a: AddStock) -> tuple[str, list[str]]:
    product = await catalog.get(ctx, a.product_id)
    location_id = await _ref(ctx, Location, a.location, "Lagerort") or product.default_location_id
    location = await ctx.db.scalar(select(Location.name).where(Location.id == location_id)) if location_id else None
    lines = [f"Lagerort: {location or 'keiner'}"]
    if a.use_by or a.best_before:
        lines.append(f"{'Verbrauchsdatum' if a.use_by else 'MHD'}: {(a.use_by or a.best_before):%d.%m.%Y}")
    elif product.date_type != "none":
        lines.append("Ohne Haltbarkeitsdatum")
    if a.unit_price is not None:
        lines.append(f"Einzelpreis: {_amount(a.unit_price)} €")
    return f"{await _product_line(ctx, a.product_id, a.quantity, a.unit)} einbuchen", lines


@tool("add_stock", "Bestand einbuchen", "Bucht Ware für ein vorhandenes Produkt ein.", AddStock, write=True, preview=_preview_add)
async def add_stock(ctx: Ctx, a: AddStock) -> Any:
    op = await stock.intake(ctx, a.product_id, Decimal(str(a.quantity)), unit=a.unit, location_id=await _ref(ctx, Location, a.location, "Lagerort"), printed_on=a.use_by or a.best_before,
                            date_type="use_by" if a.use_by else None, unit_price=Decimal(str(a.unit_price)) if a.unit_price is not None else None)
    return {"operation_id": op.id, "lot_ids": [x.id for x in op.lots], "numbers": [x.unit.number for x in op.lots if x.unit]}


class ConsumeLine(Args):
    product_id: uuid.UUID
    quantity: Positive
    unit: str | None = None
    lot_id: uuid.UUID | None = Field(None, description="Nur bei ausdrücklicher Wahl einer Charge; sonst wird die am frühesten ablaufende genommen")


class Consume(Args):
    lines: list[ConsumeLine] = Field(min_length=1, max_length=50)


async def _preview_consume(ctx: Ctx, a: Consume) -> tuple[str, list[str]]:
    lines = [await _product_line(ctx, x.product_id, x.quantity, x.unit) for x in a.lines]
    return (f"{lines[0]} als verbraucht buchen" if len(lines) == 1 else f"{len(lines)} Produkte als verbraucht buchen"), lines if len(lines) > 1 else []


@tool("consume_stock", "Verbrauch buchen", "Bucht verbrauchte Mengen aus, zuerst angebrochene und bald ablaufende Ware.", Consume, write=True, preview=_preview_consume)
async def consume_stock(ctx: Ctx, a: Consume) -> Any:
    op = stock.Operation()
    for x in sorted(a.lines, key=lambda x: str(x.product_id)):
        await stock.take(ctx, x.product_id, Decimal(str(x.quantity)), unit=x.unit, lot_id=x.lot_id, operation=op)
    return {"operation_id": op.id}


class Waste(Args):
    product_id: uuid.UUID
    quantity: Positive
    unit: str | None = None
    lot_id: uuid.UUID | None = None
    reason: str = Field("", max_length=200)


async def _preview_waste(ctx: Ctx, a: Waste) -> tuple[str, list[str]]:
    return f"{await _product_line(ctx, a.product_id, a.quantity, a.unit)} als entsorgt buchen", [f"Grund: {a.reason}"] if a.reason else []


@tool("waste_stock", "Entsorgung buchen", "Bucht weggeworfene Ware aus.", Waste, write=True, sensitive=True, preview=_preview_waste)
async def waste_stock(ctx: Ctx, a: Waste) -> Any:
    op = await stock.take(ctx, a.product_id, Decimal(str(a.quantity)), unit=a.unit, lot_id=a.lot_id, kind="waste", reason=a.reason)
    return {"operation_id": op.id}


class Transfer(Args):
    lot_id: uuid.UUID
    to_location: str
    quantity: float | None = Field(None, gt=0, description="leer = gesamte Charge")


async def _preview_transfer(ctx: Ctx, a: Transfer) -> tuple[str, list[str]]:
    lot, target = await _lot_name(ctx, a.lot_id), await _ref(ctx, Location, a.to_location, "Lagerort")
    place = await ctx.db.scalar(select(Location.name).where(Location.id == target))
    return f"{_amount(a.quantity or lot['quantity'])} {lot['unit']} {lot['product_name']} umlagern", [f"Von {lot['location'] or 'ohne Lagerort'} nach {place}"]


@tool("transfer_stock", "Umlagern", "Verlegt eine Charge oder einen Teil davon. Beim Wechsel in den Gefrierschrank wird sie als eingefroren geführt.", Transfer, write=True, preview=_preview_transfer)
async def transfer_stock(ctx: Ctx, a: Transfer) -> Any:
    target = await _ref(ctx, Location, a.to_location, "Lagerort")
    assert target
    op = await stock.transfer(ctx, a.lot_id, target, Decimal(str(a.quantity)) if a.quantity else None)
    return {"operation_id": op.id}


class LotState(Args):
    lot_id: uuid.UUID
    state: Literal["open", "freeze", "thaw"]
    quantity: float | None = Field(None, gt=0)
    location: str | None = Field(None, description="Neuer Lagerort, z. B. beim Einfrieren")


async def _preview_state(ctx: Ctx, a: LotState) -> tuple[str, list[str]]:
    lot = await _lot_name(ctx, a.lot_id)
    verb = {"open": "als geöffnet kennzeichnen", "freeze": "einfrieren", "thaw": "auftauen"}[a.state]
    await _ref(ctx, Location, a.location, "Lagerort")
    return f"{_amount(a.quantity or lot['quantity'])} {lot['unit']} {lot['product_name']} {verb}", [f"Lagerort: {a.location}"] if a.location else []


@tool("change_lot_state", "Öffnen, einfrieren, auftauen", "Setzt den Zustand einer Charge. Fristen werden nach den hinterlegten Regeln neu berechnet.", LotState, write=True, module="food", preview=_preview_state)
async def change_lot_state(ctx: Ctx, a: LotState) -> Any:
    op = await stock.change_state(ctx, a.lot_id, a.state, quantity=Decimal(str(a.quantity)) if a.quantity else None, location_id=await _ref(ctx, Location, a.location, "Lagerort"))
    lot = await _lot_name(ctx, op.movements[-1].lot_id)
    return {"operation_id": op.id, "lot": _short_lot(lot)}


class Count(Args):
    lot_id: uuid.UUID
    counted: float = Field(ge=0, le=100_000)
    reason: str = Field("", max_length=200)


async def _preview_count(ctx: Ctx, a: Count) -> tuple[str, list[str]]:
    lot = await _lot_name(ctx, a.lot_id)
    return f"Bestand von {lot['product_name']} auf {_amount(a.counted)} {lot['unit']} korrigieren", [f"Bisher {_amount(lot['quantity'])} {lot['unit']} ({lot['location'] or 'ohne Lagerort'})"]


@tool("correct_stock", "Bestand korrigieren", "Inventurkorrektur einer Charge auf den gezählten Wert.", Count, write=True, sensitive=True, preview=_preview_count)
async def correct_stock(ctx: Ctx, a: Count) -> Any:
    return {"operation_id": (await stock.adjust(ctx, a.lot_id, Decimal(str(a.counted)), a.reason)).id}


class Undo(Args):
    operation_id: uuid.UUID


async def _preview_undo(ctx: Ctx, a: Undo) -> tuple[str, list[str]]:
    rows = [m for m in await analytics.movements(ctx, limit=200) if m["operation_id"] == a.operation_id]
    if not rows:
        raise NotFound("Dieser Vorgang ist nicht unter den letzten Buchungen.")
    return "Buchung stornieren", [f"{m['product_name']}: {_amount(m['quantity'])} {m['unit']}" for m in rows[:20]]


@tool("undo_operation", "Buchung stornieren", "Macht einen Buchungsvorgang vollständig durch Gegenbuchungen rückgängig.", Undo, write=True, sensitive=True, preview=_preview_undo)
async def undo_operation(ctx: Ctx, a: Undo) -> Any:
    return {"operation_id": (await stock.reverse(ctx, a.operation_id)).id}


class ShoppingLine(Args):
    name: str = Field(min_length=1, max_length=200)
    quantity: Positive = 1
    unit: str | None = None
    product_id: uuid.UUID | None = None
    note: str = Field("", max_length=200)


class AddShopping(Args):
    items: list[ShoppingLine] = Field(min_length=1, max_length=60)
    list_name: str | None = None


async def _preview_shopping(ctx: Ctx, a: AddShopping) -> tuple[str, list[str]]:
    target = await _list(ctx, a.list_name)
    lines = [f"{_amount(x.quantity)} {x.unit or 'Stk'} {x.name}" for x in a.items]
    return f"{len(lines)} {'Eintrag' if len(lines) == 1 else 'Einträge'} auf die Liste „{target['name']}“ setzen", lines


@tool("add_to_shopping_list", "Auf die Einkaufsliste setzen", "Setzt Einträge auf eine Einkaufsliste. Vorhandene offene Einträge werden in der Menge erhöht.", AddShopping, write=True, module="shopping", preview=_preview_shopping)
async def add_to_shopping_list(ctx: Ctx, a: AddShopping) -> Any:
    target = await _list(ctx, a.list_name)
    for x in a.items:
        await shopping.add(ctx, list_id=target["id"], name=x.name, product_id=x.product_id, quantity=Decimal(str(x.quantity)), unit=x.unit, note=x.note, source="ai")
    return {"list_id": target["id"], "added": len(a.items)}


class RecipeIngredientArg(Args):
    name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(None, gt=0)
    unit: str = ""
    product_id: uuid.UUID | None = None


class SaveRecipe(Args):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=1000)
    servings: int = Field(2, ge=1, le=100)
    prep_minutes: int | None = Field(None, ge=0, le=6000)
    cook_minutes: int | None = Field(None, ge=0, le=6000)
    category: str = Field("", max_length=80)
    ingredients: list[RecipeIngredientArg] = Field(min_length=1, max_length=80)
    steps: list[str] = Field(min_length=1, max_length=40)


async def _preview_recipe(ctx: Ctx, a: SaveRecipe) -> tuple[str, list[str]]:
    return f"Rezept „{a.title}“ speichern", [f"{a.servings} Portionen, {len(a.ingredients)} Zutaten, {len(a.steps)} Schritte"]


@tool("save_recipe", "Rezept speichern", "Speichert ein neues Rezept mit strukturierten Zutaten und Schritten.", SaveRecipe, write=True, module="recipes", preview=_preview_recipe)
async def save_recipe(ctx: Ctx, a: SaveRecipe) -> Any:
    recipe = await recipes.save(ctx, a.model_dump() | {"source": "ai"})
    return {"recipe_id": recipe.id, "title": recipe.title}


class MealArg(Args):
    day: date
    title: str = Field("", max_length=200)
    recipe_id: uuid.UUID | None = None
    slot: Literal["breakfast", "lunch", "dinner", "snack"] = "dinner"
    servings: int | None = Field(None, ge=1, le=100)


class PlanMeals(Args):
    meals: list[MealArg] = Field(min_length=1, max_length=40)


async def _preview_meals(ctx: Ctx, a: PlanMeals) -> tuple[str, list[str]]:
    lines = []
    for m in a.meals:
        title = m.title or ((await recipes.get(ctx, m.recipe_id)).title if m.recipe_id else "")
        if not title:
            raise Invalid("Jede Mahlzeit braucht einen Titel oder ein Rezept.")
        lines.append(f"{m.day:%d.%m.}: {title}")
    return f"{len(lines)} Mahlzeit{'en' if len(lines) != 1 else ''} einplanen", lines


@tool("plan_meals", "Mahlzeiten planen", "Trägt Mahlzeiten in den Wochenplan ein.", PlanMeals, write=True, module="mealplan", preview=_preview_meals)
async def plan_meals(ctx: Ctx, a: PlanMeals) -> Any:
    return {"entry_ids": [(await recipes.plan_save(ctx, m.model_dump(exclude_none=True))).id for m in a.meals]}


class NewItem(Args):
    name: str = Field(min_length=1, max_length=200)
    category: str | None = None
    location: str | None = None
    manufacturer: str = Field("", max_length=120)
    model: str = Field("", max_length=120)
    serial: str | None = Field(None, max_length=120)
    purchased_on: date | None = None
    price: float | None = Field(None, ge=0)
    warranty_until: date | None = None
    notes: str = Field("", max_length=4000)


async def _preview_item(ctx: Ctx, a: NewItem) -> tuple[str, list[str]]:
    await _ref(ctx, Category, a.category, "Kategorie")
    await _ref(ctx, Location, a.location, "Lagerort")
    return f"Gegenstand „{a.name}“ anlegen", [x for x in (f"{a.manufacturer} {a.model}".strip(), a.location or "", f"Garantie bis {a.warranty_until:%d.%m.%Y}" if a.warranty_until else "") if x]


@tool("create_item", "Gegenstand anlegen", "Legt einen dauerhaften Haushaltsgegenstand mit Inventarnummer an.", NewItem, write=True, module="items", preview=_preview_item)
async def create_item(ctx: Ctx, a: NewItem) -> Any:
    values = a.model_dump(exclude={"category", "location"}, exclude_none=True)
    if "price" in values:
        values["price"] = Decimal(str(values["price"]))
    item = await items.save(ctx, values | {"category_id": await _ref(ctx, Category, a.category, "Kategorie"), "location_id": await _ref(ctx, Location, a.location, "Lagerort")})
    return {"item_id": item.id, "number": item.number}


class LabelArgs(Args):
    lot_ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    item_ids: list[uuid.UUID] = Field(default_factory=list, max_length=200)
    template: str | None = Field(None, description="Name der Vorlage; leer = Standardvorlage")
    copies: int = Field(1, ge=1, le=20)


async def _template(ctx: Ctx, name: str | None) -> uuid.UUID | None:
    if not name:
        return None
    row = await ctx.db.scalar(select(LabelTemplate.id).where(LabelTemplate.name == name))
    if row is None:
        raise NotFound(f"Vorlage nicht gefunden. Vorhanden: {', '.join(await ctx.db.scalars(select(LabelTemplate.name)))}")
    return row


async def _preview_labels(ctx: Ctx, a: LabelArgs) -> tuple[str, list[str]]:
    await _template(ctx, a.template)
    names = [x["name"] for x in await labels.for_lots(ctx, a.lot_ids)] + [x["name"] for x in await labels.for_items(ctx, a.item_ids)]
    if not names:
        raise Invalid("Wähle mindestens ein Etikett aus.")
    return f"{len(names) * a.copies} Etikett{'en' if len(names) * a.copies != 1 else ''} als PDF erzeugen", names[:20]


@tool("create_labels", "Etiketten erzeugen", "Erzeugt Etiketten für Chargen oder Gegenstände als PDF.", LabelArgs, write=True, module="labels", preview=_preview_labels)
async def create_labels(ctx: Ctx, a: LabelArgs) -> Any:
    job = await labels.create_job(ctx, lot_ids=a.lot_ids, item_ids=a.item_ids, template_id=await _template(ctx, a.template), copies=a.copies)
    return {"job_id": job.id, "pdf": f"/api/v1/labels/jobs/{job.id}/output?format=pdf"}


class NewAutomation(Args):
    name: str = Field(min_length=1, max_length=120)
    trigger: Literal["product_added", "product_frozen", "product_opened", "stock_low", "best_before_near", "use_by_near", "warranty_expiring", "maintenance_due", "schedule"]
    action: Literal["notify", "shopping_add", "report", "ai_analysis"]
    days: int | None = Field(None, ge=0, le=365, description="Vorlauf in Tagen für Ablauf- und Garantieauslöser")
    time: str | None = Field(None, pattern=r"^\d{2}:\d{2}$", description="Uhrzeit für den Auslöser schedule")
    weekdays: list[int] | None = Field(None, description="0 = Montag bis 6 = Sonntag")
    message: str = Field("", max_length=500)


def _automation(a: NewAutomation) -> dict[str, Any]:
    conditions = {k: v for k, v in (("days", a.days), ("time", a.time), ("weekdays", a.weekdays)) if v is not None}
    return {"name": a.name, "trigger": a.trigger, "action": a.action, "conditions": conditions, "config": {"prompt" if a.action == "ai_analysis" else "message": a.message} if a.message else {}}


async def _preview_automation(ctx: Ctx, a: NewAutomation) -> tuple[str, list[str]]:
    values = _automation(a)
    automations._validate(values["trigger"], values["conditions"], values["action"], values["config"])
    return f"Automatisierung „{a.name}“ anlegen", [f"Wenn: {automations.TRIGGERS[a.trigger]}" + (f", {a.days} Tage vorher" if a.days else "") + (f" um {a.time} Uhr" if a.time else ""), f"Dann: {automations.ACTIONS[a.action]}"]


@tool("create_automation", "Automatisierung anlegen", "Legt eine Regel aus Auslöser und Aktion an.", NewAutomation, write=True, sensitive=True, module="automations", preview=_preview_automation)
async def create_automation(ctx: Ctx, a: NewAutomation) -> Any:
    row, _ = await automations.save(ctx, _automation(a))
    return {"automation_id": row.id, "name": row.name}


# --- Ausführung und Freigabe -------------------------------------------------------------------------


def parse(name: str, raw: dict[str, Any]) -> tuple[Tool, Any]:
    if name not in TOOLS:
        raise NotFound(f"Das Werkzeug „{name}“ gibt es nicht.")
    try:
        return TOOLS[name], TOOLS[name].schema.model_validate(raw)
    except ValidationError as exc:
        detail = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors(include_url=False, include_input=False)[:5])
        raise Invalid(f"Ungültige Angaben: {detail}") from exc


async def call(ctx: Ctx, name: str, raw: dict[str, Any]) -> Any:
    """Führt ein lesendes Werkzeug aus. Für die KI kürzt compact() das Ergebnis, Karten brauchen auch leere Felder."""
    spec, args = parse(name, raw)
    if spec.write:
        raise Forbidden("Schreibende Werkzeuge brauchen eine Freigabe.")
    if spec not in available(ctx):
        raise Forbidden("Dieses Werkzeug ist für dich nicht freigeschaltet.")
    return plain(await spec.handler(ctx, args))


async def execute(ctx: Ctx, name: str, raw: dict[str, Any]) -> Any:
    """Führt ein schreibendes Werkzeug aus. Aufrufer müssen die Freigabe geprüft haben."""
    spec, args = parse(name, raw)
    ctx.require_write()
    if spec not in available(ctx):
        raise Forbidden("Dieses Werkzeug ist für dich nicht freigeschaltet.")
    result = compact(await spec.handler(ctx, args))
    ctx.audit(f"tool.{name}", "tool", name, args=plain(raw))
    return result


async def propose(ctx: Ctx, name: str, raw: dict[str, Any], *, conversation_id: uuid.UUID | None = None, minutes: int = 60 * 24) -> PendingAction:
    spec, args = parse(name, raw)
    ctx.require_write()
    if ctx.uid is None:
        raise Forbidden("Eine Freigabe braucht einen Benutzer.")
    if spec not in available(ctx) or not spec.write:
        raise Forbidden("Dieses Werkzeug ist für dich nicht freigeschaltet.")
    summary, details = await spec.preview(ctx, args) if spec.preview else (spec.title, [])
    row = PendingAction(household_id=ctx.hid, user_id=ctx.uid, conversation_id=conversation_id, source=ctx.source, client=ctx.client[:200], tool=name, args=plain(raw),
                        summary=summary[:500], details=[d[:300] for d in details[:60]], status="pending", expires_at=utcnow() + timedelta(minutes=minutes))
    ctx.db.add(row)
    await ctx.db.flush()
    if ctx.source == "mcp":
        await notifications.send(ctx, kind="approval", title="Freigabe nötig", body=f"{ctx.client or 'Eine verbundene Anwendung'}: {summary}", link="/freigaben", dedupe=f"approval:{row.id}", user_id=ctx.uid)
    await ctx.changed("approvals")
    return row


async def decide(ctx: Ctx, action_id: uuid.UUID, approve: bool) -> PendingAction:
    """Nur der Benutzer, in dessen Namen die Aktion entstand, kann sie freigeben; genau einmal."""
    row = await ctx.db.scalar(select(PendingAction).where(PendingAction.id == action_id, PendingAction.user_id == ctx.uid).with_for_update().execution_options(populate_existing=True))
    if row is None:
        raise NotFound("Diese Freigabe gibt es nicht.")
    if ctx.source != "ui":
        raise Forbidden("Freigaben sind nur in der Inventra-Oberfläche möglich.")
    if row.status != "pending":
        raise Conflict("Über diese Aktion wurde bereits entschieden.")
    row.decided_at = utcnow()
    if row.expires_at < utcnow():
        row.status = "expired"
    elif not approve:
        row.status = "rejected"
    else:
        acting = Ctx(db=ctx.db, household=ctx.household, user=ctx.user, role=ctx.role, source=row.source, scopes=ctx.scopes, client=row.client, after_commit=ctx.after_commit)
        try:
            async with ctx.db.begin_nested():
                row.result = {"ok": True, "data": plain(await execute(acting, row.tool, row.args))}
            row.status = "done"
        except AppError as exc:
            row.status, row.result = "failed", {"ok": False, "error": exc.message}
    ctx.audit(f"approval.{row.status}", "action", row.id, tool=row.tool)
    await ctx.changed("approvals")
    return row


def action_dict(row: PendingAction) -> dict[str, Any]:
    status = "expired" if row.status == "pending" and row.expires_at < utcnow() else row.status
    return {"id": row.id, "tool": row.tool, "title": TOOLS[row.tool].title if row.tool in TOOLS else row.tool, "summary": row.summary, "details": row.details, "status": status,
            "source": row.source, "client": row.client, "result": row.result, "created_at": row.created_at, "expires_at": row.expires_at, "conversation_id": row.conversation_id}


__all__ = ["TOOLS", "action_dict", "available", "call", "decide", "execute", "propose"]
