"""Haushalte, Mitglieder, Einladungen und Grundausstattung."""

import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..context import Ctx
from ..db import scope_to, utcnow
from ..errors import Conflict, Forbidden, Invalid, NotFound
from ..labels.templates import BUILTIN_TEMPLATES
from ..models import (
    Category,
    EphemeralState,
    Household,
    Invitation,
    LabelTemplate,
    Location,
    LoginSession,
    Membership,
    NumberRange,
    Passkey,
    ShoppingList,
    User,
)
from ..security import hash_password, new_token, pop_state, put_state, token_hash
from . import automations
from .numbers import DEFAULT_RANGES

DEFAULT_LOCATIONS = [
    ("Kühlschrank", "fridge"), ("Gefrierschrank", "freezer"), ("Vorratsschrank", "pantry"), ("Vorratsraum", "pantry"),
    ("Küche", "room"), ("Keller", "room"), ("Getränke", "drinks"),
]
# Name, Art, Symbol, Reihenfolge im Supermarkt, Warnfrist
DEFAULT_CATEGORIES = [
    ("Obst & Gemüse", "food", "apple", 10, 2), ("Brot & Backwaren", "food", "croissant", 20, 1),
    ("Fleisch & Wurst", "food", "beef", 30, 2), ("Fisch", "food", "fish", 35, 1), ("Milch & Eier", "food", "milk", 40, 3),
    ("Käse", "food", "cheese", 45, 5), ("Tiefkühl", "food", "snowflake", 90, 30), ("Nudeln, Reis & Getreide", "food", "wheat", 50, 30),
    ("Konserven & Gläser", "food", "soup", 55, 30), ("Backen & Süßen", "food", "cake", 60, 30),
    ("Gewürze, Öle & Saucen", "food", "flask", 65, 30), ("Frühstück & Aufstriche", "food", "coffee", 70, 14),
    ("Süßes & Snacks", "food", "cookie", 75, 14), ("Getränke", "food", "cup", 80, 30), ("Fertiggerichte", "food", "utensils", 85, 5),
    ("Tierbedarf", "food", "paw", 120, 30), ("Baby & Kind", "food", "baby", 125, 14),
    ("Reinigung", "household", "spray", 100, None), ("Papier & Hygiene", "household", "scroll", 105, None),
    ("Körperpflege", "household", "bath", 110, None), ("Verbrauchsmaterial", "household", "battery", 130, None),
    ("Elektronik", "item", "monitor", 200, None), ("Werkzeug", "item", "wrench", 210, None),
    ("Möbel & Einrichtung", "item", "sofa", 220, None), ("Küchengeräte", "item", "utensils", 230, None),
    ("Dokumente", "item", "file", 240, None), ("Persönliches", "item", "shirt", 250, None),
]
MODULES = ["food", "items", "shopping", "recipes", "mealplan", "labels", "analytics", "assistant", "automations"]


async def create_household(db: AsyncSession, user: User, name: str, *, timezone: str = "Europe/Berlin", currency: str = "EUR",
                           locale: str = "de-DE") -> Household:
    name = " ".join(name.split())
    if not name:
        raise Invalid("Der Haushalt braucht einen Namen.", field="name")
    household = Household(name=name[:120], timezone=timezone, currency=currency, locale=locale,
                          modules=dict.fromkeys(MODULES, True), settings={"mcp_direct_writes": False})
    db.add(household)
    await db.flush()
    db.add(Membership(user_id=user.id, household_id=household.id, role="admin"))
    scope_to(db, household.id)
    for index, (label, kind) in enumerate(DEFAULT_LOCATIONS):
        db.add(Location(household_id=household.id, name=label, kind=kind, sort=(index + 1) * 10))
    for label, kind, icon, order, warn in DEFAULT_CATEGORIES:
        db.add(Category(household_id=household.id, name=label, kind=kind, icon=icon, aisle_order=order, warn_days=warn))
    for key, label, prefix in DEFAULT_RANGES:
        db.add(NumberRange(household_id=household.id, key=key, label=label, prefix=prefix))
    for index, template in enumerate(BUILTIN_TEMPLATES):
        db.add(LabelTemplate(household_id=household.id, is_default=index == 0, **template))
    db.add(ShoppingList(household_id=household.id, name="Einkauf", sort=10))
    db.add_all(automations.seed(household, user.id))
    await db.flush()
    return household


