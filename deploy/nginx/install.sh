#!/usr/bin/env bash
# One-command host nginx setup for the Mandi stack.
#
# Run as root on the server:
#   sudo bash deploy/nginx/install.sh
#
# Environment overrides:
#   MANDI_DOMAIN   (default inspection.afda.gov.af)
#   ODK_DOMAIN     (default collect.inspection.afda.gov.af)
#   LETSENCRYPT_EMAIL (default sysadmin@afda.gov.af)
set -Eeuo pipefail

[[ "${EUID}" -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOMAIN="${MANDI_DOMAIN:-inspection.afda.gov.af}"
CENTRAL_DOMAIN="${ODK_DOMAIN:-collect.inspection.afda.gov.af}"
EMAIL="${LETSENCRYPT_EMAIL:-sysadmin@afda.gov.af}"
CERT_DIR="/etc/letsencrypt/live/$DOMAIN"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends nginx certbot python3-certbot-nginx
mkdir -p /var/www/certbot
systemctl enable --now nginx

render() {
  local source="$1" target="$2"
  # Replace the Central name first: it contains the Mandi name as a suffix.
  sed -e "s/collect\.inspection\.afda\.gov\.af/${CENTRAL_DOMAIN}/g" \
      -e "s/inspection\.afda\.gov\.af/${DOMAIN}/g" "$source" > "$target"
}

install_config() {
  local file="$1" name="$2"
  render "$HERE/$file" "/etc/nginx/sites-available/$name"
  ln -sfn "/etc/nginx/sites-available/$name" "/etc/nginx/sites-enabled/$name"
}

rm -f /etc/nginx/sites-enabled/default

if [[ -s "$CERT_DIR/fullchain.pem" ]]; then
  echo "Certificate already present; installing the TLS configuration."
else
  echo "Requesting the first certificate for $DOMAIN and $CENTRAL_DOMAIN ..."
  install_config mandi-http.conf mandi-http.conf
  nginx -t
  systemctl reload nginx
  if ! certbot certonly --webroot -w /var/www/certbot \
      -d "$DOMAIN" -d "$CENTRAL_DOMAIN" --cert-name "$DOMAIN" \
      --agree-tos -m "$EMAIL" --non-interactive; then
    echo "certbot failed. DNS/NAT for $DOMAIN and $CENTRAL_DOMAIN must point here." >&2
    echo "The HTTP bootstrap configuration remains active." >&2
    exit 1
  fi
  rm -f /etc/nginx/sites-enabled/mandi-http.conf
fi

install_config mandi.conf mandi.conf
nginx -t
systemctl reload nginx

mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
systemctl enable --now certbot.timer 2>/dev/null || true

echo
echo "nginx is active. Checking the stack through the public name ..."
if curl -fsS --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health/"; then
  echo
  echo "OK: https://$DOMAIN"
else
  echo
  echo "nginx is configured, but the stack health check failed." >&2
  exit 1
fi
