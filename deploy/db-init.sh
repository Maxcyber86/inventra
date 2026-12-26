#!/bin/sh
# Läuft einmalig beim Anlegen der Datenbank. Die Anwendung bekommt ein eigenes Konto ohne Administratorrechte.
set -eu
psql -v ON_ERROR_STOP=1 -v pw="$INVENTRA_DB_PASSWORD" -U postgres <<'SQL'
CREATE ROLE inventra LOGIN PASSWORD :'pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE inventra OWNER inventra;
REVOKE CONNECT ON DATABASE inventra FROM PUBLIC;
\connect inventra
ALTER SCHEMA public OWNER TO inventra;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL
