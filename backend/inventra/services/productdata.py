"""Externe Produktdaten hinter einer Anbieter-Schnittstelle, mit Zwischenspeicher und Ratenbegrenzung."""

import re
from datetime import timedelta
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx
from sqlalchemy import select

from .. import __version__, barcodes, nutrients
from ..config import get_settings
from ..context import Ctx
from ..db import session_scope, utcnow
from ..errors import AppError, RateLimited
from ..models import Category, Product, ProductDataCache
from ..security import rate_limit
from ..units import normalize_unit
from . import catalog, files

ALLERGENS = {
    "gluten": "Gluten", "milk": "Milch", "eggs": "Eier", "nuts": "Schalenfrüchte", "peanuts": "Erdnüsse", "soybeans": "Soja", "celery": "Sellerie",
    "mustard": "Senf", "sesame-seeds": "Sesam", "fish": "Fisch", "crustaceans": "Krebstiere", "molluscs": "Weichtiere", "lupin": "Lupinen",
    "sulphur-dioxide-and-sulphites": "Schwefeldioxid und Sulfite",
}
MAPPING = 2  # Stand der Zuordnung; ältere Zwischenspeicher werden neu geladen
# Schlagworte aus den Kategorien -> Standardkategorie. Reihenfolge entscheidet.
CATEGORY_RULES = [
    (("waters", "beverages", "juices", "sodas", "beers", "wines"), "Getränke"),
    (("cheeses",), "Käse"), (("milks", "yogurts", "eggs", "dairies", "butters", "creams"), "Milch & Eier"),
    (("fishes", "seafood"), "Fisch"), (("meats", "sausages", "hams"), "Fleisch & Wurst"), (("breads", "pastries", "viennoiseries"), "Brot & Backwaren"),
    (("breakfasts", "breakfast-cereals", "jams", "honeys", "spreads", "coffees", "teas"), "Frühstück & Aufstriche"),
    (("sauces", "condiments", "spices", "vegetable-oils", "vinegars"), "Gewürze, Öle & Saucen"), (("pastas", "rices", "cereals-and-their-products", "legumes", "flours"), "Nudeln, Reis & Getreide"),
    (("canned-foods", "soups"), "Konserven & Gläser"), (("meals", "pizzas"), "Fertiggerichte"),
    (("snacks", "chocolates", "biscuits", "candies", "confectioneries"), "Süßes & Snacks"), (("sugars", "baking"), "Backen & Süßen"),
    (("fruits", "vegetables"), "Obst & Gemüse"), (("pet-food",), "Tierbedarf"),
]
_client: httpx.AsyncClient | None = None


class ProviderUnavailable(AppError):
    status = 503
    code = "provider_unavailable"


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        contact = get_settings().product_api_contact
        agent = f"Inventra/{__version__}" + (f" ({contact})" if contact else "")
        _client = httpx.AsyncClient(timeout=httpx.Timeout(8, connect=4), headers={"User-Agent": agent}, follow_redirects=False)
    return _client


class Provider(Protocol):
    name: str
    label: str

    async def fetch(self, code: str) -> dict[str, Any] | None: ...


def parse_package(text: str | None) -> tuple[Decimal, str, int] | None:
    """'6 x 1,5 l' -> (1.5, 'l', 6); '500 g' -> (500, 'g', 1)."""
    if not text:
        return None
    m = re.search(r"(?:(\d{1,3})\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|mg|ml|cl|l|gr|gramm|liter|stück|stk|st)\b", text.lower())
    if not m:
        return None
    try:
        amount = Decimal(m[2].replace(",", "."))
    except InvalidOperation:
        return None
    return (amount, normalize_unit(m[3]), int(m[1] or 1)) if amount > 0 else None


def categorize(tags: list[str]) -> str | None:
    """Vom speziellsten zum allgemeinsten Schlagwort; Tiefkühlware geht vor."""
    if any(t.startswith("frozen-") for t in tags):
        return "Tiefkühl"
    for tag in reversed(tags):
        if tag.startswith("plant-based-foods"):
            continue
        for keys, label in CATEGORY_RULES:
            if any(tag == k or tag.endswith("-" + k) for k in keys):
                return label
    return None


