#!/bin/bash
# Build ~/Applications/t3tui.app: double-click it (or click it in the Dock) and
# t3tui opens in a window of its own. The app carries its own terminal,
# Alacritty, downloaded here from its official release and checked against a
# pinned checksum, so nothing else needs installing; inside the app it is
# named t3tui throughout. dock/alacritty.toml holds the window's settings.
set -euo pipefail
cd "$(dirname "$0")"
DOCK="$(pwd)"
T3TUI="$(cd .. && pwd)/bin/t3tui"
APP="$HOME/Applications/t3tui.app"
VERSION="$(node -p 'require("../package.json").version')"

ALACRITTY_VERSION=0.17.0
ALACRITTY_SHA256=ad8d7de35fb38e43184776cac6dfee05ca325caa0b6639a06a55e54e4b026620
DMG="$HOME/Library/Caches/t3tui/Alacritty-v$ALACRITTY_VERSION.dmg"

[ -x "$T3TUI" ] || { echo "build-app: $T3TUI is missing" >&2; exit 1; }
[ -f "$DOCK/t3tui.icns" ] || { echo "build-app: dock/t3tui.icns is missing (run dock/make-icon.sh)" >&2; exit 1; }

if [ ! -f "$DMG" ]; then
	echo "build-app: downloading Alacritty $ALACRITTY_VERSION"
	mkdir -p "$(dirname "$DMG")"
	curl -fsSL -o "$DMG.part" "https://github.com/alacritty/alacritty/releases/download/v$ALACRITTY_VERSION/Alacritty-v$ALACRITTY_VERSION.dmg"
	mv "$DMG.part" "$DMG"
fi
echo "$ALACRITTY_SHA256  $DMG" | shasum -a 256 -c --status || { echo "build-app: $DMG doesn't match Alacritty $ALACRITTY_VERSION's checksum; delete it and run this again" >&2; exit 1; }

MNT="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MNT" >/dev/null' EXIT
SRC="$MNT/Alacritty.app/Contents"

echo "build-app: assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$SRC/MacOS/alacritty" "$APP/Contents/MacOS/alacritty"
# Alacritty's terminfo entry, which tells programs what the window can draw.
cp -R "$SRC/Resources/61" "$APP/Contents/Resources/61"
cp "$DOCK/t3tui.icns" "$APP/Contents/Resources/t3tui.icns"
cp "$DOCK/alacritty.toml" "$APP/Contents/Resources/t3tui.toml"

# Alacritty's own Info.plist keeps the privacy descriptions macOS shows when a
# program asks for the camera, contacts and so on; they name t3tui instead.
P="$APP/Contents/Info.plist"
cp "$SRC/Info.plist" "$P"
plutil -convert xml1 "$P"
sed -i '' 's/Alacritty/t3tui/g' "$P"
plutil -replace CFBundleName -string t3tui "$P"
plutil -replace CFBundleDisplayName -string t3tui "$P"
plutil -replace CFBundleIdentifier -string local.t3tui.dock "$P"
plutil -replace CFBundleExecutable -string t3tui "$P"
plutil -replace CFBundleIconFile -string t3tui.icns "$P"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$P"

# The app's executable opens the window. exec -a names the process t3tui, so
# the menus read "Hide t3tui" and "Quit t3tui".
cat > "$APP/Contents/MacOS/t3tui" <<'EOF'
#!/bin/zsh
here="${0:A:h}"
exec -a t3tui "$here/alacritty" --config-file "$here/../Resources/t3tui.toml" --command "$here/../Resources/run"
EOF

# What runs inside the window: t3tui, through your login shell started as an
# interactive shell, as Terminal.app starts it, so t3tui finds node, t3 and
# claude wherever your shell setup puts them. If t3tui stops with an error, the
# window stays open to show it.
cat > "$APP/Contents/Resources/run" <<EOF
#!/bin/sh
T3TUI='$T3TUI' "\${SHELL:?}" -lic 'exec "\$T3TUI"' && exit
printf '\nt3tui stopped with an error (above). Press Enter to close this window.'
read -r _
EOF
chmod +x "$APP/Contents/MacOS/t3tui" "$APP/Contents/Resources/run"

echo "build-app: signing ad hoc"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
echo "build-app: done. Open it with: open \"$APP\" (and drag it to the Dock to keep it there)"
