#!/bin/bash
# Prüft die echten Produktdatenbanken mit dem gebauten Image. Eigene Wegwerf-Container, räumt hinterher auf.
set -eu
N=inventra-pruefung-$$
trap 'docker rm -fv $N-db >/dev/null 2>&1; docker network rm $N >/dev/null 2>&1' EXIT
docker network create $N >/dev/null
docker run -d --name $N-db --network $N -e POSTGRES_PASSWORD=pruefung postgres:18-alpine >/dev/null
until docker exec $N-db psql -h 127.0.0.1 -U postgres -c 'select 1' >/dev/null 2>&1; do sleep 1; done
docker run --rm -i --network $N -e INVENTRA_DATABASE_URL=postgresql+psycopg://postgres:pruefung@$N-db:5432/postgres -e INVENTRA_SECRET_KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n') \
  -e INVENTRA_PUBLIC_URL=http://localhost "${1:-ghcr.io/maxcyber86/inventra:stable}" sh -c 'alembic upgrade head >/dev/null 2>&1; python -' <<'PY'
import asyncio, time
from inventra.services import productdata as p
async def main():
    # Barilla Spaghetti, Nutella, Coca-Cola, Fairy/Frosch (Haushalt), unbekannt
    for code in ("8076800195057", "3017620422003", "5449000000996", "4001499013584", "4006381333931"):
        t = time.perf_counter(); r = await p.lookup(code); ms = (time.perf_counter() - t) * 1000
        t = time.perf_counter(); await p.lookup(code); again = (time.perf_counter() - t) * 1000
        d = r["data"] or {}
        print(code, "gefunden" if r["found"] else "nicht gefunden", {k: (str(v)[:70]) for k, v in d.items() if v}, "nicht erreichbar:", r["unavailable"], f"{ms:.0f} ms, danach {again:.0f} ms")
asyncio.run(main())
PY
