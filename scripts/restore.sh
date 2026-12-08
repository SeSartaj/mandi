#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/common.sh"
[[ $# == 4 && "$2" == --identity ]] || { echo 'Usage: restore.sh SNAPSHOT.tar.gz.age --identity AGE_KEY CONFIRM_VOLUME_PREFIX' >&2; exit 1; }
[[ "$4" == "${DATA_VOLUME_PREFIX:-mandi}" ]] || { echo 'Volume prefix does not match; restore aborted.' >&2; exit 1; }
exec 9>deploy/.deploy.lock
flock -n 9 || exit 1
umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
snapshot="$(realpath "$1")"
identity="$(realpath "$3")"
dc run --rm --no-deps --entrypoint age \
  -v "$snapshot:/restore/snapshot:ro" -v "$identity:/restore/identity:ro" \
  backups -d -i /restore/identity /restore/snapshot > "$work/snapshot.tgz"
# Reject unsafe member names before extracting a backup archive.
python3 - "$work" <<'PY'
from pathlib import Path
import sys, tarfile
root = Path(sys.argv[1])
with tarfile.open(root / 'snapshot.tgz') as archive:
    archive.extractall(root, filter='data')
PY
[[ -s "$work/manifest.json" && -s "$work/mandi.dump" && -s "$work/central.dump" ]] || { echo 'Incomplete snapshot.' >&2; exit 1; }
dc exec -T mandi-db pg_restore --list < "$work/mandi.dump" > /dev/null
dc exec -T central-db pg_restore --list < "$work/central.dump" > /dev/null
echo 'Restoring the explicitly selected volume prefix. Keep this stack inaccessible until verification finishes.'
dc stop backend-blue backend-green web-blue web-green worker registry-worker entities-worker operations-monitor central-web central-service central-enketo central-redis-main central-redis-cache backups proxy
dc exec -T mandi-db pg_restore -U mandi -d mandi --clean --if-exists --no-owner --single-transaction < "$work/mandi.dump"
dc exec -T central-db pg_restore -U odk -d odk --clean --if-exists --no-owner --single-transaction < "$work/central.dump"
for pair in 'media:/media' 'central-secrets:/central-secrets' 'proxy-routes:/proxy-routes'; do
  folder="${pair%%:*}"
  mount="${pair#*:}"
  tar czf - -C "$work/$folder" . | dc run --rm --no-deps -v "${DATA_VOLUME_PREFIX:-mandi}-${folder}:$mount" --entrypoint sh backups -ec 'find "$1" -mindepth 1 -delete; tar xzf - -C "$1"' -- "$mount"
done
for pair in 'central-redis-main:redis-main:enketo-main.rdb' 'central-redis-cache:redis-cache:enketo-cache.rdb'; do
  IFS=: read -r service file target <<< "$pair"
  dc run --rm --no-deps --entrypoint sh "$service" -ec 'cat > "/data/$1"; chown redis:redis "/data/$1"' -- "$target" < "$work/$file.rdb"
done
echo 'Restore finished. Configuration was preserved. Select the matching application/Central versions from manifest.json before restarting and verifying the stack.'
cat "$work/manifest.json"
