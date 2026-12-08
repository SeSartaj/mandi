#!/usr/bin/env bash
# Copy the encrypted Mandi backups from the server to this computer.
#
# Usage:   ./fetch-mandi-backup.sh DESTINATION [SERVER]
# Example: ./fetch-mandi-backup.sh /mnt/nas/mandi-backups
#
# The backups are already encrypted on the server (age). This script only
# copies them; it does not decrypt anything.
set -Eeuo pipefail

DEST="${1:?Usage: $0 DESTINATION [SERVER]}"
SERVER="${2:-afda@172.16.0.5}"
SSH_OPTS="${SSH_OPTS:--o BatchMode=yes -o ConnectTimeout=15}"

for tool in ssh tar; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Required tool not found: $tool" >&2; exit 1; }
done

# Ask the server which image the backups service is running, so this keeps
# working after an upgrade.
IMAGE="$(ssh $SSH_OPTS "$SERVER" "docker inspect mandi-backups-1 --format '{{.Config.Image}}'")"
[[ -n "$IMAGE" ]] || { echo "Cannot find the backups container on $SERVER." >&2; exit 1; }

mkdir -p "$DEST"
echo "Copying encrypted backups from $SERVER to $DEST ..."
ssh $SSH_OPTS "$SERVER" \
  "docker run --rm -v mandi-backups:/backups:ro --entrypoint tar $IMAGE -cf - -C /backups ." \
  | tar -xf - -C "$DEST"

COUNT="$(find "$DEST" -maxdepth 1 -name 'mandi-*.tar.gz.age' | wc -l)"
[[ "$COUNT" -gt 0 ]] || { echo "No backup files found in $DEST after copying." >&2; exit 1; }

echo
echo "Done: $COUNT encrypted backup file(s) in $DEST"
ls -lh "$DEST"/mandi-*.tar.gz.age
echo
echo "Reminder: the private key (~/mandi-backup-identity.key on the server)"
echo "must be stored separately and offline. Without it, backups cannot be restored."
