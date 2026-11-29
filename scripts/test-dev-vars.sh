#!/bin/sh
# Used by the test servers after building: points the built copy of .dev.vars
# (dist/mythings/.dev.vars, which `vite preview` reads) at this server's port,
# and swaps real Google for the local stand-in (worker/dev-oidc.ts), so tests
# never reach Google. Usage: sh scripts/test-dev-vars.sh <port>
set -e
VARS=dist/mythings/.dev.vars
touch "$VARS"
grep -v -E '^(APP_ORIGIN|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|DEV_MAILBOX)=' "$VARS" > "$VARS.tmp" || true
{
	cat "$VARS.tmp"
	echo "APP_ORIGIN=http://localhost:$1"
	echo "GOOGLE_CLIENT_ID=fake"
	echo "GOOGLE_CLIENT_SECRET=fake"
	echo "DEV_MAILBOX=true"
} > "$VARS"
rm "$VARS.tmp"
