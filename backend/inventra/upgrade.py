"""Startvorbereitung des API-Containers: Datenbank sichern, dann migrieren.

Läuft bei jedem Start vor der Anwendung, unabhängig davon, wer die neue Version eingespielt hat (Unraid,
Auto-Update oder Deploy-Befehl). Gesichert wird nur, wenn sich die Version oder das Schema ändert.
"""

import logging
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import psycopg
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from psycopg.conninfo import conninfo_to_dict

from . import __version__
from .config import get_settings

log = logging.getLogger("inventra.upgrade")
PG = Path("/opt/pg")
KEEP = 5


class UpgradeError(Exception):
    pass


def _alembic() -> Config:
    return Config(str(Path(__file__).parent.parent / "alembic.ini"))


def schema_revision(url: str) -> str | None:
    """Schemastand der Datenbank, None bei einer leeren Datenbank."""
    with psycopg.connect(url) as db:
        row = db.execute("SELECT to_regclass('public.alembic_version') IS NOT NULL").fetchone()
        if not row or not row[0]:
            return None
        found = db.execute("SELECT version_num FROM alembic_version").fetchone()
        return found[0] if found else None


def dump(url: str, target: Path) -> None:
    """Schreibt eine Sicherung und liest sie vollständig zurück. Erst danach erhält sie ihren endgültigen Namen."""
    info = conninfo_to_dict(url)
    env = {**os.environ, "LD_LIBRARY_PATH": str(PG / "lib"), "PGPASSWORD": str(info.get("password") or "")}
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_suffix(".part")
    where = ["-h", str(info["host"]), "-p", str(info.get("port") or 5432), "-U", str(info["user"]), "-d", str(info["dbname"])]
    try:
        for args in ([str(PG / "pg_dump"), "-Fc", "--no-owner", *where, "-f", str(part)], [str(PG / "pg_restore"), "-f", "/dev/null", str(part)]):
            done = subprocess.run(args, env=env, capture_output=True, text=True, timeout=1800, check=False)  # noqa: S603 - feste Programme, keine Eingaben von außen
            if done.returncode:
                raise UpgradeError(done.stderr.strip()[-500:] or f"{Path(args[0]).name} endete mit Code {done.returncode}")
        part.chmod(0o600)
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)


def prepare() -> None:
    settings = get_settings()
    url, marker = settings.psycopg_url, settings.data_dir / ".version"
    config = _alembic()
    known, head = {s.revision for s in ScriptDirectory.from_config(config).walk_revisions()}, ScriptDirectory.from_config(config).get_current_head()
    revision = schema_revision(url)
    if revision and revision not in known:
        raise UpgradeError(f"Die Datenbank stammt aus einer neueren Version (Schema {revision}), dieses Image ist {__version__}. Entweder wieder die neuere Version starten "
                           f"oder zusätzlich die Sicherung aus {settings.upgrade_backup_dir} einspielen, siehe docs/BACKUP_RESTORE.md.")
    previous = marker.read_text().strip() if marker.exists() else ""
    if revision and (previous != __version__ or revision != head):
        target = settings.upgrade_backup_dir / f"inventra-{datetime.now():%Y%m%d-%H%M%S}-{previous or 'unbekannt'}-vor-{__version__}.dump"
        try:
            dump(url, target)
            log.info("Sicherung vor dem Versionswechsel: %s (%d Byte)", target, target.stat().st_size)
            for old in sorted(target.parent.glob("*.dump"))[:-KEEP]:
                old.unlink()
        except (UpgradeError, OSError, subprocess.SubprocessError) as exc:
            if revision != head:
                raise UpgradeError(f"Sicherung vor der Aktualisierung fehlgeschlagen, die Datenbank bleibt unverändert: {exc}") from exc
            log.warning("Sicherung vor dem Versionswechsel fehlgeschlagen, das Schema ändert sich nicht, daher wird gestartet: %s", exc)
    command.upgrade(config, "head")
    if previous != __version__:
        marker.with_name(".version-vorher").write_text(previous)
        marker.write_text(__version__)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    try:
        prepare()
    except UpgradeError as exc:
        log.error("%s", exc)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
