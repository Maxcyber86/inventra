#!/bin/bash
# Bereitet eine Installation vor: erzeugt .env mit zufälligen Zugangsdaten und legt die Datenverzeichnisse an.
#   bash setup.sh ADRESSE [MCP-ADRESSE] [--netz DOCKER-NETZ] [--subnetz A.B.C.0/24] [--bauen]
#   bash setup.sh https://inventra.example.org https://inventra-mcp.example.org
# --netz   verbindet Inventra mit dem Docker-Netz eines vorhandenen Reverse Proxys, statt Ports zu veröffentlichen
# --subnetz  privater Adressbereich für die Netze von Inventra, sonst wird ein freier aus 172.31.x.0/24 gewählt
# --bauen  baut das Image aus diesem Quellcode, statt es herunterzuladen
set -euo pipefail
umask 077
cd "$(dirname "$0")"
usage() { sed -n '3,7s/^# *//p' "$0"; exit 2; }
fail() { echo "$*" >&2; exit 1; }
. ./netze.sh

urls=(); net=''; range=''; files=compose.yaml
while [ $# -gt 0 ]; do
  case $1 in
    --netz) net=${2:-}; [ -n "$net" ] || usage; shift ;;
    --subnetz) range=${2:-}; [[ $range =~ ^[0-9]+\.[0-9]+\.[0-9]+\.0/24$ ]] && netz_bereich "$range" > /dev/null || usage; shift ;;
    --bauen) files+=:compose.build.yaml ;;
    http://*|https://*) urls+=("${1%/}") ;;
    *) usage ;;
  esac
  shift
done
[ ${#urls[@]} -ge 1 ] || usage
for tool in docker openssl; do command -v $tool > /dev/null || fail "$tool fehlt."; done
docker compose version > /dev/null || fail "Docker Compose fehlt."
[ ! -e .env ] || fail ".env ist schon vorhanden und bleibt unverändert."
[ -z "$(ls -A data/db 2>/dev/null)" ] || fail "data/db enthält schon eine Datenbank, aber .env fehlt. Abbruch, damit nichts verloren geht."
if [ -n "$net" ]; then
  docker network inspect "$net" > /dev/null 2>&1 || fail "Das Docker-Netz $net gibt es nicht."
  files+=:compose.proxy.yaml
else
  files+=:compose.port.yaml
fi

if [ -n "$range" ]; then
  used=$(netz_belegt)
  ! hit=$(netz_kollision "$range" "$used") || fail "$range überschneidet sich mit $hit auf diesem Rechner."
  block=${range%.0/24}
else
  block=$(netz_waehlen) || fail "Kein freier Adressbereich gefunden. Bitte mit --subnetz angeben."
fi

mkdir -p data/db data/files data/backups/vor-update
# Die Container laufen ohne Root-Rechte unter festen Kennungen. Der Umweg über Docker erspart sudo.
docker run --rm --network none -v "$PWD/data:/d" --entrypoint sh postgres:18-alpine -c 'chmod 755 /d && chown 70:70 /d/db && chown -R 10001:10001 /d/files /d/backups && chmod 750 /d/files /d/backups'
chmod 755 backup.sh db-init.sh
token=$(openssl rand -hex 16)
cat > .env <<ENV
# Inventra – Zugangsdaten und Einstellungen. Nicht weitergeben und mitsichern. Alle Variablen: docs/DEPLOYMENT.md
COMPOSE_FILE=$files
${net:+INVENTRA_PROXY_NETWORK=$net}
INVENTRA_VERSION=stable
# Adressbereiche der Docker-Netze. Sie dürfen kein Heimnetz und kein VPN überdecken.
$(netz_zeilen "$block")
INVENTRA_PUBLIC_URL=${urls[0]}
INVENTRA_MCP_PUBLIC_URL=${urls[1]:-http://localhost:8490}
INVENTRA_DB_ADMIN_PASSWORD=$(openssl rand -hex 24)
INVENTRA_DB_PASSWORD=$(openssl rand -hex 24)
# Verschlüsselt gespeicherte Schlüssel. Geht dieser Wert verloren, müssen hinterlegte API-Schlüssel neu eingetragen werden.
INVENTRA_SECRET_KEY=$(openssl rand -hex 32)
INVENTRA_SETUP_TOKEN=$token
TZ=${TZ:-Europe/Berlin}
ENV
echo "Docker-Netze: $block.0/24. Nutzt dein Heimnetz oder VPN diesen Bereich, jetzt in .env ändern."
echo "Vorbereitet. Starten mit:"
echo "  docker compose up -d --wait"
echo "Danach diesen Link öffnen und das erste Konto anlegen. Bitte nicht weitergeben:"
echo "  ${urls[0]}/einrichtung?token=$token"
