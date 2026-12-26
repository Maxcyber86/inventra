# Mitwirken

Fehlerberichte und Vorschläge sind als Issue willkommen. Bei größeren Änderungen bitte zuerst ein Issue anlegen, damit die Richtung abgestimmt ist.

## Entwicklungsumgebung

Der [Schnellstart für die Entwicklung](README.md#schnellstart-für-die-entwicklung) richtet Datenbank, Backend und Oberfläche ein.

## Vor einem Pull Request

```bash
cd backend  && uv run ruff check . && uv run mypy inventra && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run e2e
```

- Oberfläche, Fehlermeldungen und Dokumentation sind deutsch und sprechen Nutzer mit Du an.
- Bestand ändert sich nur über Buchungen, siehe Grundregeln in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Jede Abfrage bleibt auf den Haushalt beschränkt, neue Bereiche brauchen einen Test der Mandantentrennung.
- Neue Ansichten in `frontend/tests/e2e/seiten.ts` eintragen, dann prüfen die Tests Größe, Überläufe, Kontrast und Barrierefreiheit mit.
- Änderungen am Datenbankschema brauchen eine Alembic-Migration.
- Neue Abhängigkeiten müssen mit der MIT-Lizenz vereinbar sein und gehören in [docs/THIRD_PARTY_LICENSES.md](docs/THIRD_PARTY_LICENSES.md).

Beiträge werden unter der [MIT-Lizenz](LICENSE) veröffentlicht.
