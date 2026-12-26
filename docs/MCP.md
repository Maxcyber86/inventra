# MCP-Server

Adresse: `https://inventra-mcp.example.org/mcp` (Streamable HTTP). Der Server ist nie anonym nutzbar. Jede Verbindung gehört zu einer Person und einem Haushalt.

## Verbinden

**Claude (Web, Desktop, Mobil):** Einstellungen, Konnektoren, eigenen Konnektor hinzufügen, Adresse eintragen. Beim Verbinden öffnet sich Inventra. Dort anmelden, prüfen, welche Anwendung anfragt, und zustimmen.

**Claude Code:**

```bash
claude mcp add --transport http inventra https://inventra-mcp.example.org/mcp
```

Danach in Claude Code `/mcp` aufrufen und die Anmeldung starten.

**Andere Anwendungen:** OAuth 2.1 mit dynamischer Registrierung und PKCE, oder ein Zugriffstoken aus Inventra als `Authorization: Bearer inv_…`.

## Rechte

- Beim Verbinden entscheidest du, ob die Anwendung nur lesen oder auch Änderungen vorschlagen darf.
- Standard: Jede Änderung wartet unter „Freigaben“ auf deine Bestätigung.
- Mit „Einfache Änderungen ohne Rückfrage“ wirken ändernde Werkzeuge sofort. Sensible Werkzeuge brauchen immer eine Freigabe.
- Freigeben kann nur eine angemeldete Person in der Oberfläche, nie die Anwendung selbst. Vorschläge verfallen nach einer Frist.
- Trennen: Einstellungen, Verbundene Anwendungen. Zugriffstokens verlieren sofort ihre Gültigkeit.

## Werkzeuge

| Werkzeug | Zweck | Art |
|---|---|---|
| `search_stock` | Bestand durchsuchen | lesend |
| `get_product` | Produkt anzeigen | lesend |
| `list_expiring` | Ablaufende Lebensmittel | lesend |
| `list_locations` | Lagerorte | lesend |
| `lookup_barcode` | Barcode nachschlagen | lesend |
| `search_items` | Gegenstände suchen | lesend |
| `get_shopping_list` | Einkaufsliste anzeigen | lesend |
| `search_recipes` | Rezepte suchen | lesend |
| `get_recipe` | Rezept anzeigen | lesend |
| `get_meal_plan` | Essensplan anzeigen | lesend |
| `get_nutrition_profile` | Personen im Haushalt mit Bedarf und Ausschlüssen | lesend |
| `get_nutrition_balance` | Nährstoffbilanz des Essensplans | lesend |
| `get_analytics` | Auswertung | lesend |
| `list_automations` | Automatisierungen anzeigen | lesend |
| `create_product` | Produkt anlegen | ändernd |
| `update_product` | Produkt ändern | sensibel |
| `add_stock` | Bestand einbuchen | ändernd |
| `consume_stock` | Verbrauch buchen | ändernd |
| `waste_stock` | Entsorgung buchen | sensibel |
| `transfer_stock` | Umlagern | ändernd |
| `change_lot_state` | Öffnen, einfrieren, auftauen | ändernd |
| `correct_stock` | Bestand korrigieren | sensibel |
| `undo_operation` | Buchung stornieren | sensibel |
| `add_to_shopping_list` | Auf die Einkaufsliste setzen | ändernd |
| `save_recipe` | Rezept speichern | ändernd |
| `plan_meals` | Mahlzeiten planen | ändernd |
| `create_item` | Gegenstand anlegen | ändernd |
| `create_labels` | Etiketten erzeugen | ändernd |
| `create_automation` | Automatisierung anlegen | sensibel |

Ausgeschaltete Bereiche und fehlende Rechte blenden die zugehörigen Werkzeuge aus.

## Technik

- Zugriffstokens gelten 60 Minuten, Refresh-Tokens 60 Tage und werden bei jeder Verwendung ausgetauscht. Wird ein altes Refresh-Token erneut benutzt, wird die Verbindung widerrufen.
- Tokens gelten nur für diese Adresse und sind nur als Prüfsumme gespeichert.
- Schreibende Werkzeuge nehmen einen `idempotency_key` entgegen.
- Eingaben werden gegen ein Schema geprüft, unbekannte Felder abgelehnt.
