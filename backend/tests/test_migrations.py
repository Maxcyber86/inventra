"""Die Migrationen erzeugen genau das Datenmodell. Zurück geht es nur über das Backup, siehe docs/BACKUP_RESTORE.md."""

from pathlib import Path

import psycopg
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from inventra.config import get_settings
from inventra.models import Base

from .conftest import URL


def test_migrations_match_models(monkeypatch):
    base = URL.replace("postgresql+psycopg://", "postgresql://").rsplit("/", 1)[0]
    name = "inventra_migrationstest"
    with psycopg.connect(f"{base}/postgres", autocommit=True) as db:
        db.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
        db.execute(f"CREATE DATABASE {name}")
        try:
            url = f"{URL.rsplit('/', 1)[0]}/{name}"
            monkeypatch.setattr(get_settings(), "database_url", url)
            config = Config(str(Path(__file__).parent.parent / "alembic.ini"))
            command.upgrade(config, "head")
            engine = create_engine(url)
            with engine.connect() as connection:
                context = MigrationContext.configure(connection, opts={"compare_type": True, "include_object": lambda _o, n, *_: not (n or "").startswith("procrastinate_")})
                assert compare_metadata(context, Base.metadata) == []
            command.upgrade(config, "head")  # ein zweiter Lauf ändert nichts
            engine.dispose()
        finally:
            db.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
