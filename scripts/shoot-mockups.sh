#!/bin/bash
# Screenshot every mockup screen, pressing the keys each one is about.
#   scripts/shoot-mockups.sh <out-dir> [screen numbers...]
#   PROFILE=basic scripts/shoot-mockups.sh …   (Terminal.app profile colours; default homebrew)
# Writes <out-dir>/sNN/<step>.{txt,html,png}. Runs four screens at a time.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:?usage: shoot-mockups.sh <out-dir> [screens...]}"
shift
mkdir -p "$OUT"

# screen|cols|rows|steps
PLANS='
01|140|40|wait:2500 snap:a-start type:hello_there_this_is_a_draft wait:300 key:ctrl+u wait:300 snap:b-cleared key:ctrl+z wait:300 snap:c-restored key:enter wait:700 snap:d-sent wait:3000 snap:e-replied key:shift+down wait:500 snap:f-next key:ctrl+s wait:500 snap:g-shelved
01|100|28|wait:2500 snap:z-small
02|140|40|wait:2500 snap:a-nav key:j wait:300 key:j wait:400 snap:b-moved key:enter wait:400 snap:c-insert key:esc wait:400 snap:d-nav-again
03|140|40|wait:2500 snap:a-switcher type:inv wait:500 snap:b-filtered key:enter wait:500 snap:c-opened
04|140|40|wait:2500 snap:a-dashboard key:right wait:200 key:down wait:400 snap:b-moved key:enter wait:800 snap:c-opened key:ctrl+k wait:600 snap:d-back
05|140|40|wait:2500 snap:a-status key:ctrl+x key:v wait:800 snap:b-project key:ctrl+x key:v wait:800 snap:c-machine
06|140|40|wait:2500 snap:a-picker type:kil wait:400 snap:b-filtered key:enter wait:400 snap:c-options key:right wait:200 key:tab wait:200 key:right wait:300 snap:d-changed key:enter wait:600 snap:e-created
07|140|40|wait:2500 snap:a-approval key:ctrl+s wait:500 snap:a2-shelved-while-asking key:enter wait:600 snap:b-approved wait:3000 snap:c-done key:ctrl+x key:v wait:900 snap:d-question key:down wait:300 snap:e-moved key:enter wait:600 snap:f-answered
08|140|40|wait:2500 snap:a-bottom type:git_status key:enter wait:400 snap:b-command key:ctrl+t wait:400 snap:c-blurred key:ctrl+x key:v wait:900 snap:d-right
08|100|28|wait:2500 snap:z-small key:ctrl+x key:v wait:900 snap:z-small-right
09|140|40|wait:2500 snap:a-menu type:sh wait:400 snap:b-filtered key:enter wait:500 snap:c-shelved
10|140|40|wait:2500 snap:a-rewind key:up wait:300 snap:b-up key:enter wait:600 snap:c-rewound
11|140|40|wait:2500 snap:a-search key:down wait:300 snap:b-down key:enter wait:600 snap:c-opened
12|140|40|wait:2500 snap:a-new-project type:x wait:200 key:tab wait:300 snap:b-repo-field key:ctrl+x key:v wait:600 snap:c-import-scanning wait:4200 snap:d-import-done
13|140|40|wait:2500 snap:a-inline key:ctrl+x key:v wait:900 snap:b-line key:ctrl+x key:v wait:900 snap:c-compact key:ctrl+x key:v wait:900 snap:d-script key:ctrl+x key:v wait:1200 snap:e-live
14|140|40|wait:1500 snap:a-before wait:3000 snap:b-notified wait:3500 snap:c-pr-green
00|80|24|wait:2000 snap:a-too-small
00|140|40|wait:2000 snap:b-index
'

run() {
	local screen=$1 cols=$2 rows=$3 steps=$4
	local arg=$((10#$screen))
	[ "$arg" -eq 0 ] && arg=""
	npx tsx scripts/shoot.ts --cols "$cols" --rows "$rows" --profile "${PROFILE:-homebrew}" --out "$OUT/s$screen-${cols}x${rows}" --steps "$steps" -- npx tsx src/mockups/index.tsx $arg >/dev/null
	echo "shot screen $screen at ${cols}x${rows}"
}
export -f run
export OUT PROFILE

echo "$PLANS" | grep -v '^$' | while IFS='|' read -r screen cols rows steps; do
	if [ $# -gt 0 ] && ! printf '%s\n' "$@" | grep -qx "$((10#$screen))"; then continue; fi
	printf '%s\0%s\0%s\0%s\0' "$screen" "$cols" "$rows" "$steps"
done | xargs -0 -n 4 -P 4 bash -c 'run "$@"' _
echo "all shots in $OUT"
