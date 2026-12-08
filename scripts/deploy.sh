#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/common.sh"
exec 9>deploy/.deploy.lock
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }
with_central=0
no_build=0
for arg in "$@"; do
  case "$arg" in
    --with-central) with_central=1 ;;
    --no-build) no_build=1 ;;
    *) echo 'Usage: scripts/deploy.sh [--with-central] [--no-build]' >&2; exit 1 ;;
  esac
done
if [[ "${ENVIRONMENT:-local}" == production ]]; then
  for key in MANDI_DOMAIN ODK_DOMAIN SYSADMIN_EMAIL TLS_ISSUER ODK_ADMIN_EMAIL ODK_EMAIL MANDI_ADMIN_EMAIL; do
    [[ -n "${!key:-}" && "${!key}" != *example.* && "${!key}" != *localhost* && "${!key}" != internal ]] || { echo "Set production $key in .env" >&2; exit 1; }
  done
  [[ "${PUBLIC_COLLECTION_URL:-}" == https://* ]] || { echo 'PUBLIC_COLLECTION_URL must use https in production.' >&2; exit 1; }
  [[ -z "${LAN_HTTP_HOST:-}" ]] || { echo 'LAN_HTTP_HOST must be empty in production.' >&2; exit 1; }
fi
mkdir -p deploy/runtime/routes backups
[[ -f deploy/runtime/routes/mandi.caddy ]] || echo 'reverse_proxy web-blue:80' > deploy/runtime/routes/mandi.caddy
write_lan_route
dc config --quiet
# MANDI_RELEASE selects an already-built image tag; otherwise timestamp the release.
export RELEASE="${MANDI_RELEASE:-$(date -u +%Y%m%d%H%M%S)-$(git rev-parse --short HEAD)}"
# Prebuilt releases can be loaded or pulled ahead of time; --no-build verifies
# them instead of rebuilding on the server.
require_images() {
  local images=(
    "${IMAGE_PREFIX:-mandi}-backend:$RELEASE"
    "${IMAGE_PREFIX:-mandi}-web:$RELEASE"
    "${IMAGE_PREFIX:-mandi}-proxy:$RELEASE"
    "${IMAGE_PREFIX:-mandi}-backup:$RELEASE"
    "${IMAGE_PREFIX:-mandi}-postgis:${POSTGIS_RELEASE:-17.12-bookworm}"
    "${IMAGE_PREFIX:-mandi}-central-secrets:${CENTRAL_RELEASE:-$CENTRAL_VERSION}"
    "${IMAGE_PREFIX:-mandi}-central-service:${CENTRAL_RELEASE:-$CENTRAL_VERSION}"
    "${IMAGE_PREFIX:-mandi}-central-web:${CENTRAL_RELEASE:-$CENTRAL_VERSION}"
    "${IMAGE_PREFIX:-mandi}-central-enketo:${CENTRAL_RELEASE:-$CENTRAL_VERSION}"
    postgres:14.24 redis:8.10.1 ghcr.io/getodk/pyxform-http:v4.5.0
    registry.gitlab.com/egos-tech/smtp:2.0.7 caddy:2.10.2-alpine
  )
  local image
  for image in "${images[@]}"; do
    docker image inspect "$image" >/dev/null 2>&1 || {
      echo "Missing image $image. Build it or load it before using --no-build." >&2
      exit 1
    }
  done
}
[[ "$no_build" == 0 ]] || require_images
old_slot=''
[[ ! -f deploy/runtime/active ]] || read -r old_slot old_release < deploy/runtime/active
if [[ -z "$old_slot" && -n "$(dc ps --status running -q backend-blue)" ]]; then
  old_slot=blue
  old_release="${BLUE_RELEASE:-local}"
fi
if [[ -z "$old_slot" ]]; then
  export SLOT=blue BLUE_RELEASE="$RELEASE" GREEN_RELEASE="$RELEASE"
  # Start Central and the Mandi database first; configure Entity access before
  # the first Mandi backend can serve requests.
  [[ "$no_build" == 1 ]] || dc build --pull
  dc up -d --wait --wait-timeout 900 mandi-init central-service
  dc run --rm --no-deps backend-blue python manage.py configure_odk_access \
    --project "${ODK_PROJECT_ID:-1}" --ensure
  dc up -d --wait --wait-timeout 900
else
  export SLOT=blue
  [[ "$old_slot" != blue ]] || SLOT=green
  set_slot_release
  # Verify PostGIS can actually load. Checking only for package availability
  # misses images where its shared library is incompatible with PostgreSQL.
  if ! dc exec -T mandi-db psql -U mandi -d mandi -Atc \
      "SELECT postgis_lib_version()" >/dev/null 2>&1; then
    echo 'Installing PostGIS in the Mandi database image; backing up data first.'
    ./scripts/backup.sh --mandi-only
    dc build --pull mandi-db
    dc up -d --wait --wait-timeout 180 mandi-db
  fi
  # Routine Mandi releases do not rebuild or restart Central. Upgrades are
  # explicit because they may need a maintenance window and a database upgrade.
  if [[ "$with_central" == 1 ]]; then
    ./scripts/backup.sh
    [[ "$no_build" == 1 ]] || dc build --pull central-secrets central-service central-web central-enketo
    dc up -d --wait --wait-timeout 900 central-db central-secrets central-service central-web central-enketo \
      central-pyxform central-mail central-redis-main central-redis-cache public-ca
  fi
  [[ "$no_build" == 1 ]] || dc build --pull "backend-$SLOT" "web-$SLOT"
  ./scripts/backup.sh --mandi-only
  dc run --rm --no-deps "backend-$SLOT" python manage.py check --deploy --fail-level ERROR
  dc run --rm --no-deps "backend-$SLOT" python manage.py migrate --noinput
  dc run --rm --no-deps mandi-init python manage.py bootstrap_admin
  dc run --rm --no-deps "backend-$SLOT" python manage.py configure_odk_access \
    --project "${ODK_PROJECT_ID:-1}" --ensure
  dc up -d --no-deps --wait --wait-timeout 240 "backend-$SLOT" "web-$SLOT"
fi
dc exec -T "web-$SLOT" wget -q -O /dev/null --header="Host: $MANDI_DOMAIN" http://127.0.0.1/api/health/
cp deploy/runtime/routes/mandi.caddy deploy/runtime/routes/mandi.previous
printf 'reverse_proxy web-%s:80\n' "$SLOT" > deploy/runtime/routes/mandi.next
mv deploy/runtime/routes/mandi.next deploy/runtime/routes/mandi.caddy
rollback_route() {
  cp deploy/runtime/routes/mandi.previous deploy/runtime/routes/mandi.caddy
  reload_proxy || true
}
if ! reload_proxy; then rollback_route; exit 1; fi
if [[ "${TLS_ISSUER:-internal}" == internal ]]; then ./scripts/local-ca.sh; fi
if ! public_check --fail --silent --show-error --retry 12 --retry-delay 2 --connect-timeout 5 --max-time 10 "$(public_url "$MANDI_DOMAIN")/api/health/"; then
  rollback_route; exit 1
fi
# Reuse the candidate backend image for both independent sync workers.
if ! dc up -d --no-deps worker registry-worker entities-worker operations-monitor; then rollback_route; exit 1; fi
save_release
[[ -z "$old_slot" ]] || printf '%s %s\n' "$old_slot" "$old_release" > deploy/runtime/previous
printf '%s %s\n' "$SLOT" "$RELEASE" > deploy/runtime/active
echo "Deployed $RELEASE ($SLOT): $(public_url "$MANDI_DOMAIN")"
