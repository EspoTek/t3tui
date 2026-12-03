#!/bin/bash
# Put `t3tui` on your PATH (a symlink in ~/.local/bin) and, on a Mac, build
# t3tui.app in ~/Applications.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install --silent
mkdir -p "$HOME/.local/bin"
ln -sf "$(pwd)/bin/t3tui" "$HOME/.local/bin/t3tui"
echo "install: linked ~/.local/bin/t3tui -> $(pwd)/bin/t3tui"
if [ "$(uname)" = Darwin ]; then
	dock/build-app.sh
fi
