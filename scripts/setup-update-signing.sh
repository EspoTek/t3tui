#!/bin/bash
# Sets up the key that signs t3tui's releases. Run it from a checkout, on a
# machine that keeps the key; every step can be run again.
#
#   1. The key: ~/.config/t3tui-signing/update_signing_key.pem, an Ed25519
#      private key made once, in a folder of its own that only you can read
#      (t3tui keeps its running state in ~/.config/t3tui, and the key has no
#      business among files the app reads and writes). BACK IT UP: every
#      release already installed only accepts updates signed with it.
#   2. The source: the key's public half must be UPDATE_PUBLIC_KEY in
#      src/app/build.ts. If it isn't, this stops; restore the matching key
#      instead of changing the constant, or installed copies stop updating.
#   3. GitHub: the private key becomes the Actions secret UPDATE_SIGNING_KEY
#      on EspoTek/t3tui, which .github/workflows/build.yml signs latest.txt with.
#
# Needs an openssl that knows Ed25519 (OpenSSL 1.1.1 or later; macOS's own
# /usr/bin/openssl is LibreSSL and doesn't) and gh logged in with access to
# the repo's secrets.
set -euo pipefail

REPO=EspoTek/t3tui
KEY="$HOME/.config/t3tui-signing/update_signing_key.pem"
here="$(cd "$(dirname "$0")/.." && pwd)"

echo "[1/3] signing key"
if [ ! -s "$KEY" ]; then
	mkdir -p "$(dirname "$KEY")"
	chmod 700 "$(dirname "$KEY")"
	( umask 077; openssl genpkey -algorithm ed25519 -out "$KEY" )
	echo "  made $KEY; back it up"
else
	echo "  $KEY is there"
fi
public="$(openssl pkey -in "$KEY" -pubout -outform DER | tail -c 32 | xxd -p -c 64)"
[[ "$public" =~ ^[0-9a-f]{64}$ ]] || { echo "couldn't read the public half of $KEY" >&2; exit 1; }

echo "[2/3] public key in the source"
if ! grep -q "UPDATE_PUBLIC_KEY = '$public'" "$here/src/app/build.ts"; then
	echo "UPDATE_PUBLIC_KEY in src/app/build.ts is not the public half of $KEY" >&2
	echo "($public). Installed copies verify against the committed one, so" >&2
	echo "restore the matching private key instead of changing the constant." >&2
	exit 1
fi
echo "  $public matches src/app/build.ts"

echo "[3/3] GitHub secret"
gh secret set UPDATE_SIGNING_KEY --repo "$REPO" < "$KEY"
echo "  UPDATE_SIGNING_KEY is set on $REPO"
