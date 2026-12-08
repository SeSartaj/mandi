#!/usr/bin/env bash
# Run this ON the server to copy the encrypted backups to a folder there
# (for example an NFS/SMB mount or a USB disk).
#
# Usage:   ./export-mandi-backup-local.sh DESTINATION
# Example: ./export-mandi-backup-local.sh /mnt/nas/mandi-backups
set -Eeuo pipefail

DEST="${1:?Usage: $0 DESTINATION_ON_THIS_SERVER}"
command -v docker >/dev/null 2>&1 || { echo "docker is required." >&2; exit 1; }

mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"

IMAGE="$(docker inspect mandi-backups-1 --format '{{.Config.Image}}' 2>/dev/null || true)"
[[ -n "$IMAGE" ]] || { echo "Backups container mandi-backups-1 not found." >&2; exit 1; }

echo "Copying encrypted backups to $DEST ..."
docker run --rm --user "$(id -u):$(id -g)" \
  -v mandi-backups:/backups:ro -v "$DEST":/export \
  --entrypoint sh "$IMAGE" -c 'cp -a /backups/. /export/'

COUNT="$(find "$DEST" -maxdepth 1 -name 'mandi-*.tar.gz.age' | wc -l)"
[[ "$COUNT" -gt 0 ]] || { echo "No backup files found in $DEST." >&2; exit 1; }

echo
echo "Done: $COUNT encrypted backup file(s) in $DEST"
ls -lh "$DEST"/mandi-*.tar.gz.age
echo
echo "Reminder: keep ~/mandi-backup-identity.key offline and separate from the backups."
