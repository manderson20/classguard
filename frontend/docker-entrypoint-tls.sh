#!/bin/sh
# Ensures nginx always has a cert to load (self-signed placeholder until
# Let's Encrypt issues a real one — see backend/src/services/acmeTls.js),
# then watches for the real cert appearing/renewing and reloads nginx
# without a container restart.
set -e

# As many open connections as this server allows, up to 65,535 per worker. nginx
# would stay at the default of 1,024 if it asked for more than that.
most=$(ulimit -Hn)
if [ "$most" != unlimited ] && [ "$most" -lt 65535 ]; then
  sed -i "s/^worker_rlimit_nofile .*/worker_rlimit_nofile $most;/" /etc/nginx/nginx.conf
fi

CERT_DIR=/etc/nginx/certs
CERT="$CERT_DIR/fullchain.pem"
KEY="$CERT_DIR/privkey.pem"

mkdir -p "$CERT_DIR"

if [ ! -f "$CERT" ] || [ ! -f "$KEY" ]; then
  echo "[tls] No certificate yet — generating a self-signed placeholder"
  openssl req -x509 -newkey rsa:2048 -days 3650 -nodes \
    -keyout "$KEY" -out "$CERT" \
    -subj "/CN=classguard.local/O=ClassGuard" >/dev/null 2>&1
fi

# This server's own key pair, for calls from ClassGuard's other servers (see
# backend/src/services/clusterLink.js). Kept apart from the website's certificate,
# which changes. The others recognize exactly this one, so it has no end date
# that matters.
NODE_CERT="$CERT_DIR/node.pem"
NODE_KEY="$CERT_DIR/node-key.pem"
if [ ! -s "$NODE_CERT" ] || [ ! -s "$NODE_KEY" ]; then
  echo "[tls] Making this server's own certificate for the cluster"
  ( umask 077
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -days 36500 -nodes \
      -keyout "$NODE_KEY.new" -out "$NODE_CERT.new" \
      -subj "/CN=node.classguard.internal" \
      -addext "subjectAltName=DNS:node.classguard.internal" >/dev/null 2>&1 )
  chmod 644 "$NODE_CERT.new"
  mv "$NODE_KEY.new" "$NODE_KEY"
  mv "$NODE_CERT.new" "$NODE_CERT"
fi

# Background watcher: reload nginx whenever the cert files or the domain name
# change (e.g. after the API container issues/renews a Let's Encrypt cert into the
# shared volume).
# Runs detached — this script is sourced by nginx's own entrypoint, which
# starts nginx itself afterward, so we must not exec/block here.
(
  last=""
  while true; do
    sleep 30
    cur=$(stat -c '%n %Y' "$CERT" "$KEY" "$CERT_DIR/server-name.conf" 2>/dev/null | tr '\n' '-')
    if [ -n "$last" ] && [ "$cur" != "$last" ]; then
      echo "[tls] Certificate or domain name changed — reloading nginx"
      nginx -s reload 2>/dev/null || true
    fi
    last="$cur"
  done
) &
