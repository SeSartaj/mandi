#!/bin/sh
set -eu
mkdir -p /etc/caddy/routes
test -s /etc/caddy/routes/mandi.caddy || printf 'reverse_proxy web-blue:80\n' > /etc/caddy/routes/mandi.caddy
if [ -n "${LAN_HTTP_HOST:-}" ]; then
  test "${ENVIRONMENT:-local}" != production || { echo 'LAN HTTP is forbidden in production' >&2; exit 1; }
  printf 'http://%s:%s {\n\thandle /v1/* {\n\t\treverse_proxy central-service:8383\n\t}\n\thandle {\n\t\timport /etc/caddy/routes/mandi.caddy\n\t}\n}\n' "$LAN_HTTP_HOST" "$HTTP_PORT" > /etc/caddy/routes/lan.caddy
else
  printf '# LAN route disabled\n' > /etc/caddy/routes/lan.caddy
fi
if [ "${HTTPS_PORT:-8443}" = "443" ]; then
  printf '# Internal Enketo route shares the main HTTPS listener\n' > /etc/caddy/routes/internal.caddy
else
  cat > /etc/caddy/routes/internal.caddy <<EOF
https://${MANDI_DOMAIN:-mandi.localhost}:443 {
	tls ${TLS_ISSUER:-internal}
	handle /v1/* {
		reverse_proxy central-service:8383
	}
	handle {
		reverse_proxy central-web:80 {
			header_up Host ${ODK_DOMAIN:-collect.localhost}
		}
	}
}
EOF
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
