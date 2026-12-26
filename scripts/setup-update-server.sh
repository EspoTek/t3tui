#!/bin/bash
# Sets up t3tui's folder on the update server, where CI publishes releases
# (.github/workflows/build.yml) and scripts/install.sh and /update get them.
# Every step can be run again.
#
#   scripts/setup-update-server.sh <ssh host>
#
#   1. The server: copies scripts/update-server there and runs its install.sh
#      with sudo, which makes the upload key, the folder and its nginx rules.
#   2. The rules, asked for from outside: anyone may read, and only the upload
#      key may write.
#   3. GitHub: the upload key becomes the Actions secret UPDATE_UPLOAD_KEY.
#
# The server's name comes from MANIFEST_URL in src/app/build.ts, and its
# nginx must already serve that name (scripts/update-server/install.sh checks).
# Needs ssh to the server, sudo there without a password, and gh logged in
# with access to the repo's secrets.
set -euo pipefail

HOST="${1:?usage: setup-update-server.sh <ssh host>}"
REPO=EspoTek/t3tui
here="$(cd "$(dirname "$0")/.." && pwd)"
base="$(sed -n "s|^export const MANIFEST_URL = '\(https://.*/t3tui\)/latest.txt';\$|\1|p" "$here/src/app/build.ts")"
[ -n "$base" ] || { echo "couldn't read MANIFEST_URL from src/app/build.ts" >&2; exit 1; }
domain="$(echo "$base" | cut -d/ -f3)"

echo "[1/3] $domain, on $HOST"
staged="$(ssh "$HOST" 'mktemp -d')"
trap 'ssh "$HOST" "rm -r $staged"' EXIT
scp -q "$here"/scripts/update-server/* "$HOST:$staged/"
ssh "$HOST" "sudo -n bash $staged/install.sh $domain \$(id -un)"
key="$(ssh "$HOST" "sed -n 's/^UPDATE_UPLOAD_KEY=//p' ~/.config/t3tui-updates/keys.env")"
[[ "$key" =~ ^[0-9a-f]{48}$ ]] || { echo "couldn't read the upload key back from $HOST" >&2; exit 1; }

echo "[2/3] the rules, from outside"
probe="$(mktemp)"
trap 'rm -f "$probe"; ssh "$HOST" "rm -r $staged; sudo -n rm -f /var/www/updates/t3tui/setup-check.txt"' EXIT
date -u +%FT%TZ > "$probe"
# nginx's old workers can answer for a moment after a reload.
put() { curl -sS -o /dev/null -w '%{http_code}' -T "$probe" "$@" "$base/setup-check.txt"; }
for _ in 1 2 3 4 5 6 7 8 9 10; do
	refused="$(put)"
	[ "$refused" = 401 ] && break
	sleep 1
done
[ "$refused" = 401 ] || { echo "an upload without the key got $refused, not 401" >&2; exit 1; }
wrote="$(put -H "X-Api-Key: $key")"
[[ "$wrote" =~ ^20[14]$ ]] || { echo "an upload with the key got $wrote, not 201 or 204" >&2; exit 1; }
curl -fsS "$base/setup-check.txt" | cmp - "$probe"
echo "  reading is open, and writing takes the key"

echo "[3/3] GitHub secret"
gh secret set UPDATE_UPLOAD_KEY --repo "$REPO" --body "$key"
echo "  UPDATE_UPLOAD_KEY is set on $REPO"
