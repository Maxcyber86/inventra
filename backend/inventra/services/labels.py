"""Etiketten aus Beständen und Gegenständen erzeugen, Druckaufträge verwalten."""

import base64
import io
import uuid
from datetime import date
from typing import Any

from PIL import Image
from sqlalchemy import select

from ..config import get_settings
from ..context import Ctx
from ..errors import Conflict, Invalid, NotFound
from ..labels import render
from ..models import (
    Brand,
    InventoryItem,
    LabelTemplate,
    Location,
    Printer,
    PrintJob,
    Product,
    StockLot,
    StockUnit,
)
from . import files


def _d(value: date | None) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def scan_url(number: str) -> str:
    """Funktioniert mit Inventra-Scanner und jeder Kamera-App."""
    return f"{get_settings().public_url}/s/{number}"


async def template(ctx: Ctx, template_id: uuid.UUID | None) -> LabelTemplate:
    stmt = select(LabelTemplate)
    stmt = stmt.where(LabelTemplate.id == template_id) if template_id else stmt.order_by(LabelTemplate.is_default.desc(), LabelTemplate.created_at).limit(1)
    row = await ctx.db.scalar(stmt)
    if row is None:
        raise NotFound("Diese Etikettenvorlage gibt es nicht.")
    return row


async def _image(ctx: Ctx, asset_id: uuid.UUID | None) -> str:
    if not asset_id:
        return ""
    try:
        _, data = await files.read(ctx, asset_id)
    except NotFound:
        return ""
    image = Image.open(io.BytesIO(data)).convert("RGB")
    image.thumbnail((400, 400))
    out = io.BytesIO()
    image.save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


async def for_lots(ctx: Ctx, lot_ids: list[uuid.UUID], *, with_image: bool = False) -> list[dict[str, Any]]:
    rows = (await ctx.db.execute(select(StockLot, Product, Brand.name, Location.name).join(Product, Product.id == StockLot.product_id)
            .outerjoin(Brand, Brand.id == Product.brand_id).outerjoin(Location, Location.id == StockLot.location_id).where(StockLot.id.in_(lot_ids)))).all()
    found = {r[0].id: r for r in rows}
    if missing := [x for x in lot_ids if x not in found]:
        raise NotFound(f"{len(missing)} ausgewählte Bestände existieren nicht mehr.")
    result = []
    for lot_id in lot_ids:
        lot, product, brand, location = found[lot_id]
        unit = lot.unit
        frozen = lot.frozen_on and not lot.thawed_on
        kind = "Zu verbrauchen bis" if lot.date_type == "use_by" else "MHD"
        shown = lot.expires_on or lot.printed_on
        amount = f"{lot.quantity.normalize():f} {product.unit}"
        if product.content_amount:
            amount += f" à {product.content_amount.normalize():f} {product.content_unit}"
        code = scan_url(unit.number) if unit else f"{get_settings().public_url}/s/L-{lot.id.hex}"
        result.append({
            "name": product.name, "brand": brand or "", "number": unit.number if unit else "", "serial": (unit.serial if unit else "") or "", "code": code,
            "quantity": amount, "location": location or "", "date_line": f"{kind} {_d(shown)}" if shown else "", "best_before": _d(shown) if lot.date_type != "use_by" else "",
            "use_by": _d(shown) if lot.date_type == "use_by" else "", "frozen_line": f"Eingefroren {_d(lot.frozen_on)}" if frozen else "",
            "opened_line": f"Geöffnet {_d(lot.opened_on)}" if lot.opened_on else "", "lot_number": lot.lot_number or "", "household": ctx.household.name,
            "printed": _d(ctx.today), **({"_image": await _image(ctx, product.image_id)} if with_image else {}),
        })
    return result


