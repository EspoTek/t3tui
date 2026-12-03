#!/bin/bash
# Put `t3tui` on your PATH (a symlink in ~/.local/bin) and build the Dock app.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install --silent
mkdir -p "$HOME/.local/bin"
ln -sf "$(pwd)/bin/t3tui" "$HOME/.local/bin/t3tui"
echo "install: linked ~/.local/bin/t3tui -> $(pwd)/bin/t3tui"
if [ "$(uname)" = Darwin ] && [ -d /Applications/Alacritty.app ]; then
	[ -f dock/t3tui.icns ] || dock/make-icon.sh
	dock/build-app.sh
fi
