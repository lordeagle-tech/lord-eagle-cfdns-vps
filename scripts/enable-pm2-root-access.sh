#!/usr/bin/env bash
set -Eeuo pipefail

# Grant the CFDNS Manager service user scoped access to root-owned PM2 processes.
# Run as root: sudo bash scripts/enable-pm2-root-access.sh [PM2_HOME]
# The default PM2_HOME is /root/.pm2 (the usual location for `sudo pm2` services).

APP_USER="${CFDNS_APP_USER:-cfdns}"
APP_NAME="cfdns-manager"
ENV_FILE="/etc/cfdns-manager.env"
SERVICE_FILE="/etc/systemd/system/${APP_NAME}.service"
BRIDGE="/usr/local/sbin/cfdns-pm2"
SUDOERS_FILE="/etc/sudoers.d/cfdns-pm2"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
info() { printf '\n==> %s\n' "$*"; }

[[ "${EUID}" -eq 0 ]] || fail "Run this script as root (sudo bash $0)."
getent passwd "$APP_USER" >/dev/null 2>&1 || fail "Service user $APP_USER does not exist."

PM2_HOME_VALUE="${1:-${PM2_HOME:-/root/.pm2}}"
[[ "$PM2_HOME_VALUE" == /* ]] || fail "PM2_HOME must be an absolute path."

PM2_BIN="$(command -v pm2 || true)"
[[ -n "$PM2_BIN" ]] || PM2_BIN="/usr/bin/pm2"
[[ -x "$PM2_BIN" ]] || fail "PM2 is not installed or not executable at $PM2_BIN. Install it with 'npm install -g pm2' first."

NODE_BIN="$(command -v node || true)"
[[ -n "$NODE_BIN" ]] || NODE_BIN="/usr/bin/node"
[[ -x "$NODE_BIN" ]] || fail "Node.js is not installed or not executable at $NODE_BIN."

SUDO_BIN="$(command -v sudo || true)"
if [[ -z "$SUDO_BIN" ]]; then
  info "Installing sudo"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y sudo
  SUDO_BIN="$(command -v sudo || true)"
fi
[[ -n "$SUDO_BIN" ]] || fail "sudo could not be installed."

SCRIPT_DIR="$(cd "$(dirname "$(realpath "$0")")" && pwd)"
[[ -f "$SCRIPT_DIR/cfdns-pm2-bridge.sh" ]] || fail "Bridge template not found next to this script."

info "Installing the root PM2 bridge at $BRIDGE"
TMP_BRIDGE="$(mktemp)"
TMP_SUDOERS=""
trap 'rm -f "$TMP_BRIDGE" ${TMP_SUDOERS:+"$TMP_SUDOERS"}' EXIT
sed \
  -e "s|__PM2_BIN__|${PM2_BIN}|g" \
  -e "s|__NODE_BIN__|${NODE_BIN}|g" \
  -e "s|__PM2_HOME__|${PM2_HOME_VALUE}|g" \
  "$SCRIPT_DIR/cfdns-pm2-bridge.sh" > "$TMP_BRIDGE"
install -d -o root -g root -m 0755 "$(dirname "$BRIDGE")"
install -o root -g root -m 0750 "$TMP_BRIDGE" "$BRIDGE"

info "Allowing $APP_USER to run only the PM2 bridge as root"
TMP_SUDOERS="$(mktemp)"
printf '%s ALL=(root) NOPASSWD: %s\n' "$APP_USER" "$BRIDGE" > "$TMP_SUDOERS"
chmod 0440 "$TMP_SUDOERS"
visudo -cf "$TMP_SUDOERS" >/dev/null || fail "Generated sudoers rule failed validation."
install -d -o root -g root -m 0755 "$(dirname "$SUDOERS_FILE")"
install -o root -g root -m 0440 "$TMP_SUDOERS" "$SUDOERS_FILE"

info "Configuring the app service to use the bridge"
if [[ -f "$ENV_FILE" ]]; then
  COMMAND_LINE="CFDNS_PM2_COMMAND=\"${SUDO_BIN} -n ${BRIDGE}\""
  if grep -q '^CFDNS_PM2_COMMAND=' "$ENV_FILE"; then
    sed -i "s|^CFDNS_PM2_COMMAND=.*|${COMMAND_LINE}|" "$ENV_FILE"
  else
    printf '%s\n' "$COMMAND_LINE" >> "$ENV_FILE"
  fi
  chmod 0600 "$ENV_FILE"
else
  printf 'No %s found. Set CFDNS_PM2_COMMAND="%s -n %s" in your service environment.\n' "$ENV_FILE" "$SUDO_BIN" "$BRIDGE"
fi

if [[ -f "$SERVICE_FILE" ]]; then
  info "Updating the systemd unit (sudo needs NoNewPrivileges=false and write access to PM2_HOME)"
  sed -i 's|^NoNewPrivileges=.*|NoNewPrivileges=false|' "$SERVICE_FILE"
  grep -q '^NoNewPrivileges=' "$SERVICE_FILE" || sed -i '/^\[Service\]/a NoNewPrivileges=false' "$SERVICE_FILE"

  sed -i 's|^ProtectHome=.*|ProtectHome=no|' "$SERVICE_FILE"
  grep -q '^ProtectHome=' "$SERVICE_FILE" || sed -i '/^\[Service\]/a ProtectHome=no' "$SERVICE_FILE"

  if grep -q '^ReadWritePaths=' "$SERVICE_FILE"; then
    if ! grep -q "^ReadWritePaths=.*${PM2_HOME_VALUE}" "$SERVICE_FILE"; then
      sed -i "s|^ReadWritePaths=\(.*\)|ReadWritePaths=\1 ${PM2_HOME_VALUE}|" "$SERVICE_FILE"
    fi
  else
    sed -i "/^\[Service\]/a ReadWritePaths=${PM2_HOME_VALUE}" "$SERVICE_FILE"
  fi

  systemctl daemon-reload
  if systemctl is-active --quiet "$APP_NAME"; then
    systemctl restart "$APP_NAME"
  fi
fi

info "Done. Verify with: sudo -u ${APP_USER} ${SUDO_BIN} -n ${BRIDGE} jlist"
printf 'PM2 process actions are limited to jlist, logs, start, stop, restart, flush, and delete on existing PM2 processes.\n'
printf 'If your PM2 daemon uses a different home, rerun this script with that path as the first argument.\n'
