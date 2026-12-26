# Inventra

Inventar- und Haushaltsverwaltung zum Selbstbetreiben, für Lebensmittel, Verbrauchsmaterial und dauerhafte Gegenstände. Gebaut für das Telefon in der Küche, genauso vollständig am Rechner. Oberfläche, Fehlermeldungen und Dokumentation sind deutsch.

Inventra funktioniert vollständig ohne KI. Mit einem eigenen Anthropic-Schlüssel kommen Kassenzettel, Fotoerkennung, Wochenplanung und ein Assistent dazu, mit festem Monatsbudget.

![Übersicht am Rechner](docs/bilder/rechner-hell.png)

![Übersicht, Inventar, Essensplan und Etiketten auf dem Telefon](docs/bilder/telefon.png)

## Was Inventra kann

- **Bestand:** Mengen, Chargen und einzeln nummerierte Stücke; Entnahme nach Ablauf (FEFO), Teilmengen, Umlagern, Öffnen, Einfrieren, Inventur, Storno jeder Buchung
- **Haltbarkeit:** Mindesthaltbarkeits- und Verbrauchsdatum getrennt, Fristen nach Öffnen und Auftauen, Erinnerung per Push oder E-Mail
- **Erfassen:** Barcode per Kamera, Foto oder Handscanner, Produktdaten aus Open Food Facts, Kassenzettel, Import aus CSV, Grocy und Homebox
- **Ernährung:** 23 Nährstoffe je Produkt und Rezept, Bilanz je Person gegen die Referenzwerte der DGE, Wochenplanung nach Vorrat, Energiebedarf und Allergien
- **Alltag:** Einkaufslisten mit Offline-Modus, Rezepte mit Bestandsabgleich, Essensplan
- **Etiketten:** eigener Designer, PDF und Etikettendrucker (ZPL, IPP, CUPS), Datum auf jeder Packung
- **Gegenstände:** Inventarnummern, Garantie, Belege, Wartung
- **Verwaltung:** Nutzer, Rollen, mehrere Haushalte, Passkeys, Single Sign-on, Automatisierungen, Auswertungen, geprüfte Datenbank-Backups
- **Schnittstellen:** REST-API unter `/api/v1/`, MCP-Server mit OAuth 2.1 für KI-Anwendungen; schreibende KI-Aktionen warten auf Freigabe

## Installation

Voraussetzungen: Docker mit Compose und ein Reverse Proxy mit HTTPS.

```bash
git clone https://github.com/Maxcyber86/inventra.git
cd inventra/deploy
bash setup.sh https://inventra.example.org https://inventra-mcp.example.org
docker compose up -d --wait
```

Den Reverse Proxy auf `127.0.0.1:8480` (Anwendung) und `127.0.0.1:8490` (MCP) richten und den angezeigten Link zur Ersteinrichtung öffnen. Proxy-Beispiele, Aktualisierung, alle Einstellungen und das Installationsskript für Unraid stehen in der [Bereitstellung](docs/DEPLOYMENT.md).

## Technik

Python 3.13 mit FastAPI, SQLAlchemy und Procrastinate, PostgreSQL 18, React 19 mit Vite und Tailwind als installierbare Web-App. Sieben Container, rund 560 MB Arbeitsspeicher im Leerlauf, keine weiteren Dienste nötig.

## Schnellstart für die Entwicklung

Voraussetzungen: Python 3.13 mit [uv](https://docs.astral.sh/uv/), Node 24 oder neuer, Docker.

```bash
docker run -d --name inventra-dev-db -e POSTGRES_PASSWORD=dev -p 127.0.0.1:5433:5432 postgres:18-alpine
docker exec inventra-dev-db createdb -U postgres inventra

cd backend
cp ../.env.example .env.dev      # Werte für die Entwicklung eintragen
set -a; . ./.env.dev; set +a
uv sync
uv run alembic upgrade head
uv run uvicorn inventra.main:app --reload --port 8000
uv run python -m inventra.worker default      # zweites Terminal

cd ../frontend
npm ci
npm run dev                      # http://localhost:5173, leitet /api/ an Port 8000 weiter
```

## Prüfungen

```bash
cd backend  && uv run ruff check . && uv run mypy inventra && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run e2e
```

`npm run e2e` startet eine eigene Datenbank mit Beispieldaten. Mit `PW_CHROMIUM` lässt sich ein vorhandener Chromium verwenden.

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [Architektur](docs/ARCHITECTURE.md) | Aufbau, Dienste, Entscheidungen |
| [Designsystem](docs/DESIGN_SYSTEM.md) | Farben, Schrift, Bausteine, Regeln |
| [Datenbank](docs/DATABASE.md) | Tabellen, Regeln, Migrationen |
| [API](docs/API.md) | Anmeldung, Konventionen, Beispiele |
| [MCP](docs/MCP.md) | Anbindung, Werkzeuge, Freigaben |
| [KI](docs/AI_INTEGRATION.md) | Modelle, Kosten, Datenschutz |
| [Bereitstellung](docs/DEPLOYMENT.md) | Installation, Proxy, Aktualisierung, Einstellungen, Unraid |
| [Sicherheit](docs/SECURITY.md) | Schutzmaßnahmen, Zuständigkeiten |
| [Sicherung](docs/BACKUP_RESTORE.md) | Backup, Prüfung, Wiederherstellung |
| [Benutzerhandbuch](docs/USER_GUIDE.md) | Bedienung |
| [Testbericht](docs/TEST_REPORT.md) | Umfang und Ergebnisse |
| [Lizenzen Dritter](docs/THIRD_PARTY_LICENSES.md) | Pakete und Datenquellen |
| [Änderungen](CHANGELOG.md) | Versionen |

Fehler und Vorschläge: [Mitwirken](CONTRIBUTING.md). Sicherheitslücken bitte [vertraulich melden](SECURITY.md).

## Lizenz

[MIT](LICENSE), Copyright 2026 Christian Heitzer, [www.heitzer.info](https://www.heitzer.info)

Daten Dritter behalten ihre eigene Lizenz: Der enthaltene Bundeslebensmittelschlüssel 4.0 (Max Rubner-Institut) steht unter CC BY 4.0, abgerufene Produktdaten von Open Food Facts unter ODbL. Einzelheiten in [Lizenzen Dritter](docs/THIRD_PARTY_LICENSES.md).

Nährwerte und KI-Vorschläge sind Orientierung und ersetzen keine ärztliche oder ernährungstherapeutische Beratung.
