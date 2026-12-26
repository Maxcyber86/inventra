# Architektur

Inventra ist ein modularer Monolith: ein Python-Backend mit klar getrennten Modulen, eine statische Weboberfläche und eine PostgreSQL-Datenbank. Alle Dienste außer der Datenbank nutzen dasselbe Image und dieselbe Geschäftslogik.

```mermaid
flowchart LR
  Browser["Browser und App (PWA)"] -->|HTTPS| Proxy[Reverse Proxy]
  KI["KI-Anwendungen"] -->|HTTPS, OAuth| Proxy
  Proxy --> Web["inventra-web (nginx)"]
  Proxy --> MCP[inventra-mcp]
  Web -->|"/api/"| API[inventra-api]
  API --> DB[(inventra-db)]
  MCP --> DB
  Worker[inventra-worker] --> DB
  Print[inventra-print] --> DB
  Backup[inventra-backup] --> DB
  API --> Extern["Open Food Facts, Anthropic"]
  Worker --> Extern
  Print --> Drucker[Etikettendrucker]
```

## Dienste

| Dienst | Aufgabe | Netze |
|---|---|---|
| inventra-web | liefert die Oberfläche aus, leitet nur `/api/` weiter, setzt die Sicherheitsköpfe | internal, proxy |
| inventra-api | REST-API, Anmeldung, Live-Aktualisierung, Assistent; führt beim Start Migrationen aus | internal, egress |
| inventra-mcp | MCP-Server mit eigenem OAuth 2.1 | internal, proxy |
| inventra-worker | Kassenzettel, Mitteilungen, Automatisierungen, nächtliche Aufgaben | internal, egress |
| inventra-print | Druckaufträge, getrennt, damit ein hängender Drucker nichts blockiert | internal, egress |
| inventra-db | PostgreSQL 18 | internal |
| inventra-backup | tägliches Backup mit Wiederherstellungstest | internal |

Die Datenbank ist nur im internen Netz erreichbar. API und Hintergrunddienste sind nicht mit dem Proxy-Netz verbunden.

## Aufbau des Backends

| Pfad | Inhalt |
|---|---|
| `inventra/api/` | Endpunkte, Prüfung der Eingaben, Anmeldung, Idempotenz |
| `inventra/services/` | Geschäftslogik, unabhängig von HTTP |
| `inventra/tools.py` | Werkzeuge für Assistent und MCP, eine gemeinsame Registrierung |
| `inventra/ai/` | Anthropic-Anbindung, Budget, Kassenzettel, Fotos, Assistent |
| `inventra/labels/` | Etiketten zeichnen und drucken |
| `inventra/models.py` | Datenmodell |
| `inventra/jobs.py`, `worker.py` | Hintergrundaufträge |

Oberfläche: `src/pages` (Ansichten), `src/components` (Fachbausteine), `src/ui` (Grundbausteine), `src/lib` (Daten, Offline, Formate).

## Grundregeln

1. **Eine Anfrage ist eine Transaktion.** Der Commit erfolgt, bevor die Antwort den Client erreicht. Hintergrundaufträge werden erst danach eingereiht.
2. **Bestand ändert sich nur über Buchungen.** Jede Buchung schreibt Bewegungen. Ein Storno erzeugt Gegenbuchungen, nichts wird gelöscht.
3. **Wiederholungen sind gefahrlos.** Die Oberfläche sendet zu jeder Änderung einen Idempotency-Key.
4. **Haushalte sind strikt getrennt.** Ein Filter in der Datenbankschicht ergänzt jede Abfrage um den aktuellen Haushalt. Fehlt der Haushalt, bricht die Abfrage ab.
5. **KI schlägt vor, der Server entscheidet.** KI und MCP erreichen nur registrierte Werkzeuge mit geprüften Eingaben. Sensible Änderungen brauchen eine Freigabe in der Oberfläche.

## Entscheidungen

| Entscheidung | Grund | Preis dafür |
|---|---|---|
| Monolith statt Microservices | eine Transaktion über alle Bereiche, ein Image, wenig Betrieb | Teile skalieren nicht getrennt |
| PostgreSQL auch als Warteschlange (Procrastinate) | kein zusätzlicher Dienst, Aufträge liegen im selben Backup | für sehr hohe Lasten ungeeignet, hier unerheblich |
| Vite-PWA statt Server-Rendering | statische App-Hülle, offline nutzbar, strenge Content Security Policy | erste Ansicht braucht JavaScript |
| Server-Sent Events statt WebSocket | einfache Leitung durch den Proxy, automatische Wiederverbindung | belegt eine Verbindung je Fenster, daher HTTP/2 am Proxy |
| Ein API-Prozess | Live-Verteilung und Schnellbegrenzung im Speicher | mehr Last erfordert gemeinsame Ablage |
| Eigener OAuth-Server für MCP | keine Abhängigkeit von einem Identitätsanbieter, Zustimmung in Inventra | eigener Code, daher besonders getestet |
