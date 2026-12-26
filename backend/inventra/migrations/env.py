"""Alembic-Umgebung. Ein Advisory Lock verhindert parallele Migrationen mehrerer Container."""

from alembic import context
from sqlalchemy import create_engine, text

from inventra.config import get_settings
from inventra.models import Base

LOCK = 4_681_273_001


def include_object(obj: object, name: str | None, type_: str, reflected: bool, compare_to: object) -> bool:
    return not (name or "").startswith("procrastinate_")


def run() -> None:
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection:
        connection.execute(text("SELECT pg_advisory_lock(:k)"), {"k": LOCK})
        connection.commit()
        try:
            context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True, include_object=include_object)  # type: ignore[arg-type]
            with context.begin_transaction():
                context.run_migrations()
        finally:
            connection.rollback()
            connection.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": LOCK})
            connection.commit()
    engine.dispose()


run()
