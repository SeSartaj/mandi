# Match the existing PostgreSQL major/minor and Debian release so the current
# named data volume can be reused without an OS/glibc or PGDATA migration.
FROM postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7

ARG POSTGIS_VERSION=3.7.0+dfsg-2.pgdg12+1
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        postgresql-17-postgis-3=${POSTGIS_VERSION} \
        postgresql-17-postgis-3-scripts=${POSTGIS_VERSION} \
    && rm -rf /var/lib/apt/lists/*
