"""Benachrichtigungen: In-App, Web-Push und optional E-Mail. Ruhezeiten verschieben nur die Zustellung nach außen."""

import asyncio
import json
import logging
import smtplib
import uuid
from datetime import datetime, time
from email.message import EmailMessage
from typing import Any
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..context import Ctx
from ..db import utcnow
from ..models import AppSecret, Membership, Notification, PushSubscription, User
from ..security import decrypt, encrypt

log = logging.getLogger("inventra.notify")
KINDS = {"expiry": "Haltbarkeit", "stock": "Mindestbestand", "warranty": "Garantie und Wartung", "automation": "Automatisierungen", "approval": "Freigaben", "system": "System"}
DEFAULT_PREFS: dict[str, Any] = {"push": True, "email": False, "muted": [], "quiet_from": "22:00", "quiet_to": "07:00", "quiet": True}


def prefs(user: User) -> dict[str, Any]:
    return DEFAULT_PREFS | (user.prefs.get("notifications") or {})


async def send(ctx: Ctx, *, kind: str, title: str, body: str = "", link: str = "", dedupe: str, user_id: uuid.UUID | None = None) -> int:
    """Legt je Empfänger höchstens eine Nachricht je dedupe-Schlüssel an."""
    stmt = select(Membership).where(Membership.household_id == ctx.hid)
    if user_id:
        stmt = stmt.where(Membership.user_id == user_id)
    created = 0
    for member in (await ctx.db.scalars(stmt)).all():
        if kind in prefs(member.user)["muted"]:
            continue
        from ..db import uuid7

        result = await ctx.db.execute(insert(Notification).values(
            id=uuid7(), household_id=ctx.hid, user_id=member.user_id, kind=kind, title=title[:200], body=body[:2000], link=link[:300], dedupe_key=f"{ctx.hid}:{dedupe}"[:200],
        ).on_conflict_do_nothing(index_elements=["user_id", "dedupe_key"]).returning(Notification.id))
        created += result.scalar() is not None
    if created:
        await ctx.changed("notifications")
    return created


def in_quiet_hours(p: dict[str, Any], tz: str) -> bool:
    if not p.get("quiet"):
        return False
    now = datetime.now(ZoneInfo(tz)).time()
    try:
        start, end = time.fromisoformat(p["quiet_from"]), time.fromisoformat(p["quiet_to"])
    except (ValueError, KeyError):
        return False
    return start <= now < end if start <= end else now >= start or now < end


async def vapid_key(db: AsyncSession) -> Vapid02:
    """Schlüsselpaar entsteht einmalig und liegt verschlüsselt in der Datenbank."""
    row = await db.get(AppSecret, "vapid")
    pem = decrypt(row.ciphertext) if row else None
    if pem is None:
        key = ec.generate_private_key(ec.SECP256R1())
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
        await db.execute(insert(AppSecret).values(key="vapid", ciphertext=encrypt(pem)).on_conflict_do_nothing())
        await db.flush()
        row = await db.scalar(select(AppSecret).where(AppSecret.key == "vapid"))
        pem = decrypt(row.ciphertext) if row else pem
    return Vapid02.from_pem((pem or "").encode())


async def vapid_public(db: AsyncSession) -> str:
    import base64

    key = await vapid_key(db)
    raw = key.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


async def deliver_pending(db: AsyncSession) -> int:
    """Erwartet unscoped=True. Stellt Nachrichten der letzten 24 Stunden zu, sobald die Ruhezeit vorbei ist."""
    from datetime import timedelta

    from ..models import Household

    rows = (await db.execute(select(Notification, User, Household).join(User, User.id == Notification.user_id).join(Household, Household.id == Notification.household_id)
            .where(Notification.delivered_at.is_(None), Notification.read_at.is_(None), Notification.created_at > utcnow() - timedelta(hours=24))
            .order_by(Notification.created_at).limit(200).with_for_update(of=Notification, skip_locked=True))).all()
    vapid, sent = None, 0
    for note, user, household in rows:
        p = prefs(user)
        if in_quiet_hours(p, household.timezone):
            continue
        if p["push"]:
            vapid = vapid or await vapid_key(db)
            for sub in (await db.scalars(select(PushSubscription).where(PushSubscription.user_id == user.id))).all():
                problem = await _push(vapid, sub, title=note.title, body=note.body, link=note.link, tag=str(note.id))
                if problem is None:
                    sent += 1
                elif problem == GONE:
                    await db.delete(sub)
        if p["email"] and get_settings().smtp_host:
            await asyncio.to_thread(_mail, user.email, note.title, f"{note.body}\n\n{get_settings().public_url}{note.link}")
        note.delivered_at = utcnow()
    return sent


