# Datenbank

PostgreSQL 18, Datenmodell in `backend/inventra/models.py`, Migrationen mit Alembic in `backend/inventra/migrations`. Kennungen sind UUIDv7 und damit zeitlich sortierbar.

## Kern: Bestand

```mermaid
erDiagram
  product ||--o{ product_variant : "Gebinde"
  product ||--o{ product_barcode : "Codes"
  product ||--o{ stock_lot : "Chargen"
  stock_lot ||--o{ stock_unit : "nummerierte Stücke"
  stock_lot ||--o{ stock_movement : "Buchungen"
  location ||--o{ stock_lot : "liegt in"
  purchase ||--o{ purchase_line : "Positionen"
  purchase_line }o--|| stock_lot : "erzeugt"
```

- `stock_lot` hält Menge, Lagerort, aufgedrucktes Datum, Art des Datums und Zustand (offen, eingefroren, aufgetaut).
- `stock_movement` ist das unveränderliche Buch. Die Menge einer Charge entspricht der Summe ihrer Bewegungen.
- Alle Bewegungen eines Vorgangs tragen dieselbe `operation_id`. Ein Storno verweist auf den Ursprung und ist nur einmal möglich.

## Tabellen

| Bereich | Tabellen |
|---|---|
| Haushalt und Zugang | household, user_account, membership, invitation, login_session, passkey, api_token, oauth_client, oauth_grant |
| Stammdaten | category, brand, supplier, location, product, product_variant, product_barcode, product_data_cache, number_range |
| Bestand | stock_lot, stock_unit, stock_movement |
| Einkauf | purchase, purchase_line, receipt, receipt_alias, shopping_list, shopping_item |
| Küche | recipe, recipe_ingredient, meal_plan_entry |
| Gegenstände | inventory_item, item_asset |
| Etiketten | label_template, printer, print_job |
| Automatisierung | automation, automation_run, notification, push_subscription |
| KI | ai_usage, ai_conversation, ai_message, pending_action |
| Technik | asset, household_secret, app_secret, ephemeral_state, rate_bucket, idempotency_key, audit_event, saved_filter |
| Warteschlange | procrastinate_* (verwaltet von Procrastinate) |

## Regeln in der Datenbank

- Mengen können nie negativ werden.
- Barcodes und Inventarnummern sind je Haushalt eindeutig. Nummern werden unter Sperre vergeben, damit parallele Buchungen keine Lücken oder Doppelungen erzeugen.
- Bestandsänderungen sperren die betroffenen Chargen. Zwei gleichzeitige Entnahmen können nicht mehr entnehmen, als da ist.
- Suche: Trigramm-Index (`pg_trgm`) für unscharfe Treffer.

## Migrationen

Der API-Container führt beim Start `alembic upgrade head` aus. Ein Advisory Lock verhindert parallele Läufe.

```bash
cd backend
uv run alembic revision --autogenerate -m "Kurzbeschreibung"   # Ergebnis immer prüfen
uv run alembic upgrade head
```

Vor jedem Versionswechsel sichert der API-Container die Datenbank selbst (`inventra/upgrade.py`), erst danach migriert er. Ein Image mit älterem Schema verweigert den Start. Zurück geht es mit `inventra-deploy zurueck`, siehe [DEPLOYMENT.md](DEPLOYMENT.md).
