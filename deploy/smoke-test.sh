#!/bin/bash
# Startet den vollständigen Stack mit dem fertigen Image in einem Wegwerf-Verzeichnis, optional zuerst die bisherige
# Version, und prüft Start, Ersteinrichtung, Datenerhalt und Sicherung. Nur für CI oder einen Testrechner.
#   smoke-test.sh IMAGE VERSION [BISHERIGE_VERSION]
set -euo pipefail
cd "$(dirname "$0")"
IMAGE=$1; NEW=$2; OLD=${3:-}
[ -z "$(docker ps -aq --filter name=^inventra-)" ] || { echo "Hier läuft schon ein Inventra. Abbruch."; exit 1; }
WORK=$(mktemp -d); DATA=$WORK/daten
mkdir -p "$DATA"/{db,files,backups/vor-update}
sudo chown -R 10001:10001 "$DATA/files" "$DATA/backups"; sudo chown 70:70 "$DATA/db"
cp compose.yaml db-init.sh backup.sh "$WORK"
dc() { INVENTRA_VERSION=$VERSION docker compose --project-directory "$WORK" -p inventra -f "$WORK/compose.yaml" "$@"; }
trap 'echo "Fehler in Zeile $LINENO"' ERR
trap 'code=$?; [ $code = 0 ] || dc logs --tail 25; dc down -v > /dev/null 2>&1; sudo rm -rf "$WORK"; exit $code' EXIT
cat > "$WORK/.env" <<ENV
INVENTRA_IMAGE=$IMAGE
INVENTRA_DATA=$DATA
INVENTRA_PUBLIC_URL=https://inventra.test
INVENTRA_MCP_PUBLIC_URL=https://inventra-mcp.test
INVENTRA_DB_ADMIN_PASSWORD=$(openssl rand -hex 16)
INVENTRA_DB_PASSWORD=$(openssl rand -hex 16)
INVENTRA_SECRET_KEY=$(openssl rand -hex 32)
INVENTRA_SETUP_TOKEN=einrichtung
ENV
get() { docker exec inventra-web python -c "import urllib.request as u; print(u.urlopen('http://127.0.0.1:8080$1', timeout=10).read().decode())"; }
users() { docker exec inventra-db psql -U postgres -d inventra -Atc 'SELECT count(*) FROM user_account'; }

VERSION=${OLD:-$NEW}
echo "Start mit $VERSION"; dc up -d --wait --wait-timeout 180 --quiet-pull
get /api/health | grep ok > /dev/null; get / | grep '<div id="root"' > /dev/null
docker exec -i inventra-api python - <<'PY'
import json, urllib.request as u
body = {"token": "einrichtung", "name": "Test", "email": "test@example.org", "password": "Nur-fuer-den-Test-1", "household": "Test"}
u.urlopen(u.Request("http://127.0.0.1:8000/api/v1/setup", json.dumps(body).encode(), {"Content-Type": "application/json", "X-Requested-With": "inventra", "Origin": "https://inventra.test"}))
PY
[ "$(users)" = 1 ]
if [ -n "$OLD" ]; then
  VERSION=$NEW; echo "Aktualisierung auf $VERSION"; dc up -d --wait --wait-timeout 180 --quiet-pull
  [ "$(users)" = 1 ]; [ "$(sudo ls "$DATA/backups/vor-update" | wc -l)" -ge 1 ]
fi
get /api/v1/setup | grep "\"version\":\"$NEW\"" > /dev/null; get /api/v1/setup | grep '"needs_setup":false' > /dev/null
docker exec inventra-backup sh /backup.sh now
echo "Bestanden"
