#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || ! "$1" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
  echo "Usage: bash setup-google-mcp.sh YOUR_EXISTING_NIDO_DEV_GOOGLE_EMAIL" >&2
  exit 2
fi
export NIDO_GOOGLE_ACCOUNT="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NIDO_DEV_FIREBASE_CONFIG="${NIDO_DEV_FIREBASE_CONFIG:-$SCRIPT_DIR/../../client/.env}"
NODE="$(command -v node)"
CODEX="$(command -v codex || true)"
if [[ -z "$CODEX" && -x /Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex ]]; then
  CODEX=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex
fi
if [[ -z "$CODEX" ]]; then echo 'Codex CLI not found.' >&2; exit 2; fi
if ! command -v gcloud >/dev/null; then echo 'gcloud CLI not found.' >&2; exit 2; fi
if [[ ! -f "$NIDO_DEV_FIREBASE_CONFIG" ]]; then
  echo 'Set NIDO_DEV_FIREBASE_CONFIG to your existing dev client/.env file.' >&2
  exit 2
fi

# Verify live authentication before changing the Codex config. Read-only API check;
# no newsletter generation, no Beehiiv, no IAM changes. Never pipe tokens to stdout.
"$NODE" "$SCRIPT_DIR/google-server.mjs" --check

# Configuration contains only account, file path and commands, not tokens.
"$CODEX" mcp add nido_firenze \
  --env "NIDO_GOOGLE_ACCOUNT=$NIDO_GOOGLE_ACCOUNT" \
  --env "NIDO_DEV_FIREBASE_CONFIG=$NIDO_DEV_FIREBASE_CONFIG" \
  -- "$NODE" "$SCRIPT_DIR/google-server.mjs"
"$CODEX" mcp get nido_firenze
echo 'Restart or open a new Codex session to discover tools. No draft generation was requested.'
