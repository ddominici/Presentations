# SQL Server 2025 Developer + Full-Text Search + fiducia nel certificato del proxy Ollama
# Su Mac Apple Silicon gira in emulazione x86_64 (Docker Desktop > Settings > General >
# "Use Rosetta for x86_64/amd64 emulation" attivo).
FROM --platform=linux/amd64 mcr.microsoft.com/mssql/server:2025-latest

USER root

# Full-Text Search: l'immagine ufficiale non lo include
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends curl gnupg ca-certificates; \
    . /etc/os-release; \
    curl -fsSL https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg; \
    curl -fsSL "https://packages.microsoft.com/config/ubuntu/${VERSION_ID}/mssql-server-2025.list" \
        -o /etc/apt/sources.list.d/mssql-server-2025.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends mssql-server-fts; \
    apt-get clean; rm -rf /var/lib/apt/lists/*

# CA della demo (generata da scripts/make-certs.sh): SQL Server deve fidarsi
# del certificato HTTPS esposto da Caddy davanti a Ollama
COPY demo-ca.crt /usr/local/share/ca-certificates/grinch-demo-ca.crt
RUN update-ca-certificates

USER mssql
