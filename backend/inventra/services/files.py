"""Dateiablage: Prüfung, Entfernen von Metadaten, Verkleinerung, Ausgabe in WebP."""

import hashlib
import io
import uuid
import warnings
from datetime import timedelta
from pathlib import Path

import anyio
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select

from ..config import get_settings
from ..context import Ctx
from ..db import utcnow, uuid7
from ..errors import Invalid, NotFound
from ..models import Asset

Image.MAX_IMAGE_PIXELS = 60_000_000
THUMB = 480
MAX_EDGE = 1800


def asset_path(household_id: uuid.UUID, asset_id: uuid.UUID, suffix: str = "") -> Path:
    return get_settings().data_dir / "assets" / str(household_id) / f"{asset_id}{suffix}"


def _process_image(data: bytes) -> tuple[bytes, bytes, int, int]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                if probe.format not in ("JPEG", "PNG", "WEBP", "GIF", "MPO"):
                    raise Invalid("Bitte ein Bild als JPEG, PNG oder WebP hochladen.")
                image = ImageOps.exif_transpose(probe) or probe
                image = image.convert("RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise Invalid("Die Datei ist kein lesbares Bild.") from exc
    image.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
    full, small = io.BytesIO(), io.BytesIO()
    image.save(full, "WEBP", quality=84, method=4)  # ohne EXIF, GPS oder Farbprofil
    thumb = image.copy()
    thumb.thumbnail((THUMB, THUMB), Image.Resampling.LANCZOS)
    thumb.save(small, "WEBP", quality=80, method=4)
    return full.getvalue(), small.getvalue(), image.width, image.height


async def store(
    ctx: Ctx, data: bytes, purpose: str, *, filename: str = "", source: str = "upload", source_url: str | None = None,
    attribution: str | None = None, keep_days: int | None = None,
) -> Asset:
    ctx.require_write()
    if not data:
        raise Invalid("Die Datei ist leer.")
    if len(data) > get_settings().max_upload_mb * 1024 * 1024:
        raise Invalid(f"Die Datei ist größer als {get_settings().max_upload_mb} MB.")
    asset = Asset(
        id=uuid7(), household_id=ctx.hid, purpose=purpose, filename=Path(filename).name[:200], source=source,
        source_url=source_url, attribution=attribution, created_by=ctx.uid, sha256=hashlib.sha256(data).hexdigest(),
        mime="", size=0, expires_at=utcnow() + timedelta(days=keep_days) if keep_days else None,
    )
    folder = asset_path(ctx.hid, asset.id).parent
    await anyio.Path(folder).mkdir(parents=True, exist_ok=True)
    if data[:5] == b"%PDF-":
        if purpose not in ("document", "receipt"):
            raise Invalid("Hier wird ein Bild erwartet, kein PDF.")
        asset.mime, asset.size = "application/pdf", len(data)
        await anyio.Path(asset_path(ctx.hid, asset.id)).write_bytes(data)
    else:
        full, small, width, height = await anyio.to_thread.run_sync(_process_image, data)
        asset.mime, asset.size, asset.width, asset.height = "image/webp", len(full), width, height
        await anyio.Path(asset_path(ctx.hid, asset.id)).write_bytes(full)
        await anyio.Path(asset_path(ctx.hid, asset.id, ".thumb")).write_bytes(small)
    ctx.db.add(asset)
    await ctx.db.flush()
    return asset


async def get(ctx: Ctx, asset_id: uuid.UUID) -> Asset:
    asset = await ctx.db.scalar(select(Asset).where(Asset.id == asset_id))
    if asset is None:
        raise NotFound("Diese Datei gibt es nicht.")
    return asset


async def read(ctx: Ctx, asset_id: uuid.UUID) -> tuple[Asset, bytes]:
    asset = await get(ctx, asset_id)
    path = anyio.Path(asset_path(ctx.hid, asset.id))
    if not await path.exists():
        raise NotFound("Die Datei fehlt im Speicher.")
    return asset, await path.read_bytes()


async def remove(ctx: Ctx, asset: Asset) -> None:
    for suffix in ("", ".thumb"):
        await anyio.Path(asset_path(ctx.hid, asset.id, suffix)).unlink(missing_ok=True)
    await ctx.db.delete(asset)
