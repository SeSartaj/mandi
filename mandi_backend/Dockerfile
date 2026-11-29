FROM python:3.13-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ARG GDAL_VERSION=3.13.3+dfsg-2.pgdg12+1
ARG GEOS_VERSION=3.15.1-1.pgdg12+1
ARG PROJ_VERSION=9.9.0-1.pgdg12+1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-calc ffmpeg \
    && rm -rf /var/lib/apt/lists/*
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl gnupg \
    && install -d /usr/share/keyrings \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
        | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg \
    && echo 'deb [signed-by=/usr/share/keyrings/postgresql.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' \
        > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
        libgdal39=${GDAL_VERSION} \
        libgeos-c1t64=${GEOS_VERSION} \
        libproj25=${PROJ_VERSION} \
    && rm -rf /var/lib/apt/lists/* /etc/apt/sources.list.d/pgdg.list /usr/share/keyrings/postgresql.gpg \
    && apt-get purge -y --auto-remove curl gnupg
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN useradd --uid 10001 --create-home mandi
COPY --chown=mandi:mandi . .
RUN mkdir -p media staticfiles && chown -R mandi:mandi media staticfiles
USER mandi
RUN DJANGO_DEBUG=1 POSTGRES_DB=mandi POSTGRES_USER=mandi POSTGRES_PASSWORD=build-only \
    POSTGRES_HOST=127.0.0.1 python manage.py collectstatic --noinput
EXPOSE 8000
CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--timeout", "600", "--graceful-timeout", "30", "--access-logfile", "-", "--error-logfile", "-"]
