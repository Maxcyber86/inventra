# Bereitstellung

Inventra läuft auf jedem Linux-Server oder NAS mit Docker. Für Unraid gibt es zusätzlich ein Installationsskript, siehe [unten](#unraid).

## Voraussetzungen

- Docker 25 oder neuer mit Compose ab 2.24, 64-Bit-Intel- oder AMD-Prozessor (das fertige Image gibt es nur für `linux/amd64`, für ARM selbst bauen)
- rund 1 GB freier Arbeitsspeicher, 3 GB Speicherplatz
- ein Reverse Proxy mit HTTPS und zwei Namen, etwa `inventra.example.org` und `inventra-mcp.example.org`. Ohne HTTPS sperren Browser Kamera, Passkeys, Push und die Installation als App. Der zweite Name ist nur für die Anbindung von KI-Anwendungen über MCP nötig.

## Installation

```bash
git clone https://github.com/Maxcyber86/inventra.git
cd inventra/deploy
bash setup.sh https://inventra.example.org https://inventra-mcp.example.org
docker compose up -d --wait
```

`setup.sh` erzeugt die `.env` mit zufälligen Zugangsdaten, legt das Datenverzeichnis `data` an und nennt den Link zur Ersteinrichtung. Ohne weitere Angaben lauschen Oberfläche und MCP-Server auf `127.0.0.1:8480` und `127.0.0.1:8490`.

| Schalter | Wirkung |
|---|---|
| `--netz NAME` | verbindet Inventra mit dem Docker-Netz eines vorhandenen Reverse Proxys statt Ports zu veröffentlichen. Ziele sind dann `http://inventra-web:8080` und `http://inventra-mcp:8000`. |
| `--subnetz A.B.C.0/24` | Adressbereich für die Docker-Netze von Inventra, sonst sucht das Skript einen freien aus `172.31.x.0/24` |
| `--bauen` | baut das Image aus dem Quellcode, statt es herunterzuladen (`docker compose build`, danach `up`) |

## Adressbereiche

Inventra legt eigene Docker-Netze mit festen, kleinen Adressbereichen an. Sie dürfen kein Netz überdecken, aus dem du den Host erreichst: Heimnetz, VPN oder ein zweiter Standort. Sonst schickt der Host seine Antworten dorthin in das Docker-Netz, und er ist von dort nicht mehr erreichbar.

`setup.sh` und das Installationsskript für Unraid vergleichen mit allen Docker-Netzen und Routen des Hosts. Netze, die der Host nur über sein Standardgateway erreicht, sind für die Skripte nicht sichtbar. Prüfe das selbst mit einer Adresse aus jedem dieser Netze:

```bash
ip route get 192.168.1.50   # muss über das Gateway gehen (via …), nicht über eine Bridge (dev br-…)
```

Zum Ändern die Werte `INVENTRA_SUBNET_…` in der `.env` anpassen (jeweils `/24` bis `/28`), danach `docker compose down && docker compose up -d --wait`. Die Daten bleiben erhalten.

## Reverse Proxy

Der Proxy muss `Host`, `X-Forwarded-For` und `X-Forwarded-Proto` weitergeben und Antworten ungepuffert durchreichen, sonst erscheinen Live-Aktualisierungen und Antworten des Assistenten verspätet. Beispiel für nginx, sinngemäß für beide Namen:

```nginx
server {
  listen 443 ssl;
  http2 on;
  server_name inventra.example.org;
  # ssl_certificate …;  ssl_certificate_key …;
  client_max_body_size 16m;
  location / {
    proxy_pass http://127.0.0.1:8480;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 300s;
  }
}
```

**Nginx Proxy Manager:** Force SSL und HTTP/2 ein, Zwischenspeicher und „Block Common Exploits“ aus (sonst drohen Fehlalarme bei OAuth), als Zusatzkonfiguration die Zeilen `client_max_body_size`, `proxy_buffering` und `proxy_read_timeout` von oben.

Erreicht der Proxy Inventra aus einem anderen Netz als `172.16.0.0/12`, gehört es in `INVENTRA_TRUSTED_PROXIES`. Sonst sehen Anmeldeschutz und Protokoll die Adresse des Proxys statt der des Geräts.

## Aktualisieren

```bash
docker compose pull && docker compose up -d --wait
```

`INVENTRA_VERSION=stable` folgt jeder neuen Version, eine Nummer wie `1.3.4` hält sie fest. Ändert sich die Compose-Datei, weist der [Changelog](../CHANGELOG.md) darauf hin, dann vorher `git pull`.

Bei jedem Versionswechsel sichert Inventra vor dem Start selbst die Datenbank nach `backups/vor-update` (die letzten 5 bleiben). Schlägt diese Sicherung fehl und wäre eine Änderung am Datenbankschema nötig, startet die neue Version nicht und die Datenbank bleibt unverändert.

**Zurück:** In der `.env` die vorherige Nummer eintragen und `docker compose up -d --wait`. Hat die neue Version das Schema geändert, verweigert die alte den Start mit einer Erklärung. Dann die Sicherung aus `backups/vor-update` einspielen, siehe [Wiederherstellung](BACKUP_RESTORE.md#datenbank-wiederherstellen). Danach erfasste Daten fehlen dann.

## Einstellungen in der `.env`

| Variable | Bedeutung | Vorgabe |
|---|---|---|
| `INVENTRA_IMAGE` | Quelle des Images, etwa für einen Fork | `ghcr.io/maxcyber86/inventra` |
| `INVENTRA_VERSION` | `stable` folgt jeder neuen Version, eine Nummer hält sie fest | stable |
| `INVENTRA_PUBLIC_URL`, `INVENTRA_MCP_PUBLIC_URL` | öffentliche Adressen; eine Änderung macht Passkeys und MCP-Verbindungen ungültig | |
| `INVENTRA_DATA` | Datenverzeichnis | `./data` |
| `INVENTRA_PROXY_NETWORK` | Docker-Netz, an dem Oberfläche und MCP-Server hängen | `inventra-proxy` |
| `INVENTRA_BIND`, `INVENTRA_WEB_PORT`, `INVENTRA_MCP_PORT` | Adresse und Ports, nur mit `compose.port.yaml` | 127.0.0.1, 8480, 8490 |
| `INVENTRA_DB_PASSWORD`, `INVENTRA_DB_ADMIN_PASSWORD` | gelten nur beim ersten Start; später zusätzlich in PostgreSQL ändern | zufällig |
| `INVENTRA_SECRET_KEY` | verschlüsselt gespeicherte Schlüssel | zufällig |
| `INVENTRA_SETUP_TOKEN` | Ersteinrichtung | zufällig |
| `INVENTRA_SUBNET_INTERNAL`, `INVENTRA_SUBNET_EGRESS`, `INVENTRA_SUBNET_PROXY` | Adressbereiche der Docker-Netze, siehe [Adressbereiche](#adressbereiche) | `172.31.120.0/26`, `.64/26`, `.128/26` |
| `INVENTRA_TRUSTED_PROXIES` | Netze, deren Angabe der Client-Adresse vertraut wird | Docker-Netze |
| `INVENTRA_CPUSET_WEB`, `INVENTRA_CPUSET_BATCH` | CPU-Kerne für Oberfläche und API, für Hintergrunddienste | alle |
| `INVENTRA_BACKUP_AT`, `INVENTRA_BACKUP_KEEP_DAILY`, `INVENTRA_BACKUP_KEEP_WEEKLY` | Zeitpunkt und Aufbewahrung | 04:15, 14, 8 |
| `INVENTRA_AI_MONTHLY_BUDGET_USD` | anfängliches KI-Budget je Haushalt | 10 |
| `INVENTRA_PRODUCT_API_CONTACT` | Kontakt für Open Food Facts. Das Projekt bittet um eine solche Angabe. | leer |
| `INVENTRA_SMTP_HOST`, `_PORT`, `_USER`, `_PASSWORD`, `_FROM` | E-Mail-Versand | aus |
| `INVENTRA_VAPID_SUBJECT` | Kontakt für die Push-Dienste | öffentliche Adresse |
| `INVENTRA_OIDC_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_LABEL` | Single Sign-on, Rückadresse `https://inventra.example.org/api/v1/auth/oidc/callback` | aus |

Änderungen wirken nach `docker compose up -d`.

## Ausgehende Verbindungen

`ghcr.io` (nur Docker, für Updates), `world.openfoodfacts.org`, `world.openproductsfacts.org`, `api.anthropic.com`, Push-Dienste der Browserhersteller, optional Mailserver und Drucker. Mehr braucht Inventra nicht.

## Fehlersuche

| Beobachtung | Prüfen |
|---|---|
| Nach einem Update startet `inventra-api` nicht | `docker compose logs inventra-api` nennt den Grund; zurück siehe oben |
| 502 im Browser | `docker compose ps`: Ist `inventra-web` gesund? Danach `docker compose logs inventra-api` |
| Anmeldung scheitert mit „fremde Seite“ | `INVENTRA_PUBLIC_URL` muss exakt der Adresse im Browser entsprechen |
| Live-Aktualisierung verzögert | Zusatzkonfiguration des Reverse Proxys, siehe oben |
| Kamera, Passkeys, Push oder Installation als App fehlen | nur über HTTPS möglich; Berechtigung im Browser |
| Niemand kann sich mehr anmelden | `docker exec inventra-api python -m inventra.admin password-link <E-Mail-Adresse>` |

## Unraid

Alternative zur Installation oben für den Compose Manager, mit eingeschränktem Fernzugriff für Aktualisierungen.

1. `deploy/unraid/standort.env.example` als `standort.env` speichern und ausfüllen: Verzeichnisse, Adressen, Docker-Netz des Reverse Proxys, erlaubte Netze.
2. Schlüsselpaar für den Fernzugriff erzeugen: `ssh-keygen -t ed25519 -f inventra-deploy`
3. Installationsskript erzeugen: `deploy/unraid/build-installer.sh "$(cat inventra-deploy.pub)" > installer.sh`
4. Im Unraid-Terminal als root `bash installer.sh` ausführen. Es legt Verzeichnisse, `.env`, Compose-Projekt und Zugang an, startet Inventra und zeigt den Link zur Ersteinrichtung. Mehrfaches Ausführen ist unschädlich.

**Aktualisieren** geht danach im Compose Manager mit „Update Stack“ oder über dessen Auto-Update. `inventra-deploy update` kann mehr: Es erstellt vorher ein geprüftes Vollbackup, übernimmt eine geänderte Compose-Datei nach Prüfung und kehrt bei einem Fehler selbst zur vorherigen Version zurück.

| `inventra-deploy …`, lokal in `<Datenverzeichnis>/bin` oder über SSH | Wirkung |
|---|---|
| `status` | Version, Zustand, Speicher, letztes Backup (nur lesen) |
| `logs api` | letzte 200 Zeilen; auch web, mcp, worker, print, db, backup (nur lesen) |
| `backup` | Backup mit Wiederherstellungstest |
| `update`, `update <version>` | neueste oder bestimmte Version, mit automatischem Rückweg |
| `zurueck` | vorherige Version, bei geändertem Schema samt Datenbankstand von vor der Aktualisierung. **Danach erfasste Daten fehlen dann**, bleiben aber in der Datenbank `inventra_alt_…` erhalten. |
| `start`, `stop` | Stack starten, anhalten |

`bash installer.sh entfernen` entzieht den Zugang und hält den Stack an. Daten bleiben erhalten.

## Wie eine Version entsteht

Jeder Push auf `main` startet bei GitHub Actions (`.github/workflows/version.yml`) alle Prüfungen. Steht im Code eine Versionsnummer, die es noch nicht gibt, wird zusätzlich das Image gebaut und der vollständige Stack damit gestartet, einschließlich der Aktualisierung von der bisherigen Version. Erst wenn alles besteht, landet es mit fester Nummer und dem mitlaufenden Tag `stable` in der GitHub Container Registry.

Veröffentlichen: `__version__` in `backend/inventra/__init__.py` erhöhen, `CHANGELOG.md` um den passenden Abschnitt ergänzen, auf `main` pushen. Eine veröffentlichte Nummer wird nie überschrieben. In einem Fork landet das Image unter dem eigenen Konto, dazu `INVENTRA_IMAGE` in der `.env` anpassen.

Image von Hand bauen:

```bash
docker build -t inventra .
```
