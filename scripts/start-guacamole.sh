#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="/opt/cfdns-manager"
ENV_FILE="/etc/cfdns-manager.env"
NGINX_SITE="/etc/nginx/sites-available/cfdns-manager"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
info() { printf '\n==> %s\n' "$*"; }

[[ "${EUID}" -eq 0 ]] || fail "Run this setup as root: sudo bash scripts/start-guacamole.sh"
[[ -f "$ENV_FILE" && -f "$APP_DIR/docker-compose.guacamole.yml" ]] || fail "Install CFDNS Manager first."
docker compose version >/dev/null 2>&1 || fail "Install Docker Engine with the Docker Compose plugin first."

if ! grep -q '^GUACAMOLE_JSON_SECRET_KEY=' "$ENV_FILE"; then
  key="$(openssl rand -hex 16)"
  printf '\nGUACAMOLE_JSON_SECRET_KEY=%s\n' "$key" >> "$ENV_FILE"
  chmod 0600 "$ENV_FILE"
  info "Generated the shared Guacamole signing key."
fi

if ! grep -Eq '^GUACAMOLE_JSON_SECRET_KEY=[[:xdigit:]]{32}$' "$ENV_FILE"; then
  fail "GUACAMOLE_JSON_SECRET_KEY must contain exactly 32 hexadecimal characters in $ENV_FILE."
fi

if [[ -f "$NGINX_SITE" ]] && ! grep -q 'location \^~ /guacamole/' "$NGINX_SITE"; then
  fail "Add the /guacamole/ reverse-proxy location from the README to $NGINX_SITE, then rerun this script."
fi

info "Starting the Guacamole browser desktop gateway"
docker compose --env-file "$ENV_FILE" -f "$APP_DIR/docker-compose.guacamole.yml" up --build -d
systemctl restart cfdns-manager

ready=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 2 http://127.0.0.1:8080/guacamole/ >/dev/null; then ready=1; break; fi
  sleep 1
done
(( ready == 1 )) || fail "Guacamole did not become ready. Inspect: docker compose --env-file $ENV_FILE -f $APP_DIR/docker-compose.guacamole.yml logs"

info "Browser desktop gateway is ready at the panel's /guacamole/ path"
