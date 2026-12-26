"""Import und Export. Importe laufen zweistufig: prüfen (Vorschau mit Fehlern je Zeile), dann alles oder nichts."""

import csv
import io
import json
import re
import uuid
import zipfile
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import anyio
from sqlalchemy import func, select

from ..context import Ctx
from ..db import utcnow
from ..errors import AppError, Invalid
from ..jsonutil import plain
from ..models import (
    Asset,
    Base,
    Category,
    HouseholdScoped,
    Location,
    Product,
    ShoppingItem,
)
from ..units import normalize_unit
from . import catalog, files, items, recipes, stock

ALIASES: dict[str, dict[str, tuple[str, ...]]] = {
    "products": {
        "name": ("name", "produkt", "produktname", "bezeichnung", "artikel"), "brand": ("brand", "marke", "hersteller"), "barcode": ("barcode", "ean", "gtin", "code", "upc"),
        "kind": ("kind", "art", "typ"), "category": ("category", "kategorie", "warengruppe", "produktgruppe"), "unit": ("unit", "einheit", "bestandseinheit"),
        "content_amount": ("content_amount", "inhalt", "packungsinhalt"), "content_unit": ("content_unit", "inhaltseinheit"), "location": ("location", "lagerort", "standort", "ort"),
        "min_stock": ("min_stock", "mindestbestand", "min_stock_amount"), "target_stock": ("target_stock", "sollbestand"), "date_type": ("date_type", "datumsart"),
        "notes": ("notes", "notizen", "beschreibung", "description"), "synonyms": ("synonyms", "synonyme"),
    },
    "items": {
        "name": ("name", "bezeichnung", "gegenstand", "hb.name"), "number": ("number", "inventarnummer", "nummer"), "category": ("category", "kategorie", "hb.tags", "hb.labels", "hb.label"),
        "location": ("location", "standort", "lagerort", "raum", "hb.location"), "manufacturer": ("manufacturer", "hersteller", "marke", "hb.manufacturer"),
        "model": ("model", "modell", "hb.model_number"), "serial": ("serial", "seriennummer", "hb.serial_number"), "purchased_on": ("purchased_on", "kaufdatum", "hb.purchase_date", "hb.purchase_time"),
        "price": ("price", "preis", "kaufpreis", "hb.purchase_price"), "supplier": ("supplier", "händler", "haendler", "hb.purchase_from"),
        "warranty_until": ("warranty_until", "garantie_bis", "garantie bis", "garantie", "hb.warranty_expires"), "notes": ("notes", "notizen", "hb.notes"),
        "description": ("description", "beschreibung", "hb.description"), "quantity": ("quantity", "anzahl", "hb.quantity"), "asset_ref": ("hb.asset_id",), "archived": ("hb.archived",),
    },
}
ALIASES["stock"] = ALIASES["products"] | {
    "quantity": ("quantity", "menge", "bestand", "anzahl", "amount"), "best_before": ("best_before", "mhd", "best_before_date", "haltbar bis", "ablaufdatum"),
    "use_by": ("use_by", "verbrauchsdatum", "zu verbrauchen bis"), "purchased_on": ("purchased_on", "kaufdatum", "purchased_date"), "price": ("price", "preis", "einzelpreis"),
    "lot_number": ("lot_number", "charge", "chargennummer"), "frozen_on": ("frozen_on", "eingefroren", "eingefroren_am"), "serial": ("serial", "seriennummer"), "number": ("number", "inventarnummer"),
}
REQUIRED = {"products": ("name",), "stock": ("name", "quantity"), "items": ("name",)}
KINDS = {"lebensmittel": "food", "food": "food", "haushalt": "household", "household": "household", "haushaltsartikel": "household"}
MAX_ROWS = 5000


