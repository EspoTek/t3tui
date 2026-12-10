#!/bin/bash
# Builds t3tui as a Mac app: double-click it (or click it in the Dock) and
# t3tui opens in a window of its own. The app carries its own terminal,
# Alacritty, downloaded here from its official release and checked against a
# pinned checksum; inside the app it is named t3tui throughout.
# dock/alacritty.toml holds the window's settings.
#
#   dock/build-app.sh release   dist/t3tui.app and what CI publishes of it:
#                               its zip, the slim zip without its runtime, and
#                               the runtime listing (needs T3TUI_BUILD_NUMBER;
#                               see build-payload.sh)
#   dock/build-app.sh dev       ~/Applications/t3tui dev.app, running this checkout
#
# The release app is the one scripts/install.sh installs and /update keeps up
# to date. It carries its own Node and t3tui bundled into one file
# (scripts/build-payload.sh), so it needs nothing from this checkout once built.
#
# The dev app is for trying work that hasn't been pushed in a real window,
# with its ⌘ shortcuts. It runs this checkout's source directly, so an edit
# shows the next time it opens. It has its own name and bundle id, so it runs
# beside the installed t3tui.app and never replaces it, and it never updates
# itself.
set -euo pipefail
MODE="${1:-}"
cd "$(dirname "$0")"
DOCK="$(pwd)"
ROOT="$(cd .. && pwd)"
VERSION="$(node -p 'require("../package.json").version')"

case "$MODE" in
	release)
		NAME=t3tui
		BUNDLE_ID=local.t3tui.dock
		ICON=t3tui.icns
		APP="$ROOT/dist/t3tui.app"
		;;
	dev)
		NAME='t3tui dev'
		BUNDLE_ID=local.t3tui.dock.dev
		# Amber with a DEV band, so it is told apart from t3tui.app in the Dock.
		ICON=t3tui-dev.icns
		APP="$HOME/Applications/t3tui dev.app"
		[ -x "$ROOT/bin/t3tui" ] || { echo "build-app: $ROOT/bin/t3tui is missing" >&2; exit 1; }
		[ -x "$ROOT/node_modules/.bin/tsx" ] || { echo "build-app: run npm install in $ROOT first" >&2; exit 1; }
		;;
	*)
		echo "usage: dock/build-app.sh release|dev" >&2
		exit 1
		;;
esac

ALACRITTY_VERSION=0.17.0
ALACRITTY_SHA256=ad8d7de35fb38e43184776cac6dfee05ca325caa0b6639a06a55e54e4b026620
DMG="$HOME/Library/Caches/t3tui/Alacritty-v$ALACRITTY_VERSION.dmg"

[ -f "$DOCK/$ICON" ] || { echo "build-app: dock/$ICON is missing (run dock/make-icon.sh $MODE)" >&2; exit 1; }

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
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$APP/Contents/Frameworks"
cp "$SRC/MacOS/alacritty" "$APP/Contents/MacOS/alacritty"
# Keeps the Dock icon to a few bounces when t3tui rings the bell (see
# dock/attention.m). macOS 11 is the oldest Alacritty runs on.
clang -arch arm64 -mmacosx-version-min=11.0 -dynamiclib -framework AppKit -o "$APP/Contents/Frameworks/t3tui-attention.dylib" "$DOCK/attention.m"
# Alacritty's terminfo entry, which tells programs what the window can draw.
cp -R "$SRC/Resources/61" "$APP/Contents/Resources/61"
cp "$DOCK/$ICON" "$APP/Contents/Resources/t3tui.icns"
# The window's title is the app's name.
sed "s/^title = \"t3tui\"\$/title = \"$NAME\"/" "$DOCK/alacritty.toml" > "$APP/Contents/Resources/t3tui.toml"
grep -q "^title = \"$NAME\"\$" "$APP/Contents/Resources/t3tui.toml" || { echo "build-app: dock/alacritty.toml has no title line to name the window with" >&2; exit 1; }

# Alacritty's own Info.plist keeps the privacy descriptions macOS shows when a
# program asks for the camera, contacts and so on; they name t3tui instead.
P="$APP/Contents/Info.plist"
cp "$SRC/Info.plist" "$P"
plutil -convert xml1 "$P"
sed -i '' 's/Alacritty/t3tui/g' "$P"
plutil -replace CFBundleName -string "$NAME" "$P"
plutil -replace CFBundleDisplayName -string "$NAME" "$P"
plutil -replace CFBundleIdentifier -string "$BUNDLE_ID" "$P"
plutil -replace CFBundleExecutable -string t3tui "$P"
plutil -replace CFBundleIconFile -string t3tui.icns "$P"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$P"

