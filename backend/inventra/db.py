"""Datenbankzugriff und Mandantentrennung.

Jede Session trägt eine household_id. Ein ORM-Hook ergänzt bei allen SELECT/UPDATE/DELETE auf
haushaltsbezogene Tabellen automatisch den Filter; ein Flush-Hook verhindert Schreibzugriffe auf fremde
Haushalte. Sessions ohne Haushalt müssen das ausdrücklich über `unscoped=True` anfordern.
"""

import json
import os
import secrets
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from .config import get_settings
from .models import Base, HouseholdScoped

_engine: AsyncEngine | None = None
_maker: async_sessionmaker[AsyncSession] | None = None


class TenantViolation(RuntimeError):
    pass


def uuid7() -> uuid.UUID:
    ms = time.time_ns() // 1_000_000
    value = (ms & ((1 << 48) - 1)) << 80 | 0x7 << 76 | secrets.randbits(12) << 64 | 0b10 << 62
    return uuid.UUID(int=value | secrets.randbits(62))


def utcnow() -> datetime:
    return datetime.now(UTC)


def engine() -> AsyncEngine:
    global _engine, _maker
    if _engine is None:
        _engine = create_async_engine(
            get_settings().database_url,
            pool_size=int(os.environ.get("INVENTRA_DB_POOL", "10")),
            max_overflow=10,
            pool_pre_ping=True,
        )
        _maker = async_sessionmaker(_engine, expire_on_commit=False)
    return _engine


async def dispose() -> None:
    global _engine, _maker
    if _engine is not None:
        await _engine.dispose()
    _engine = _maker = None


@asynccontextmanager
async def session_scope(household_id: uuid.UUID | None = None, *, unscoped: bool = False) -> AsyncIterator[AsyncSession]:
    """Eine Transaktion. Commit bei Erfolg, Rollback bei Fehlern."""
    engine()
    assert _maker is not None
    async with _maker() as session:
        session.info["household_id"] = household_id
        session.info["unscoped"] = unscoped
        try:
            yield session
            await session.commit()
        except BaseException:
            await session.rollback()
            raise


def scope_to(session: AsyncSession, household_id: uuid.UUID) -> None:
    session.info["household_id"] = household_id
    session.info["unscoped"] = False


@event.listens_for(Session, "do_orm_execute")
def _tenant_filter(state: ORMExecuteState) -> None:
    info = state.session.info
    if info.get("unscoped") or state.is_column_load or state.is_relationship_load:
        return
    household_id = info.get("household_id")
    if household_id is None:
        mappers = [m for m in state.all_mappers if issubclass(m.class_, HouseholdScoped)]
        if mappers:
            raise TenantViolation(f"Zugriff ohne Haushalt auf {mappers[0].class_.__name__}")
        return
    state.statement = state.statement.options(
        with_loader_criteria(
            HouseholdScoped,
            lambda cls: cls.household_id == household_id,
            include_aliases=True,
            track_closure_variables=True,
        )
    )


@event.listens_for(Session, "before_flush")
def _tenant_guard(session: Session, _ctx: Any, _instances: Any) -> None:
    if session.info.get("unscoped"):
        return
    household_id = session.info.get("household_id")
    for obj in [*session.new, *session.dirty, *session.deleted]:
        if not isinstance(obj, HouseholdScoped):
            continue
        if obj.household_id is None and obj in session.new:
            obj.household_id = household_id
        if obj.household_id is None or obj.household_id != household_id:
            raise TenantViolation(f"Schreibzugriff auf fremden Haushalt: {type(obj).__name__}")


async def notify(session: AsyncSession, household_id: uuid.UUID, *topics: str) -> None:
    """Live-Update. Wird von PostgreSQL erst beim Commit zugestellt."""
    pending: set[str] = session.info.setdefault("topics", set())
    fresh = [t for t in topics if t not in pending]
    if fresh:
        pending.update(fresh)
        await session.execute(
            text("SELECT pg_notify('inventra', :p)"),
            {"p": json.dumps({"h": str(household_id), "t": fresh})},
        )


__all__ = ["Base", "TenantViolation", "engine", "notify", "scope_to", "session_scope", "utcnow", "uuid7"]
