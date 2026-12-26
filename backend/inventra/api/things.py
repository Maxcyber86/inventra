"""Gegenstände, Nummernkreise, Etiketten und Drucker."""

import uuid
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, Query, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select, update

from ..config import get_settings
from ..errors import Conflict, Invalid, NotFound
from ..labels import printing, render
from ..labels.templates import FIELDS
from ..models import LabelTemplate, NumberRange, Printer, PrintJob
from ..services import files, items, labels
from .deps import Admin, C, TxRoute
from .inventory import Limit, Offset, page

router = APIRouter(route_class=TxRoute)


class ItemPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    number: str | None = Field(None, max_length=60)
    range_key: str | None = Field(None, max_length=30)
    category_id: uuid.UUID | None = None
    location_id: uuid.UUID | None = None
    manufacturer: str | None = Field(None, max_length=120)
    model: str | None = Field(None, max_length=120)
    serial: str | None = Field(None, max_length=120)
    purchased_on: date | None = None
    price: Decimal | None = Field(None, ge=0, le=10_000_000)
    supplier: str | None = Field(None, max_length=120)
    warranty_until: date | None = None
    condition: Literal["new", "good", "used", "defective"] | None = None
    status: Literal["active", "lent", "disposed"] | None = None
    lent_to: str | None = Field(None, max_length=120)
    custom: dict[Annotated[str, Field(max_length=60)], Annotated[str, Field(max_length=500)]] | None = Field(None, max_length=40)
    notes: str | None = Field(None, max_length=8000)
    maintenance_days: int | None = Field(None, ge=1, le=36500)
    maintained_on: date | None = None
    image_id: uuid.UUID | None = None


class ItemIn(ItemPatch):
    name: str = Field(min_length=1, max_length=200)


ITEM_NOT_NULL = ("name", "number", "manufacturer", "model", "condition", "status", "lent_to", "custom", "notes")


@router.get("/items", tags=["Gegenstände"], summary="Gegenstände")
async def list_items(ctx: C, q: str = Query("", max_length=120), category_id: uuid.UUID | None = None, location_id: uuid.UUID | None = None, status: Literal["active", "lent", "disposed"] | None = None,
                     due: Literal["warranty", "maintenance"] | None = None, sort: Literal["name", "number", "created", "price"] = "name", limit: Limit = 200, offset: Offset = 0) -> dict[str, Any]:
    rows, total = await items.listing(ctx, term=q, category_id=category_id, location_id=location_id, status=status, due=due, sort=sort, limit=limit, offset=offset)
    return page(rows, total, limit, offset)


def _values(data: ItemPatch) -> dict[str, Any]:
    return {k: v for k, v in data.model_dump(exclude_unset=True).items() if not (v is None and k in ITEM_NOT_NULL)}


@router.post("/items", status_code=201, tags=["Gegenstände"], summary="Gegenstand anlegen")
async def create_item(ctx: C, data: ItemIn) -> dict[str, Any]:
    return await items.detail(ctx, (await items.save(ctx, _values(data))).id)


@router.get("/items/{item_id}", tags=["Gegenstände"], summary="Gegenstand")
async def get_item(ctx: C, item_id: uuid.UUID) -> dict[str, Any]:
    return await items.detail(ctx, item_id)


@router.patch("/items/{item_id}", tags=["Gegenstände"], summary="Gegenstand ändern")
async def update_item(ctx: C, item_id: uuid.UUID, data: ItemPatch) -> dict[str, Any]:
    await items.save(ctx, _values(data), item_id)
    return await items.detail(ctx, item_id)


@router.delete("/items/{item_id}", status_code=204, tags=["Gegenstände"], summary="Ausgemusterten Gegenstand löschen")
async def delete_item(ctx: C, item_id: uuid.UUID) -> None:
    await items.delete(ctx, item_id)


