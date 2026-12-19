#!/usr/bin/env bash
# Schlüsselbild — Mixed Reality Link edition
# Starts the local server and opens the app in your default browser.
set -euo pipefail
cd "$(dirname "$0")"
exec node server/server.mjs --open "$@"
