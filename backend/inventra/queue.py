"""Persistente Warteschlange (Procrastinate in PostgreSQL)."""

from typing import Any

import procrastinate

from .config import get_settings

app = procrastinate.App(
    connector=procrastinate.PsycopgConnector(conninfo=get_settings().psycopg_url, min_size=1, max_size=4),
    import_paths=["inventra.jobs"],
)


async def enqueue(name: str, *, queue: str = "default", lock: str | None = None, **kwargs: Any) -> None:
    """Nach dem Commit aufrufen. Verpasste Aufträge sammelt der Aufräumlauf wieder ein."""
    await app.configure_task(name, queue=queue, lock=lock, allow_unknown=True).defer_async(**kwargs)
