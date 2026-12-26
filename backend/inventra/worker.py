"""Startpunkt der Hintergrunddienste: python -m inventra.worker [default|print]"""

import asyncio
import sys
from pathlib import Path

from . import logs
from .queue import app

HEARTBEAT = Path("/tmp/inventra-worker")  # noqa: S108 - eigener Container, tmpfs


async def _beat() -> None:
    while True:
        HEARTBEAT.touch()  # noqa: ASYNC240 - tmpfs
        await asyncio.sleep(15)


async def main(queue: str) -> None:
    async with app.open_async():
        beat = asyncio.create_task(_beat())
        try:
            await app.run_worker_async(queues=[queue], name=f"inventra-{queue}", concurrency=1 if queue == "print" else 4, delete_jobs="successful", shutdown_graceful_timeout=25)
        finally:
            beat.cancel()


if __name__ == "__main__":
    logs.setup()
    asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "default"))
