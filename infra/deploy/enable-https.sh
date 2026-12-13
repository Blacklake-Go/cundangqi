#!/usr/bin/env bash
set -euo pipefail

# Issue Let's Encrypt certificate for cundangqi.supdance.com (and optional admin subdomain)
# once DNS A record points to 43.133.253.76, then install AMH HTTPS vhost and reload Nginx.

DOMAIN="${1:-cundangqi.supdance.com}"
EXPECTED_IP="${EXPECTED_IP:-43.133.253.76}"
WEBROOT="/home/wwwroot/AI/domain/cundangqi.supdance.com/web"
VHOST_DIR="/home/wwwroot/AI/vhost"
NGINX_BIN="/usr/local/nginx-1.24/sbin/nginx"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

RESOLVED_IP="$(dig +short @223.5.5.5 "$DOMAIN" | tail -n 1 || true)"
if [ "$RESOLVED_IP" != "$EXPECTED_IP" ]; then
  echo "ERROR: DNS for $DOMAIN resolves to '${RESOLVED_IP:-<empty>}', expected $EXPECTED_IP." >&2
  echo "Please update the A record in Volcengine DNS (volcengine-dns.com) first." >&2
  exit 2
fi

echo "[1/4] Issuing Let's Encrypt certificate via webroot for $DOMAIN..."
sudo certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring

echo "[2/4] Backing up existing vhost config..."
mkdir -p "$SCRIPT_DIR/../../backups/vhost-backup"
sudo cp "$VHOST_DIR/${DOMAIN}.conf" "$SCRIPT_DIR/../../backups/vhost-backup/${DOMAIN}.conf.$(date -u +%Y%m%dT%H%M%SZ).bak" 2>/dev/null || true

echo "[3/4] Installing HTTPS vhost from template..."
if [ "$DOMAIN" = "cundangqi.supdance.com" ]; then
  sudo cp "$SCRIPT_DIR/nginx/cundangqi.supdance.com.conf.template" "$VHOST_DIR/cundangqi.supdance.com.conf"
else
  sudo cp "$SCRIPT_DIR/nginx/admin.cundangqi.supdance.com.conf.template" "$VHOST_DIR/admin.cundangqi.supdance.com.conf"
fi

echo "[4/4] Testing and reloading AMH Nginx..."
sudo "$NGINX_BIN" -t
sudo "$NGINX_BIN" -s reload
echo "DONE: HTTPS enabled for https://$DOMAIN"
