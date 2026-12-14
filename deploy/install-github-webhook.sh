#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" != 5 ]]; then
  echo 'Usage: install-github-webhook.sh CHECKOUT STATE_DIR REPOSITORY_ID HTTPS_REMOTE PROXY_CONTAINER' >&2
  exit 2
fi
checkout="$(realpath "$1")"
state="$(realpath -m "$2")"
repository_id="$3"
remote="$4"
proxy="$5"
source_dir="$(cd "$(dirname "$0")" && pwd)"

# These arguments become part of the cron command.
if [[ ! "$checkout" =~ ^/[a-zA-Z0-9._/-]+$ || ! "$state" =~ ^/[a-zA-Z0-9._/-]+$ ||
      ! "$repository_id" =~ ^[1-9][0-9]*$ || ! "$remote" =~ ^https://github\.com/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+\.git$ ]]; then
  echo 'Use simple absolute paths, a numeric repository ID, and a GitHub HTTPS clone URL.' >&2
  exit 2
fi
[[ "$(git -C "$checkout" branch --show-current)" == main ]]
exec 9>>"$checkout/deploy/.deploy.lock"
flock -n 9 || { echo 'Another Mandi deployment is running.' >&2; exit 1; }

umask 077
mkdir -p "$state/queue"
chmod 700 "$state" "$state/queue"
for file in github_webhook.py compose.webhook.yml Caddyfile github-webhook.caddy install-github-webhook.sh; do
  if [[ ! "$source_dir/$file" -ef "$state/$file" ]]; then
    install -m 600 "$source_dir/$file" "$state/$file"
  fi
done
if [[ ! -s "$state/secret" ]]; then
  python3 -c 'import secrets; print(secrets.token_hex(32))' > "$state/secret"
fi
chmod 600 "$state/secret"
cat > "$state/compose.env" <<EOF
MANDI_WEBHOOK_STATE=$state
MANDI_WEBHOOK_UID=$(id -u)
MANDI_WEBHOOK_GID=$(id -g)
GITHUB_REPOSITORY_ID=$repository_id
EOF
docker compose --env-file "$state/compose.env" -f "$state/compose.webhook.yml" up -d --force-recreate receiver

# Install the narrow route without replacing the active blue/green route.
previous="$(mktemp -d "$state/install.XXXXXXXX")"
trap 'rm -rf -- "$previous"' EXIT
docker cp "$proxy:/etc/caddy/Caddyfile" "$previous/Caddyfile"
if docker exec "$proxy" test -f /etc/caddy/routes/github-webhook.caddy; then
  docker cp "$proxy:/etc/caddy/routes/github-webhook.caddy" "$previous/github-webhook.caddy"
fi
if ! { docker cp "$state/github-webhook.caddy" "$proxy:/etc/caddy/routes/github-webhook.caddy" &&
       docker cp "$state/Caddyfile" "$proxy:/etc/caddy/Caddyfile" &&
       docker exec "$proxy" caddy validate --config /etc/caddy/Caddyfile &&
       docker exec "$proxy" caddy reload --config /etc/caddy/Caddyfile; }; then
  docker cp "$previous/Caddyfile" "$proxy:/etc/caddy/Caddyfile"
  if [[ -f "$previous/github-webhook.caddy" ]]; then
    docker cp "$previous/github-webhook.caddy" "$proxy:/etc/caddy/routes/github-webhook.caddy"
  else
    docker exec "$proxy" rm -f /etc/caddy/routes/github-webhook.caddy
  fi
  echo 'Could not install the webhook route.' >&2
  exit 1
fi

if ! crontab -l > "$previous/crontab" 2> "$previous/cron-error"; then
  if ! LC_ALL=C grep -qi 'no crontab for' "$previous/cron-error"; then
    cat "$previous/cron-error" >&2
    exit 1
  fi
fi
sed '/ # mandi-github-webhook$/d' "$previous/crontab" > "$previous/new-crontab"
printf '* * * * * /usr/bin/python3 -u %s/github_webhook.py %s %s %s 2>&1 | /usr/bin/logger -t mandi-deploy-webhook # mandi-github-webhook\n' \
  "$state" "$checkout" "$state" "$remote" >> "$previous/new-crontab"
crontab "$previous/new-crontab"