class OpenFacts:
    FIELDS = "code,product_name,product_name_de,generic_name_de,brands,quantity,categories_tags,ingredients_text_de,ingredients_text,allergens_tags,nutrition,nutriscore_grade,image_front_url,manufacturing_places,last_modified_t"

    def __init__(self, name: str, label: str, base_url: str, kind: str) -> None:
        self.name, self.label, self.base_url, self.kind = name, label, base_url.rstrip("/"), kind

    async def fetch(self, code: str) -> dict[str, Any] | None:
        await rate_limit(f"provider:{self.name}", 14, 60)  # Vorgabe von Open Food Facts: 15 Produktabfragen je Minute
        try:
            response = await client().get(f"{self.base_url}/api/v3.6/product/{code}.json", params={"fields": self.FIELDS, "lc": "de"})
        except httpx.HTTPError as exc:
            raise ProviderUnavailable(f"{self.label} ist gerade nicht erreichbar.") from exc
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise ProviderUnavailable(f"{self.label} antwortet nicht wie erwartet (HTTP {response.status_code}).")
        try:
            raw = response.json().get("product") or {}
        except ValueError as exc:
            raise ProviderUnavailable(f"{self.label} liefert keine lesbaren Daten.") from exc
        name = raw.get("product_name_de") or raw.get("product_name") or raw.get("generic_name_de")
        return self._map(raw, " ".join(str(name).split())) if name else None

    def _map(self, raw: dict[str, Any], name: str) -> dict[str, Any]:
        tags = [t.split(":", 1)[-1] for t in raw.get("categories_tags") or []]
        grade = str(raw.get("nutriscore_grade") or "").lower()
        listed = ((raw.get("nutrition") or {}).get("aggregated_set") or {}).get("nutrients") or {}
        # Nur Angaben von Packung oder Hersteller; Schätzungen der Datenbank bleiben außen vor
        nutrition: dict[str, float] = {}
        for nutrient in nutrients.NUTRIENTS:
            for key in nutrient.off:
                entry = listed.get(key)
                if entry and entry.get("source") != "estimate" and isinstance(entry.get("value"), int | float):
                    value = nutrients.convert(float(entry["value"]), str(entry.get("unit") or ("kcal" if nutrient.key == "kcal" else "g")), nutrient.key)
                    if value is not None:
                        nutrition[nutrient.key] = value
                        break
        if "kcal" not in nutrition and (joule := listed.get("energy-kj")) and joule.get("source") != "estimate" and isinstance(joule.get("value"), int | float):
            nutrition["kcal"] = round(joule["value"] / 4.184, 1)
        nutrition = nutrients.clean(nutrition)
        package = parse_package(raw.get("quantity"))
        image = str(raw.get("image_front_url") or "")
        data: dict[str, Any] = {
            "name": name[:200], "brand": str(raw.get("brands") or "").split(",")[0].strip()[:120] or None, "kind": self.kind,
            "category": categorize(tags), "ingredients": str(raw.get("ingredients_text_de") or raw.get("ingredients_text") or "").replace("_", "")[:8000],
            "allergens": sorted({ALLERGENS.get(t.split(":", 1)[-1], t.split(":", 1)[-1]) for t in raw.get("allergens_tags") or []}),
            "nutrition": nutrition,
            "nutriscore": grade if grade in "abcde" and len(grade) == 1 else None, "quantity_text": raw.get("quantity"),
            "image_url": image if re.match(r"https://images\.open\w+facts\.org/", image) else None,
            "mapping": MAPPING, "source": self.name, "source_label": self.label, "source_url": f"{self.base_url}/product/{raw.get('code', '')}", "license": "ODbL 1.0, Bilder CC BY-SA 3.0",
        }
        if package:
            data["content_amount"], data["content_unit"], data["pack_count"] = str(package[0]), package[1], package[2]
        return data


def providers() -> list[Provider]:
    s = get_settings()
    return [OpenFacts("openfoodfacts", "Open Food Facts", s.off_base_url, "food"), OpenFacts("openproductsfacts", "Open Products Facts", s.opf_base_url, "household")]


async def lookup(code: str, *, refresh: bool = False) -> dict[str, Any]:
    """Fragt alle Anbieter der Reihe nach. Ergebnis und Ausfälle werden getrennt gemeldet."""
    code = barcodes.normalize(code)
    result: dict[str, Any] = {"found": False, "code": code, "data": None, "unavailable": []}
    if not barcodes.check_digit_ok(code):
        return result
    for provider in providers():
        async with session_scope(unscoped=True) as db:
            cached = await db.get(ProductDataCache, (provider.name, code))
            ttl = timedelta(days=30) if cached and cached.found else timedelta(days=2)
            fresh = cached and not refresh and cached.fetched_at > utcnow() - ttl and (not cached.found or cached.data.get("mapping") == MAPPING)
            data, found = (cached.data, cached.found) if cached and fresh else (None, False)
        if not fresh:
            try:
                data = await provider.fetch(code)
            except (ProviderUnavailable, RateLimited) as exc:
                if cached and cached.found:
                    data, found = cached.data, True  # veralteter Stand ist besser als keiner
                else:
                    result["unavailable"].append({"provider": provider.label, "reason": exc.message})
                    continue
            else:
                found = data is not None
                async with session_scope(unscoped=True) as db:
                    await db.merge(ProductDataCache(provider=provider.name, code=code, found=found, data=data or {}, fetched_at=utcnow()))
        if found and data:
            return result | {"found": True, "data": data}
    return result