@router.post("/items/{item_id}/files", status_code=201, tags=["Gegenstände"], summary="Foto, Beleg oder Dokument anhängen")
async def attach(ctx: C, item_id: uuid.UUID, kind: Literal["photo", "receipt", "document"], file: Annotated[UploadFile, File()]) -> dict[str, Any]:
    await items.get(ctx, item_id)
    data = await file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    asset = await files.store(ctx, data, "item" if kind == "photo" else "document", filename=file.filename or "")
    await items.attach(ctx, item_id, asset.id, kind)
    await ctx.db.flush()
    return await items.detail(ctx, item_id)


@router.delete("/items/{item_id}/files/{asset_id}", status_code=204, tags=["Gegenstände"], summary="Anhang löschen")
async def detach(ctx: C, item_id: uuid.UUID, asset_id: uuid.UUID) -> None:
    await items.detach(ctx, item_id, asset_id)


class RangeIn(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    prefix: str = Field(min_length=1, max_length=12, pattern=r"^[A-Z0-9]+[-.]?$")
    digits: int = Field(8, ge=3, le=9)
    next_value: int | None = Field(None, ge=1, le=999_999_999)


@router.put("/number-ranges/{key}", tags=["Stammdaten"], summary="Nummernkreis ändern oder anlegen")
async def save_range(ctx: Admin, key: str, data: RangeIn) -> dict[str, Any]:
    if data.prefix.upper().startswith("L-"):
        raise Invalid("Das Kürzel L- ist für Etiketten ohne Nummer reserviert.")
    row = await ctx.db.scalar(select(NumberRange).where(NumberRange.key == key).with_for_update())
    if await ctx.db.scalar(select(NumberRange.id).where(NumberRange.prefix == data.prefix, NumberRange.key != key)):
        raise Conflict("Dieses Kürzel wird bereits verwendet.", field="prefix")
    if row is None:
        if not key.isidentifier() or len(key) > 30:
            raise Invalid("Ungültige Bezeichnung.")
        row = NumberRange(household_id=ctx.hid, key=key, next_value=1)
        ctx.db.add(row)
    row.label, row.prefix, row.digits = data.label, data.prefix, data.digits
    if data.next_value:
        row.next_value = data.next_value
    ctx.audit("numberrange.save", "number_range", key, prefix=data.prefix)
    await ctx.db.flush()
    await ctx.changed("settings")
    return {"id": row.id, "key": row.key, "label": row.label, "prefix": row.prefix, "digits": row.digits, "next_value": row.next_value}


# --- Etiketten -------------------------------------------------------------------------------------


class SheetIn(BaseModel):
    cols: int = Field(ge=1, le=10)
    rows: int = Field(ge=1, le=30)
    margin_x: float = Field(0, ge=0, le=60)
    margin_y: float = Field(0, ge=0, le=60)
    gap_x: float = Field(0, ge=0, le=30)
    gap_y: float = Field(0, ge=0, le=30)


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    width_mm: Decimal = Field(ge=15, le=210)
    height_mm: Decimal = Field(ge=10, le=297)
    sheet: SheetIn | None = None
    elements: list[dict[str, Any]] = Field(max_length=40)
    is_default: bool = False


def template_dict(t: LabelTemplate) -> dict[str, Any]:
    return {"id": t.id, "name": t.name, "width_mm": t.width_mm, "height_mm": t.height_mm, "sheet": t.sheet, "elements": t.elements, "is_default": t.is_default}


@router.get("/labels/templates", tags=["Etiketten"], summary="Vorlagen")
async def list_templates(ctx: C) -> dict[str, Any]:
    return {"templates": [template_dict(t) for t in await ctx.db.scalars(select(LabelTemplate).order_by(LabelTemplate.is_default.desc(), LabelTemplate.name))], "fields": FIELDS}


async def _save_template(ctx: Any, data: TemplateIn, row: LabelTemplate | None) -> dict[str, Any]:
    values = data.model_dump()
    render.validate(render.json_template(SimpleNamespace(**values)))
    if data.is_default:
        await ctx.db.execute(update(LabelTemplate).values(is_default=False))
    if row is None:
        row = LabelTemplate(household_id=ctx.hid)
        ctx.db.add(row)
    for key, value in values.items():
        setattr(row, key, value)
    await ctx.db.flush()
    await ctx.changed("labels")
    return template_dict(row)


@router.post("/labels/templates", status_code=201, tags=["Etiketten"], summary="Vorlage anlegen")
async def create_template(ctx: C, data: TemplateIn) -> dict[str, Any]:
    return await _save_template(ctx, data, None)


@router.put("/labels/templates/{template_id}", tags=["Etiketten"], summary="Vorlage ändern")
async def update_template(ctx: C, template_id: uuid.UUID, data: TemplateIn) -> dict[str, Any]:
    return await _save_template(ctx, data, await labels.template(ctx, template_id))


@router.delete("/labels/templates/{template_id}", status_code=204, tags=["Etiketten"], summary="Vorlage löschen")
async def delete_template(ctx: C, template_id: uuid.UUID) -> None:
    row = await labels.template(ctx, template_id)
    if row.is_default:
        raise Conflict("Lege zuerst eine andere Standardvorlage fest.")
    await ctx.db.delete(row)
    await ctx.changed("labels")


class PreviewIn(BaseModel):
    template: TemplateIn
    lot_id: uuid.UUID | None = None
    item_id: uuid.UUID | None = None
    format: Literal["svg", "png", "pdf", "zpl"] = "svg"


@router.post("/labels/preview", tags=["Etiketten"], summary="Vorschau rendern", response_class=Response)
async def preview(ctx: C, data: PreviewIn) -> Response:
    tpl = render.json_template(SimpleNamespace(**data.template.model_dump()))
    render.validate(tpl)
    with_image = any(e.get("type") == "image" for e in tpl["elements"])
    if data.lot_id:
        label = (await labels.for_lots(ctx, [data.lot_id], with_image=with_image))[0]
    elif data.item_id:
        label = (await labels.for_items(ctx, [data.item_id], with_image=with_image))[0]
    else:
        label = labels.sample(ctx)
    if data.lot_id:
        tpl = labels.ensure_date(tpl, [label])
    job = PrintJob(title="Vorschau", template=tpl, labels=[label], copies=1)
    content, mime = labels.job_output(ctx, job, data.format)
    return Response(content, media_type=mime, headers={"Cache-Control": "no-store"})


class JobIn(BaseModel):
    lot_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)
    item_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)
    template_id: uuid.UUID | None = None
    printer_id: uuid.UUID | None = None
    copies: int = Field(1, ge=1, le=50)
    skip: int = Field(0, ge=0, le=300, description="Bereits verbrauchte Etiketten auf einem A4-Bogen")


