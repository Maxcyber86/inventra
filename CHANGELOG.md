# Änderungen

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## 1.3.4 (26.12.2026)

- Die Docker-Netze haben feste, kleine Adressbereiche (`172.31.120.0/24`, in `.env` änderbar). Bisher wählte Docker selbst und nahm bei vollem Vorrat `192.168.0.0/20`. Das konnte Heimnetz oder VPN überdecken, der Host war von dort nicht mehr erreichbar
- `setup.sh` und das Installationsskript für Unraid suchen einen freien Bereich. `inventra-deploy` prüft vor jeder Übernahme auf Überschneidungen
- Anmeldeschutz: Die Adresse des Geräts wird auch dann richtig erkannt, wenn die Docker-Netze außerhalb von `172.16.0.0/12` liegen. Zuvor teilten sich in diesem Fall alle Geräte ein Limit
- Hinweis für vorhandene Installationen ohne Unraid-Skript: `git pull`, danach einmal `docker compose down && docker compose up -d --wait`. Daten bleiben erhalten

## 1.3.3 (26.12.2026)

- Artikelseite stürzte ab, wenn das Gerät den Artikel noch aus einer Version vor 1.3.0 zwischengespeichert hatte. Der gespeicherte Stand gilt jetzt nur für die Version, die ihn geschrieben hat. Einkaufslisten bleiben auch nach einem Update ohne Empfang lesbar
- Scheitert eine Ansicht an gespeicherten Daten, lädt sie sich mit frischen Daten neu. „Neu laden“ verwirft den gespeicherten Stand
- Alle Ansichten und Dialoge werden automatisch auch mit leerem Haushalt, nur mit Pflichtangaben, mit fehlenden Werten und mit einem alten Stand auf dem Gerät geprüft
- Stornieren nach Umlagern oder Einfrieren einer Teilmenge prüft spätere Änderungen jetzt immer. Bisher hing das in seltenen Fällen von der Reihenfolge zweier Buchungen derselben Millisekunde ab

## 1.3.2 (26.12.2026)

- Ein einziges Image `inventra` statt getrennter Images für Server und Oberfläche. Die Aufteilung auf sieben Container mit getrennten Netzen bleibt

## 1.3.1 (26.12.2026)

Unraid: Installationsskript einmal erneut ausführen, danach übernimmt `inventra-deploy update` auch Änderungen an der Compose-Datei.

- Inventra ist quelloffen unter der MIT-Lizenz
- `deploy/setup.sh` richtet Inventra auf jedem Docker-Server ein, mit Ports oder im Netz eines vorhandenen Reverse Proxys
- Aktualisierung über `inventra-deploy` bringt die Compose-Datei der neuen Version mit, geprüft gegen eine Positivliste und mit automatischem Rückweg
- Datensicherung meldet einen Datenbankfehler sofort, statt zu warten
- Annahme einer Push-Mitteilung steht im Protokoll
- Haltbarkeit in der Tabelle am Rechner wird nicht mehr abgeschnitten

## 1.3.0 (26.12.2026)

- Nährwerte je Produkt mit 23 Nährstoffen, darunter Eisen, Calcium, Jod und Vitamine. Quellen: Open Food Facts, Foto der Nährwerttabelle, eigene Eingabe. Lücken füllt der Bundeslebensmittelschlüssel 4.0, jeder Wert zeigt seine Herkunft
- Nährwerte je Portion für Rezepte, offene Zutaten lassen sich automatisch oder von Hand zuordnen
- „Woche planen“ mit einer KI in der Rolle von Koch und Ernährungsberatung: Tag für Tag, passend zu Alter, Energiebedarf und Vorrat, mit Austausch einzelner Tage. Allergien prüft der Server zusätzlich
- Nährstoffbilanz des Essensplans je Person gegen die Referenzwerte der DGE. Lücken in den Daten sind als solche gekennzeichnet
- Das MHD oder Verbrauchsdatum steht auf jedem Etikett einer Packung mit Datum, auch wenn der Vorlage das Feld fehlt. Der Druckdialog führt direkt zu den Inhalten der Vorlage und weist auf Packungen ohne Datum hin
- Datum fotografieren: Wird es nicht richtig erkannt, genügt ein Rahmen um den Aufdruck, und nur dieser Ausschnitt wird gelesen
- Mitteilungen lassen sich einzeln und gesammelt löschen. Gelöschtes kommt durch Automatisierungen nicht zurück
- Push: Einschalten geschieht nur noch an einer Stelle, danach folgt sofort eine Testmitteilung. Scheitert etwas, nennt Inventra den Grund. Der missverständliche Schalter „Push auf angemeldete Geräte“ entfällt
- Handscanner: Ein kurzes Stocken der Funkverbindung liefert keinen unvollständigen Code mehr
- Datumsfeld auf iPhone und iPad ragt nicht mehr über die Schaltfläche daneben
- Schaltflächen, Schalter und Felder in allen Ansichten auf Größe, Abstand und Ausrichtung geprüft und vereinheitlicht

## 1.2.1 (26.12.2026)

- Startseite wieder ohne die Kacheln aller Bereiche. Einstellungen, Verwaltung und die übrigen Bereiche liegen wie zuvor im Menü oben rechts
- Etikettenvorschau überdeckt auf dem Telefon nicht mehr den Titel der Vorlage

## 1.2.0 (26.12.2026)

- Assistent: stürzt nicht mehr ab, wenn ein Werkzeug keine Treffer liefert. Auch bereits gespeicherte Gespräche öffnen sich wieder
- Neues Produkt: Datum und Anzahl der Packung stehen direkt im Formular, tippen oder fotografieren, Anlegen und Einbuchen in einem Schritt
- Leere Datumsfelder zeigen auf iPhone und iPad „Datum wählen“
- Untere Leiste zeigt deutlich, in welchem Bereich du bist
- Startseite mit direktem Zugang zu allen Bereichen auf Telefon und Tablet
- Neuer Bereich „Verwaltung“ mit Nutzern, Datensicherung, KI-Kosten und Systemzustand
- Anzeigefehler werden ohne Inhalte im Protokoll des eigenen Servers festgehalten

## 1.1.0 (26.12.2026)

Unraid: Installationsskript einmal erneut ausführen.

- Aktualisieren direkt im Unraid Compose Manager, auch per Auto-Update
- Automatische Datenbanksicherung vor jedem Versionswechsel
- `inventra-deploy zurueck` stellt die vorherige Version samt passendem Datenbankstand wieder her
- Images entstehen geprüft bei GitHub und liegen in der GitHub Container Registry

## 1.0.0 (26.12.2026)

Erste Version.

- Bestand mit Chargen, Stücken, Haltbarkeit, Inventur und Storno
- Scanner, Wareneingang, Kassenzettel, Produktdaten aus Open Food Facts und Open Products Facts
- Einkaufslisten mit Offline-Modus, Rezepte, Essensplan
- Gegenstände mit Inventarnummern, Garantie und Belegen
- Etikettendesigner mit PDF, PNG, SVG und ZPL, Druck über IPP, CUPS und Netzwerk
- Auswertungen, Automatisierungen, Mitteilungen per Push und E-Mail
- KI-Assistent mit Freigaben und Monatsbudget, MCP-Server mit OAuth 2.1
- Nutzerverwaltung mit Rollen, Einladungen, Sperren und Passwort-Links, Passkeys, Single Sign-on
- Import aus CSV, JSON, Grocy und Homebox, vollständiger Export
- Bereitstellung als Compose-Projekt mit geprüftem Datenbank-Backup
