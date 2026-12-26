#!/bin/bash
# Erzeugt das eigenständige Installationsskript: build-installer.sh "ssh-ed25519 AAAA…" > installer.sh
# Die Angaben zum eigenen Standort stehen in standort.env (Vorlage: standort.env.example), die nicht ins Repository gehört.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=$(awk '{print $1" "$2}' <<< "${1:?Öffentlicher Schlüssel fehlt}")
[[ $KEY =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]] || { echo "Kein Ed25519-Schlüssel" >&2; exit 1; }
SITE=${SITE:-unraid/standort.env}
[ -r "$SITE" ] || { echo "Es fehlt $SITE, Vorlage: unraid/standort.env.example" >&2; exit 1; }
# shellcheck source=/dev/null
. "$SITE"
IMAGE=${IMAGE:-ghcr.io/maxcyber86/inventra}
for name in COMPOSE DATA PUBLIC_URL MCP_URL PROXY_NETWORK DEPLOY_FROM IMAGE; do
  value=${!name:-}
  [[ $value =~ ^[A-Za-z0-9./:,_-]+$ ]] || { echo "$name fehlt oder enthält unerlaubte Zeichen" >&2; exit 1; }
done
fill() { sed -e "s|@COMPOSE@|$COMPOSE|g" -e "s|@DATA@|$DATA|g" -e "s|@PUBKEY@|$KEY|g" -e "s|@PUBLIC_URL@|$PUBLIC_URL|g" -e "s|@MCP_URL@|$MCP_URL|g" -e "s|@PROXY_NETWORK@|$PROXY_NETWORK|g" -e "s|@DEPLOY_FROM@|$DEPLOY_FROM|g" -e "s|@IMAGE@|$IMAGE|g"; }
embed() { echo "put \"$1\" $2 <<'B64'"; base64 -w 120; echo B64; }
files() {
  embed "\$DIR/compose.yaml" 644 < compose.yaml
  embed "\$DIR/compose.override.yaml" 644 < unraid/compose.override.yaml
  embed "\$DIR/db-init.sh" 755 < db-init.sh
  embed "\$DIR/backup.sh" 755 < backup.sh
  embed "\$DATA/bin/netze.sh" 600 < netze.sh
  fill < unraid/inventra-deploy | embed "\$DATA/bin/inventra-deploy" 700
  fill < unraid/pruefe-stack.php | embed "\$DATA/bin/pruefe-stack.php" 600
}
files > /tmp/files.$$; trap 'rm -f /tmp/files.$$' EXIT
fill < unraid/installer.sh.in | sed -e "/^@FILES@\$/{r /tmp/files.$$" -e 'd}'