def _decode(data: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise Invalid("Die Datei hat eine unbekannte Zeichenkodierung.")


def _number(value: Any) -> Decimal | None:
    text = str(value or "").replace("€", "").replace("EUR", "").replace(" ", "").strip()
    if not text:
        return None
    if "," in text:
        text = text.replace(".", "").replace(",", ".")
    try:
        number = Decimal(text)
    except InvalidOperation as exc:
        raise Invalid(f"„{value}“ ist keine Zahl.") from exc
    if not number.is_finite():
        raise Invalid(f"„{value}“ ist keine Zahl.")
    return number


def _date(value: Any) -> date | None:
    text = str(value or "").strip()[:19]
    if not text or text.startswith(("0001-01-01", "2999-12-31")):  # Leerwerte von Homebox und Grocy
        return None
    for pattern in ("%Y-%m-%d", "%d.%m.%Y", "%d.%m.%y", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%m/%d/%Y"):
        try:
            return datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    raise Invalid(f"„{value}“ ist kein gültiges Datum.")


def _rows(kind: str, data: bytes) -> tuple[list[dict[str, Any]], list[str], str]:
    """Liest CSV, TSV oder JSON und ordnet Spalten zu. Liefert Zeilen, unbekannte Spalten und das erkannte Format."""
    text = _decode(data).strip()
    if not text:
        raise Invalid("Die Datei ist leer.")
    fmt = "csv"
    if text[0] in "[{":
        try:
            loaded = json.loads(text)
        except ValueError as exc:
            raise Invalid("Die JSON-Datei ist beschädigt.") from exc
        raw = loaded if isinstance(loaded, list) else loaded.get(kind) or loaded.get("data") or []
        fmt = "json"
        if raw and isinstance(raw[0], dict) and isinstance(raw[0].get("product"), dict):  # Grocy: GET /api/stock
            fmt = "grocy"
            raw = [{k: v for k, v in r["product"].items() if not isinstance(v, dict | list)} | {"amount": r.get("amount"), "best_before_date": r.get("best_before_date")} for r in raw if isinstance(r, dict)]
        if not all(isinstance(r, dict) for r in raw):
            raise Invalid("Die JSON-Datei hat nicht den erwarteten Aufbau.")
    else:
        first = text.splitlines()[0]
        delimiter = max(";,\t", key=first.count)
        raw = list(csv.DictReader(io.StringIO(text), delimiter=delimiter))
        if "HB.name" in first:
            fmt = "homebox"
    if not raw:
        raise Invalid("Die Datei enthält keine Datenzeilen.")
    if len(raw) > MAX_ROWS:
        raise Invalid(f"Bitte höchstens {MAX_ROWS} Zeilen je Import.")
    lookup = {alias: target for target, names in ALIASES[kind].items() for alias in names}
    unknown: dict[str, None] = {}
    result = []
    for r in raw:
        row: dict[str, Any] = {}
        for key, value in r.items():
            if key is None:
                continue
            clean = str(key).strip()
            target = lookup.get(clean.lower())
            if target:
                if value not in (None, ""):
                    row[target] = value
            elif clean.startswith("HB.field.") or clean.startswith("Feld:"):
                if value not in (None, ""):
                    row.setdefault("custom", {})[re.sub(r"^(HB\.field\.|Feld:)\s*", "", clean)] = str(value)
            elif value not in (None, ""):
                unknown[clean] = None
        result.append(row)
    return result, list(unknown), fmt


async def _lookup_maps(ctx: Ctx) -> dict[str, dict[str, uuid.UUID]]:
    return {
        "location": {n.lower(): i for i, n in await ctx.db.execute(select(Location.id, Location.name))},
        "category": {n.lower(): i for i, n in await ctx.db.execute(select(Category.id, Category.name))},
        "product": {n.lower(): i for i, n in await ctx.db.execute(select(Product.id, Product.name).where(Product.archived.is_(False)))},
    }


def _parse(kind: str, row: dict[str, Any]) -> dict[str, Any]:
    for key in REQUIRED[kind]:
        if not str(row.get(key, "")).strip():
            raise Invalid(f"Pflichtfeld „{ALIASES[kind][key][1].capitalize()}“ fehlt.")
    out: dict[str, Any] = {k: str(v).strip() for k, v in row.items() if k != "custom"}
    for key in ("content_amount", "min_stock", "target_stock", "quantity", "price"):
        if key in out:
            out[key] = _number(out[key])
            if out[key] is not None and out[key] < 0:
                raise Invalid("Negative Werte sind nicht erlaubt.")
    for key in ("best_before", "use_by", "purchased_on", "frozen_on", "warranty_until"):
        if key in out:
            out[key] = _date(out[key])
    if "kind" in out:
        out["kind"] = KINDS.get(out["kind"].lower())
        if out["kind"] is None:
            raise Invalid("Art muss „Lebensmittel“ oder „Haushalt“ sein.")
    if kind == "stock" and not out.get("quantity"):
        raise Invalid("Die Menge muss größer als null sein.")
    if row.get("custom"):
        out["custom"] = row["custom"]
    return out


async def preview(ctx: Ctx, kind: str, data: bytes) -> dict[str, Any]:
    if kind == "recipes":
        return _preview_recipes(data)
    if kind not in REQUIRED:
        raise Invalid("Diese Art von Import gibt es nicht.")
    rows, unknown, fmt = _rows(kind, data)
    maps = await _lookup_maps(ctx)
    result, errors = [], 0
    new_locations: dict[str, None] = {}
    new_categories: dict[str, None] = {}
    for number, row in enumerate(rows, start=2 if fmt in ("csv", "homebox") else 1):
        try:
            parsed = _parse(kind, row)
            note = ""
            if kind != "items":
                exists = parsed["name"].lower() in maps["product"]
                note = ("Bestand zum vorhandenen Produkt" if kind == "stock" else "Bereits vorhanden, wird übersprungen") if exists else "Neues Produkt"
            for key, target, known in (("location", new_locations, maps["location"]), ("category", new_categories, maps["category"])):
                value = _leaf(parsed.get(key))
                if value and value.lower() not in known:
                    target[value] = None
            result.append({"row": number, "ok": True, "note": note, "values": plain(parsed)})
        except AppError as exc:
            errors += 1
            result.append({"row": number, "ok": False, "note": exc.message, "values": plain(row)})
    return {"kind": kind, "format": fmt, "total": len(rows), "valid": len(rows) - errors, "errors": errors, "unknown_columns": unknown,
            "new_locations": list(new_locations), "new_categories": list(new_categories), "rows": sorted(result, key=lambda r: r["ok"])[:200]}


def _leaf(value: str | None) -> str:
    """Homebox: „Haus / Büro / Schreibtisch“ -> letzter Teil; bei mehreren Etiketten das erste."""
    return re.split(r"\s+/\s+", (value or "").split(";")[0].strip())[-1].split(",")[0].strip()[:80]


async def commit(ctx: Ctx, kind: str, data: bytes, *, skip_errors: bool = False) -> dict[str, Any]:
    ctx.require_write()
    if kind == "recipes":
        return await _commit_recipes(ctx, data)
    check = await preview(ctx, kind, data)
    if check["errors"] and not skip_errors:
        raise Invalid(f"{check['errors']} Zeilen sind fehlerhaft. Korrigiere sie oder überspringe sie ausdrücklich.")
    rows, _, _ = _rows(kind, data)
    maps, op = await _lookup_maps(ctx), stock.Operation()
    created = skipped = failed = booked = 0

    async def ref(key: str, model: type[Location] | type[Category], value: str | None, **extra: Any) -> uuid.UUID | None:
        name = _leaf(value)
        if not name:
            return None
        if name.lower() not in maps[key]:
            entry = model(household_id=ctx.hid, name=name, **extra)
            ctx.db.add(entry)
            await ctx.db.flush()
            maps[key][name.lower()] = entry.id
        return maps[key][name.lower()]

    for row in rows:
        try:
            v = _parse(kind, row)
        except AppError:
            failed += 1
            continue
        if kind == "items":
            if str(v.get("archived", "")).lower() in ("true", "1", "yes"):
                skipped += 1
                continue
            custom = dict(v.get("custom") or {})
            if v.get("asset_ref"):
                custom["Homebox-Nr."] = v["asset_ref"]
            count = int(v.get("quantity") or 1)
            if count > 1:
                custom["Anzahl"] = str(count)
            notes = "\n".join(filter(None, [v.get("description"), v.get("notes")]))
            await items.save(ctx, {"name": v["name"][:200], "number": v.get("number"), "manufacturer": v.get("manufacturer", "")[:120], "model": v.get("model", "")[:120], "serial": v.get("serial"),
                                   "purchased_on": v.get("purchased_on"), "price": v.get("price") or None, "supplier": v.get("supplier") or None, "warranty_until": v.get("warranty_until"), "notes": notes, "custom": custom,
                                   "category_id": await ref("category", Category, v.get("category"), kind="item"), "location_id": await ref("location", Location, v.get("location"))})
            created += 1
            continue
        location_id = await ref("location", Location, v.get("location"))
        product_id = maps["product"].get(v["name"].lower())
        if product_id is None:
            kind_value = v.get("kind") or "food"
            values: dict[str, Any] = {"name": v["name"][:200], "brand": v.get("brand"), "kind": kind_value, "unit": normalize_unit(v.get("unit")) or "Stk", "content_amount": v.get("content_amount"),
                                      "content_unit": v.get("content_unit"), "default_location_id": location_id, "min_stock": v.get("min_stock") or Decimal(0), "target_stock": v.get("target_stock"),
                                      "notes": v.get("notes", ""), "synonyms": v.get("synonyms", ""), "category_id": await ref("category", Category, v.get("category"), kind=kind_value)}
            if v.get("use_by") or str(v.get("date_type", "")).lower() in ("use_by", "verbrauchsdatum"):
                values["date_type"] = "use_by"
            product = await catalog.create(ctx, {k: x for k, x in values.items() if x is not None}, codes=[c.strip() for c in str(v.get("barcode", "")).split(",") if c.strip()])
            maps["product"][v["name"].lower()] = product_id = product.id
            created += 1
        elif kind == "products":
            skipped += 1
        if kind == "stock":
            printed = v.get("use_by") or v.get("best_before")
            await stock.intake(ctx, product_id, v["quantity"], location_id=location_id, printed_on=printed, date_type="use_by" if v.get("use_by") else None, unit_price=v.get("price"),
                               purchased_on=v.get("purchased_on"), lot_number=v.get("lot_number"), frozen_on=v.get("frozen_on"), serials=[v["serial"]] if v.get("serial") else (),
                               unit_numbers=[v["number"]] if v.get("number") else (), individually=True if v.get("number") else None, note="Import", operation=op)
            booked += 1
    ctx.audit("import", kind, "", created=created, booked=booked, skipped=skipped, failed=failed)
    await ctx.changed("products", "items", "stock", "dashboard", "settings")
    return {"created": created, "booked": booked, "skipped": skipped, "failed": failed, "operation_id": op.id if booked else None}


def _recipe_rows(data: bytes) -> list[dict[str, Any]]:
    try:
        loaded = json.loads(_decode(data))
    except ValueError as exc:
        raise Invalid("Rezepte werden als JSON importiert.") from exc
    raw = loaded if isinstance(loaded, list) else loaded.get("recipes") or loaded.get("@graph") or [loaded]
    out = []
    for r in raw:
        if not isinstance(r, dict):
            continue
        if r.get("recipeIngredient"):  # schema.org/Recipe, auch Mealie- und Tandoor-Export
            from .recipe_import import from_schema

            out.append(from_schema(r))
        else:
            out.append({k: r[k] for k in ("title", "description", "servings", "prep_minutes", "cook_minutes", "category", "steps", "notes", "source_url", "ingredients") if r.get(k) is not None})
    return out[:MAX_ROWS]


def _preview_recipes(data: bytes) -> dict[str, Any]:
    rows = [{"row": i, "ok": bool(r.get("title")), "note": f"{len(r.get('ingredients') or [])} Zutaten" if r.get("title") else "Titel fehlt.", "values": {"name": r.get("title")}} for i, r in enumerate(_recipe_rows(data), 1)]
    bad = sum(not r["ok"] for r in rows)
    return {"kind": "recipes", "format": "json", "total": len(rows), "valid": len(rows) - bad, "errors": bad, "unknown_columns": [], "new_locations": [], "new_categories": [], "rows": rows[:200]}


async def _commit_recipes(ctx: Ctx, data: bytes) -> dict[str, Any]:
    created = failed = 0
    for r in _recipe_rows(data):
        if not r.get("title"):
            failed += 1
            continue
        ingredients = [{k: i.get(k) for k in ("name", "quantity", "unit", "note")} for i in r.get("ingredients") or [] if isinstance(i, dict)]
        await recipes.save(ctx, r | {"source": "import", "ingredients": ingredients})
        created += 1
    ctx.audit("import", "recipes", "", created=created, failed=failed)
    return {"created": created, "booked": 0, "skipped": 0, "failed": failed, "operation_id": None}


# --- Export ----------------------------------------------------------------------------------------


def _safe(value: Any) -> Any:
    """Verhindert, dass Tabellenprogramme Zellinhalte als Formel ausführen."""
    if isinstance(value, Decimal):
        return f"{value.normalize():f}".replace(".", ",")
    if isinstance(value, date):
        return value.isoformat()
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t") else text


def _csv(header: list[str], rows: list[list[Any]]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(header)
    writer.writerows([[_safe(x) for x in r] for r in rows])
    return b"\xef\xbb\xbf" + out.getvalue().encode()


async def export_csv(ctx: Ctx, kind: str, list_id: uuid.UUID | None = None) -> bytes:
    if kind == "stock":
        lots = await catalog.lots(ctx, limit=100_000)
        return _csv(["Name", "Menge", "Einheit", "Lagerort", "MHD", "Verbrauchsdatum", "Kaufdatum", "Preis", "Charge", "Inventarnummer", "Seriennummer", "Eingefroren_am"],
                    [[x["product_name"], x["quantity"], x["unit"], x["location"], x["printed_on"] if x["date_type"] != "use_by" else None, x["printed_on"] if x["date_type"] == "use_by" else None,
                      x["purchased_on"], x["unit_price"], x["lot_number"], x["number"], x["serial"], x["frozen_on"] if x["frozen"] else None] for x in lots])
    if kind == "products":
        from ..models import ProductBarcode

        rows, _ = await catalog.overview(ctx, limit=100_000)
        codes: dict[uuid.UUID, list[str]] = {}
        for pid, code in await ctx.db.execute(select(ProductBarcode.product_id, ProductBarcode.code)):
            codes.setdefault(pid, []).append(code)
        places = {i: n for i, n in await ctx.db.execute(select(Location.id, Location.name))}
        return _csv(["Name", "Marke", "Art", "Kategorie", "Einheit", "Inhalt", "Inhaltseinheit", "Lagerort", "Mindestbestand", "Sollbestand", "Barcode", "Bestand_gesamt"],
                    [[p["name"], p["brand"], "Lebensmittel" if p["kind"] == "food" else "Haushalt", p["category"], p["unit"], p["content_amount"], p["content_unit"], places.get(p["default_location_id"]),
                      p["min_stock"], p["target_stock"], ",".join(codes.get(p["id"], [])), p["quantity"]] for p in rows])
    if kind == "items":
        rows, _ = await items.listing(ctx, limit=100_000)
        return _csv(["Inventarnummer", "Name", "Kategorie", "Standort", "Hersteller", "Modell", "Seriennummer", "Kaufdatum", "Preis", "Händler", "Garantie_bis", "Notizen"],
                    [[i["number"], i["name"], i["category"], i["location"], i["manufacturer"], i["model"], i["serial"], i["purchased_on"], i["price"], i["supplier"], i["warranty_until"], i["notes"]] for i in rows])
    if kind == "shopping":
        stmt = select(ShoppingItem, Category.name).outerjoin(Category, Category.id == ShoppingItem.category_id).where(ShoppingItem.booked_at.is_(None)).order_by(func.lower(ShoppingItem.name))
        if list_id:
            stmt = stmt.where(ShoppingItem.list_id == list_id)
        return _csv(["Name", "Menge", "Einheit", "Kategorie", "Notiz", "Erledigt"], [[i.name, i.quantity, i.unit, c, i.note, "ja" if i.checked_at else "nein"] for i, c in await ctx.db.execute(stmt)])
    raise Invalid("Diese Art von Export gibt es nicht.")


PRIVATE_TABLES = {"household_secret", "api_token", "oauth_grant", "invitation", "idempotency_key", "pending_action", "ai_message", "ai_conversation"}


async def export_all(ctx: Ctx) -> bytes:
    """Vollständiger Export ohne Zugangsdaten: JSON aller Fachtabellen, CSV-Dateien und Originaldateien."""
    ctx.require_admin()
    tables: dict[str, Any] = {}
    for mapper in Base.registry.mappers:
        model: Any = mapper.class_
        name = mapper.local_table.name  # type: ignore[attr-defined]
        if issubclass(mapper.class_, HouseholdScoped) and name not in PRIVATE_TABLES:
            rows = (await ctx.db.scalars(select(model))).all()
            tables[name] = [{c.key: plain(getattr(r, c.key)) for c in mapper.column_attrs} for r in rows]
    meta = {"format": "inventra-export", "version": 1, "exported_at": utcnow().isoformat(), "household": {"id": str(ctx.hid), "name": ctx.household.name, "timezone": ctx.household.timezone, "currency": ctx.household.currency}}
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("inventra.json", json.dumps(meta | {"tables": tables}, ensure_ascii=False, indent=1))
        for kind, label in (("products", "produkte"), ("stock", "bestand"), ("items", "gegenstaende"), ("shopping", "einkaufsliste")):
            archive.writestr(f"{label}.csv", await export_csv(ctx, kind))
        for asset in await ctx.db.scalars(select(Asset)):
            path = anyio.Path(files.asset_path(ctx.hid, asset.id))
            if await path.exists():
                archive.writestr(f"dateien/{asset.id}.{'pdf' if asset.mime == 'application/pdf' else 'webp'}", await path.read_bytes(), zipfile.ZIP_STORED)
    ctx.audit("export.full")
    return buffer.getvalue()


__all__ = ["commit", "export_all", "export_csv", "preview"]
