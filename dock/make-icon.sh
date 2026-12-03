#!/bin/bash
# Render dock/t3tui.icns from the tapir sprite (see dock/make-icon.ts).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
exec "$here/../node_modules/.bin/tsx" --tsconfig "$here/../tsconfig.json" "$here/make-icon.ts"
