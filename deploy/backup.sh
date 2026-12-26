#!/bin/sh
# Datenbank-Backup mit echtem Wiederherstellungstest.
#   backup.sh loop     täglich zur Zeit BACKUP_AT, beim ersten Start sofort
#   backup.sh run      jetzt sichern und prüfen
#   backup.sh check    Zustand für den Healthcheck
#   backup.sh restore DATEI   ersetzt die Datenbank (Anwendung vorher anhalten)
# Fotos und Belegdateien liegen unveränderlich in files/ und werden von der Dateisicherung des Hosts erfasst.
set -eu
umask 077
DIR=/backups
STATUS=$DIR/status.json
TEST_DB=inventra_restore_test
TABLES="household user_account membership product stock_lot stock_unit stock_movement inventory_item purchase shopping_item recipe asset audit_event"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
now() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
status() { # ok bytes verified_at error
  printf '{"finished_at":"%s","ok":%s,"bytes":%s,"verified_at":%s,"error":%s}\n' "$(now)" "$1" "$2" "$3" "$4" > "$STATUS.tmp"
  chmod 644 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}
counts() { # Zeilenzahlen der wichtigsten Tabellen, damit der Vergleich mehr prüft als „Befehl ohne Fehler"
  for t in $TABLES; do printf '%s=' "$t"; psql -XAtq -d "$1" -c "SELECT count(*) FROM $t"; done
}

run() {
  file=$DIR/daily/inventra-$(date '+%Y%m%d-%H%M%S').dump
  mkdir -p $DIR/daily $DIR/weekly
  rm -f $DIR/daily/*.part
  log "Sicherung beginnt"
  # Export und Zählung sehen denselben Stand der Daten
  mkfifo /tmp/in /tmp/out
  # Bricht bei einem SQL-Fehler ab, sonst würde das Lesen darunter ewig warten
  psql -XAtq -v ON_ERROR_STOP=1 -d inventra < /tmp/in > /tmp/out 2>/tmp/snap.err &
  exec 3>/tmp/in 4</tmp/out
  rm /tmp/in /tmp/out
  echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" >&3
  read -r snap <&4
  : > /tmp/before
  for t in $TABLES; do echo "SELECT '$t=' || count(*) FROM $t;" >&3; read -r line <&4; echo "$line" >> /tmp/before; done
  pg_dump -Fc -Z zstd:9 --no-owner --snapshot="$snap" -d inventra -f "$file.part"
  echo "COMMIT;" >&3; exec 3>&- 4<&-; wait
  mv "$file.part" "$file"

  log "Wiederherstellungstest beginnt"
  dropdb --if-exists --force $TEST_DB
  createdb -O inventra $TEST_DB
  pg_restore --exit-on-error --no-owner --role=inventra -d $TEST_DB "$file"
  counts $TEST_DB > /tmp/after
  dropdb --force $TEST_DB
  if ! diff /tmp/before /tmp/after; then log "Zeilenzahlen weichen ab"; return 1; fi

  week=$DIR/weekly/inventra-$(date '+%G-W%V').dump
  [ -e "$week" ] || cp "$file" "$week"
  prune $DIR/daily "$KEEP_DAILY"; prune $DIR/weekly "$KEEP_WEEKLY"
  size=$(stat -c %s "$file")
  status true "$size" "\"$(now)\"" null
  log "Sicherung geprüft: $(basename "$file"), $size Byte, $(tr '\n' ' ' < /tmp/after)"
}
prune() { ls -1 "$1"/*.dump 2>/dev/null | sort -r | tail -n +"$(($2 + 1))" | while read -r old; do rm -f -- "$old"; log "Alte Sicherung entfernt: $(basename "$old")"; done; }

safe_run() { # In eigener Shell, damit ein Fehler die Schleife nicht beendet
  if sh "$0" run; then return 0; fi
  status false 0 null '"Sicherung oder Wiederherstellungstest fehlgeschlagen, siehe Protokoll von inventra-backup"'
  log "FEHLER: Sicherung fehlgeschlagen"; return 1
}
fresh() { [ -e "$STATUS" ] && grep -q '"ok":true' "$STATUS" && [ $(($(date +%s) - $(stat -c %Y "$STATUS"))) -lt 93600 ]; }

case "${1:-}" in
  run) run ;;
  now) safe_run ;;
  check) fresh ;;
  restore)
    file=${2:?Datei angeben}
    [ -r "$file" ] || { log "Datei nicht lesbar: $file"; exit 1; }
    pg_restore --list "$file" > /dev/null
    # Erst vollständig in eine neue Datenbank einspielen, dann umbenennen. Der alte Stand bleibt erhalten.
    dropdb --if-exists --force inventra_new
    createdb -O inventra inventra_new
    pg_restore --exit-on-error --no-owner --role=inventra -d inventra_new "$file"
    old=inventra_alt_$(date '+%Y%m%d%H%M%S')
    psql -XAtq -v ON_ERROR_STOP=1 -d postgres \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'inventra'" \
      -c "ALTER DATABASE inventra RENAME TO $old" -c "ALTER DATABASE inventra_new RENAME TO inventra" -c "REVOKE CONNECT ON DATABASE inventra FROM PUBLIC" > /dev/null
    log "Wiederhergestellt. Der vorherige Stand liegt in der Datenbank $old."
    counts inventra ;;
  loop)
    trap 'exit 0' TERM INT
    # Beim ersten Start warten, bis die Anwendung ihr Schema angelegt hat
    until psql -XAtq -d inventra -c 'SELECT 1 FROM alembic_version' >/dev/null 2>&1; do sleep 5 & wait $!; done
    fresh || safe_run || true
    while :; do
      target=$(date -d "$(date '+%Y-%m-%d') $BACKUP_AT" '+%s'); current=$(date '+%s')
      [ "$target" -gt "$current" ] || target=$((target + 86400))
      sleep $((target - current)) & wait $!
      safe_run || { sleep 900 & wait $!; safe_run || true; }
    done ;;
  *) echo "Aufruf: backup.sh loop|run|now|check|restore DATEI"; exit 2 ;;
esac
