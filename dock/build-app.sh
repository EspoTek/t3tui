#!/bin/bash
# Build ~/Applications/t3tui.app: a Dock app that opens t3tui in Alacritty with
# dock/alacritty.toml, so the Command key reaches t3tui.
#
# The app carries its own copy of the Alacritty binary (re-signed ad hoc), so
# macOS shows it in the Dock as t3tui with its own icon rather than as Alacritty.
set -euo pipefail
cd "$(dirname "$0")"
DOCK="$(pwd)"
ALACRITTY=/Applications/Alacritty.app
APP="$HOME/Applications/t3tui.app"
[ -d "$ALACRITTY" ] || { echo "build-app: Alacritty is not installed at $ALACRITTY" >&2; exit 1; }
command -v t3tui >/dev/null || { echo "build-app: t3tui is not on PATH (run scripts/install.sh first)" >&2; exit 1; }

echo "build-app: assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$ALACRITTY/Contents/MacOS/alacritty" "$APP/Contents/MacOS/alacritty"
cp -R "$ALACRITTY/Contents/Resources/." "$APP/Contents/Resources/"
cp "$DOCK/alacritty.toml" "$APP/Contents/Resources/t3tui-alacritty.toml"

cat > "$APP/Contents/MacOS/t3tui" <<'EOF'
#!/bin/sh
here="$(cd "$(dirname "$0")" && pwd)"
exec "$here/alacritty" --config-file "$here/../Resources/t3tui-alacritty.toml"
EOF
chmod +x "$APP/Contents/MacOS/t3tui"

cat > "$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>t3tui</string>
	<key>CFBundleDisplayName</key><string>t3tui</string>
	<key>CFBundleIdentifier</key><string>local.t3tui.dock</string>
	<key>CFBundleExecutable</key><string>t3tui</string>
	<key>CFBundleIconFile</key><string>t3tui.icns</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleShortVersionString</key><string>0.0.0</string>
	<key>LSMinimumSystemVersion</key><string>12.0</string>
	<key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
EOF

if [ -f "$DOCK/t3tui.icns" ]; then
	cp "$DOCK/t3tui.icns" "$APP/Contents/Resources/t3tui.icns"
else
	echo "build-app: no dock/t3tui.icns yet (run dock/make-icon.sh); using Alacritty's icon" >&2
	cp "$ALACRITTY/Contents/Resources/alacritty.icns" "$APP/Contents/Resources/t3tui.icns"
fi

echo "build-app: signing ad hoc"
codesign --force --deep --sign - "$APP" >/dev/null 2>&1
codesign --verify --deep "$APP"
echo "build-app: done. Open it with: open \"$APP\" (and drag it to the Dock to keep it there)"
