#!/usr/bin/env bash
set -euo pipefail

# Opens a private SSH tunnel so http://localhost:3040 shows your 24/7 Oracle cloud dashboard.
# Usage: ./scripts/open_oracle_dashboard.sh <PUBLIC_IP> [PATH_TO_SSH_KEY] [SSH_USER]

HOST_IP="${1:-}"
KEY_PATH="${2:-}"
SSH_USER="${3:-ubuntu}"

if [[ -z "$HOST_IP" ]]; then
  echo "Usage: ./scripts/open_oracle_dashboard.sh <PUBLIC_IP> [PATH_TO_SSH_KEY] [SSH_USER]"
  exit 1
fi

if [[ -z "$KEY_PATH" ]]; then
  KEY_PATH="$(ls -t "$HOME"/Downloads/ssh-key-*.key "$HOME"/Downloads/*.key "$HOME"/Downloads/*.pem 2>/dev/null | head -n 1 || true)"
fi

if [[ -z "$KEY_PATH" || ! -f "$KEY_PATH" ]]; then
  echo "ERROR: Could not find SSH key (.key/.pem). Place it in ~/Downloads or pass its path."
  exit 1
fi

echo "Tunnel active: open http://localhost:3040 in your browser (press Ctrl+C to close tunnel; cloud bot keeps running!)."
exec ssh -N -L 3040:127.0.0.1:3040 -i "$KEY_PATH" -o ServerAliveInterval=60 "${SSH_USER}@${HOST_IP}"
