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
# The release's manifest (latest.txt) gives the commit and the SHA-512 of each
# artifact, and the download must match. The manifest is also signed, and
# t3tui's own updater checks that signature before it installs anything
# (src/update/manifest.ts). This script doesn't: macOS's own openssl
# (LibreSSL) can't verify an Ed25519 signature, and since this script comes
# from GitHub like the release does, a check made here would rest on the same
# host anyway.
#
# A t3tui that is running from the copy being replaced is asked to restart as
# the new build, the way /update restarts it: it reopens where it was, with
# everything typed and not sent.
set -euo pipefail

BASE=https://github.com/EspoTek/t3tui/releases/download/continuous
BUNDLE_ID=local.t3tui.dock

say() { echo "install: $*"; }
die() { echo "install: $*" >&2; exit 1; }

# Exchanges two paths in one atomic step, so the installed path always holds a
# whole copy (the same exchange src/update/install.ts makes).
EXCHANGE='
import ctypes, os, sys
a, b = os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2])
libc = ctypes.CDLL(None, use_errno=True)
if sys.platform == "darwin":
    libc.renamex_np.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    failed = libc.renamex_np(a, b, 2)
else:
    libc.renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    failed = libc.renameat2(-100, a, -100, b, 2)
if failed:
    sys.exit("exchanging %s and %s: %s" % (sys.argv[1], sys.argv[2], os.strerror(ctypes.get_errno())))
'

# The scratch folder and the half-made copy, removed however this ends. They
# are not local to main: the trap runs after main has returned.
work=''
staging=''
cleanup() {
	[ -z "$work" ] || rm -rf "$work"
	[ -z "$staging" ] || rm -rf "$staging"
}
trap cleanup EXIT

# All of it in one function, so a download cut short runs nothing.
main() {
	local platform ext target inner launcher bundle
	case "$(uname -s)-$(uname -m)" in
		Darwin-arm64)
			platform=macos-arm64 ext=zip inner=t3tui.app
			target="$HOME/Applications/t3tui.app"
			launcher=Contents/Resources/bin/t3tui
			bundle=Contents/Resources/t3tui.mjs
			;;
		Linux-x86_64)
			platform=linux-x64 ext=tar.gz inner=t3tui
			target="$HOME/.local/share/t3tui"
			launcher=bin/t3tui
			bundle=t3tui.mjs
			;;
		*)
			die "t3tui has releases for Apple Silicon Macs and x86-64 Linux, not $(uname -s) $(uname -m)"
			;;
	esac
	local tool
	for tool in curl python3; do
		command -v "$tool" >/dev/null || die "$tool is needed and isn't installed"
	done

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

	local parent name replaced=0
	parent="$(dirname "$target")"
	name="$(basename "$target")"
	if [ -x "$target/$launcher" ] && [ "$("$target/$launcher" --version)" = "$commit" ]; then
		say "$target is already that build"
	else
		say "downloading $asset"
		curl -fL --progress-bar -o "$work/$asset" "$BASE/$asset"
		say "checking its SHA-512"
		local got
		if [ "$platform" = macos-arm64 ]; then got="$(shasum -a 512 "$work/$asset" | cut -d' ' -f1)"; else got="$(sha512sum "$work/$asset" | cut -d' ' -f1)"; fi
		[ "$got" = "$want" ] || die "$asset does not match the SHA-512 in the manifest (got ${got:0:16}…, want ${want:0:16}…)"

		say "unpacking beside $target"
		mkdir -p "$parent"
		staging="$parent/.$name.staging-$$"
		rm -rf "$staging"
		mkdir "$staging"
		if [ "$platform" = macos-arm64 ]; then ditto -x -k "$work/$asset" "$staging"; else tar -xzf "$work/$asset" -C "$staging"; fi
		local staged="$staging/$inner"
		[ -d "$staged" ] || die "$asset does not hold $inner"

		say "checking the new copy"
		if [ "$platform" = macos-arm64 ]; then
			local id
			id="$(plutil -extract CFBundleIdentifier raw -o - "$staged/Contents/Info.plist")"
			[ "$id" = "$BUNDLE_ID" ] || die "the downloaded app is $id, not $BUNDLE_ID"
			codesign --verify --deep --strict "$staged" || die "the downloaded app's signature does not verify"
		fi
		local reports
		reports="$("$staged/$launcher" --version)"
		[ "$reports" = "$commit" ] || die "the downloaded copy reports $reports, not $commit"

		if [ -e "$target" ]; then
			say "replacing $target"
			python3 -c "$EXCHANGE" "$staged" "$target"
			replaced=1
			# What was installed until now waits beside the new copy; the new
			# build removes it when it starts.
			rm -rf "$parent/.$name.previous"
			mv "$staged" "$parent/.$name.previous"
		else
			say "installing $target"
			mv "$staged" "$target"
		fi
		rm -rf "$staging"
	fi

	mkdir -p "$HOME/.local/bin"
	ln -sfn "$target/$launcher" "$HOME/.local/bin/t3tui"
	say "linked ~/.local/bin/t3tui -> $target/$launcher"

	# Running copies of an earlier release restart as the new build (SIGUSR2;
	# see src/app/main.tsx).
	if [ "$replaced" -eq 1 ]; then
		local pids pid count=0
		pids="$(pgrep -f "$target/$bundle" || true)"
		for pid in $pids; do
			kill -USR2 "$pid" && count=$((count + 1))
		done
		[ "$count" -eq 0 ] || say "asked $count running t3tui to restart as the new build"
	fi

	say "done: t3tui ${commit:0:7} is installed"
	if [ "$platform" = macos-arm64 ]; then say "open it with: open \"$target\" (and drag it to the Dock to keep it there)"; fi
	case ":$PATH:" in
		*":$HOME/.local/bin:"*) ;;
		*) say "~/.local/bin is not on your PATH; add it to run t3tui by name" ;;
	esac
}

main "$@"