# The app's executable opens the window. exec -a names the process t3tui, so
# the menus read "Hide t3tui" and "Quit t3tui". Alacritty loads
# t3tui-attention.dylib, which takes the variable out again so nothing it
# starts loads it too.
cat > "$APP/Contents/MacOS/t3tui" <<'SH'
#!/bin/zsh
here="${0:A:h}"
export DYLD_INSERT_LIBRARIES="$here/../Frameworks/t3tui-attention.dylib"
exec -a t3tui "$here/alacritty" --config-file "$here/../Resources/t3tui.toml" --command "$here/../Resources/run"
SH

# What runs inside the window: t3tui, through your login shell started as an
# interactive shell, as Terminal.app starts it, so t3tui finds t3 and claude
# wherever your shell setup puts them. If t3tui stops with an error, the
# window stays open to show it.
if [ "$MODE" = release ]; then
	"$ROOT/scripts/build-payload.sh" "$APP/Contents/Resources/payload"
	# The payload sits straight in Resources: Resources/bin/t3tui is the launcher.
	mv "$APP/Contents/Resources/payload"/* "$APP/Contents/Resources/"
	rmdir "$APP/Contents/Resources/payload"
	# T3TUI_APP_PID is the window's process (this script's parent), which
	# t3tui waits to see gone before it reopens the app after an update.
	cat > "$APP/Contents/Resources/run" <<'SH'
#!/bin/sh
here="$(cd "$(dirname "$0")" && pwd)"
T3TUI="$here/bin/t3tui" T3TUI_APP_PID="$PPID" "${SHELL:?}" -lic 'exec "$T3TUI"' && exit
printf '\nt3tui stopped with an error (above). Press Enter to close this window.'
read -r _
SH
else
	cat > "$APP/Contents/Resources/run" <<SH
#!/bin/sh
T3TUI='$ROOT/bin/t3tui' "\${SHELL:?}" -lic 'exec "\$T3TUI"' && exit
printf '\nt3tui stopped with an error (above). Press Enter to close this window.'
read -r _
SH
fi
chmod +x "$APP/Contents/MacOS/t3tui" "$APP/Contents/Resources/run"

echo "build-app: signing ad hoc"
codesign --force --deep --sign - "$APP"
if [ "$MODE" = release ]; then
	# The runtime listing: the files taken from Node's and Alacritty's own
	# releases, as shasum prints them from the app's top folder. /update
	# takes these from the installed app when they are the same, which they
	# are from build to build until a pinned version changes
	# (src/update/install.ts). Signing rewrites Alacritty's binary, so the
	# listing is made after it has been signed once and sealed by signing
	# again, which gives the same bytes; the check after it makes sure.
	LISTING="$APP/Contents/Resources/t3tui-runtime.txt"
	(cd "$APP" && shasum -a 512 Contents/MacOS/alacritty Contents/Resources/61/* Contents/Resources/node Contents/Resources/NODE-LICENSE) > "$LISTING"
	codesign --force --deep --sign - "$APP"
	(cd "$APP" && shasum -a 512 -c --status "$LISTING") || { echo "build-app: signing the app a second time changed a runtime file, so $LISTING is wrong" >&2; exit 1; }
fi
codesign --verify --deep --strict "$APP"

if [ "$MODE" = release ]; then
	COMMIT="$("$APP/Contents/Resources/bin/t3tui" --version)"
	RELEASE="$ROOT/dist/t3tui-macos-arm64-$COMMIT"
	echo "build-app: archiving $RELEASE.zip"
	rm -f "$RELEASE.zip" "$RELEASE-slim.zip"
	# ditto keeps what the signature covers; plain zip would not.
	ditto -c -k --keepParent "$APP" "$RELEASE.zip"
	# The slim archive, which /update downloads when the installed app has
	# the runtime already: the same app without the files the listing names.
	echo "build-app: archiving $RELEASE-slim.zip"
	SLIM="$ROOT/dist/slim"
	rm -rf "$SLIM"
	mkdir "$SLIM"
	ditto "$APP" "$SLIM/t3tui.app"
	# Each line is a 128-character hash and two spaces, then the path.
	cut -c131- "$LISTING" | while IFS= read -r path; do rm "$SLIM/t3tui.app/$path"; done
	ditto -c -k --keepParent "$SLIM/t3tui.app" "$RELEASE-slim.zip"
	rm -rf "$SLIM"
	cp "$LISTING" "$RELEASE-runtime.txt"
	echo "build-app: done. $(du -h "$RELEASE.zip" | cut -f1) whole, $(du -h "$RELEASE-slim.zip" | cut -f1) slim, holding t3tui.app at $COMMIT"
else
	echo "build-app: done. Open it with: open \"$APP\""
fi
