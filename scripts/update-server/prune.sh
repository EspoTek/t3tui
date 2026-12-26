#!/bin/bash
# Deletes the builds of t3tui nobody needs any more from the folder given.
# t3tui-update-prune.path runs it each time CI puts up a new latest.txt.
#
# It keeps every file latest.txt names, and the newest twelve: a build is six
# files, so that is the build before it too, for a download that read the
# manifest just before it was replaced.
set -euo pipefail
cd "${1:?usage: prune.sh <folder>}"

mapfile -t named < <(awk '$2 ~ /^t3tui-/ {print $2}' latest.txt)
[ "${#named[@]}" -eq 6 ] || { echo "latest.txt names ${#named[@]} files of t3tui, not 6; nothing deleted" >&2; exit 1; }
for name in "${named[@]}"; do
	[ -f "$name" ] || { echo "latest.txt names $name, which isn't here; nothing deleted" >&2; exit 1; }
done

find . -maxdepth 1 -type f -name 't3tui-*' -printf '%T@ %f\n' | sort -rn | tail -n +13 | cut -d' ' -f2 | while IFS= read -r name; do
	if printf '%s\n' "${named[@]}" | grep -qxF -- "$name"; then continue; fi
	echo "deleting $name"
	rm -- "$name"
done
