"""Einheiten und verlustfreie Umrechnung innerhalb einer Dimension."""

from decimal import ROUND_HALF_UP, Decimal

from .errors import Invalid

# Einheit -> (Dimension, Faktor zur Basiseinheit)
UNITS: dict[str, tuple[str, Decimal]] = {
    "Stk": ("count", Decimal(1)),
    "mg": ("mass", Decimal("0.001")),
    "g": ("mass", Decimal(1)),
    "kg": ("mass", Decimal(1000)),
    "ml": ("volume", Decimal(1)),
    "cl": ("volume", Decimal(10)),
    "l": ("volume", Decimal(1000)),
    "TL": ("volume", Decimal(5)),
    "EL": ("volume", Decimal(15)),
    "Tasse": ("volume", Decimal(250)),
    "m": ("length", Decimal(1)),
    "Rolle": ("count", Decimal(1)),
    "Packung": ("count", Decimal(1)),
    "Dose": ("count", Decimal(1)),
    "Flasche": ("count", Decimal(1)),
    "Glas": ("count", Decimal(1)),
    "Bund": ("count", Decimal(1)),
    "Zehe": ("clove", Decimal(1)),
    "Prise": ("pinch", Decimal(1)),
}
ALIASES = {
    "stück": "Stk", "stueck": "Stk", "st": "Stk", "stk": "Stk", "stk.": "Stk", "piece": "Stk", "pieces": "Stk", "x": "Stk",
    "gramm": "g", "gr": "g", "gram": "g", "grams": "g", "kilogramm": "kg", "kilo": "kg",
    "liter": "l", "litre": "l", "milliliter": "ml", "ltr": "l", "esslöffel": "EL", "el": "EL", "tbsp": "EL",
    "teelöffel": "TL", "tl": "TL", "tsp": "TL", "tassen": "Tasse", "tasse": "Tasse", "cup": "Tasse", "cups": "Tasse",
    "packungen": "Packung", "packung": "Packung", "pck": "Packung", "pck.": "Packung", "pkg": "Packung", "pkg.": "Packung",
    "päckchen": "Packung", "dose": "Dose", "dosen": "Dose", "flasche": "Flasche", "flaschen": "Flasche", "glas": "Glas",
    "gläser": "Glas", "bund": "Bund", "rolle": "Rolle", "rollen": "Rolle", "zehe": "Zehe", "zehen": "Zehe",
    "prise": "Prise", "prisen": "Prise", "meter": "m",
}
Q4 = Decimal("0.0001")


def q(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(Q4, rounding=ROUND_HALF_UP)


def normalize_unit(unit: str | None) -> str:
    if not unit:
        return ""
    unit = unit.strip()
    if unit in UNITS:
        return unit
    return ALIASES.get(unit.lower().rstrip("."), ALIASES.get(unit.lower(), unit[:12]))


def convert(amount: Decimal, from_unit: str, to_unit: str) -> Decimal | None:
    a, b = UNITS.get(from_unit), UNITS.get(to_unit)
    if from_unit == to_unit:
        return amount
    if not a or not b or a[0] != b[0]:
        return None
    return amount * a[1] / b[1]


def to_stock_quantity(
    amount: Decimal, unit: str, stock_unit: str, content_amount: Decimal | None, content_unit: str | None
) -> Decimal | None:
    """Rechnet eine beliebige Mengenangabe in die Bestandseinheit um, z. B. 200 g bei 500-g-Packungen -> 0,4 Stk."""
    unit = normalize_unit(unit) or stock_unit
    direct = convert(amount, unit, stock_unit)
    if direct is not None:
        return q(direct)
    if content_amount and content_unit:
        inner = convert(amount, unit, content_unit)
        if inner is not None:
            return q(inner / content_amount)
    return None


def require_stock_quantity(amount: Decimal, unit: str | None, product: object) -> Decimal:
    stock_unit: str = product.unit  # type: ignore[attr-defined]
    result = to_stock_quantity(
        amount, unit or stock_unit, stock_unit,
        product.content_amount, product.content_unit,  # type: ignore[attr-defined]
    )
    if result is None:
        raise Invalid(f"„{unit}“ lässt sich nicht in „{stock_unit}“ umrechnen. Hinterlege beim Produkt den Packungsinhalt.")
    if result <= 0:
        raise Invalid("Die Menge muss größer als null sein.")
    return result