async def for_items(ctx: Ctx, item_ids: list[uuid.UUID], *, with_image: bool = False) -> list[dict[str, Any]]:
    rows = {i.id: (i, loc) for i, loc in (await ctx.db.execute(select(InventoryItem, Location.name).outerjoin(Location, Location.id == InventoryItem.location_id).where(InventoryItem.id.in_(item_ids)))).all()}
    if len(rows) != len(set(item_ids)):
        raise NotFound("Ein ausgewählter Gegenstand existiert nicht mehr.")
    return [{"name": i.name, "brand": i.manufacturer, "number": i.number, "serial": i.serial or "", "code": scan_url(i.number), "quantity": "", "location": loc or "",
             "date_line": f"Garantie bis {_d(i.warranty_until)}" if i.warranty_until else "", "best_before": "", "use_by": "", "frozen_line": "", "opened_line": "", "lot_number": "",
             "household": ctx.household.name, "printed": _d(ctx.today), **({"_image": await _image(ctx, i.image_id)} if with_image else {})}
            for i, loc in (rows[x] for x in item_ids)]


def sample(ctx: Ctx) -> dict[str, Any]:
    from datetime import timedelta

    return {"name": "Beispielprodukt", "brand": "Marke", "number": "LM-00000001", "serial": "SN-1234", "code": scan_url("LM-00000001"), "quantity": "1 Stk à 500 g", "location": "Gefrierschrank",
            "date_line": f"MHD {_d(ctx.today + timedelta(days=90))}", "best_before": _d(ctx.today + timedelta(days=90)), "use_by": "", "frozen_line": f"Eingefroren {_d(ctx.today)}",
            "opened_line": "", "lot_number": "L2041", "household": ctx.household.name, "printed": _d(ctx.today)}


def ensure_date(tpl: dict[str, Any], labels: list[dict[str, Any]]) -> dict[str, Any]:
    """Das MHD steht auf jedem Etikett einer Packung mit Datum. Fehlt der Vorlage ein passendes Feld, rückt ihr Inhalt zusammen und das Datum steht unten."""
    fields = {e.get("field") for e in tpl["elements"]}
    dated = [x for x in labels if x["best_before"] or x["use_by"]]
    if "date_line" in fields or all(any(f in fields and x[f] for f in ("best_before", "use_by")) for x in dated):
        return tpl
    width, height = float(tpl["width_mm"]), float(tpl["height_mm"])
    strip = min(max(height * 0.14, 3.2), 6)
    scale = (height - strip) / height
    moved = []
    for e in tpl["elements"]:
        new = {**e, "y": round(e["y"] * scale, 2), "h": round(e["h"] * scale, 2)}
        if e["type"] == "qr":
            new |= {"w": new["h"], "x": round(e["x"] + (e["w"] - new["h"]) / 2, 2)}
        elif e["type"] == "text" and e.get("size"):
            new["size"] = round(max(e["size"] * scale, 1.2), 2)
        moved.append(new)
    margin = min(2.0, width * 0.05)
    date = {"type": "text", "field": "date_line", "x": margin, "y": round(height - strip, 2), "w": round(width - 2 * margin, 2), "h": round(strip - 0.6, 2),
            "size": round(strip * 0.72, 2), "bold": True, "align": "left"}
    return {**tpl, "elements": [*moved, date]}


async def create_job(ctx: Ctx, *, lot_ids: list[uuid.UUID] | None = None, item_ids: list[uuid.UUID] | None = None, template_id: uuid.UUID | None = None,
                     printer_id: uuid.UUID | None = None, copies: int = 1, skip: int = 0) -> PrintJob:
    ctx.require_write()
    lot_ids, item_ids = list(dict.fromkeys(lot_ids or [])), list(dict.fromkeys(item_ids or []))
    count = len(lot_ids) + len(item_ids)
    if not count:
        raise Invalid("Wähle mindestens ein Etikett aus.")
    if not 1 <= copies <= 50 or count * copies > 500:
        raise Invalid("Ein Auftrag darf höchstens 500 Etiketten umfassen.")
    tpl = render.json_template(await template(ctx, template_id))
    render.validate(tpl)
    with_image = any(e["type"] == "image" for e in tpl["elements"])
    labels = await for_lots(ctx, lot_ids, with_image=with_image) + await for_items(ctx, item_ids, with_image=with_image)
    tpl = ensure_date(tpl, labels)
    if printer_id:
        printer = await ctx.db.scalar(select(Printer).where(Printer.id == printer_id, Printer.active.is_(True)))
        if printer is None:
            raise NotFound("Dieser Drucker ist nicht verfügbar.")
        if tpl["sheet"] and printer.kind == "zpl":
            raise Conflict("Ein A4-Bogen lässt sich nicht auf einem ZPL-Etikettendrucker ausgeben.")
    if skip and tpl["sheet"]:
        tpl["skip"] = min(skip, tpl["sheet"]["cols"] * tpl["sheet"]["rows"] - 1)
    title = labels[0]["name"] if len(labels) == 1 else f"{labels[0]['name']} und {len(labels) - 1} weitere"
    job = PrintJob(household_id=ctx.hid, template_id=template_id, printer_id=printer_id, title=title[:200], template=tpl, labels=labels, copies=copies,
                   status="queued" if printer_id else "ready", user_id=ctx.uid)
    ctx.db.add(job)
    await ctx.db.flush()
    await ctx.changed("printjobs")
    return job


