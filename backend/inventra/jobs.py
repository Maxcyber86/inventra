"""Hintergrundaufträge. Jeder Auftrag ist wiederholbar, ohne doppelt zu wirken."""

import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Any

from procrastinate import RetryStrategy
from sqlalchemy import select, update

from .context import Ctx
from .db import session_scope, utcnow
from .errors import AppError, Invalid, Unavailable
from .models import Automation, Household, Membership, PrintJob, Receipt
from .queue import app, enqueue

log = logging.getLogger("inventra.jobs")


@asynccontextmanager
async def system_ctx(household_id: uuid.UUID, user_id: uuid.UUID | None = None) -> AsyncIterator[Ctx]:
    async with session_scope(household_id) as db:
        household = await db.get(Household, household_id)
        if household is None:
            raise AppError("Der Haushalt existiert nicht mehr.")
        user = None
        if user_id:
            member = await db.scalar(select(Membership).where(Membership.user_id == user_id, Membership.household_id == household_id))
            user = member.user if member else None
        ctx = Ctx(db=db, household=household, user=user, role="admin", source="system")
        yield ctx
    for name, kwargs in ctx.after_commit:
        await enqueue(name, queue="print" if name == "print_job" else "default", **kwargs)


async def _households() -> list[uuid.UUID]:
    async with session_scope(unscoped=True) as db:
        return list(await db.scalars(select(Household.id)))


@app.task(name="read_receipt", queue="default", retry=RetryStrategy(max_attempts=2, wait=20, retry_exceptions={Unavailable}))
async def read_receipt(receipt_id: str, household_id: str, user_id: str | None = None) -> None:
    from .ai import vision
    from .jsonutil import plain
    from .services import files, purchasing

    hid = uuid.UUID(household_id)
    async with system_ctx(hid, uuid.UUID(user_id) if user_id else None) as ctx:
        receipt = await ctx.db.scalar(select(Receipt).where(Receipt.id == uuid.UUID(receipt_id)))
        if receipt is None or receipt.status != "pending" or not receipt.asset_id:
            return
        asset, data = await files.read(ctx, receipt.asset_id)
        try:
            parsed = await vision.read_receipt(ctx, data, asset.mime)
        except AppError as exc:
            receipt.status, receipt.error = "failed", exc.message
        else:
            receipt.parsed, receipt.fingerprint, receipt.status = plain(parsed), parsed["fingerprint"], "ready"
            if duplicate := await purchasing.find_duplicate(ctx, receipt):
                receipt.parsed = receipt.parsed | {"duplicate_of": str(duplicate.id), "duplicate_date": duplicate.updated_at.date().isoformat()}
        await ctx.changed("receipts")


@app.task(name="print_job", queue="print", retry=RetryStrategy(max_attempts=4, exponential_wait=8))
async def print_job(job_id: str, household_id: str) -> None:
    from .labels import printing
    from .models import Printer
    from .services import labels

    hid, jid = uuid.UUID(household_id), uuid.UUID(job_id)
    async with system_ctx(hid) as ctx:
        job = await ctx.db.scalar(select(PrintJob).where(PrintJob.id == jid).with_for_update())
        if job is None or job.status in ("done", "ready"):
            return
        printer = await ctx.db.scalar(select(Printer).where(Printer.id == job.printer_id)) if job.printer_id else None
        if printer is None:
            job.status, job.error = "failed", "Der Drucker wurde entfernt."
            await ctx.changed("printjobs")
            return
        job.status, job.attempts = "printing", job.attempts + 1
        payload, _ = labels.job_output(ctx, job, "zpl" if printer.kind == "zpl" else "pdf", printer.dpi)
        kind, uri, title, attempts = printer.kind, printer.uri, job.title, job.attempts
        await ctx.changed("printjobs")
    error = None
    try:
        await printing.send(kind, uri, payload, title)
    except AppError as exc:
        error = exc
    async with system_ctx(hid) as ctx:
        final = error is None or attempts >= 4 or isinstance(error, Invalid)
        await ctx.db.execute(update(PrintJob).where(PrintJob.id == jid).values(status="done" if error is None else "failed" if final else "queued", error=error.message if error else ""))
        if error and final:
            from .services import notifications

            await notifications.send(ctx, kind="system", title="Etikett nicht gedruckt", body=f"{title}: {error.message}", link="/etiketten", dedupe=f"print:{job_id}:{attempts}")
        await ctx.changed("printjobs")
    if error and not final:
        raise error


@app.task(name="webhook", queue="default", retry=RetryStrategy(max_attempts=5, exponential_wait=10))
async def webhook(household_id: str, automation_id: str, key: str, events: list[dict[str, Any]]) -> None:
    from .services import automations

    async with system_ctx(uuid.UUID(household_id)) as ctx:
        status = await automations.call_webhook(ctx, uuid.UUID(automation_id), key, events)
    if status >= 500 or status == 429:
        raise Unavailable(f"Der Webhook antwortete mit HTTP {status}.")
    if status >= 300:
        log.warning("Webhook %s antwortete mit HTTP %s", automation_id, status)


@app.periodic(cron="* * * * *")
@app.task(name="tick", queue="default", queueing_lock="tick", lock="tick")
async def tick(timestamp: int) -> None:
    """Minütlich: Automatisierungen auswerten, Benachrichtigungen zustellen, liegen gebliebene Aufträge aufgreifen."""
    from .services import automations, notifications

    for hid in await _households():
        try:
            async with system_ctx(hid) as ctx:
                ids = list(await ctx.db.scalars(select(Automation.id).where(Automation.active.is_(True))))
            for automation_id in ids:
                async with system_ctx(hid) as ctx:
                    row = await ctx.db.scalar(select(Automation).where(Automation.id == automation_id, Automation.active.is_(True)))
                    if row:
                        await automations.run(ctx, row)
        except Exception:
            log.exception("Automatisierungen für Haushalt %s fehlgeschlagen", hid)
    async with session_scope(unscoped=True) as db:
        await notifications.deliver_pending(db)
        waiting = [(j.id, j.household_id) for j in await db.scalars(select(PrintJob).where(PrintJob.status.in_(("queued", "printing")), PrintJob.updated_at < utcnow() - timedelta(minutes=10)))]
        receipts = [(r.id, r.household_id, r.created_by) for r in await db.scalars(select(Receipt).where(Receipt.status == "pending", Receipt.updated_at < utcnow() - timedelta(minutes=10)))]
        await db.execute(update(PrintJob).where(PrintJob.id.in_([j for j, _ in waiting])).values(updated_at=utcnow()))
        await db.execute(update(Receipt).where(Receipt.id.in_([r for r, _, _ in receipts])).values(updated_at=utcnow()))
    for job_id, hid in waiting:
        await enqueue("print_job", queue="print", job_id=str(job_id), household_id=str(hid))
    for receipt_id, hid, uid in receipts:
        await enqueue("read_receipt", receipt_id=str(receipt_id), household_id=str(hid), user_id=str(uid) if uid else None)


@app.periodic(cron="17 3 * * *")
@app.task(name="nightly", queue="default", queueing_lock="nightly", lock="nightly")
async def nightly(timestamp: int) -> None:
    from .services import housekeeping, shopping

    for hid in await _households():
        try:
            async with system_ctx(hid) as ctx:
                await shopping.renew_recurring(ctx)
                await housekeeping.clean_household(ctx)
        except Exception:
            log.exception("Nachtlauf für Haushalt %s fehlgeschlagen", hid)
    async with session_scope(unscoped=True) as db:
        await housekeeping.clean_global(db)
