"""Startvorbereitung: Sicherung vor jedem Versionswechsel, kein Start mit unpassendem Schema."""

import psycopg
import pytest

from inventra import __version__, upgrade
from inventra.config import get_settings

from .conftest import URL

NAME = "inventra_upgradetest"


@pytest.fixture
def fresh(monkeypatch, tmp_path):
    """Leere Datenbank, eigene Verzeichnisse und eine Sicherung, die nur ihren Aufruf festhält."""
    base = URL.replace("postgresql+psycopg://", "postgresql://").rsplit("/", 1)[0]
    with psycopg.connect(f"{base}/postgres", autocommit=True) as db:
        db.execute(f"DROP DATABASE IF EXISTS {NAME} WITH (FORCE)")
        db.execute(f"CREATE DATABASE {NAME}")
        for key, value in {"database_url": f"{URL.rsplit('/', 1)[0]}/{NAME}", "data_dir": tmp_path, "upgrade_backup_dir": tmp_path / "vor-update"}.items():
            monkeypatch.setattr(get_settings(), key, value)
        made: list[str] = []

        def dump(url, target):
            target.parent.mkdir(exist_ok=True)
            target.write_text("x")
            made.append(target.name)

        monkeypatch.setattr(upgrade, "dump", dump)
        yield made
        db.execute(f"DROP DATABASE IF EXISTS {NAME} WITH (FORCE)")


def broken(url, target):
    raise upgrade.UpgradeError("kein Platz")


def sql(query: str) -> None:
    with psycopg.connect(get_settings().psycopg_url, autocommit=True) as db:
        db.execute(query)


def test_backup_only_when_version_changes(fresh, monkeypatch):
    upgrade.prepare()
    upgrade.prepare()
    assert fresh == []  # leere Datenbank und unveränderte Version brauchen keine Sicherung
    monkeypatch.setattr(upgrade, "__version__", "9.0.0")
    upgrade.prepare()
    upgrade.prepare()
    assert len(fresh) == 1 and fresh[0].endswith(f"-{__version__}-vor-9.0.0.dump")


def test_old_backups_are_pruned(fresh, monkeypatch):
    upgrade.prepare()
    for n in range(upgrade.KEEP + 2):
        monkeypatch.setattr(upgrade, "__version__", f"9.{n}.0")
        upgrade.prepare()
    assert len(list(get_settings().upgrade_backup_dir.glob("*.dump"))) == upgrade.KEEP


def test_newer_schema_is_refused(fresh, caplog):
    upgrade.prepare()
    sql("UPDATE alembic_version SET version_num = '9999'")
    assert upgrade.main() == 1
    assert "neueren Version" in caplog.text


def test_failed_backup_blocks_only_schema_changes(fresh, monkeypatch):
    upgrade.prepare()
    monkeypatch.setattr(upgrade, "dump", broken)
    monkeypatch.setattr(upgrade, "__version__", "9.0.0")
    upgrade.prepare()
    monkeypatch.setattr(upgrade.ScriptDirectory, "get_current_head", lambda self: "noch-neuer")
    with pytest.raises(upgrade.UpgradeError, match="unverändert"):
        upgrade.prepare()
