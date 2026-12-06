#!/bin/bash
# Installs the newest release of t3tui, or replaces the one installed with it:
#
#   curl -fsSL https://raw.githubusercontent.com/EspoTek/t3tui/master/scripts/install.sh | bash
#
# On a Mac (Apple Silicon) that is ~/Applications/t3tui.app; on Linux (x86-64)
# the folder ~/.local/share/t3tui. Either way `t3tui` in ~/.local/bin runs it.
# Everything t3tui needs comes with it (its own Node, and on a Mac its own
# terminal), so nothing is built here. Once installed, t3tui keeps itself up
# to date: it says when a newer build is out, and /update installs it.
#
# This script only fetches. It downloads the release for this machine, checks
# it against the SHA-512 in the release's manifest (latest.txt), unpacks it
# into a scratch folder and hands over to the copy it unpacked
# (`t3tui --install-self`), which installs itself with the same installer
# /update uses (src/update/install.ts): it checks what it is replacing, swaps
# itself in, links ~/.local/bin/t3tui and asks every t3tui running from the
# copy it replaced to restart as the new build, which reopens where it was
# with everything typed and not sent.
#
# What this trusts: GitHub. The manifest is signed, and /update checks that
# signature before it installs anything (src/update/manifest.ts), but this
# script does not. macOS's own openssl (LibreSSL) can't verify an Ed25519
# signature, and this script comes from GitHub like the release does, so a
# check made here would rest on the same host anyway. The SHA-512 catches a
# download that was cut short or damaged, not one that was replaced along
# with its manifest.
set -euo pipefail

BASE=https://github.com/EspoTek/t3tui/releases/download/continuous

say() { echo "install: $*"; }
die() { echo "install: $*" >&2; exit 1; }

# The scratch folder, removed however this ends. It is not local to main:
# the trap runs after main has returned.
work=''
cleanup() {
	[ -z "$work" ] || rm -rf "$work"
}
trap cleanup EXIT

# All of it in one function, so a download cut short runs nothing.
main() {
	local platform ext target launcher
	case "$(uname -s)-$(uname -m)" in
		Darwin-arm64)
			platform=macos-arm64 ext=zip
			target="$HOME/Applications/t3tui.app"
			launcher=t3tui.app/Contents/Resources/bin/t3tui
			;;
		Linux-x86_64)
			platform=linux-x64 ext=tar.gz
			target="$HOME/.local/share/t3tui"
			launcher=t3tui/bin/t3tui
			;;
		*)
			die "t3tui has releases for Apple Silicon Macs and x86-64 Linux, not $(uname -s) $(uname -m)"
			;;
	esac
	command -v curl >/dev/null || die "curl is needed and isn't installed"

	work="$(mktemp -d)"

	say "reading the release manifest"
	curl -fsSL -o "$work/latest.txt" "$BASE/latest.txt"
	local commit asset want
	commit="$(sed -n 1p "$work/latest.txt")"
	[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "the manifest's first line is not a commit SHA"
	asset="t3tui-$platform-$commit.$ext"
	want="$(awk -v name="$asset" '$2 == name {print $1}' "$work/latest.txt")"
	[[ "$want" =~ ^[0-9a-f]{128}$ ]] || die "the manifest for ${commit:0:7} does not list $asset"
	say "the newest build is ${commit:0:7}"

	say "downloading $asset"
	curl -fL --progress-bar -o "$work/$asset" "$BASE/$asset"
	say "checking its SHA-512"
	local got
	if [ "$platform" = macos-arm64 ]; then got="$(shasum -a 512 "$work/$asset" | cut -d' ' -f1)"; else got="$(sha512sum "$work/$asset" | cut -d' ' -f1)"; fi
	[ "$got" = "$want" ] || die "$asset does not match the SHA-512 in the manifest (got ${got:0:16}…, want ${want:0:16}…)"

	say "unpacking it"
	mkdir "$work/unpacked"
	if [ "$platform" = macos-arm64 ]; then ditto -x -k "$work/$asset" "$work/unpacked"; else tar -xzf "$work/$asset" -C "$work/unpacked"; fi
	[ -x "$work/unpacked/$launcher" ] || die "$asset does not hold $launcher"

	# From here the copy that was just unpacked does the work.
	"$work/unpacked/$launcher" --install-self "$work/$asset" "$target"

	if [ "$platform" = macos-arm64 ]; then say "open it with: open \"$target\" (and drag it to the Dock to keep it there)"; fi
	case ":$PATH:" in
		*":$HOME/.local/bin:"*) ;;
		*) say "~/.local/bin is not on your PATH; add it to run t3tui by name" ;;
	esac
}

main "$@"
