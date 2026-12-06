#!/bin/bash
# Compiles src/update/exchange.c, the helper that swaps an update in with one
# atomic rename, to the file given. scripts/build-payload.sh puts it in every
# release; the updater's tests build one for the made-up releases they install.
#
#   scripts/build-exchange.sh <file>
#
# On Linux it is linked statically, so it runs whatever C library the machine
# has. On macOS the linker signs it ad hoc, which Apple Silicon needs to run it.
set -euo pipefail
OUT="${1:?usage: build-exchange.sh <file>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FLAGS=(-O2 -Wall -Wextra -Werror)
case "$(uname -s)" in
	Darwin) FLAGS+=(-mmacosx-version-min=11.0) ;;
	Linux) FLAGS+=(-static) ;;
	*)
		echo "build-exchange: t3tui releases are built on macOS and Linux, not $(uname -s)" >&2
		exit 1
		;;
esac
cc "${FLAGS[@]}" -o "$OUT" "$ROOT/src/update/exchange.c"
chmod 755 "$OUT"
