FROM caddy:2.10.2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY proxy-entrypoint.sh /usr/local/bin/mandi-proxy
ENTRYPOINT ["/bin/sh", "/usr/local/bin/mandi-proxy"]
