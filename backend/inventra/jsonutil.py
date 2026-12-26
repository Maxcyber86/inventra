"""JSON-Ausgabe für KI, MCP und JSONB: Datumswerte ISO, Mengen als Zahl ohne überflüssige Nullen."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any


def plain(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, list | tuple | set | frozenset):
        return [plain(v) for v in value]
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    return value


def compact(value: Any) -> Any:
    """Wie plain, lässt aber leere Felder weg; spart Tokens."""
    value = plain(value)
    if isinstance(value, dict):
        return {k: compact(v) for k, v in value.items() if v not in (None, "", [], {}) and not k.endswith(("image_id", "_icon"))}
    if isinstance(value, list):
        return [compact(v) for v in value]
    return value
