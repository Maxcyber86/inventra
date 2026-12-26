# REST-API

Basis: `https://inventra.example.org/api/v1`. Die vollständige, stets aktuelle Beschreibung aller Endpunkte steht in Inventra unter **Einstellungen, Verbundene Anwendungen, API-Dokumentation** (`/api-doku`) und als OpenAPI-Datei unter `/api/v1/openapi.json`.

## Anmeldung

| Weg | Für | Hinweis |
|---|---|---|
| Sitzungs-Cookie | Oberfläche | nur mit Kopfzeile `X-Requested-With: inventra` und passender Herkunft |
| Zugriffstoken | Skripte, Home Assistant und andere | `Authorization: Bearer inv_…`, erzeugen unter „Verbundene Anwendungen“ |

Ein Token gilt für einen Haushalt, mit oder ohne Schreibrecht, und hat höchstens die Rechte der Person, die es erzeugt hat. Es wird nur einmal angezeigt und nur als Prüfsumme gespeichert.

```bash
curl -H "Authorization: Bearer $INVENTRA_TOKEN" \
  "https://inventra.example.org/api/v1/products?state=soon&limit=20"

curl -X POST -H "Authorization: Bearer $INVENTRA_TOKEN" -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"lines":[{"product_id":"…","quantity":1}]}' \
  "https://inventra.example.org/api/v1/stock/take"
```

## Konventionen

- **Format:** JSON, Zeitpunkte nach ISO 8601 mit Zeitzone, Tage als `JJJJ-MM-TT`, Mengen als Zahl.
- **Idempotenz:** Mit `Idempotency-Key` liefert eine Wiederholung das ursprüngliche Ergebnis und die Kopfzeile `Idempotent-Replay: true`. Derselbe Schlüssel mit anderem Inhalt ergibt 409. Ausgenommen sind Endpunkte, deren Antwort ein einmaliges Geheimnis enthält (`/tokens`, `/members`).
- **Buchungen** liefern eine `operation_id`. `POST /stock/operations/{id}/reverse` storniert den ganzen Vorgang.
- **Fehler** nach RFC 9457: `status`, `code` (stabil, für Programme), `detail` (für Menschen), bei Eingabefehlern `field` oder `errors`.
- **Seiten:** `limit` und `offset`, Antwort mit `items` und `total`.

| Status | Bedeutung |
|---|---|
| 401 | nicht angemeldet, Token ungültig oder abgelaufen |
| 403 | keine Berechtigung |
| 404 | nicht vorhanden oder gehört zu einem anderen Haushalt |
| 409 | Widerspruch, zum Beispiel zu wenig Bestand |
| 413 | Datei zu groß |
| 422 | Eingabe ungültig |
| 429 | zu viele Anfragen, `Retry-After` beachten |

## Grenzen

300 Anfragen je Minute und Token, Dateien bis 15 MB. `GET /api/health` prüft API und Datenbank ohne Anmeldung.

## Webhooks

Automatisierungen können eine HTTPS-Adresse aufrufen. Ziele in privaten Netzen sind gesperrt. Fehlgeschlagene Aufrufe werden mit wachsendem Abstand wiederholt.
