#!/bin/bash
# Render an app icon from the tapir sprite (see dock/make-icon.ts):
#   dock/make-icon.sh release   dock/t3tui.icns, the installed t3tui.app's
#   dock/make-icon.sh dev       dock/t3tui-dev.icns, the "t3tui dev" app's
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
exec "$here/../node_modules/.bin/tsx" --tsconfig "$here/../tsconfig.json" "$here/make-icon.ts" "$@"
