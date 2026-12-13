#!/usr/bin/env bash
set -euo pipefail

# Issue Let's Encrypt SAN certificate for todo.supdance.com (canonical) and cundangqi.supdance.com (alias)
# once DNS A record points to 43.133.253.76, then install AMH HTTPS vhost and reload Nginx.

PRIMARY_DOMAIN="${1:-todo.supdance.com}"
ALIAS_DOMAIN="${2:-cundangqi.supdance.com}"
EXPECTED_IP="${EXPECTED_IP:-43.133.253.76}"
WEBROOT="/home/wwwroot/AI/domain/cundangqi.supdance.com/web"
VHOST_DIR="/home/wwwroot/AI/vhost"
NGINX_BIN="/usr/local/nginx-1.24/sbin/nginx"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

for d in "$PRIMARY_DOMAIN" "$ALIAS_DOMAIN"; do
  RESOLVED_IP="$(dig +short @223.5.5.5 "$d" | tail -n 1 || true)"
  if [ "$RESOLVED_IP" != "$EXPECTED_IP" ]; then
    echo "ERROR: DNS for $d resolves to '${RESOLVED_IP:-<empty>}', expected $EXPECTED_IP." >&2
    echo "Please update the A record in Volcengine DNS (volcengine-dns.com) first." >&2
    exit 2
  fi
done

echo "[1/4] Issuing Let's Encrypt SAN certificate via webroot for $PRIMARY_DOMAIN and $ALIAS_DOMAIN..."
sudo certbot certonly --webroot -w "$WEBROOT" -d "$PRIMARY_DOMAIN" -d "$ALIAS_DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring

echo "[2/4] Backing up existing vhost config..."
mkdir -p "$SCRIPT_DIR/../../backups/vhost-backup"
sudo cp "$VHOST_DIR/cundangqi.supdance.com.conf" "$SCRIPT_DIR/../../backups/vhost-backup/cundangqi.supdance.com.conf.$(date -u +%Y%m%dT%H%M%SZ).bak" 2>/dev/null || true

echo "[3/4] Installing HTTPS vhost from template..."
sudo cp "$SCRIPT_DIR/nginx/cundangqi.supdance.com.conf.template" "$VHOST_DIR/cundangqi.supdance.com.conf"

echo "[4/4] Testing and reloading AMH Nginx..."
sudo "$NGINX_BIN" -t
sudo "$NGINX_BIN" -s reload
echo "DONE: HTTPS enabled for https://$PRIMARY_DOMAIN (alias https://$ALIAS_DOMAIN)"
