#!/usr/bin/env bash
set -euo pipefail

# One-command Oracle Cloud Always Free deploy for token-scanner.
# Usage: ./scripts/deploy_oracle.sh <PUBLIC_IP> [PATH_TO_SSH_KEY] [SSH_USER]
# Never modifies locked local source files; skips 225MB backtest candle archives.

HOST_IP="${1:-}"
KEY_PATH="${2:-}"
SSH_USER="${3:-ubuntu}"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FDATA_DIR="$HOME/token_scanner_cache/frontier_data"

if [[ -z "$HOST_IP" ]]; then
  echo "Usage: ./scripts/deploy_oracle.sh <PUBLIC_IP> [PATH_TO_SSH_KEY] [SSH_USER]"
  exit 1
fi

if [[ -z "$KEY_PATH" ]]; then
  KEY_PATH="$(ls -t "$HOME"/Downloads/ssh-key-*.key "$HOME"/Downloads/*.key "$HOME"/Downloads/*.pem 2>/dev/null | head -n 1 || true)"
fi

if [[ -z "$KEY_PATH" || ! -f "$KEY_PATH" ]]; then
  echo "ERROR: Could not find an SSH private key (.key/.pem). Pass it as the 2nd argument or place it in ~/Downloads."
  exit 1
fi

chmod 400 "$KEY_PATH"
SSH_OPTS=(-i "$KEY_PATH" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
TARGET="${SSH_USER}@${HOST_IP}"

echo "1/5 Testing SSH & checking Binance API access on ${TARGET}..."
BIN_CODE="$(ssh "${SSH_OPTS[@]}" "$TARGET" "curl -sS -o /dev/null -w '%{http_code}' https://fapi.binance.com/fapi/v1/ping || echo 000")"
echo "    Binance HTTP=${BIN_CODE}"
if [[ "$BIN_CODE" == "451" ]]; then
  echo "ERROR: Binance returned HTTP 451 (geo-blocked region). Pick a Singapore/Tokyo VM or non-US/non-EU region."
  exit 2
fi
if [[ "$BIN_CODE" != "200" ]]; then
  echo "WARNING: Binance returned HTTP ${BIN_CODE} (expected 200). Continuing anyway — check connectivity."
fi

echo "2/5 Installing Node.js 22 (if needed) & creating folders..."
ssh "${SSH_OPTS[@]}" "$TARGET" 'bash -se' <<'REMOTE'
set -euo pipefail
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs rsync
elif ! command -v rsync >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y rsync
fi
mkdir -p ~/token-scanner ~/token_scanner_cache/frontier_data
echo "    Node $(node -v)"
REMOTE

echo "3/5 Uploading live project (~20 MB: code, models, and ALL paper_trades*.json)..."
rsync -avz -e "ssh ${SSH_OPTS[*]}" \
  "$ROOT_DIR/server.js" \
  "$ROOT_DIR/package.json" \
  "$ROOT_DIR/src" \
  "$ROOT_DIR/public" \
  "$ROOT_DIR/models" \
  "$ROOT_DIR/data" \
  "$TARGET:~/token-scanner/"

echo "4/5 Uploading small macro cache files (~1.4 MB: DVOL, stables, FNG, FRED CSVs)..."
if ls "$FDATA_DIR"/*.json "$FDATA_DIR"/*.csv >/dev/null 2>&1; then
  scp "${SSH_OPTS[@]}" "$FDATA_DIR"/*.json "$FDATA_DIR"/*.csv "$TARGET:~/token_scanner_cache/frontier_data/"
else
  echo "    WARNING: No local frontier_data JSON/CSV files found at $FDATA_DIR"
fi

echo "5/5 Enabling 24/7 systemd service (auto-restart on crash & reboot)..."
ssh "${SSH_OPTS[@]}" "$TARGET" "USER_NAME='${SSH_USER}' bash -se" <<'REMOTE'
set -euo pipefail
HOME_DIR="$(eval echo "~${USER_NAME}")"
NODE_BIN="$(command -v node)"
sudo tee /etc/systemd/system/token-scanner.service >/dev/null <<EOF
[Unit]
Description=token-scanner live paper server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${USER_NAME}
WorkingDirectory=${HOME_DIR}/token-scanner
Environment=DEFAULT_SOURCE=auto
ExecStart=${NODE_BIN} ${HOME_DIR}/token-scanner/server.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now token-scanner
sudo systemctl restart token-scanner
sleep 4
sudo systemctl is-active token-scanner
curl -sS -o /dev/null -w "LOCAL_CLOUD_API_HTTP=%{http_code}\n" http://127.0.0.1:3040/api/paper/beast
REMOTE

echo ""
echo "DONE! token-scanner is now running 24/7 on ${HOST_IP}."
echo "Open dashboard anytime with: ./scripts/open_oracle_dashboard.sh ${HOST_IP} \"${KEY_PATH}\""
