"""Inventarnummern: konfigurierbare, lückenarme Nummernkreise mit Zeilensperre."""

from sqlalchemy import select

from ..context import Ctx
from ..errors import Conflict, Invalid
from ..models import InventoryItem, NumberRange, StockUnit

DEFAULT_RANGES = [
    ("food", "Lebensmittel", "LM-"),
    ("household", "Haushalt", "HH-"),
    ("it", "Elektronik", "IT-"),
    ("tools", "Werkzeug", "WZ-"),
]


async def is_taken(ctx: Ctx, number: str) -> bool:
    return bool(
        await ctx.db.scalar(select(StockUnit.id).where(StockUnit.number == number))
        or await ctx.db.scalar(select(InventoryItem.id).where(InventoryItem.number == number))
    )


async def allocate(ctx: Ctx, key: str, count: int = 1) -> list[str]:
    row = await ctx.db.scalar(select(NumberRange).where(NumberRange.key == key).with_for_update())
    if row is None:
        raise Invalid(f"Der Nummernkreis „{key}“ ist nicht eingerichtet.")
    result: list[str] = []
    while len(result) < count:
        number = f"{row.prefix}{row.next_value:0{row.digits}d}"
        row.next_value += 1
        if not await is_taken(ctx, number):  # manuell vergebene Nummern überspringen
            result.append(number)
    return result


async def claim(ctx: Ctx, number: str) -> str:
    number = number.strip().upper()
    if not number or len(number) > 60:
        raise Invalid("Die Inventarnummer ist leer oder zu lang.")
    if await is_taken(ctx, number):
        raise Conflict(f"Die Inventarnummer {number} ist bereits vergeben.")
    return number
