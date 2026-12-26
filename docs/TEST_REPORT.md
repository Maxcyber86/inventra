# Testbericht

Stand 26.12.2026, Version 1.3.4. Unterschieden wird zwischen drei Umgebungen:

- **A Automatische Tests:** Backend gegen echtes PostgreSQL 18, Oberfläche in Chromium mit echtem Backend.
- **B Probebetrieb:** alle sieben Container mit den produktiven Images hinter einem HTTPS-Proxy mit HTTP/2, leere Datenbank, `frontend/tests/abnahme.mjs`.
- **C Produktion:** ein NAS mit Unraid, erreichbar über einen öffentlichen Reverse Proxy. Dort werden keine Testdaten angelegt.

## Übersicht

| Prüfung | Ergebnis |
|---|---|
| Backend: Einheit, Integration, API, Mandantentrennung, MCP, Single Sign-on, Migration, Versionswechsel, Nährwerte, Push | 187 bestanden |
| Oberfläche: Einheitentests | 34 bestanden |
| Browsertests gesamt (Chromium, Maße von iPhone, iPad und Desktop) | 409 bestanden, 0 fehlgeschlagen |
| davon Ansichten hell und dunkel: WCAG 2.2 AA (axe), Überläufe, Konsolenfehler | bestanden |
| davon Größe, Abstand und Ausrichtung aller Schaltflächen und Felder in Seiten und Dialogen | bestanden |
| davon Bedienabläufe, Assistent, Ernährung, Push, Offline-Einkaufsliste, Ersteinrichtung, Bildvergleich | bestanden |
| davon alle Ansichten und Dialoge mit fehlenden Werten, leerem Haushalt, nur Pflichtangaben und altem Stand auf dem Gerät | bestanden |
| Update von 1.3.2 über „Aktualisieren“ mit einem gespeicherten Artikel aus früherer Version: Absturz in 1.3.2 nachgestellt, in 1.3.3 behoben | bestanden |
| Stichprobe aller Seiten in WebKit (Engine von Safari) bei 320 und 393 Pixel Breite, Stand 1.3.0 | ohne Befund |
| Abnahme im Probebetrieb (B) | 25 von 25 |
| ruff, mypy strict, eslint, TypeScript strict | ohne Befund |
| `npm audit` | 0 Schwachstellen |
| `pip-audit` | 1 Meldung, nicht ausnutzbar, siehe [SECURITY.md](SECURITY.md) |

## Abnahmeszenarien

| Nr. | Szenario | Ergebnis | Nachweis und Einschränkung |
|---|---|---|---|
| 1 | Registrierung und Anmeldung | bestanden | B: Einrichtungslink, Passwort, Passkey (virtueller Authenticator). Ein echtes Face ID wurde nicht getestet. |
| 2 | Haushalt erstellen | bestanden | B |
| 3 | Lagerort anlegen | bestanden | B |
| 4 | Bekanntes Lebensmittel scannen | bestanden | B: Handscanner-Eingabe; Barcodefoto über die Kameraerkennung im Container-Stack. Der Livescan mit einer echten Kamera wurde nicht getestet. |
| 5 | Unbekanntes Lebensmittel scannen | bestanden | A, B |
| 6 | Produktdaten automatisch abrufen | bestanden | Echte Abfrage von Open Food Facts: 4 von 5 Barcodes gefunden, 75 bis 491 ms. Open Products Facts antwortet, ein Treffer von dort wurde nicht nachgewiesen. Die Quelle enthält falsche Einträge, deshalb zeigt Inventra jeden Treffer vor dem Speichern. |
| 7 | Produkt anlegen | bestanden | A, B |
| 8 | Packungen mit verschiedenen Daten | bestanden | A, B: Verbrauch nimmt zuerst die ältere Charge |
| 9 | Eigene Inventarnummern | bestanden | A, B |
| 10 | Scanbares PDF-Etikett | bestanden | A: QR-Code und Code 128 aus dem erzeugten Bild wieder ausgelesen. Ausdruck auf Papier nicht getestet. |
| 11 | Etikett scannen | bestanden | A, B: öffnet genau die Einheit |
| 12 | Teilverbrauch | bestanden | A, B |
| 13 | Umlagern | bestanden | A, B |
| 14 | Einfrieren | bestanden | A, B |
| 15 | Haltbarkeitsdatum fotografieren | mit nachgestellter KI bestanden | A: vollständiger Ablauf, die Antwort von Anthropic war simuliert. Ohne Schlüssel kein Test mit dem echten Dienst. |
| 16 | Kassenzettel analysieren | mit nachgestellter KI bestanden | wie 15 |
| 17 | Doppelte Kassenzettelbuchung | bestanden | A: serverseitig verhindert |
| 18 | KI-Bestandsabfrage | mit nachgestellter KI bestanden | wie 15 |
| 19 | Schreibende KI-Aktion bestätigen | bestanden | A für den Assistenten (simuliert), B über MCP: keine Buchung vor der Freigabe |
| 20 | Einkaufsliste | bestanden | A, B, auch ohne Netz |
| 21 | Rezept aus Beständen generieren | mit nachgestellter KI bestanden | wie 15 |
| 22 | Wochenplan | bestanden | A, B. Der KI-Vorschlag dazu nur mit nachgestellter KI. |
| 23 | Haushaltsgegenstand | bestanden | A, B |
| 24 | MCP-Werkzeuge abrufen | bestanden | B: 30 Werkzeuge |
| 25 | Angemeldeter MCP-Zugriff | bestanden | B: OAuth mit Zustimmung im Browser. Die Verbindung mit dem echten Claude steht nach der Ersteinrichtung an. |
| 26 | Anonymer MCP-Zugriff | bestanden | B: 401 |
| 27 | Mandantentrennung | bestanden | A: alle Bereiche, B: Stichprobe |
| 28 | Ausfall von Anthropic | bestanden | A: Fehler, Zeitüberschreitung, Budget erschöpft; B: ohne Schlüssel verständliche Meldung |
| 29 | Neustart der Container | bestanden | B: alle Dienste nach 14 bis 23 Sekunden gesund, Daten vorhanden |
| 30 | Backup und Wiederherstellung | bestanden | B: Sicherung, automatischer Test und vollständige Rücksicherung |
| 31 | Mobile Darstellung | bestanden | A, B in Chromium mit iPhone-Abmessungen. Safari auf einem echten iPhone wurde nicht getestet. |
| 32 | HTTPS und Reverse Proxy | bestanden | C: gültiges Zertifikat, HTTP/2, Umleitung von HTTP, Sicherheitsköpfe, 401 ohne Anmeldung für API und MCP, 413 ab 16 MB. Bestehende Proxy Hosts unverändert. |

