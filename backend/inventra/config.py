"""Zentrale Konfiguration. Secrets kommen aus Umgebungsvariablen oder aus Dateien (*_FILE)."""

import os
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _load_file_secrets() -> None:
    for key, value in list(os.environ.items()):
        if key.startswith("INVENTRA_") and key.endswith("_FILE") and value:
            target = key.removesuffix("_FILE")
            if not os.environ.get(target):
                os.environ[target] = Path(value).read_text(encoding="utf-8").strip()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="INVENTRA_", extra="ignore")

    env: str = "production"
    public_url: str = "http://localhost:8080"
    mcp_public_url: str = "http://localhost:8090"
    database_url: str = "postgresql+psycopg://inventra:inventra@localhost:5432/inventra"
    secret_key: str = Field(min_length=32)
    data_dir: Path = Path("/data")
    backup_status_file: Path = Path("/backups/status.json")
    upgrade_backup_dir: Path = Path("/backups/vor-update")
    log_level: str = "INFO"

    session_days: int = 60
    # Schützt die Ersteinrichtung: Nur wer den Einrichtungslink kennt, kann den ersten Administrator anlegen.
    setup_token: str = ""
    trusted_proxies: str = "127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16"
    max_upload_mb: int = 15

    # Produktdaten
    off_base_url: str = "https://world.openfoodfacts.org"
    opf_base_url: str = "https://world.openproductsfacts.org"
    # Open Food Facts verlangt eine Kennung mit Kontakt; Betreiber trägt sie bewusst selbst ein.
    product_api_contact: str = ""

    # KI
    anthropic_api_key: str = ""
    anthropic_base_url: str = ""
    ai_model_fast: str = "claude-haiku-5-5"
    ai_model_vision: str = "claude-sonnet-5-6"
    ai_model_chat: str = "claude-sonnet-5-6"
    ai_model_expert: str = "claude-opus-5-6"
    ai_monthly_budget_usd: float = 10.0

    # E-Mail (optional)
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""

    # OIDC (optional)
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_label: str = "Single Sign-on"

    vapid_subject: str = ""

    @property
    def secure_cookies(self) -> bool:
        return self.public_url.startswith("https://")

    @property
    def psycopg_url(self) -> str:
        return self.database_url.replace("postgresql+psycopg://", "postgresql://")


@lru_cache
def get_settings() -> Settings:
    _load_file_secrets()
    return Settings()  # type: ignore[call-arg]
