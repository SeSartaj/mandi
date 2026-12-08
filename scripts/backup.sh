#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname "$0")/common.sh"
umask 077
backup_dir="$ROOT/backups/$(date -u +%Y%m%dT%H%M%SZ)-$$"
mkdir -p "$backup_dir"
dc exec -T mandi-db pg_dump -U mandi -d mandi -Fc > "$backup_dir/mandi.dump"
dc run --rm --no-deps --entrypoint tar backend-blue czf - -C /app/media . > "$backup_dir/media.tgz"
if [[ "${1:-}" != --mandi-only ]]; then
  dc exec -T central-redis-main redis-cli SAVE > /dev/null
  dc run --rm --no-deps --entrypoint tar central-redis-main czf - -C /data . > "$backup_dir/enketo-redis-main.tgz"
  dc exec -T central-redis-cache redis-cli -p 6380 SAVE > /dev/null
  dc run --rm --no-deps --entrypoint tar central-redis-cache czf - -C /data . > "$backup_dir/enketo-redis-cache.tgz"
  dc exec -T central-db pg_dump -U odk -d odk -Fc > "$backup_dir/central.dump"
  dc run --rm --no-deps --entrypoint tar central-secrets czf - -C /etc/secrets . > "$backup_dir/central-secrets.tgz"
fi
cp "$ENV_FILE" "$backup_dir/mandi.env"
for state in active previous; do
  [[ ! -f "deploy/runtime/$state" ]] || cp "deploy/runtime/$state" "$backup_dir/$state"
done
for dump in "$backup_dir"/*.dump; do
  dc exec -T mandi-db pg_restore --list < "$dump" > /dev/null
done
for archive in "$backup_dir"/*.tgz; do tar tzf "$archive" > /dev/null; done
echo "Backup: $backup_dir (copy it to off-server storage)."