PUSH_HOSTS = (".push.apple.com", "fcm.googleapis.com", ".push.services.mozilla.com", ".notify.windows.com")


def push_endpoint_ok(endpoint: str) -> bool:
    from urllib.parse import urlsplit

    parts = urlsplit(endpoint)
    host = parts.hostname or ""
    return parts.scheme == "https" and any(host == h or (h.startswith(".") and host.endswith(h)) for h in PUSH_HOSTS)


GONE = "Das Gerät hat Mitteilungen inzwischen abgemeldet. Schalte sie dort aus und wieder ein."


async def _push(vapid: Vapid02, sub: PushSubscription, *, title: str, body: str, link: str, tag: str) -> str | None:
    """Stellt eine Nachricht zu. Ergebnis ist None oder der Grund des Scheiterns in verständlichen Worten."""
    payload = json.dumps({"title": title, "body": body, "link": link, "tag": tag})
    subject = get_settings().vapid_subject or get_settings().public_url
    try:
        await asyncio.to_thread(webpush, {"endpoint": sub.endpoint, "keys": sub.keys}, payload, vapid_private_key=vapid, vapid_claims={"sub": subject}, ttl=43200, timeout=10)
    except WebPushException as exc:
        status = exc.response.status_code if exc.response is not None else 0
        if status in (404, 410):
            return GONE
        log.warning("Push fehlgeschlagen: HTTP %s %s", status, (exc.response.text or "")[:200].replace("\n", " ") if exc.response is not None else "")
        if status in (400, 401, 403):
            return f"Der Push-Dienst hat die Anmeldung dieses Geräts abgelehnt (HTTP {status}). Schalte Mitteilungen aus und wieder ein."
        return f"Der Push-Dienst hat nicht wie erwartet geantwortet (HTTP {status or 'ohne Antwort'}). Versuche es später erneut."
    except OSError:
        log.warning("Push-Dienst nicht erreichbar")
        return "Der Server erreicht den Push-Dienst nicht. Prüfe seine Internetverbindung."
    except ValueError:
        log.warning("Push-Anmeldung mit ungültigen Schlüsseln")
        return GONE
    log.info("Push angenommen von %s", sub.endpoint.split("/")[2])
    return None


async def push_test(ctx: Ctx, endpoint: str | None = None) -> dict[str, Any]:
    """Sendet sofort und ohne Ruhezeit an die eigenen Geräte und meldet je Gerät das Ergebnis."""
    stmt = select(PushSubscription).where(PushSubscription.user_id == ctx.uid)
    subs = (await ctx.db.scalars(stmt.where(PushSubscription.endpoint == endpoint) if endpoint else stmt)).all()
    vapid = await vapid_key(ctx.db) if subs else None
    problems = []
    for sub in subs:
        problem = await _push(vapid, sub, title="Mitteilungen sind eingerichtet", body="So meldet sich Inventra auf diesem Gerät.", link="/mitteilungen", tag="test")
        if problem:
            problems.append(problem)
        if problem == GONE:
            await ctx.db.delete(sub)
    return {"devices": len(subs), "sent": len(subs) - len(problems), "problem": problems[0] if problems else None if subs else "Dieses Gerät ist auf dem Server nicht angemeldet. Schalte Mitteilungen aus und wieder ein."}


# Gelöschte Mitteilungen bleiben ohne Inhalt als Merker stehen, damit Automatisierungen dieselbe Meldung nicht neu anlegen.
DELETED = "deleted"


async def remove(ctx: Ctx, ids: list[uuid.UUID] | None) -> int:
    now = utcnow()
    stmt = update(Notification).where(Notification.user_id == ctx.uid, Notification.kind != DELETED).values(
        kind=DELETED, title="", body="", link="", read_at=func.coalesce(Notification.read_at, now), delivered_at=func.coalesce(Notification.delivered_at, now))
    result = await ctx.db.execute(stmt.where(Notification.id.in_(ids)) if ids is not None else stmt)
    await ctx.changed("notifications")
    return int(result.rowcount or 0)  # type: ignore[attr-defined]


def _mail(to: str, subject: str, body: str) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.smtp_from or s.smtp_user, to, subject.replace("\n", " ")
    msg.set_content(body)
    try:
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
            smtp.starttls()
            if s.smtp_user:
                smtp.login(s.smtp_user, s.smtp_password)
            smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as exc:
        log.warning("E-Mail nicht zugestellt: %s", type(exc).__name__)