async def fetch_image(ctx: Ctx, url: str, label: str) -> Any:
    """Lädt nur Bilder von den Bildservern der Open-Facts-Projekte."""
    if not re.match(r"https://images\.open\w+facts\.org/[\w./-]+$", url):
        return None
    try:
        async with client().stream("GET", url) as response:
            if response.status_code != 200:
                return None
            data = bytearray()
            async for chunk in response.aiter_bytes():
                data += chunk
                if len(data) > 6_000_000:
                    return None
        return await files.store(ctx, bytes(data), "product", source="openfacts", source_url=url, attribution=f"{label}, CC BY-SA 3.0")
    except (httpx.HTTPError, AppError):
        return None


async def values_from(ctx: Ctx, data: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    values: dict[str, Any] = {k: data[k] for k in ("name", "brand", "kind", "ingredients", "allergens", "nutrition", "nutriscore") if data.get(k)}
    if data.get("content_amount"):
        values["content_amount"], values["content_unit"] = Decimal(str(data["content_amount"])), data["content_unit"]
    if data.get("category"):
        values["category_id"] = await ctx.db.scalar(select(Category.id).where(Category.name == data["category"]).limit(1))
    sources = {("brand_id" if k == "brand" else k): data["source"] for k in values}
    return {k: v for k, v in values.items() if v is not None}, sources


async def create_from(ctx: Ctx, code: str, data: dict[str, Any], overrides: dict[str, Any] | None = None) -> Product:
    values, sources = await values_from(ctx, data)
    overrides = {k: v for k, v in (overrides or {}).items() if v is not None}
    from_label = set(overrides.pop("nutrition_from_label", None) or [])
    if "nutrition" in overrides:
        known = values.get("nutrition") or {}
        sources["nutrition_values"] = {k: "label" if k in from_label else data["source"] if known.get(k) == v else "manual" for k, v in overrides["nutrition"].items()}  # type: ignore[assignment]
    for key in overrides:
        sources["brand_id" if key == "brand" else key] = "manual"
    if data.get("image_url") and "image_id" not in overrides:
        image = await fetch_image(ctx, data["image_url"], data["source_label"])
        if image:
            values["image_id"], sources["image_id"] = image.id, data["source"]
    ref = {"provider": data["source"], "code": code, "url": data.get("source_url"), "license": data.get("license"), "synced_at": utcnow().isoformat()}
    return await catalog.create(ctx, values | overrides, codes=[code], sources=sources, external_ref=ref)


async def refresh_product(ctx: Ctx, product: Product, code: str) -> list[str]:
    """Aktualisiert ausschließlich Felder, die nicht von Hand gepflegt wurden."""
    ctx.require_write()
    found = await lookup(code, refresh=True)
    if not found["found"]:
        return []
    data = found["data"]
    values, sources = await values_from(ctx, data)
    if values.pop("brand", None) and product.field_sources.get("brand_id") != "manual":
        from ..models import Brand

        values["brand_id"] = (await catalog.named(ctx, Brand, data["brand"])).id
    if data.get("image_url") and not product.image_id:
        image = await fetch_image(ctx, data["image_url"], data["source_label"])
        if image:
            values["image_id"], sources["image_id"] = image.id, data["source"]
    changed = []
    if "nutrition" in values and product.field_sources.get("nutrition"):
        # Je Nährstoff: selbst eingegebene und vom Etikett gelesene Werte bleiben, neue kommen dazu
        origin = dict(product.field_sources.get("nutrition_values") or {})
        own = product.field_sources["nutrition"] == "manual" and not origin
        kept = {k: v for k, v in product.nutrition.items() if own or origin.get(k) in ("manual", "label")}
        merged = values.pop("nutrition") | kept
        if merged != product.nutrition:
            product.nutrition = merged
            product.field_sources = product.field_sources | {"nutrition_values": {k: origin.get(k, "manual") if k in kept else data["source"] for k in merged}}
            changed.append("nutrition")
    for key, value in values.items():
        if key == "kind" or product.field_sources.get(key) == "manual" or getattr(product, key) == value:
            continue
        setattr(product, key, value)
        changed.append(key)
    product.field_sources = product.field_sources | {k: sources.get(k, data["source"]) for k in changed}
    product.external_ref = product.external_ref | {"provider": data["source"], "code": code, "url": data["source_url"], "license": data["license"], "synced_at": utcnow().isoformat()}
    await catalog._refresh_search(ctx, product)
    await ctx.changed("products")
    return changed
