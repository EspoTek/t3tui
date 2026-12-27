#!/bin/bash
# Bundles what T3 runs beside every agent into the folder given, for a release
# (build-payload.sh) and for tests/agent-tools-update-test.mts: agent-tools.mjs,
# which is kept apart from the rest of t3tui (src/app/agent-tools.ts), and the
# tools it offers in agent-tools-offer.mjs, which it loads again after an update
# (src/desk/server.ts).
#
#   scripts/bundle-agent-tools.sh <folder>
set -euo pipefail
OUT="${1:?usage: bundle-agent-tools.sh <folder>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
bundle() {
	"$ROOT/node_modules/.bin/esbuild" "$ROOT/$1" --bundle --platform=node --format=esm --target=node26 \
		--outfile="$OUT/$2" --log-level=warning \
		--define:process.env.NODE_ENV='"production"' --define:__T3TUI_OFFER__='"./agent-tools-offer.mjs"' \
		--banner:js="import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);"
}
bundle src/app/agent-tools.ts agent-tools.mjs
bundle src/desk/offer.ts agent-tools-offer.mjs