def job_dict(j: PrintJob) -> dict[str, Any]:
    return {"id": j.id, "title": j.title, "status": j.status, "error": j.error, "copies": j.copies, "count": len(j.labels), "printer_id": j.printer_id, "template_id": j.template_id, "created_at": j.created_at}


@router.post("/labels/jobs", status_code=201, tags=["Etiketten"], summary="Etiketten erzeugen und optional drucken")
async def create_job(ctx: C, data: JobIn) -> dict[str, Any]:
    job = await labels.create_job(ctx, **data.model_dump())
    if job.printer_id:
        ctx.later("print_job", job_id=str(job.id), household_id=str(ctx.hid))
    return job_dict(job)


@router.get("/labels/jobs", tags=["Etiketten"], summary="Druckverlauf")
async def list_jobs(ctx: C, limit: Limit = 50) -> list[dict[str, Any]]:
    return [job_dict(j) for j in await ctx.db.scalars(select(PrintJob).order_by(PrintJob.created_at.desc()).limit(limit))]


@router.get("/labels/jobs/{job_id}/output", tags=["Etiketten"], summary="Druckdaten als PDF, PNG, SVG oder ZPL", response_class=Response)
async def job_output(ctx: C, job_id: uuid.UUID, format: Literal["pdf", "png", "svg", "zpl"] = "pdf") -> Response:
    content, mime = labels.job_output(ctx, await labels.get_job(ctx, job_id), format)
    return Response(content, media_type=mime, headers={"Content-Disposition": f'inline; filename="Etiketten.{format}"', "Cache-Control": "private, no-store"})


