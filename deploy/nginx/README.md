# Host nginx in front of the Mandi stack

The public entrypoint is nginx on the host, not a container. Docker publishes
the stack only on loopback (`BIND_ADDRESS=127.0.0.1` in `.env`), so nginx is the
only public listener on ports 80 and 443.

```
Internet
   |
   v
front nginx (public TLS, Let's Encrypt)
   |  127.0.0.1:3443  (HTTPS, stack host routing)
   |  127.0.0.1:3007  (plain HTTP, LAN Central API for phones)
   v
Compose stack (Caddy router -> web/API + ODK Central)
```

The stack publishes only the front port `3007` and the internal TLS port
`3443`; ports 80 and 443 stay free for the front nginx. If nginx runs on a
different host, replace `127.0.0.1` with the stack server's address
(`172.16.0.5`).

The stack keeps its internal certificate and host-based routing, so blue/green
releases, LAN access, and the application health checks do not change.

## Install (Ubuntu)

```bash
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo mkdir -p /var/www/certbot

# 1. Bootstrap configuration (HTTP only)
sudo install -m 644 mandi-http.conf /etc/nginx/sites-available/mandi-http.conf
sudo ln -sf /etc/nginx/sites-available/mandi-http.conf /etc/nginx/sites-enabled/mandi-http.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 2. Get the certificate (DNS for both names must already point here)
sudo certbot certonly --webroot -w /var/www/certbot \
  -d inspection.afda.gov.af -d collect.inspection.afda.gov.af \
  --cert-name inspection.afda.gov.af \
  --agree-tos -m sysadmin@afda.gov.af

# 3. Switch to the full TLS configuration
sudo rm -f /etc/nginx/sites-enabled/mandi-http.conf
sudo install -m 644 mandi.conf /etc/nginx/sites-available/mandi.conf
sudo ln -sf /etc/nginx/sites-available/mandi.conf /etc/nginx/sites-enabled/mandi.conf
sudo nginx -t && sudo systemctl reload nginx
```

Certificate renewal is handled by the `certbot.timer` package timer. Add a
reload hook once:

```bash
echo 'systemctl reload nginx' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
sudo chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
```

## Notes

- Check upstream connectivity from the host: `curl -k https://127.0.0.1/api/health/ --resolve inspection.afda.gov.af:443:127.0.0.1`.
- `proxy_ssl_verify off` is required while the stack uses its internal
  certificate on loopback. If the stack is later switched to public
  certificates, set it to `on` and add `proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt`.
- Phones on the LAN use `http://<server-ip>/` for ODK Collect; the default
  port-80 server forwards that to Central's API.
- Do not publish ports from Compose again (`BIND_ADDRESS=127.0.0.1` must stay),
  otherwise nginx cannot start.
