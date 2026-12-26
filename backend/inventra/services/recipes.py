"""Rezepte, Abgleich mit dem Bestand, Wochenplan und Kochen mit Ausbuchung."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, or_, select

from ..context import Ctx
from ..db import utcnow
from ..errors import Conflict, Invalid, NotFound
from ..models import MealPlanEntry, Product, Recipe, RecipeIngredient, StockLot
from ..units import convert, normalize_unit, to_stock_quantity
from . import catalog, stock

FIELDS = {"title", "description", "servings", "prep_minutes", "cook_minutes", "category", "steps", "image_id", "source_url",
          "source", "favorite", "rating", "nutrition", "notes"}


async def get(ctx: Ctx, recipe_id: uuid.UUID) -> Recipe:
    row = await ctx.db.scalar(select(Recipe).where(Recipe.id == recipe_id))
    if row is None:
        raise NotFound("Dieses Rezept gibt es nicht.")
    return row


async def link_product(ctx: Ctx, name: str) -> uuid.UUID | None:
    """Verknüpft eine Zutat nur bei eindeutigem Treffer; Unsicheres bleibt offen."""
    folded = catalog.fold(name)
    if not folded:
        return None
    score = func.similarity(Product.search_text, folded)
    contained = [Product.search_text.op("~")(rf"\y{x}\y") for x in catalog.expand(name) if x.replace(" ", "").isalnum()]
    rows = (await ctx.db.execute(select(Product.id, score.label("s")).where(
        Product.archived.is_(False), Product.kind == "food", or_(score >= 0.6, *contained)).order_by(score.desc()).limit(2))).all()
    if not rows or (len(rows) > 1 and rows[0].s < 0.6 and rows[0].s - rows[1].s < 0.05):
        return None
    return rows[0].id


async def save(ctx: Ctx, values: dict[str, Any], recipe_id: uuid.UUID | None = None) -> Recipe:
    ctx.require_write()
    ingredients = values.pop("ingredients", None)
    recipe = await get(ctx, recipe_id) if recipe_id else Recipe(household_id=ctx.hid, title="", ingredients=[])
    for key, value in values.items():
        if key not in FIELDS:
            raise Invalid(f"„{key}“ lässt sich nicht ändern.")
        setattr(recipe, key, value)
    recipe.title = " ".join((recipe.title or "").split())[:200]
    if not recipe.title:
        raise Invalid("Das Rezept braucht einen Titel.", field="title")
    if recipe.servings is not None and recipe.servings < 1:
        raise Invalid("Mindestens eine Portion.", field="servings")
    if recipe_id is None:
        ctx.db.add(recipe)
    if ingredients is not None:
        fresh = []
        for position, raw in enumerate(ingredients):
            name = " ".join(str(raw.get("name", "")).split())[:200]
            if not name:
                continue
            product_id = raw.get("product_id")
            if product_id:
                await catalog.get(ctx, product_id)
            elif raw.get("auto_link", True):
                product_id = await link_product(ctx, name)
            quantity = raw.get("quantity")
            fresh.append(RecipeIngredient(household_id=ctx.hid, position=position, name=name, quantity=Decimal(str(quantity)) if quantity not in (None, "") else None,
                                          unit=normalize_unit(raw.get("unit")), note=str(raw.get("note") or "")[:200], product_id=product_id))
        recipe.ingredients = fresh
    await ctx.db.flush()
    await ctx.changed("recipes")
    return recipe


async def coverage(ctx: Ctx, recipe: Recipe, servings: int | None = None) -> list[dict[str, Any]]:
    """Vergleicht Zutaten mit dem verwendbaren Bestand. Ware nach Ablauf des Verbrauchsdatums zählt nicht."""
    factor = Decimal(servings or recipe.servings) / Decimal(recipe.servings)
    ids = [i.product_id for i in recipe.ingredients if i.product_id]
    usable: dict[uuid.UUID, Decimal] = {}
    next_expiry: dict[uuid.UUID, date | None] = {}
    if ids:
        rows = await ctx.db.execute(select(StockLot.product_id, func.sum(StockLot.quantity), func.min(StockLot.expires_on)).where(
            StockLot.product_id.in_(ids), StockLot.quantity > 0,
            or_(StockLot.date_type != "use_by", StockLot.expires_on.is_(None), StockLot.expires_on >= ctx.today)).group_by(StockLot.product_id))
        for pid, amount, expires in rows:
            usable[pid], next_expiry[pid] = amount, expires
    products = {p.id: p for p in await ctx.db.scalars(select(Product).where(Product.id.in_(ids)))} if ids else {}
    result = []
    for ing in recipe.ingredients:
        need = (ing.quantity * factor).quantize(Decimal("0.0001")) if ing.quantity is not None else None
        product = products.get(ing.product_id) if ing.product_id else None
        line: dict[str, Any] = {"id": ing.id, "name": ing.name, "quantity": need, "unit": ing.unit, "note": ing.note, "product_id": ing.product_id,
                                "product_name": product.name if product else None, "stock_quantity": None, "stock_unit": product.unit if product else None,
                                "available": None, "missing_quantity": None, "next_expiry": next_expiry.get(ing.product_id) if ing.product_id else None}
        if product is None:
            line["status"], line["missing_quantity"] = "unknown", need
        else:
            have = usable.get(product.id, Decimal(0))
            line["available"] = have
            wanted = to_stock_quantity(need, ing.unit, product.unit, product.content_amount, product.content_unit) if need is not None else None
            line["stock_quantity"] = wanted
            if have <= 0:
                line["status"], line["missing_quantity"] = "missing", need
            elif wanted is None:
                line["status"] = "available" if need is None else "unclear"  # Einheit nicht vergleichbar
            elif have >= wanted:
                line["status"] = "available"
            else:
                line["status"] = "partial"
                gap, content = wanted - have, product.content_amount
                back = convert(gap, product.unit, ing.unit)
                if back is None and content and product.content_unit:
                    back = convert(gap * content, product.content_unit, ing.unit)
                line["missing_quantity"] = back.quantize(Decimal("0.01")) if back is not None else need
        result.append(line)
    return result


def summarize(lines: list[dict[str, Any]]) -> dict[str, int]:
    return {"total": len(lines), "available": sum(x["status"] in ("available", "unclear") for x in lines),
            "missing": sum(x["status"] in ("missing", "partial") for x in lines), "unlinked": sum(x["status"] == "unknown" for x in lines)}


async def listing(ctx: Ctx, term: str = "", favorite: bool | None = None, category: str = "") -> list[dict[str, Any]]:
    stmt = select(Recipe).order_by(Recipe.favorite.desc(), func.lower(Recipe.title)).limit(500)
    if term.strip():
        stmt = stmt.where(or_(Recipe.title.icontains(term.strip(), autoescape=True),
                              Recipe.id.in_(select(RecipeIngredient.recipe_id).where(RecipeIngredient.household_id == ctx.hid, RecipeIngredient.name.icontains(term.strip(), autoescape=True)))))
    if favorite:
        stmt = stmt.where(Recipe.favorite.is_(True))
    if category:
        stmt = stmt.where(Recipe.category == category)
    result = []
    for r in (await ctx.db.scalars(stmt)).all():
        lines = await coverage(ctx, r)
        soon = min((x["next_expiry"] for x in lines if x["next_expiry"]), default=None)
        result.append({"id": r.id, "title": r.title, "description": r.description, "image_id": r.image_id, "servings": r.servings, "category": r.category,
                       "minutes": (r.prep_minutes or 0) + (r.cook_minutes or 0) or None, "favorite": r.favorite, "rating": r.rating, "source": r.source,
                       "coverage": summarize(lines), "uses_expiring": bool(soon and soon <= ctx.today + timedelta(days=5))})
    return result


async def detail(ctx: Ctx, recipe_id: uuid.UUID, servings: int | None = None) -> dict[str, Any]:
    r = await get(ctx, recipe_id)
    lines = await coverage(ctx, r, servings)
    allergens: set[str] = set()
    ids = [i.product_id for i in r.ingredients if i.product_id]
    if ids:
        for values in await ctx.db.scalars(select(Product.allergens).where(Product.id.in_(ids))):
            allergens.update(values or [])
    return {k: getattr(r, k) for k in (*FIELDS, "id", "created_at", "updated_at")} | {
        "scaled_servings": servings or r.servings, "ingredients": lines, "coverage": summarize(lines), "allergens": sorted(allergens),
        "allergens_complete": bool(lines) and all(x["product_id"] for x in lines)}


async def cook(ctx: Ctx, recipe_id: uuid.UUID | None, lines: list[dict[str, Any]], plan_id: uuid.UUID | None = None) -> stock.Operation | None:
    """Bucht den vom Benutzer bestätigten tatsächlichen Verbrauch in einem Vorgang aus."""
    ctx.require_write()
    title = (await get(ctx, recipe_id)).title if recipe_id else "Kochen"
    entry = None
    if plan_id:
        entry = await ctx.db.scalar(select(MealPlanEntry).where(MealPlanEntry.id == plan_id).with_for_update())
        if entry is None:
            raise NotFound("Dieser Eintrag im Wochenplan existiert nicht mehr.")
        if entry.cooked_at:
            raise Conflict("Diese Mahlzeit ist bereits als gekocht gebucht.")
    op = stock.Operation() if lines else None
    for line in sorted(lines, key=lambda x: str(x["product_id"])):
        await stock.take(ctx, line["product_id"], Decimal(line["quantity"]), unit=line.get("unit"), reason=title, operation=op)
    if entry:
        entry.cooked_at = utcnow()
    await ctx.changed("mealplan", "recipes")
    return op


async def plan(ctx: Ctx, start: date, end: date) -> list[dict[str, Any]]:
    if (end - start).days > 62:
        raise Invalid("Bitte höchstens zwei Monate abfragen.")
    rows = await ctx.db.execute(select(MealPlanEntry, Recipe.image_id).outerjoin(Recipe, Recipe.id == MealPlanEntry.recipe_id)
                                .where(MealPlanEntry.day.between(start, end)).order_by(MealPlanEntry.day, MealPlanEntry.created_at))
    return [{"id": m.id, "day": m.day, "slot": m.slot, "recipe_id": m.recipe_id, "title": m.title, "servings": m.servings, "note": m.note,
             "cooked": m.cooked_at is not None, "image_id": image} for m, image in rows]


async def plan_save(ctx: Ctx, values: dict[str, Any], entry_id: uuid.UUID | None = None) -> MealPlanEntry:
    ctx.require_write()
    if entry_id:
        entry = await ctx.db.scalar(select(MealPlanEntry).where(MealPlanEntry.id == entry_id))
        if entry is None:
            raise NotFound("Dieser Eintrag im Wochenplan existiert nicht mehr.")
    else:
        entry = MealPlanEntry(household_id=ctx.hid, title="")
        ctx.db.add(entry)
    if values.get("slot") and values["slot"] not in ("breakfast", "lunch", "dinner", "snack"):
        raise Invalid("Unbekannte Mahlzeit.")
    for key in ("day", "slot", "recipe_id", "title", "servings", "note"):
        if values.get(key) is not None:
            setattr(entry, key, values[key])
    if entry.recipe_id:
        recipe = await get(ctx, entry.recipe_id)
        entry.title = values.get("title") or recipe.title
        if not entry_id and not values.get("servings"):
            entry.servings = recipe.servings
    if not entry.title:
        raise Invalid("Was soll es geben?", field="title")
    await ctx.db.flush()
    await ctx.changed("mealplan", "dashboard")
    return entry


async def plan_remove(ctx: Ctx, entry_id: uuid.UUID) -> None:
    ctx.require_write()
    entry = await ctx.db.scalar(select(MealPlanEntry).where(MealPlanEntry.id == entry_id))
    if entry:
        await ctx.db.delete(entry)
        await ctx.changed("mealplan", "dashboard")


async def plan_missing(ctx: Ctx, start: date, end: date) -> list[dict[str, Any]]:
    """Summiert den Bedarf des Zeitraums, bevor er mit dem Bestand verglichen wird."""
    entries = (await ctx.db.scalars(select(MealPlanEntry).where(MealPlanEntry.day.between(start, end), MealPlanEntry.recipe_id.is_not(None), MealPlanEntry.cooked_at.is_(None)))).all()
    combined: dict[tuple[Any, str], RecipeIngredient] = {}
    for entry in entries:
        assert entry.recipe_id
        recipe = await get(ctx, entry.recipe_id)
        factor = Decimal(entry.servings) / Decimal(recipe.servings)
        for ing in recipe.ingredients:
            key = (ing.product_id or catalog.fold(ing.name), ing.unit)
            amount = ing.quantity * factor if ing.quantity is not None else None
            if key in combined:
                known = combined[key]
                known.quantity = (known.quantity or 0) + amount if amount is not None else known.quantity
            else:
                combined[key] = RecipeIngredient(id=ing.id, name=ing.name, unit=ing.unit, note="", product_id=ing.product_id, quantity=amount)
    virtual = Recipe(title="Wochenplan", servings=1)
    virtual.ingredients = list(combined.values())
    return [x for x in await coverage(ctx, virtual, 1) if x["status"] in ("missing", "partial", "unknown")]