## Nicht getestet

- Echte Aufrufe von Anthropic: Alle KI-Abläufe laufen in den Tests gegen nachgestellte Antworten. Nach dem Eintragen eines Schlüssels prüft Inventra ihn selbst.
- Etikettendrucker (ZPL, IPP, CUPS): keine Hardware. Getestet sind die erzeugten Druckdaten und die Fehlerbehandlung.
- Zustellung von Push-Mitteilungen auf ein echtes Gerät: Getestet sind Anmeldung, Verschlüsselung, Versand und Fehleranzeige gegen einen nachgestellten Push-Dienst.
- E-Mail-Versand über einen echten Server.
- Single Sign-on mit einem echten Anbieter: nachgestellt mit echt signierten Tokens.

## Aktualisierung und Rückweg

Im Probebetrieb mit eigener Registry und vorhandenen Daten, Version 1.3.2:

| Ablauf | Ergebnis |
|---|---|
| Update wie durch „Update Stack“ mit geänderter Datenbankstruktur | bestanden, Sicherung vor der Migration angelegt, Daten vollständig |
| `zurueck` ohne und mit geänderter Datenbankstruktur | bestanden, alter Datenbankstand automatisch eingespielt |
| Absichtlich defekte Version über `update` | bestanden, nach 20 Sekunden lief wieder die vorherige samt ihrer Compose-Datei |
| Geänderte Compose-Datei in der neuen Version | bestanden, übernommen und mit `zurueck` wieder zurückgenommen |
| Compose-Datei mit fremdem Verzeichnis, fremdem Image, Ports, `privileged`, Host-Netz, fremdem Docker-Netz, `env_file` oder ohne Schutzoptionen | jede Variante abgelehnt, nichts geändert |
| Umstellung einer Installation der Version 1.3.1 mit zwei Images auf das gemeinsame Image, hin und zurück | bestanden, Daten und Anmeldungen erhalten |
| Update von 1.3.3 auf 1.3.4 mit Compose 5.5.0, wenn Docker zuvor `192.168.0.0/20` vergeben hatte | bestanden, beide Netze durch die festen Bereiche ersetzt, Daten erhalten, Rückweg geprüft |
| Adressbereich, der sich mit einem vorhandenen Docker-Netz überschneidet | abgelehnt, nichts geändert |
| Neuinstallation mit `deploy/setup.sh`: mit Ports, im Proxy-Netz, aus dem Quellcode gebaut | bestanden, nach 19 Sekunden bereit |
| Image mit zu altem Schema | bestanden, Start wird mit Erklärung verweigert |

## Geschwindigkeit

| Messung | Ziel | Ergebnis |
|---|---|---|
| Erste Ansicht (Anmeldung) auf dem Telefon, schnelles Netz | LCP unter 1,5 s | 0,5 s |
| dieselbe bei 1,6 Mbit/s, 150 ms Latenz und vierfach gebremster CPU | LCP unter 3 s | 2,6 s |
| Übertragene Daten beim ersten Aufruf | unter 400 KiB | 282 KiB |
| Layoutverschiebung (CLS) | unter 0,1 | 0 |
| Startseite im API-Aufruf bei 1.500 Produkten | unter 200 ms | 96 ms |
| Suche mit Tippfehler bei 1.500 Produkten | unter 100 ms | 43 ms |
| Änderung erscheint auf dem zweiten Gerät | unter 1 s | 0,14 s im Probebetrieb |
| Arbeitsspeicher aller Container im Leerlauf | unter 1 GB | rund 560 MB |

## Wiederholen

```bash
cd backend && uv run pytest                                    # INVENTRA_TEST_DATABASE_URL auf ein leeres PostgreSQL 18
cd frontend && npm run test && npx playwright test             # startet Backend und Oberfläche selbst
APP=https://… MCP=https://… SETUP_TOKEN=… node tests/abnahme.mjs   # nur gegen eine leere Testinstanz
```
