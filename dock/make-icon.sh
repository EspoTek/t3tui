#!/bin/bash
# Render dock/t3tui.icns: a green "t3>_" prompt on a black rounded square,
# in the Homebrew terminal colours. Needs Google Chrome (headless) and iconutil.
set -euo pipefail
cd "$(dirname "$0")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cat > "$work/icon.html" <<'HTML'
<!doctype html><meta charset="utf-8">
<style>
html,body{margin:0;width:1024px;height:1024px;background:transparent}
.tile{position:absolute;left:100px;top:100px;width:824px;height:824px;border-radius:185px;
 background:linear-gradient(160deg,#0b1a0b,#000 60%);box-shadow:0 0 0 6px #1d3a1d inset}
.txt{position:absolute;left:170px;top:330px;font:bold 300px/1 Menlo,monospace;color:#28fe14;
 text-shadow:0 0 28px rgba(40,254,20,.55)}
.cur{display:inline-block;width:150px;height:44px;background:#28fe14;margin-left:14px;
 box-shadow:0 0 28px rgba(40,254,20,.55)}
</style>
<div class="tile"></div><div class="txt">&gt;<span class="cur"></span></div>
HTML
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
	--default-background-color=00000000 --user-data-dir="$work/chrome" --window-size=1024,1024 \
	--screenshot="$work/icon.png" "file://$work/icon.html" >/dev/null 2>&1
mkdir "$work/t3tui.iconset"
for s in 16 32 128 256 512; do
	sips -z $s $s "$work/icon.png" --out "$work/t3tui.iconset/icon_${s}x${s}.png" >/dev/null
	sips -z $((s*2)) $((s*2)) "$work/icon.png" --out "$work/t3tui.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$work/t3tui.iconset" -o t3tui.icns
cp "$work/icon.png" icon-preview.png
echo "make-icon: wrote dock/t3tui.icns and dock/icon-preview.png"
