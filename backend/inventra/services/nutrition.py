"""Nährwerte je Produkt, Personenprofile und die berechnete Bilanz von Rezepten und Wochenplan."""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import select

from .. import foods, nutrients
from ..context import Ctx
from ..errors import Invalid, NotFound
from ..models import MealPlanEntry, Product, Recipe
from ..nutrients import Totals
from ..units import convert, normalize_unit
from . import catalog

SPECIAL = "Für Säuglinge, Schwangerschaft und Stillzeit gelten eigene Werte. Diese Person zählt deshalb nicht in die Bilanz, bitte ärztlich beraten lassen."


# --- Produkte --------------------------------------------------------------------------------------


def food_of(product: Product) -> foods.Food | None:
    return foods.get((product.external_ref.get("food") or {}).get("code"))


def values_of(product: Product) -> dict[str, float]:
    """Eigene Angaben gehen vor; das verknüpfte Vergleichslebensmittel füllt nur Lücken."""
    food = food_of(product)
    return (food.values if food else {}) | nutrients.clean(product.nutrition)


def product_values(product: Product) -> dict[str, Any]:
    food, sources = food_of(product), catalog.nutrition_sources(product)
    own = nutrients.clean(product.nutrition)
    rows = []
    for n in nutrients.NUTRIENTS:
        if n.key in own:
            rows.append({"key": n.key, "label": n.label, "unit": n.unit, "group": n.group, "value": own[n.key], "source": sources.get(n.key, "manual")})
        elif food and n.key in food.values:
            rows.append({"key": n.key, "label": n.label, "unit": n.unit, "group": n.group, "value": food.values[n.key], "source": "bls"})
    return {"values": rows, "food": {"code": food.code, "name": food.name} if food else None}


async def link_food(ctx: Ctx, product_id: uuid.UUID, code: str | None) -> Product:
    ctx.require_write()
    product = await catalog.get(ctx, product_id)
    food = foods.get(code) if code else None
    if code and food is None:
        raise NotFound("Dieses Lebensmittel gibt es in der Nährstoffdatenbank nicht.")
    rest = {k: v for k, v in product.external_ref.items() if k != "food"}
    product.external_ref = rest | ({"food": {"code": food.code, "name": food.name}} if food else {})
    ctx.audit("product.food", "product", product.id, food=food.name if food else None)
    await ctx.changed("products", "recipes", "mealplan")
    return product


# --- Personen --------------------------------------------------------------------------------------


def persons(ctx: Ctx) -> list[dict[str, Any]]:
    return list((ctx.household.settings.get("nutrition") or {}).get("persons") or [])


