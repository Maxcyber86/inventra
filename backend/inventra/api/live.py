"""Live-Aktualisierung: eine LISTEN-Verbindung je Prozess verteilt Änderungen an alle offenen Oberflächen."""

import asyncio
import json
import logging
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator

import psycopg
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from ..config import get_settings
from ..db import session_scope
from .deps import build_ctx

log = logging.getLogger("inventra.live")
router = APIRouter()
_listeners: dict[str, set[asyncio.Queue[list[str]]]] = defaultdict(set)


async def listen() -> None:
    """Läuft als Hintergrundaufgabe; verbindet sich nach Ausfällen neu und meldet dann „alles neu laden“."""
    delay = 1
    while True:
        try:
            async with await psycopg.AsyncConnection.connect(get_settings().psycopg_url, autocommit=True) as connection:
                await connection.execute("LISTEN inventra")
                if delay > 1:
                    for queues in list(_listeners.values()):
                        for queue in queues:
                            _put(queue, ["*"])
                delay = 1
                async for message in connection.notifies():
                    data = json.loads(message.payload)
                    for queue in list(_listeners.get(data["h"], ())):
                        _put(queue, data["t"])
        except psycopg.Error:
            log.warning("Live-Verbindung zur Datenbank unterbrochen, neuer Versuch in %s s", delay)
        await asyncio.sleep(delay)
        delay = min(delay * 2, 30)


def _put(queue: asyncio.Queue[list[str]], topics: list[str]) -> None:
    if queue.full():
        queue.get_nowait()
        topics = ["*"]
    queue.put_nowait(topics)


@router.get("/events", tags=["Live"], summary="Änderungen als Server-Sent Events", response_class=StreamingResponse)
async def events(request: Request) -> StreamingResponse:
    async with session_scope() as db:
        hid: uuid.UUID = (await build_ctx(request, db)).hid

    async def stream() -> AsyncIterator[str]:
        queue: asyncio.Queue[list[str]] = asyncio.Queue(maxsize=50)
        _listeners[str(hid)].add(queue)
        try:
            yield "retry: 3000\n\n"
            for _ in range(40):  # nach rund zehn Minuten neu verbinden, damit Rechte erneut geprüft werden
                try:
                    topics = set(await asyncio.wait_for(queue.get(), 15))
                    await asyncio.sleep(0.05)
                    while not queue.empty():
                        topics.update(queue.get_nowait())
                    yield f"data: {json.dumps(sorted(topics))}\n\n"
                except TimeoutError:
                    yield ": ping\n\n"
        finally:
            _listeners[str(hid)].discard(queue)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
