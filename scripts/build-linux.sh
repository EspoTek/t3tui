#!/bin/bash
# Builds the Linux release of t3tui: dist/t3tui-linux-x64-<commit>.tar.gz,
# holding one folder, t3tui, with what scripts/build-payload.sh makes (the
# launcher bin/t3tui, a pinned Node, t3tui bundled into one file, the marker
# and the exchange helper). It needs T3TUI_BUILD_NUMBER. scripts/install.sh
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
