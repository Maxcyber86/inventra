"""Passwörter, Tokens, Verschlüsselung und Ratenbegrenzung."""

import base64
import hashlib
import hmac
import secrets
import time
from datetime import timedelta
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .db import session_scope, utcnow
from .errors import Invalid, RateLimited
from .models import EphemeralState, HouseholdSecret

_hasher = PasswordHasher()  # Argon2id, OWASP-konforme Vorgabewerte
_dummy = _hasher.hash(secrets.token_urlsafe(16))


def hash_password(password: str) -> str:
    validate_password(password)
    return _hasher.hash(password)


def validate_password(password: str) -> None:
    if len(password) < 12:
        raise Invalid("Das Passwort braucht mindestens 12 Zeichen.", field="password")
    if len(password) > 200 or len(set(password)) < 5:
        raise Invalid("Dieses Passwort ist zu leicht zu erraten.", field="password")


def verify_password(stored: str | None, password: str) -> bool:
    try:
        return _hasher.verify(stored or _dummy, password) and stored is not None
    except (VerificationError, InvalidHashError):
        return False


def needs_rehash(stored: str) -> bool:
    return _hasher.check_needs_rehash(stored)


def new_token(prefix: str = "") -> str:
    return prefix + secrets.token_urlsafe(32)


def token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def derive_key(purpose: str, length: int = 32) -> bytes:
    return HKDF(algorithm=SHA256(), length=length, salt=None, info=f"inventra:{purpose}".encode()).derive(
        get_settings().secret_key.encode()
    )


def _fernet() -> Fernet:
    return Fernet(base64.urlsafe_b64encode(derive_key("secrets")))


def encrypt(value: str) -> bytes:
    return _fernet().encrypt(value.encode())


def decrypt(value: bytes) -> str | None:
    try:
        return _fernet().decrypt(value).decode()
    except InvalidToken:
        return None


def sign(value: str, purpose: str) -> str:
    return hmac.new(derive_key(purpose), value.encode(), hashlib.sha256).hexdigest()


async def set_secret(db: AsyncSession, household_id: Any, key: str, value: str | None) -> None:
    row = await db.scalar(select(HouseholdSecret).where(HouseholdSecret.key == key))
    if not value:
        if row:
            await db.delete(row)
    elif row:
        row.ciphertext = encrypt(value)
    else:
        db.add(HouseholdSecret(household_id=household_id, key=key, ciphertext=encrypt(value)))


async def get_secret(db: AsyncSession, key: str) -> str | None:
    row = await db.scalar(select(HouseholdSecret).where(HouseholdSecret.key == key))
    return decrypt(row.ciphertext) if row else None


async def rate_limit(key: str, limit: int, window_seconds: int) -> None:
    """Festes Zeitfenster in PostgreSQL; gilt damit über alle Prozesse hinweg."""
    window = int(time.time()) // window_seconds
    async with session_scope(unscoped=True) as db:
        count = await db.scalar(
            text(
                'INSERT INTO rate_bucket (key, "window", count) VALUES (:k, :w, 1) '
                'ON CONFLICT (key, "window") DO UPDATE SET count = rate_bucket.count + 1 RETURNING count'
            ),
            {"k": f"{key if len(key) <= 120 else token_hash(key).hex()}:{window_seconds}", "w": window},
        )
    if count and count > limit:
        retry = window_seconds - int(time.time()) % window_seconds
        raise RateLimited(f"Zu viele Anfragen. Bitte in {retry} Sekunden erneut versuchen.", retry_after=retry)


async def put_state(db: AsyncSession, key: str, data: dict[str, Any], minutes: int = 10) -> None:
    await db.merge(EphemeralState(key=key, data=data, expires_at=utcnow() + timedelta(minutes=minutes)))


async def pop_state(key: str) -> dict[str, Any] | None:
    """Einmalige Verwendung: gilt auch dann als verbraucht, wenn die Anfrage danach scheitert."""
    async with session_scope(unscoped=True) as db:
        row = (await db.execute(delete(EphemeralState).where(EphemeralState.key == key).returning(EphemeralState))).scalar_one_or_none()
        return row.data if row and row.expires_at > utcnow() else None


async def get_state(db: AsyncSession, key: str) -> dict[str, Any] | None:
    row = await db.get(EphemeralState, key)
    return row.data if row and row.expires_at > utcnow() else None
