#!/usr/bin/env bash
# Creates or rebuilds .dev.vars for `pnpm dev` with hidden input: the values never show on screen,
# in the shell history or in the process list (read and printf are builtins).
# - OAUTH_CLIENT_ID and OAUTH_CLIENT_SECRET: from the private Cloudflare OAuth client. If .dev.vars
#   already has them, they can be kept (the secret is only shown once in the dashboard).
# - TOKEN_ENC_KEYS: kept if it already exists; otherwise a new key is generated.
# Any other line (e.g. the spike's CF_SPIKE_API_TOKEN) is dropped.
# Usage (from the app root): bash scripts/setup-dev-vars.sh
set -euo pipefail
cd "$(dirname "$0")/.."

client_id='' client_secret='' enc_keys=''
if [ -e .dev.vars ]; then
  existing_id=$(grep -m1 '^OAUTH_CLIENT_ID=' .dev.vars | cut -d= -f2- || true)
  existing_secret=$(grep -m1 '^OAUTH_CLIENT_SECRET=' .dev.vars | cut -d= -f2- || true)
  enc_keys=$(grep -m1 '^TOKEN_ENC_KEYS=' .dev.vars | cut -d= -f2- || true)
  if [ -n "$existing_id" ] && [ -n "$existing_secret" ]; then
    read -r -p "Keep the OAuth client already in .dev.vars? [Y/n] " answer
    if [ "$answer" != "n" ]; then
      client_id=$existing_id
      client_secret=$existing_secret
    fi
  fi
  unset existing_id existing_secret
fi

if [ -z "$client_id" ]; then
  read -rs -p "OAUTH_CLIENT_ID: " client_id; echo
  read -rs -p "OAUTH_CLIENT_SECRET: " client_secret; echo
fi
[ -n "$client_id" ] && [ -n "$client_secret" ] || { echo "Missing the id or the secret. Nothing changed."; exit 1; }

if [ -z "$enc_keys" ]; then
  enc_keys=$(printf '{"1":"%s"}' "$(openssl rand -base64 32)")
fi

umask 077
tmp=$(mktemp .dev.vars.XXXXXX)
{
  printf 'OAUTH_CLIENT_ID=%s\n' "$client_id"
  printf 'OAUTH_CLIENT_SECRET=%s\n' "$client_secret"
  printf 'TOKEN_ENC_KEYS=%s\n' "$enc_keys"
} > "$tmp"
mv "$tmp" .dev.vars
unset client_id client_secret enc_keys

echo "Done: .dev.vars (mode 600) with OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET and TOKEN_ENC_KEYS."