class ReprintIn(BaseModel):
    printer_id: uuid.UUID | None = None


@router.post("/labels/jobs/{job_id}/reprint", status_code=201, tags=["Etiketten"], summary="Nachdrucken")
async def reprint(ctx: C, job_id: uuid.UUID, data: ReprintIn) -> dict[str, Any]:
    job = await labels.reprint(ctx, job_id, data.printer_id)
    if job.printer_id:
        ctx.later("print_job", job_id=str(job.id), household_id=str(ctx.hid))
    return job_dict(job)


class PrinterIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["ipp", "zpl"]
    uri: str = Field(min_length=3, max_length=300)
    dpi: Literal[203, 300, 600] = 203
    active: bool = True
    is_default: bool = False


def printer_dict(p: Printer) -> dict[str, Any]:
    return {"id": p.id, "name": p.name, "kind": p.kind, "uri": p.uri, "dpi": p.dpi, "active": p.active, "is_default": p.is_default}


@router.get("/printers", tags=["Etiketten"], summary="Drucker")
async def list_printers(ctx: C) -> list[dict[str, Any]]:
    return [printer_dict(p) for p in await ctx.db.scalars(select(Printer).order_by(Printer.is_default.desc(), Printer.name))]


async def _save_printer(ctx: Any, data: PrinterIn, row: Printer | None) -> dict[str, Any]:
    printing.parse_uri(data.kind, data.uri)
    if data.is_default:
        await ctx.db.execute(update(Printer).values(is_default=False))
    if row is None:
        row = Printer(household_id=ctx.hid)
        ctx.db.add(row)
    for key, value in data.model_dump().items():
        setattr(row, key, value)
    ctx.audit("printer.save", "printer", row.id, name=data.name)
    await ctx.db.flush()
    await ctx.changed("labels")
    return printer_dict(row)


@router.post("/printers", status_code=201, tags=["Etiketten"], summary="Drucker anlegen")
async def create_printer(ctx: Admin, data: PrinterIn) -> dict[str, Any]:
    return await _save_printer(ctx, data, None)


async def _printer(ctx: Any, printer_id: uuid.UUID) -> Printer:
    row = await ctx.db.scalar(select(Printer).where(Printer.id == printer_id))
    if row is None:
        raise NotFound("Diesen Drucker gibt es nicht.")
    return row


@router.put("/printers/{printer_id}", tags=["Etiketten"], summary="Drucker ändern")
async def update_printer(ctx: Admin, printer_id: uuid.UUID, data: PrinterIn) -> dict[str, Any]:
    return await _save_printer(ctx, data, await _printer(ctx, printer_id))


@router.delete("/printers/{printer_id}", status_code=204, tags=["Etiketten"], summary="Drucker entfernen")
async def delete_printer(ctx: Admin, printer_id: uuid.UUID) -> None:
    await ctx.db.delete(await _printer(ctx, printer_id))
    await ctx.changed("labels")


@router.post("/printers/{printer_id}/test", status_code=201, tags=["Etiketten"], summary="Testetikett drucken")
async def test_printer(ctx: Admin, printer_id: uuid.UUID) -> dict[str, Any]:
    printer = await _printer(ctx, printer_id)
    tpl = render.json_template(await labels.template(ctx, None))
    job = PrintJob(household_id=ctx.hid, printer_id=printer.id, title="Testetikett", template=tpl, labels=[labels.sample(ctx)], copies=1, status="queued", user_id=ctx.uid)
    ctx.db.add(job)
    await ctx.db.flush()
    ctx.later("print_job", job_id=str(job.id), household_id=str(ctx.hid))
    return job_dict(job)