async def members(ctx: Ctx) -> list[Membership]:
    return list(await ctx.db.scalars(select(Membership).where(Membership.household_id == ctx.hid).order_by(Membership.created_at)))


async def _admins(ctx: Ctx) -> int:
    return await ctx.db.scalar(
        select(func.count(Membership.id)).join(User, User.id == Membership.user_id)
        .where(Membership.household_id == ctx.hid, Membership.role == "admin", User.is_active)
    ) or 0


async def account_details(ctx: Ctx) -> dict[uuid.UUID, dict[str, Any]]:
    """Angaben für die Nutzerverwaltung: letzte Aktivität, Geräte, Anmeldearten, Zuständigkeit."""
    ids = [m.user_id for m in await members(ctx)]
    logins = {u: (seen, n) for u, seen, n in await ctx.db.execute(
        select(LoginSession.user_id, func.max(LoginSession.last_seen_at), func.count()).where(LoginSession.user_id.in_(ids), LoginSession.expires_at > utcnow()).group_by(LoginSession.user_id))}
    keys: dict[uuid.UUID, int] = {u: n for u, n in await ctx.db.execute(select(Passkey.user_id, func.count()).where(Passkey.user_id.in_(ids)).group_by(Passkey.user_id))}
    foreign = await _foreign(ctx, ids)
    return {u: {"last_seen_at": logins.get(u, (None, 0))[0], "devices": logins.get(u, (None, 0))[1], "passkeys": keys.get(u, 0),
                "manageable": u != ctx.uid and u not in foreign} for u in ids}


async def _foreign(ctx: Ctx, ids: list[uuid.UUID]) -> set[uuid.UUID]:
    """Konten, die auch zu Haushalten gehören, die diese Person nicht verwaltet."""
    mine = select(Membership.household_id).where(Membership.user_id == ctx.uid, Membership.role == "admin")
    return set(await ctx.db.scalars(select(Membership.user_id).where(Membership.user_id.in_(ids), Membership.household_id.not_in(mine))))


async def _managed(ctx: Ctx, user_id: uuid.UUID) -> User:
    """Eingriffe in ein Konto wirken in allen Haushalten; erlaubt nur, wer sie alle verwaltet."""
    ctx.require_admin()
    member = await ctx.db.scalar(select(Membership).where(Membership.household_id == ctx.hid, Membership.user_id == user_id))
    if member is None:
        raise NotFound("Diese Person gehört nicht zum Haushalt.")
    if user_id == ctx.uid:
        raise Conflict("Das eigene Konto änderst du unter „Konto und Sicherheit“.")
    if await _foreign(ctx, [user_id]):
        raise Forbidden("Diese Person gehört auch zu einem Haushalt, den du nicht verwaltest. Du kannst hier nur Rolle und Zugehörigkeit ändern.")
    return member.user


async def create_member(ctx: Ctx, name: str, email: str, role: str) -> tuple[User, str]:
    """Legt ein Konto ohne Passwort an; die Person setzt es über den Einmallink selbst."""
    ctx.require_admin()
    user = await create_user(ctx.db, email, name, None)
    ctx.db.add(Membership(user_id=user.id, household_id=ctx.hid, role=role))
    await ctx.db.flush()
    ctx.audit("member.create", "user", user.id, role=role)
    return user, await password_link(ctx.db, user)


async def password_link(db: AsyncSession, user: User, hours: int = 72) -> str:
    """Neuer Einmallink; ein früherer wird ungültig."""
    token = new_token()
    await db.execute(delete(EphemeralState).where(EphemeralState.key.like("password:%"), EphemeralState.data["user_id"].astext == str(user.id)))
    await put_state(db, f"password:{token_hash(token).hex()}", {"user_id": str(user.id)}, minutes=hours * 60)
    return token


async def reset_password(ctx: Ctx, user_id: uuid.UUID) -> str:
    user = await _managed(ctx, user_id)
    if not user.is_active:
        raise Conflict("Das Konto ist gesperrt. Entsperre es zuerst.")
    ctx.audit("member.password_link", "user", user.id)
    return await password_link(ctx.db, user)


