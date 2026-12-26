#!/bin/sh
set -eu
valid=false
if [ -n "${HELLO_SECRET:-}" ] && [ -n "${HELLO_SHA256:-}" ]; then
  digest=$(printf '%s' "$HELLO_SECRET" | sha256sum)
  if [ "${digest%% *}" = "$HELLO_SHA256" ]; then
    valid=true
  fi
fi
unset HELLO_SECRET HELLO_SHA256 digest
printf '{"valid":%s}\n' "$valid" > /run/secret-status.json
exec nginx -g 'daemon off;'
