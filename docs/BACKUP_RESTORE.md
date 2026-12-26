# Sicherung und Wiederherstellung

## Was wann gesichert wird

| Daten | Verfahren | Ort |
|---|---|---|
| Datenbank | täglich 04:15, `pg_dump` mit konsistentem Stand, danach Wiederherstellungstest | `data/backups/daily` (14 Stück), `weekly` (8 Stück) |
| Datenbank vor jedem Versionswechsel | automatisch beim Start der neuen Version | `data/backups/vor-update` (5 Stück) |
| Fotos, Belege | unveränderliche Dateien, erfasst durch die Dateisicherung des Servers | `data/files` |
| Zugangsdaten | `.env` | `deploy/.env` |

Alle Pfade gelten ab dem Verzeichnis der Compose-Datei. Liegen die Daten woanders, steht der Ort in `INVENTRA_DATA`.

**Außer Haus sichern:** Das Backup liegt auf demselben Server. Nimm das Datenverzeichnis und die `.env` in deine vorhandene Dateisicherung auf und lege sie so, dass sie nach dem Datenbank-Backup (`INVENTRA_BACKUP_AT`, Vorgabe 04:15) läuft. Das Verzeichnis `db` muss dabei nicht erfasst werden, die Dateien darin sind im laufenden Betrieb nicht konsistent.

**Ohne die `.env` lassen sich verschlüsselt gespeicherte Schlüssel (Anthropic) nicht mehr lesen.** Alle übrigen Daten sind davon nicht betroffen.

## Der Wiederherstellungstest

Jedes Backup wird sofort in eine leere Testdatenbank eingespielt. Die Zeilenzahlen von 13 Tabellen müssen exakt mit dem Stand übereinstimmen, aus dem das Backup entstand. Erst dann gilt es als erfolgreich. Das Ergebnis steht in Inventra unter Einstellungen, System. Ist das letzte gute Backup älter als 26 Stunden, wird der Container `inventra-backup` als „unhealthy“ angezeigt.

## Backup sofort erstellen

```bash
# Ändert nur das Backup-Verzeichnis
docker exec inventra-backup sh /backup.sh now
```

## Datenbank wiederherstellen

Risiko: Alles, was nach dem Backup erfasst wurde, fehlt danach. Der bisherige Stand bleibt unter anderem Namen in der Datenbank erhalten.

```bash
# Nur lesen: vorhandene Sicherungen
ls -lh data/backups/daily

# Ändert die Datenbank
cd deploy
docker compose stop inventra-api inventra-mcp inventra-worker inventra-print
docker exec inventra-backup sh /backup.sh restore /backups/daily/<datei>.dump
docker compose up -d --wait
```

Zurück zum vorherigen Stand: Das Skript nennt den Namen der alten Datenbank (`inventra_alt_…`). Anwendung wieder anhalten, dann:

```bash
docker exec -it inventra-db psql -U postgres -c "ALTER DATABASE inventra RENAME TO inventra_verworfen" -c "ALTER DATABASE inventra_alt_… RENAME TO inventra"
```

Ist alles in Ordnung, die alte Datenbank mit `docker exec inventra-db dropdb -U postgres inventra_alt_…` löschen.

## Neuaufbau auf einem leeren System

1. Das Compose-Verzeichnis mit `.env` sowie `data/files` und `data/backups` aus der Sicherung zurückholen.
2. Leeres Verzeichnis `data/db` anlegen, Besitzer `70:70`.
3. `docker compose up -d --wait`
4. Datenbank wie oben wiederherstellen.

## Export für Menschen

Einstellungen, Import und Export: Alles in einer ZIP-Datei mit lesbaren JSON-Dateien sowie Fotos und Belegen. Das ist kein Ersatz für das Backup, aber unabhängig von Inventra nutzbar.