async def set_password(db: AsyncSession, token: str, password: str) -> User:
    hashed = hash_password(password)  # zuerst prüfen, damit ein zu kurzes Passwort den Link nicht verbraucht
    state = await pop_state(f"password:{token_hash(token).hex()}")
    user = await db.get(User, uuid.UUID(state["user_id"])) if state else None
    if user is None or not user.is_active:
        raise NotFound("Dieser Link ist ungültig oder abgelaufen.")
    user.password_hash = hashed
    await db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    return user


async def set_active(ctx: Ctx, user_id: uuid.UUID, active: bool) -> None:
    await ctx.db.execute(select(Household.id).where(Household.id == ctx.hid).with_for_update())
    user = await _managed(ctx, user_id)
    user.is_active = active
    if not active:
        await ctx.db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    ctx.audit("member.unlock" if active else "member.lock", "user", user.id)


async def sign_out_member(ctx: Ctx, user_id: uuid.UUID) -> None:
    user = await _managed(ctx, user_id)
    await ctx.db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    ctx.audit("member.signout", "user", user.id)


async def set_role(ctx: Ctx, user_id: uuid.UUID, role: str | None) -> None:
    """Rolle ändern oder (role=None) Mitglied entfernen."""
    if user_id != ctx.uid or role is not None:
        ctx.require_admin()
    # Sperrt den Haushalt, damit sich zwei Administratoren nicht gleichzeitig gegenseitig entfernen
    await ctx.db.execute(select(Household.id).where(Household.id == ctx.hid).with_for_update())
    member = await ctx.db.scalar(select(Membership).where(Membership.household_id == ctx.hid, Membership.user_id == user_id))
    if member is None:
        raise NotFound("Diese Person gehört nicht zum Haushalt.")
    if member.role == "admin" and member.user.is_active and role != "admin" and await _admins(ctx) <= 1:
        raise Conflict("Der Haushalt braucht mindestens einen Administrator.")
    if role is None:
        from ..models import ApiToken, OAuthGrant

        for model in (ApiToken, OAuthGrant):
            await ctx.db.execute(update(model).where(model.user_id == user_id).values(revoked_at=utcnow()))
        for login in await ctx.db.scalars(select(LoginSession).where(LoginSession.user_id == user_id, LoginSession.household_id == ctx.hid)):
            login.household_id = None
        await ctx.db.delete(member)
    elif role in ("admin", "member", "viewer"):
        member.role = role
    else:
        raise Invalid("Unbekannte Rolle.")
    ctx.audit("member.role", "user", user_id, role=role)


async def invite(ctx: Ctx, role: str, email: str | None) -> tuple[Invitation, str]:
    ctx.require_admin()
    if role not in ("admin", "member", "viewer"):
        raise Invalid("Unbekannte Rolle.")
    token = new_token()
    row = Invitation(household_id=ctx.hid, email=(email or "").lower() or None, role=role, token_hash=token_hash(token),
                     created_by=ctx.uid, expires_at=utcnow() + timedelta(days=7))
    ctx.db.add(row)
    await ctx.db.flush()
    ctx.audit("member.invite", "invitation", row.id, role=role)
    return row, token


async def find_invitation(db: AsyncSession, token: str) -> Invitation:
    """Erwartet eine Session mit unscoped=True."""
    row = await db.scalar(select(Invitation).where(Invitation.token_hash == token_hash(token)).with_for_update())
    if row is None or row.accepted_at or row.expires_at < utcnow():
        raise NotFound("Diese Einladung ist ungültig oder abgelaufen.")
    return row


async def accept(db: AsyncSession, token: str, user: User) -> uuid.UUID:
    row = await find_invitation(db, token)
    if row.email and row.email != user.email.lower():
        raise Forbidden("Diese Einladung gilt für eine andere E-Mail-Adresse.")
    exists = await db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.household_id == row.household_id))
    if not exists:
        db.add(Membership(user_id=user.id, household_id=row.household_id, role=row.role))
    row.accepted_at = utcnow()
    await db.flush()
    return row.household_id


async def create_user(db: AsyncSession, email: str, name: str, password: str | None, **extra: Any) -> User:
    email = email.strip().lower()
    if await db.scalar(select(User.id).where(User.email == email)):
        raise Conflict("Für diese E-Mail-Adresse gibt es bereits ein Konto.", field="email")
    if not name.strip():
        raise Invalid("Bitte gib einen Namen an.", field="name")
    user = User(email=email, name=" ".join(name.split())[:120], password_hash=hash_password(password) if password else None, **extra)
    db.add(user)
    await db.flush()
    return user
