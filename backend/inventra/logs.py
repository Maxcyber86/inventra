"""Protokollausgabe als JSON-Zeilen, ohne Inhalte und Zugangsdaten."""

import json
import logging
import sys
from datetime import UTC, datetime

from .config import get_settings


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data = {"time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"), "level": record.levelname, "logger": record.name, "message": record.getMessage()}
        if record.exc_info:
            data["exception"] = self.formatException(record.exc_info)
        return json.dumps(data, ensure_ascii=False)


def setup() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=get_settings().log_level.upper(), handlers=[handler], force=True)
    for noisy in ("httpx", "httpx2", "httpcore", "anthropic", "procrastinate", "uvicorn.access", "fontTools", "PIL"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
