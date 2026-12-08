#!/bin/bash
# Builds the Linux release of t3tui into dist/, as three files for a commit:
#
#   t3tui-linux-x64-<commit>.tar.gz          one folder, t3tui, with what
#       scripts/build-payload.sh makes (the launcher bin/t3tui, a pinned Node,
#       t3tui bundled into one file, the marker and the exchange helper) and
#       the runtime listing, t3tui-runtime.txt
#   t3tui-linux-x64-<commit>-slim.tar.gz     the same without the runtime
#       files the listing names (Node and its license)
#   t3tui-linux-x64-<commit>-runtime.txt     the listing on its own
#
# It needs T3TUI_BUILD_NUMBER. scripts/install.sh installs the whole release
# as ~/.local/share/t3tui. /update downloads the slim one when the installed
# copy's listing is the new build's, and takes the runtime from that copy
# (src/update/install.ts).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COPY="$ROOT/dist/t3tui"
"$ROOT/scripts/build-payload.sh" "$COPY"
COMMIT="$("$COPY/bin/t3tui" --version)"
RELEASE="$ROOT/dist/t3tui-linux-x64-$COMMIT"

# The files taken from Node's own release, as sha512sum prints them from the
# copy's top folder.
(cd "$COPY" && sha512sum node NODE-LICENSE) > "$COPY/t3tui-runtime.txt"
cp "$COPY/t3tui-runtime.txt" "$RELEASE-runtime.txt"

echo "build-linux: archiving $RELEASE.tar.gz"
rm -f "$RELEASE.tar.gz" "$RELEASE-slim.tar.gz"
tar -czf "$RELEASE.tar.gz" -C "$ROOT/dist" t3tui

echo "build-linux: archiving $RELEASE-slim.tar.gz"
SLIM="$ROOT/dist/slim"
rm -rf "$SLIM"
mkdir "$SLIM"
cp -a "$COPY" "$SLIM/t3tui"
# Each line is a 128-character hash and two spaces, then the path.
cut -c131- "$COPY/t3tui-runtime.txt" | while IFS= read -r path; do rm "$SLIM/t3tui/$path"; done
tar -czf "$RELEASE-slim.tar.gz" -C "$SLIM" t3tui
rm -rf "$SLIM"
echo "build-linux: done. $(du -h "$RELEASE.tar.gz" | cut -f1) whole, $(du -h "$RELEASE-slim.tar.gz" | cut -f1) slim, at $COMMIT"
