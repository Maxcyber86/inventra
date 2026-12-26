"""Ausführungskontext: wer handelt, in welchem Haushalt, mit welchen Rechten, über welchen Kanal."""

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from .db import notify
from .errors import Forbidden
from .models import AuditEvent, Household, User

SCOPES_READ = "inventra:read"
SCOPES_WRITE = "inventra:write"
ALL_SCOPES = [SCOPES_READ, SCOPES_WRITE]


@dataclass
class Ctx:
    db: AsyncSession
    household: Household
    user: User | None
    role: str = "viewer"
    source: str = "ui"  # ui, api, ai, mcp, system
    scopes: frozenset[str] = frozenset(ALL_SCOPES)
    client: str = ""
    session_id: uuid.UUID | None = None
    after_commit: list[tuple[str, dict[str, Any]]] = field(default_factory=list)

    @property
    def hid(self) -> uuid.UUID:
        return self.household.id

    @property
    def uid(self) -> uuid.UUID | None:
        return self.user.id if self.user else None

    @property
    def can_write(self) -> bool:
        return self.role in ("admin", "member") and SCOPES_WRITE in self.scopes

    def require_write(self) -> None:
        if not self.can_write:
            raise Forbidden("Dafür fehlt dir die Berechtigung zum Bearbeiten.")

    def require_admin(self) -> None:
        if self.role != "admin" or SCOPES_WRITE not in self.scopes:
            raise Forbidden("Das dürfen nur Administratoren dieses Haushalts.")

    def audit(self, action: str, entity: str = "", entity_id: object = "", **data: Any) -> None:
        self.db.add(
            AuditEvent(
                household_id=self.hid, user_id=self.uid, source=self.source, action=action,
                entity=entity, entity_id=str(entity_id or ""), data=data | ({"client": self.client} if self.client else {}),
            )
        )

    def later(self, job: str, **kwargs: Any) -> None:
        """Merkt einen Hintergrundauftrag vor, der erst nach dem Commit eingereiht wird."""
        self.after_commit.append((job, kwargs))

    async def changed(self, *topics: str) -> None:
        await notify(self.db, self.hid, *topics)

    @property
    def today(self):  # type: ignore[no-untyped-def]
        from datetime import datetime
        from zoneinfo import ZoneInfo

        return datetime.now(ZoneInfo(self.household.timezone)).date()
