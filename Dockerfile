# syntax=docker/dockerfile:1.12
# Ein Image für alles: API, MCP-Server, Hintergrunddienst, Druckdienst und Oberfläche. Welcher Teil läuft, bestimmt der Startbefehl
# in deploy/compose.yaml. Optionales Secret "ca": zusätzliche Zertifikate für Buildumgebungen hinter einem Unternehmensproxy.
FROM node:24-alpine AS web
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm --mount=type=secret,id=ca \
    if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

FROM python:3.13-slim-trixie AS python
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /build
COPY backend/pyproject.toml backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv --mount=type=secret,id=ca \
    if [ -s /run/secrets/ca ]; then export SSL_CERT_FILE=/run/secrets/ca PIP_CERT=/run/secrets/ca; fi; \
    pip install --quiet --no-cache-dir --root-user-action=ignore "uv>=0.11,<0.12" && uv sync --frozen --no-dev

# pg_dump muss mindestens so neu sein wie der Server, Debian liefert nur eine ältere Fassung
FROM postgres:18-trixie AS pg
RUN mkdir -p /opt/pg/lib && cp /usr/lib/postgresql/18/bin/pg_dump /usr/lib/postgresql/18/bin/pg_restore /opt/pg/ \
    && ldd /opt/pg/pg_dump /opt/pg/pg_restore | awk '/=> \//{print $3}' | sort -u | grep -vE '/(libc|libm|libpthread|libdl|librt|libresolv)\.so' | xargs -I{} cp -L {} /opt/pg/lib/

FROM nginxinc/nginx-unprivileged:1.31-trixie AS nginx
USER root
RUN mkdir -p /opt/nginx/lib && cp /usr/sbin/nginx /etc/nginx/mime.types /opt/nginx/ \
    && ldd /opt/nginx/nginx | awk '/=> \//{print $3}' | sort -u | grep -vE '/(libc|libm|libpthread|libdl|librt|libresolv)\.so' | xargs -I{} cp -L {} /opt/nginx/lib/

FROM python:3.13-slim-trixie
LABEL org.opencontainers.image.source="https://github.com/Maxcyber86/inventra" org.opencontainers.image.title="Inventra" org.opencontainers.image.description="Inventar- und Haushaltsverwaltung zum Selbstbetreiben" org.opencontainers.image.licenses="MIT" org.opencontainers.image.vendor="www.heitzer.info" org.opencontainers.image.authors="Christian Heitzer"
RUN groupadd --gid 10001 inventra && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin inventra
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp TZ=Europe/Berlin
COPY --from=python /opt/venv /opt/venv
COPY --from=pg /opt/pg /opt/pg
COPY --from=nginx /opt/nginx /opt/nginx
COPY frontend/nginx.conf frontend/security-headers.conf /opt/nginx/
WORKDIR /app
COPY backend/alembic.ini ./
COPY backend/inventra ./inventra
# Die zur Version passende Compose-Datei für inventra-deploy
COPY deploy/compose.yaml deploy/backup.sh deploy/db-init.sh ./deploy/
RUN python -m compileall -q inventra
COPY --from=web /build/dist ./web
USER 10001:10001
EXPOSE 8000 8080
CMD ["sh", "-c", "python -m inventra.upgrade && exec uvicorn inventra.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips \"$INVENTRA_TRUSTED_PROXIES\" --no-access-log --no-server-header --timeout-graceful-shutdown 10"]
