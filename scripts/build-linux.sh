#!/bin/bash
# Builds the Linux release of t3tui: dist/t3tui-linux-x64-<commit>.tar.gz,
# holding one folder, t3tui, with the launcher (bin/t3tui), a pinned Node and
# t3tui bundled into one file (scripts/build-payload.sh). scripts/install.sh
# installs it as ~/.local/share/t3tui and /update keeps it up to date.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"$ROOT/scripts/build-payload.sh" "$ROOT/dist/t3tui"
COMMIT="$("$ROOT/dist/t3tui/bin/t3tui" --version)"
TARBALL="$ROOT/dist/t3tui-linux-x64-$COMMIT.tar.gz"
echo "build-linux: archiving $TARBALL"
rm -f "$TARBALL"
tar -czf "$TARBALL" -C "$ROOT/dist" t3tui
echo "build-linux: done. $TARBALL holds t3tui at $COMMIT"