async def save_persons(ctx: Ctx, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ctx.require_write()
    for row in rows:
        row["id"] = row.get("id") or uuid.uuid4().hex[:8]
        row["name"] = " ".join(row["name"].split())
        if not row["name"]:
            raise Invalid("Jede Person braucht einen Namen oder ein Kürzel.", field="name")
        age = nutrients.age_on(row["birth_year"], row["birth_month"], ctx.today)
        if not 0 <= age <= 120 or (row["birth_year"], row["birth_month"]) > (ctx.today.year, ctx.today.month):
            raise Invalid(f"Das Geburtsdatum von {row['name']} kann nicht stimmen.", field="birth_year")
    if len({r["id"] for r in rows}) != len(rows):
        raise Invalid("Eine Person ist doppelt enthalten.")
    household = ctx.household
    await ctx.db.refresh(household, with_for_update=True)
    household.settings = household.settings | {"nutrition": (household.settings.get("nutrition") or {}) | {"persons": rows}}
    ctx.audit("nutrition.persons", "household", ctx.hid, count=len(rows))  # ohne Inhalte
    await ctx.db.flush()
    await ctx.changed("nutrition")
    return rows


@dataclass
class Eater:
    id: str
    name: str
    age: int
    sex: str
    reference: dict[str, float] | None  # None: nicht berechenbar
    avoid: list[str]
    wishes: str

    @property
    def kcal(self) -> float:
        return self.reference["kcal"] if self.reference else 0.0


def eaters(ctx: Ctx, ids: Iterable[str] | None = None) -> list[Eater]:
    wanted = set(ids) if ids is not None else None
    out = []
    for p in persons(ctx):
        if wanted is not None and p["id"] not in wanted:
            continue
        age = nutrients.age_on(p["birth_year"], p["birth_month"], ctx.today)
        reference = None if p.get("special") else nutrients.daily(age, p["sex"], p["activity"])
        out.append(Eater(p["id"], p["name"], age, p["sex"], reference, list(p.get("avoid") or []), str(p.get("wishes") or "")))
    return out


def describe(eater: Eater) -> dict[str, Any]:
    index = nutrients.group(eater.age)
    return {"id": eater.id, "name": eater.name, "age": eater.age, "age_group": nutrients.AGE_LABELS[index] if index is not None else "unter 1 Jahr", "sex": eater.sex, "reference": eater.reference,
            "notice": None if eater.reference else SPECIAL}


# --- Rezepte ---------------------------------------------------------------------------------------


def link_key(name: str) -> str:
    return catalog.fold(name)[:120]


def grams(quantity: float | None, unit: str, product: Product | None, link: dict[str, Any] | None) -> float | None:
    """Gewicht einer Zutat. Milliliter zählen als Gramm, das ist für Küchenmengen genau genug."""
    if quantity is None:
        return None
    unit = normalize_unit(unit)
    amount = Decimal(str(quantity))
    for target in ("g", "ml"):
        if (direct := convert(amount, unit, target)) is not None:
            return float(direct)
    if link and link.get("unit") == unit and link.get("grams"):
        return quantity * float(link["grams"])
    if product and product.content_amount and product.content_unit and unit == product.unit:
        for target in ("g", "ml"):
            if (content := convert(product.content_amount, product.content_unit, target)) is not None:
                return quantity * float(content)
    if unit == "Prise":
        return quantity * 0.3
    return None


def add_line(totals: Totals, quantity: float | None, unit: str, product: Product | None, link: dict[str, Any] | None) -> str:
    """Ergebnis: ok, unknown (keine Nährwerte) oder unmeasured (kein Gewicht)."""
    weight = grams(quantity, unit, product, link)
    if weight is None:
        # „Salz nach Geschmack“ ist kein Messfehler, sondern schlicht nicht angegeben
        if quantity is not None:
            totals.unmeasured += 1
            totals.lines += 1
        return "unmeasured"
    values = values_of(product) if product else {}
    food = foods.get((link or {}).get("code"))
    if food:
        values = food.values | values
    totals.add(weight, values)
    return "ok" if values else "unknown"


async def recipe_totals(ctx: Ctx, rows: list[Recipe]) -> dict[uuid.UUID, tuple[Totals, list[dict[str, Any]]]]:
    ids = {i.product_id for r in rows for i in r.ingredients if i.product_id}
    products = {p.id: p for p in await ctx.db.scalars(select(Product).where(Product.id.in_(ids)))} if ids else {}
    out = {}
    for recipe in rows:
        totals, lines = Totals.empty(), []
        links = (recipe.nutrition or {}).get("links") or {}
        for ing in recipe.ingredients:
            link = links.get(link_key(ing.name))
            product = products.get(ing.product_id) if ing.product_id else None
            status = add_line(totals, float(ing.quantity) if ing.quantity is not None else None, ing.unit, product, link)
            food = foods.get((link or {}).get("code")) or (food_of(product) if product else None)
            lines.append({"id": ing.id, "name": ing.name, "status": status, "unit": ing.unit, "measurable": ing.quantity is not None, "grams": (link or {}).get("grams"), "food": {"code": food.code, "name": food.name} if food else None})
        out[recipe.id] = (totals, lines)
    return out


async def recipe_nutrition(ctx: Ctx, recipe: Recipe) -> dict[str, Any]:
    totals, lines = (await recipe_totals(ctx, [recipe]))[recipe.id]
    per = Totals.empty()
    per.plus(totals, 1 / recipe.servings)
    return {"per_serving": [{"key": n.key, "label": n.label, "unit": n.unit, "group": n.group, "value": nutrients.rounded(per.amounts[n.key]), "known": round(totals.share(n.key), 2)}
                            for n in nutrients.NUTRIENTS if n.key in per.amounts],
            "grams": round(per.grams), "lines": lines, "open": sum(x["status"] == "unknown" for x in lines) + totals.unmeasured}


async def save_links(ctx: Ctx, recipe: Recipe, links: dict[str, dict[str, Any]]) -> None:
    """links: Zutat → Vergleichslebensmittel und Gewicht je Einheit."""
    ctx.require_write()
    names = {link_key(i.name) for i in recipe.ingredients}
    checked: dict[str, Any] = {}
    for name, link in links.items():
        key = link_key(name)
        if key not in names:
            continue
        food = foods.get(link.get("code"))
        checked[key] = {"code": food.code if food else None, "grams": link.get("grams"), "unit": normalize_unit(link.get("unit"))}
    known = {k: v for k, v in ((recipe.nutrition or {}).get("links") or {}).items() if k in names}
    recipe.nutrition = {"links": known | checked}
    await ctx.changed("recipes", "mealplan")


def draft_totals(ingredients: list[dict[str, Any]], products: dict[str, Product]) -> Totals:
    """Wie recipe_totals, für noch nicht gespeicherte Vorschläge."""
    totals = Totals.empty()
    for ing in ingredients:
        add_line(totals, ing.get("quantity"), ing.get("unit") or "", products.get(str(ing.get("product_id") or "")), ing.get("link"))
    return totals


# --- Bilanz ----------------------------------------------------------------------------------------


def balances(people: list[Eater], totals: Totals, slots: Iterable[tuple[date, str]]) -> list[dict[str, Any]]:
    """Verteilt gemeinsame Mahlzeiten nach Energiebedarf auf die Personen."""
    counted = [p for p in people if p.reference]
    energy, expected = sum(p.kcal for p in counted), nutrients.expected_days(slots)
    result = []
    for p in people:
        rows = nutrients.balance(totals, p.reference, expected, p.kcal / energy) if p.reference and energy else []
        result.append(describe(p) | {"rows": rows})
    return result


async def plan_balance(ctx: Ctx, start: date, end: date) -> dict[str, Any]:
    entries = (await ctx.db.scalars(select(MealPlanEntry).where(MealPlanEntry.day.between(start, end)))).all()
    ids = {e.recipe_id for e in entries if e.recipe_id}
    rows = list((await ctx.db.scalars(select(Recipe).where(Recipe.id.in_(ids)))).all()) if ids else []
    by_recipe, servings = await recipe_totals(ctx, rows), {r.id: r.servings for r in rows}
    total, slots, skipped = Totals.empty(), set(), []
    for e in entries:
        if e.recipe_id is None or not by_recipe[e.recipe_id][0].grams:
            skipped.append(e.title)
            continue
        total.plus(by_recipe[e.recipe_id][0], e.servings / servings[e.recipe_id])
        slots.add((e.day, e.slot))
    return {"persons": balances(eaters(ctx), total, slots), "meals": len(entries) - len(skipped), "skipped": skipped, "days": round(nutrients.expected_days(slots), 2),
            "unmeasured": total.unmeasured, "sources": sources()}


def sources() -> list[dict[str, Any]]:
    bls = foods.source()
    return [{"label": bls["label"] + ", " + bls["publisher"], "url": bls["url"], "license": bls["license"], "citation": bls["citation"]}, {k: nutrients.REFERENCE_SOURCE[k] for k in ("label", "url")}]


