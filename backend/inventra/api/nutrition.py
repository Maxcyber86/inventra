"""Nährwerte, Personenprofile, Nährstoffbilanz und Wochenplan mit Ernährungsberatung."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, Query, UploadFile
from pydantic import BaseModel, Field, field_validator

from .. import foods, nutrients
from ..ai import nutritionist, vision
from ..errors import Forbidden, Invalid
from ..services import nutrition, recipes
from .ai import _photo
from .deps import C, TxRoute, throttle

router = APIRouter(route_class=TxRoute, tags=["Ernährung"])
Slot = Literal["breakfast", "lunch", "dinner", "snack"]
Text60 = Annotated[str, Field(max_length=60)]


def _members_only(ctx: C) -> None:
    """Personenprofile sind nichts für reine Lesezugänge."""
    if not ctx.can_write:
        raise Forbidden("Personenprofile sehen nur Mitglieder dieses Haushalts.")


@router.get("/nutrition/reference", summary="Nährstoffe, Einheiten und Quellen")
async def reference(ctx: C) -> dict[str, Any]:
    return {"nutrients": [{"key": n.key, "label": n.label, "unit": n.unit, "group": n.group, "note": n.note} for n in nutrients.NUTRIENTS], "sources": nutrition.sources()}


@router.get("/nutrition/foods", summary="Lebensmittel im Bundeslebensmittelschlüssel suchen")
async def food_search(ctx: C, q: str = Query(min_length=2, max_length=120), limit: Annotated[int, Query(ge=1, le=30)] = 12) -> list[dict[str, Any]]:
    throttle(f"foods:{ctx.uid or ctx.hid}", 300, 60)
    return [{"code": f.code, "name": f.name, "kcal": f.values.get("kcal")} for f in foods.search(q, limit)]


class FoodLink(BaseModel):
    code: str | None = Field(None, max_length=12, description="Code aus /nutrition/foods; leer entfernt die Verknüpfung")


@router.put("/products/{product_id}/food", summary="Vergleichslebensmittel eines Produkts festlegen")
async def link_product_food(ctx: C, product_id: uuid.UUID, data: FoodLink) -> dict[str, Any]:
    return nutrition.product_values(await nutrition.link_food(ctx, product_id, data.code))


@router.post("/ai/nutrition", tags=["KI"], summary="Nährwerttabelle von einem Foto lesen")
async def read_label(ctx: C, file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    ctx.require_write()
    asset, data = await _photo(ctx, file)
    return {"image_id": asset.id} | await vision.read_nutrition(ctx, data, asset.mime)


class Person(BaseModel):
    id: str | None = Field(None, pattern="^[0-9a-f]{8}$")
    name: str = Field(min_length=1, max_length=40, description="Name oder Kürzel; bleibt auf dem eigenen Server")
    birth_year: int = Field(ge=1900, le=2200)
    birth_month: int = Field(ge=1, le=12)
    sex: Literal["m", "w"] = Field(description="Bestimmt nur, welcher Referenzwert gilt")
    activity: Literal["low", "medium", "high"] = "medium"
    special: bool = Field(False, description="Schwanger oder stillend")
    avoid: list[Text60] = Field(default_factory=list, max_length=30, description="Allergien und Unverträglichkeiten")
    wishes: str = Field("", max_length=300)

    @field_validator("avoid")
    @classmethod
    def tidy(cls, value: list[str]) -> list[str]:
        return [x for x in dict.fromkeys(" ".join(v.split()) for v in value) if x]


class PersonsIn(BaseModel):
    persons: list[Person] = Field(max_length=12)


async def _persons(ctx: C) -> dict[str, Any]:
    facts = {e.id: nutrition.describe(e) for e in nutrition.eaters(ctx)}
    return {"persons": [p | {"facts": facts[p["id"]]} for p in nutrition.persons(ctx)], "sources": nutrition.sources()}


@router.get("/nutrition/persons", summary="Personen im Haushalt mit Referenzwerten")
async def get_persons(ctx: C) -> dict[str, Any]:
    _members_only(ctx)
    return await _persons(ctx)


@router.put("/nutrition/persons", summary="Personen im Haushalt speichern")
async def put_persons(ctx: C, data: PersonsIn) -> dict[str, Any]:
    await nutrition.save_persons(ctx, [p.model_dump() for p in data.persons])
    return await _persons(ctx)


@router.get("/nutrition/balance", summary="Nährstoffbilanz des Essensplans")
async def balance(ctx: C, start: date, days: Annotated[int, Query(ge=1, le=31)] = 7) -> dict[str, Any]:
    _members_only(ctx)
    return await nutrition.plan_balance(ctx, start, start + timedelta(days=days - 1))


@router.get("/recipes/{recipe_id}/nutrition", summary="Nährwerte eines Rezepts je Portion")
async def recipe_nutrition(ctx: C, recipe_id: uuid.UUID) -> dict[str, Any]:
    return await nutrition.recipe_nutrition(ctx, await recipes.get(ctx, recipe_id))


class Link(BaseModel):
    code: str | None = Field(None, max_length=12)
    grams: float | None = Field(None, gt=0, le=5000, description="Gramm je Einheit")
    unit: str = Field("", max_length=12)


class LinksIn(BaseModel):
    links: dict[Annotated[str, Field(max_length=200)], Link] = Field(max_length=80)


@router.put("/recipes/{recipe_id}/nutrition", summary="Zutaten eines Rezepts Lebensmitteln zuordnen")
async def put_recipe_links(ctx: C, recipe_id: uuid.UUID, data: LinksIn) -> dict[str, Any]:
    recipe = await recipes.get(ctx, recipe_id)
    await nutrition.save_links(ctx, recipe, {k: v.model_dump() for k, v in data.links.items()})
    return await nutrition.recipe_nutrition(ctx, recipe)


@router.post("/recipes/{recipe_id}/nutrition/match", tags=["KI"], summary="Offene Zutaten eines Rezepts automatisch zuordnen")
async def match_recipe(ctx: C, recipe_id: uuid.UUID) -> dict[str, Any]:
    ctx.require_write()
    throttle(f"ai:{ctx.hid}", 40, 600)
    recipe = await recipes.get(ctx, recipe_id)
    await nutritionist.link_recipe(ctx, recipe)
    return await nutrition.recipe_nutrition(ctx, recipe)


# --- Wochenplan ------------------------------------------------------------------------------------


class PlanIngredient(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    quantity: float | None = Field(None, gt=0, le=100_000)
    unit: str = Field("", max_length=12)
    product_id: uuid.UUID | None = None
    link: Link | None = None


class PreviousMeal(BaseModel):
    day: date
    slot: Slot
    title: str = Field(max_length=200)
    servings: int = Field(ge=1, le=100)
    recipe_id: uuid.UUID | None = None
    ingredients: list[PlanIngredient] = Field(default_factory=list, max_length=60)


class DayIn(BaseModel):
    day: date
    start: date
    end: date
    slots: list[Slot] = Field(min_length=1, max_length=4)
    person_ids: list[Annotated[str, Field(max_length=8)]] | None = Field(None, max_length=12, description="Leer lassen für alle Personen")
    servings: int = Field(2, ge=1, le=20, description="Gilt nur, wenn keine Personen angelegt sind")
    wish: str = Field("", max_length=500)
    previous: list[PreviousMeal] = Field(default_factory=list, max_length=60)
    variant: int = Field(0, ge=0, le=20)


@router.post("/ai/nutrition-plan", tags=["KI"], summary="Einen Tag mit Ernährungsberatung planen")
async def plan_day(ctx: C, data: DayIn) -> dict[str, Any]:
    ctx.require_write()
    throttle(f"ai:{ctx.hid}", 40, 600)
    return await nutritionist.plan_day(ctx, **data.model_dump(exclude={"previous"}), previous=[m.model_dump() for m in data.previous])


class NewDish(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=1000)
    servings: int = Field(ge=1, le=100)
    prep_minutes: int | None = Field(None, ge=0, le=6000)
    cook_minutes: int | None = Field(None, ge=0, le=6000)
    category: str = Field("", max_length=80)
    steps: list[Annotated[str, Field(max_length=2000)]] = Field(max_length=40)
    ingredients: list[PlanIngredient] = Field(min_length=1, max_length=60)


class AcceptMeal(BaseModel):
    day: date
    slot: Slot
    title: str = Field(min_length=1, max_length=200)
    servings: int = Field(ge=1, le=100)
    recipe_id: uuid.UUID | None = None
    new_recipe: NewDish | None = None


class AcceptIn(BaseModel):
    meals: list[AcceptMeal] = Field(min_length=1, max_length=60)


@router.post("/nutrition/plan", status_code=201, summary="Vorgeschlagene Mahlzeiten mit neuen Rezepten übernehmen")
async def accept(ctx: C, data: AcceptIn) -> dict[str, Any]:
    """Alles oder nichts: Rezepte, Zuordnungen und Planeinträge entstehen in einer Transaktion."""
    ctx.require_write()
    ids = []
    for meal in data.meals:
        recipe_id = meal.recipe_id
        if recipe_id is None:
            if meal.new_recipe is None:
                raise Invalid("Jede Mahlzeit braucht ein Rezept.")
            dish = meal.new_recipe
            values = dish.model_dump(exclude={"ingredients"}) | {"source": "ai", "ingredients": [
                {"name": i.name, "quantity": Decimal(str(i.quantity)) if i.quantity else None, "unit": i.unit, "product_id": i.product_id} for i in dish.ingredients]}
            recipe = await recipes.save(ctx, values)
            await nutrition.save_links(ctx, recipe, {i.name: i.link.model_dump() for i in dish.ingredients if i.link})
            recipe_id = recipe.id
        ids.append((await recipes.plan_save(ctx, {"day": meal.day, "slot": meal.slot, "recipe_id": recipe_id, "title": meal.title, "servings": meal.servings})).id)
    return {"entry_ids": ids}
