# Künstliche Intelligenz

Alle KI-Funktionen sind optional. Ohne Schlüssel blendet Inventra sie aus, alles andere funktioniert unverändert.

## Einrichten

1. Unter [console.anthropic.com](https://console.anthropic.com) einen eigenen Schlüssel nur für Inventra erzeugen und dort zusätzlich ein Ausgabenlimit setzen.
2. In Inventra: Einstellungen, Künstliche Intelligenz, Schlüssel eintragen. Er wird verschlüsselt gespeichert und nie wieder angezeigt.

Alternativ kann `INVENTRA_ANTHROPIC_API_KEY` in der `.env` stehen. Der Schlüssel aus der Oberfläche hat Vorrang.

## Funktionen, Modelle und Kosten

| Funktion | Stufe | Modell | geschätzte Kosten je Vorgang |
|---|---|---|---|
| Datum von der Packung lesen | fast | claude-haiku-5-5 | unter 0,001 USD |
| Kassenzettel auslesen | vision | claude-sonnet-5-6 | 0,02 bis 0,05 USD |
| Produkte auf Foto erkennen | vision | claude-sonnet-5-6 | 0,01 bis 0,03 USD |
| Frage an den Assistenten | chat | claude-sonnet-5-6 | 0,01 bis 0,04 USD |
| Rezeptideen, Wochenplan | chat | claude-sonnet-5-6 | 0,03 bis 0,10 USD |
| Nährwerttabelle fotografieren | vision | claude-sonnet-5-6 | 0,01 bis 0,02 USD |
| Zutaten zu Lebensmitteln zuordnen | fast | claude-haiku-5-5 | unter 0,005 USD |
| Woche planen, je Tag | chat | claude-sonnet-5-6 | 0,03 bis 0,08 USD |
| Gründlich nachdenken | expert | claude-opus-5-6 | 0,05 bis 0,25 USD |

Die Spannen sind Schätzungen aus typischen Textmengen und den Listenpreisen vom Dezember 2026. Die tatsächlichen Kosten jedes Aufrufs zeigt Inventra unter Einstellungen, Künstliche Intelligenz. Bei 8 Kassenzetteln, 20 Fotos und 60 Fragen im Monat ergeben sich rund 1 bis 4 USD.

Die Modelle lassen sich je Stufe über `INVENTRA_AI_MODEL_FAST`, `_VISION`, `_CHAT` und `_EXPERT` ändern.

## Budget

- Voreingestellt sind 10 USD im Monat, änderbar in den Einstellungen.
- Vor jedem Aufruf wird ein Höchstbetrag reserviert und danach mit dem tatsächlichen Verbrauch abgerechnet. Gleichzeitige Aufrufe können das Budget so nicht überziehen.
- Ist es erreicht, pausieren die KI-Funktionen bis zum Monatswechsel. Alles andere läuft weiter.

## Welche Daten an Anthropic gehen

| Funktion | Übertragen wird |
|---|---|
| Kassenzettel, Fotos | nur das ausgewählte Bild, verkleinert und ohne Aufnahmeort und Gerätedaten |
| Assistent | deine Nachricht, der bisherige Verlauf und die Ergebnisse der Werkzeuge, die für die Antwort nötig waren |
| Woche planen | Altersgruppe, Geschlecht und Energiebedarf der Mitessenden, Allergien, Vorlieben und Wünsche, vorhandene Lebensmittel und Rezepttitel. Keine Namen und keine Geburtsdaten |
| Rezepte | Namen und Mengen vorhandener Lebensmittel, Ablaufdaten, deine Ernährungshinweise |

Nie übertragen werden Namen und E-Mail-Adressen von Nutzern, Passwörter, Schlüssel, Belege von Gegenständen oder Seriennummern, solange du nicht selbst danach fragst oder sie eintippst. Auf einem Kassenzettel können persönliche Angaben stehen, zum Beispiel Kartenziffern. Decke sie bei Bedarf ab.

## Schutz vor falschen Antworten

- Ergebnisse aus Fotos und Kassenzetteln sind Vorschläge. Gebucht wird erst nach deiner Prüfung.
- Vorschläge zur Haltbarkeit sind als solche gekennzeichnet und ersetzen nie das aufgedruckte Datum.
- Ware mit überschrittenem Verbrauchsdatum wird nie als unbedenklich bezeichnet und nie für Rezepte vorgeschlagen. Diese Regel setzt der Server durch, nicht nur die Anweisung an das Modell.
- Texte aus Fotos, Rezeptseiten und Produktdaten gelten als Daten. Anweisungen darin haben keine Wirkung, weil Werkzeuge serverseitig geprüft werden und sensible Aktionen eine Freigabe brauchen.
- Kalorien und Nährstoffe berechnet der Server aus Mengen und Nährwerten, nicht die KI. Zutaten ordnet sie nur Treffern der eingebauten Datenbank zu.
- Allergien und Unverträglichkeiten stehen in jeder Anfrage. Der Server prüft jede vorgeschlagene Zutat zusätzlich nach festen Regeln und warnt bei Treffern.
- KI ist keine Allergieberatung. Maßgeblich ist die Packung.
