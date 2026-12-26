"""Rezeptimport aus strukturierten Daten (schema.org/Recipe), lokal ausgewertet und ohne KI."""

import re
from fractions import Fraction
from typing import Any

from recipe_scrapers import scrape_html

from .. import netguard
from ..context import Ctx
from ..errors import AppError, Invalid
from ..units import ALIASES, UNITS, normalize_unit
from . import files

VULGAR = {"½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8"}
_UNITS = "|".join(sorted((re.escape(u) for u in {*UNITS, *ALIASES} - {"x"}), key=len, reverse=True))
_LINE = re.compile(rf"^(?:ca\.?\s*)?(\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?(?:\s+\d/\d)?)(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:({_UNITS})\.?(?=\s|$))?\s*(.*)$", re.IGNORECASE)


def parse_ingredient(line: str) -> dict[str, Any]:
    """„1 ½ EL Olivenöl (nativ)“ -> Menge 1.5, Einheit EL, Name Olivenöl, Notiz nativ. Bei Spannen zählt der kleinere Wert."""
    text = " ".join(line.replace("\xa0", " ").split())
    for char, plain in VULGAR.items():
        text = re.sub(rf"(\d)?\s*{char}", rf"\g<1> {plain}", text)
    text = text.strip()
    quantity, unit, name = None, "", text
    if m := _LINE.match(text):
        try:
            quantity = round(float(sum(Fraction(p.replace(",", ".")) for p in re.sub(r"\s*/\s*", "/", m[1]).split())), 3)
            unit, name = normalize_unit(m[2]) if m[2] else "", m[3]
        except (ValueError, ZeroDivisionError):
            quantity, name = None, text
    note = ""
    if extra := re.search(r"\(([^)]*)\)", name):
        note, name = extra[1], (name[: extra.start()] + name[extra.end():])
    if "," in name:
        name, tail = name.split(",", 1)
        note = ", ".join(filter(None, [note.strip(), tail.strip()]))
    name = " ".join(name.split()).strip(" -–")
    return {"name": name[:200] or text[:200], "quantity": quantity or None, "unit": unit, "note": note[:200]}


def _minutes(value: Any) -> int | None:
    if isinstance(value, int | float):
        return int(value) or None
    m = re.match(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?", str(value or ""))
    return (int(m[1] or 0) * 1440 + int(m[2] or 0) * 60 + int(m[3] or 0)) or None if m else None


def _servings(value: Any) -> int:
    m = re.search(r"\d+", str(value[0] if isinstance(value, list) and value else value or ""))
    return min(max(int(m[0]), 1), 100) if m else 2


def _steps(value: Any) -> list[str]:
    if isinstance(value, str):
        return [s.strip() for s in re.split(r"\n+", value) if s.strip()]
    out = []
    for part in value or []:
        if isinstance(part, dict):
            out += _steps(part["itemListElement"]) if part.get("itemListElement") else _steps(part.get("text") or part.get("name") or "")
        else:
            out += _steps(str(part))
    return out


def from_schema(r: dict[str, Any]) -> dict[str, Any]:
    return {"title": str(r.get("name") or "")[:200], "description": str(r.get("description") or "")[:2000], "servings": _servings(r.get("recipeYield")), "prep_minutes": _minutes(r.get("prepTime")),
            "cook_minutes": _minutes(r.get("cookTime")), "category": str((r.get("recipeCategory") or [""])[0] if isinstance(r.get("recipeCategory"), list) else r.get("recipeCategory") or "")[:80],
            "steps": _steps(r.get("recipeInstructions")), "source_url": str(r.get("url") or r.get("orgURL") or "")[:1000] or None, "ingredients": [parse_ingredient(str(x)) for x in r.get("recipeIngredient") or []]}


async def fetch(ctx: Ctx, url: str) -> dict[str, Any]:
    """Liest ein Rezept von einer Webseite und liefert einen Entwurf zur Bestätigung."""
    ctx.require_write()
    status, mime, data, final = await netguard.request("GET", url.strip())
    if status != 200 or "html" not in mime:
        raise Invalid("Unter dieser Adresse ist keine lesbare Rezeptseite.")
    try:
        scraper = scrape_html(data.decode("utf-8", "replace"), org_url=final, supported_only=False)
        raw = scraper.to_json()
    except Exception as exc:
        raise Invalid("Auf dieser Seite sind keine Rezeptdaten hinterlegt. Du kannst den Text kopieren und von Hand anlegen.", code="no_recipe") from exc
    if not raw.get("title") or not raw.get("ingredients"):
        raise Invalid("Auf dieser Seite sind keine Rezeptdaten hinterlegt. Du kannst den Text kopieren und von Hand anlegen.", code="no_recipe")
    draft = {"title": raw["title"][:200], "description": str(raw.get("description") or "")[:2000], "servings": _servings(raw.get("yields")), "prep_minutes": raw.get("prep_time") or None,
             "cook_minutes": raw.get("cook_time") or None, "category": str(raw.get("category") or "").split(",")[0][:80], "steps": raw.get("instructions_list") or _steps(raw.get("instructions")),
             "source_url": final[:1000], "source": "import", "image_id": None, "ingredients": [parse_ingredient(x) for x in raw["ingredients"]]}
    if draft["prep_minutes"] is None and draft["cook_minutes"] is None:
        draft["cook_minutes"] = raw.get("total_time") or None
    if image := raw.get("image"):
        try:
            code, kind, content, _ = await netguard.request("GET", image, max_bytes=8_000_000)
            if code == 200 and kind.startswith("image/"):
                draft["image_id"] = (await files.store(ctx, content, "recipe", source="import", source_url=image[:1000], keep_days=2)).id
        except AppError:
            pass  # Rezept bleibt auch ohne Bild nutzbar
    return draft
