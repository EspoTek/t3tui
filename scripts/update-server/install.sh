#!/bin/bash
# The half of the update server's setup that runs on the server, as root;
# scripts/setup-update-server.sh copies this folder there and runs it:
#
#   sudo bash install.sh <domain> <owner>
#
# <owner> is the account whose ~/.config keeps the upload key. It can be run
# again: the key is made once and used from then on.
set -euo pipefail

[ $# -eq 2 ] || { echo "usage: $0 <domain> <owner>" >&2; exit 2; }
DOMAIN="$1"
OWNER="$2"
KEYS="/home/$OWNER/.config/t3tui-updates/keys.env"
VHOST="/etc/nginx/sites-available/$DOMAIN"
CONF="/etc/nginx/$DOMAIN.d/t3tui.conf"
ROOT=/var/www/updates/t3tui
here="$(cd "$(dirname "$0")" && pwd)"

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
grep -qF "include /etc/nginx/$DOMAIN.d/*.conf;" "$VHOST" || { echo "$VHOST doesn't include /etc/nginx/$DOMAIN.d/*.conf; add that to its server block first" >&2; exit 1; }
grep -q 'Cache-Control "no-store" always' "$VHOST" || { echo "$VHOST doesn't send Cache-Control: no-store" >&2; exit 1; }

echo "[1/4] upload key"
if [ -s "$KEYS" ]; then
	echo "  $KEYS is there"
else
	install -d -m 700 -o "$OWNER" -g "$OWNER" "$(dirname "$KEYS")"
	( umask 077; printf 'UPDATE_UPLOAD_KEY=%s\n' "$(openssl rand -hex 24)" > "$KEYS" )
	chown "$OWNER:$OWNER" "$KEYS"
	echo "  made $KEYS"
fi
key="$(sed -n 's/^UPDATE_UPLOAD_KEY=//p' "$KEYS")"
[[ "$key" =~ ^[0-9a-f]{48}$ ]] || { echo "$KEYS holds no upload key" >&2; exit 1; }

echo "[2/4] folder"
install -d -o www-data -g www-data "$ROOT"

echo "[3/4] clearing out old builds"
install -D -m 755 -o root -g root "$here/prune.sh" /usr/local/lib/t3tui-updates/prune.sh
install -m 644 -o root -g root "$here/t3tui-update-prune.service" "$here/t3tui-update-prune.path" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --quiet t3tui-update-prune.path
# Restarted, so that running this again takes up a changed unit.
systemctl restart t3tui-update-prune.path

echo "[4/4] nginx"
rendered="$(mktemp)"
trap 'rm -f "$rendered"' EXIT
sed "s/@UPLOAD_KEY@/$key/" "$here/t3tui.conf.in" > "$rendered"
install -m 640 -o root -g root "$rendered" "$CONF"
# A file nginx refuses must not stay: the next restart would take every app
# on the server down with it.
if ! nginx -t; then
	rm -f "$CONF"
	echo "nginx refused $CONF, so it was removed again" >&2
	exit 1
fi
systemctl reload nginx
echo "done"
