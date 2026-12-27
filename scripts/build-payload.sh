#!/bin/bash
# Builds what every release of t3tui carries into the folder given: a pinned
# Node, t3tui bundled into one file with the commit and build number it was
# built from, the tools agents are given in another (agent-tools.mjs), the launcher that runs the two (bin/t3tui), the marker that
# names the release (t3tui-release.txt), the helper that swaps an update in
# (t3tui-exchange, compiled here) and scripts/ptybridge.py. With it, nothing
# needs installing to run or update t3tui beyond t3 and claude.
#
#   T3TUI_BUILD_NUMBER=<n> scripts/build-payload.sh <folder>
#
# The build number says which of two builds is newer; CI passes its run
# number (.github/workflows/build.yml). It needs a C compiler (cc).
#
# dock/build-app.sh puts it inside t3tui.app and scripts/build-linux.sh in a
# tarball. Node comes from nodejs.org and is checked against the checksum
# pinned here; to move to a newer Node, change the version and both checksums
# (from https://nodejs.org/dist/v<version>/SHASUMS256.txt).
set -euo pipefail
OUT="${1:?usage: build-payload.sh <folder>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

NODE_VERSION=26.14.0
case "$(uname -s)-$(uname -m)" in
	Darwin-arm64)
		KIND=macos-arm64
		NODE_NAME="node-v$NODE_VERSION-darwin-arm64" NODE_EXT=tar.gz
		NODE_SHA256=1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe
		CACHE="$HOME/Library/Caches/t3tui"
		;;
	Linux-x86_64)
		KIND=linux-x64
		NODE_NAME="node-v$NODE_VERSION-linux-x64" NODE_EXT=tar.xz
		NODE_SHA256=9d71dc178e15eb59247e7acfc863b1ad501d0c8feffbec81ff775d43cfb0e8f1
		CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/t3tui"
		;;
	*)
		echo "build-payload: t3tui releases are built on Apple Silicon macOS and x86-64 Linux, not $(uname -s) $(uname -m)" >&2
		exit 1
		;;
esac

# The commit is what a build calls itself (t3tui --version). The build
# number (t3tui --build) is what the updater compares with the newest
# release's: only a higher one is an update.
[ -n "${T3TUI_BUILD_NUMBER:-}" ] || { echo "build-payload: set T3TUI_BUILD_NUMBER to the number of this build (CI passes its run number)" >&2; exit 1; }
BUILD="$T3TUI_BUILD_NUMBER"
[[ "$BUILD" =~ ^[1-9][0-9]{0,14}$ ]] || { echo "build-payload: T3TUI_BUILD_NUMBER is $BUILD, not a whole number from 1 up" >&2; exit 1; }
COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "build-payload: git gave no commit SHA for $ROOT" >&2; exit 1; }

ARCHIVE="$CACHE/$NODE_NAME.$NODE_EXT"
if [ ! -f "$ARCHIVE" ]; then
	echo "build-payload: downloading Node $NODE_VERSION"
	mkdir -p "$CACHE"
	curl -fsSL -o "$ARCHIVE.part" "https://nodejs.org/dist/v$NODE_VERSION/$NODE_NAME.$NODE_EXT"
	mv "$ARCHIVE.part" "$ARCHIVE"
fi
echo "$NODE_SHA256  $ARCHIVE" | shasum -a 256 -c --status || { echo "build-payload: $ARCHIVE doesn't match Node $NODE_VERSION's checksum; delete it and run this again" >&2; exit 1; }

echo "build-payload: assembling $OUT at $COMMIT, build $BUILD"
rm -rf "$OUT"
mkdir -p "$OUT/bin"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -xf "$ARCHIVE" -C "$TMP" "$NODE_NAME/bin/node" "$NODE_NAME/LICENSE"
cp "$TMP/$NODE_NAME/bin/node" "$OUT/node"
cp "$TMP/$NODE_NAME/LICENSE" "$OUT/NODE-LICENSE"

echo "build-payload: bundling t3tui"
# ESM, because Ink's layout engine awaits at the top level; the banner gives
# the CommonJS packages inside the bundle the require() they expect. Ink
# loads React's devtools only when DEV is set, which a release never is, so
# scripts/no-devtools.js stands in for that package (which isn't installed).
# NODE_ENV is fixed here because React picks its slower development build
# whenever it isn't "production", and nothing sets it on the machines t3tui runs on.
"$ROOT/node_modules/.bin/esbuild" "$ROOT/src/app/main.tsx" --bundle --platform=node --format=esm --target=node26 \
	--outfile="$OUT/t3tui.mjs" --log-level=warning \
	--define:__T3TUI_COMMIT__="\"$COMMIT\"" --define:__T3TUI_BUILD__="$BUILD" \
	--define:process.env.DEV='"false"' --define:process.env.NODE_ENV='"production"' --alias:react-devtools-core="$ROOT/scripts/no-devtools.js" \
	--banner:js="import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);"
# The tools agents are given, which T3 runs one of beside every agent, so it is
# kept apart from the rest (src/app/agent-tools.ts).
"$ROOT/node_modules/.bin/esbuild" "$ROOT/src/app/agent-tools.ts" --bundle --platform=node --format=esm --target=node26 \
	--outfile="$OUT/agent-tools.mjs" --log-level=warning \
	--define:process.env.NODE_ENV='"production"' \
	--banner:js="import {createRequire as __createRequire} from 'node:module'; const require = __createRequire(import.meta.url);"
cp "$ROOT/scripts/ptybridge.py" "$OUT/ptybridge.py"
cp "$ROOT/scripts/launcher.sh" "$OUT/bin/t3tui"
chmod +x "$OUT/bin/t3tui" "$OUT/node"
echo "build-payload: compiling the exchange helper"
"$ROOT/scripts/build-exchange.sh" "$OUT/t3tui-exchange"
# What the installer reads to know that a folder is a release of t3tui, and
# which one (src/update/install.ts).
printf 't3tui %s %s %s\n' "$KIND" "$COMMIT" "$BUILD" > "$OUT/t3tui-release.txt"

echo "build-payload: checking it runs"
[ "$("$OUT/bin/t3tui" --version)" = "$COMMIT" ] || { echo "build-payload: $OUT/bin/t3tui --version did not print $COMMIT" >&2; exit 1; }
[ "$("$OUT/bin/t3tui" --build)" = "$BUILD" ] || { echo "build-payload: $OUT/bin/t3tui --build did not print $BUILD" >&2; exit 1; }
# The tools are a program of their own, which nothing above starts. Without a
# thread it stops at once, saying that; anything else means it didn't load.
said="$(T3CODE_THREAD_ID= "$OUT/bin/t3tui" agent-tools 2>&1 </dev/null || true)"
case "$said" in
	*'T3CODE_THREAD_ID is not set'*) ;;
	*) echo "build-payload: $OUT/bin/t3tui agent-tools did not start: $said" >&2; exit 1 ;;
esac
echo "build-payload: done"