async def get_job(ctx: Ctx, job_id: uuid.UUID) -> PrintJob:
    job = await ctx.db.scalar(select(PrintJob).where(PrintJob.id == job_id))
    if job is None:
        raise NotFound("Diesen Druckauftrag gibt es nicht.")
    return job


def job_output(ctx: Ctx, job: PrintJob, fmt: str, dpi: int = 203) -> tuple[bytes, str]:
    if fmt == "pdf":
        return render.to_pdf(job.template, job.labels, copies=job.copies, skip=job.template.get("skip", 0), title=f"Etiketten {job.title}", author=ctx.household.name), "application/pdf"
    if fmt == "png":
        return render.to_png(job.template, job.labels[0]), "image/png"
    if fmt == "svg":
        return render.to_svg(job.template, job.labels[0]).encode(), "image/svg+xml"
    if fmt == "zpl":
        return render.to_zpl(job.template, job.labels, copies=job.copies, dpi=dpi).encode(), "text/plain; charset=utf-8"
    raise Invalid("Unbekanntes Ausgabeformat.")


async def reprint(ctx: Ctx, job_id: uuid.UUID, printer_id: uuid.UUID | None) -> PrintJob:
    ctx.require_write()
    old = await get_job(ctx, job_id)
    if printer_id and not await ctx.db.scalar(select(Printer.id).where(Printer.id == printer_id, Printer.active.is_(True))):
        raise NotFound("Dieser Drucker ist nicht verfügbar.")
    job = PrintJob(household_id=ctx.hid, template_id=old.template_id, printer_id=printer_id, title=old.title, template=old.template, labels=old.labels, copies=old.copies,
                   status="queued" if printer_id else "ready", user_id=ctx.uid)
    ctx.db.add(job)
    await ctx.db.flush()
    await ctx.changed("printjobs")
    return job


async def resolve_scan(ctx: Ctx, code: str) -> dict[str, Any] | None:
    """Findet das Objekt zu einem Inventra-Etikett (URL, Inventarnummer oder Chargenkennung)."""
    code = code.strip()
    if "/s/" in code:
        code = code.rsplit("/s/", 1)[1].split("?")[0]
    upper = code.upper()
    if upper.startswith("L-") and len(upper) == 34:
        try:
            lot = await ctx.db.scalar(select(StockLot).where(StockLot.id == uuid.UUID(code[2:])))
        except ValueError:
            return None
        return {"type": "lot", "lot_id": lot.id, "product_id": lot.product_id} if lot else None
    unit = await ctx.db.scalar(select(StockUnit).where(StockUnit.number == upper))
    if unit:
        product_id = await ctx.db.scalar(select(StockLot.product_id).where(StockLot.id == unit.lot_id))
        return {"type": "lot", "lot_id": unit.lot_id, "product_id": product_id, "number": unit.number}
    item = await ctx.db.scalar(select(InventoryItem).where(InventoryItem.number == upper))
    if item:
        return {"type": "item", "item_id": item.id, "number": item.number}
    if len(code) >= 4:
        item = await ctx.db.scalar(select(InventoryItem).where(InventoryItem.serial == code).limit(1))
        if item:
            return {"type": "item", "item_id": item.id, "number": item.number}
        unit = await ctx.db.scalar(select(StockUnit).where(StockUnit.serial == code).limit(1))
        if unit:
            product_id = await ctx.db.scalar(select(StockLot.product_id).where(StockLot.id == unit.lot_id))
            return {"type": "lot", "lot_id": unit.lot_id, "product_id": product_id, "number": unit.number}
    return None


