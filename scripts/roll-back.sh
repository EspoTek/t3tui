#!/bin/bash
# Takes a change back out of t3tui, on master and on your machines:
#
#   scripts/roll-back.sh <commit>[,<commit>...] [<ssh host>...]
#   scripts/roll-back.sh --try <commit>[,<commit>...]      only shows that it can be done
#
# An older build is never installed over a newer one (src/update/manifest.ts), so
# going back is a new release without those commits. The order matters: what the
# older build doesn't have goes off everywhere first. T3 goes on starting `t3tui
# agent-tools` for as long as the agents' tools are on, and the service that writes
# the threads' pages `t3tui pages run`, and a build from before one of them opens its
# whole screen instead. A machine that can't be reached stops it before anything has changed.
#
# <ssh host>s are the other machines t3tui is on; this one is always done. It
# needs git, gh signed in, and ssh to each. Every other commit stays: if a later one
# builds on one of these, git says where they clash and nothing is changed, and
# that one has to be named as well.
set -euo pipefail

say() { echo "roll-back: $*"; }
die() { echo "roll-back: $*" >&2; exit 1; }
SECONDS=0

try=''
if [ "${1:-}" = --try ]; then try=1; shift; fi
[ $# -ge 1 ] || die "which commit? (scripts/roll-back.sh <commit> [<ssh host>...])"
IFS=, read -r -a wanted <<<"$1"; shift
hosts=("$@")
repo="$(cd "$(dirname "$0")/.." && pwd)"

# A folder of its own, so that nothing you have open is touched.
work="$(mktemp -d)"
cleanup() { cd "$repo"; git worktree remove --force "$work/t3tui" 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT

git -C "$repo" fetch -q origin master
for c in "${wanted[@]}"; do
	git -C "$repo" rev-parse --verify -q "$c^{commit}" >/dev/null || die "there is no commit $c here"
	git -C "$repo" merge-base --is-ancestor "$c" origin/master || die "$c is not on master, so there is nothing to take back"
done
# The newest first, as each may build on the ones before it.
commits=()
while read -r c; do commits+=("$c"); done < <(git -C "$repo" rev-list --topo-order origin/master | grep -F -x -f <(for c in "${wanted[@]}"; do git -C "$repo" rev-parse "$c^{commit}"; done))
for c in "${commits[@]}"; do say "taking back ${c:0:7}: $(git -C "$repo" log -1 --format=%s "$c" | cut -c1-100)"; done
git -C "$repo" worktree add -q --detach "$work/t3tui" origin/master
cd "$work/t3tui"
git revert --no-edit "${commits[@]}" >/dev/null || die "later commits build on this (see above): name those as well"
new="$(git rev-parse HEAD)"

if [ -n "$try" ]; then
	say "it comes out cleanly; checking what is left"
	npm ci --silent --no-audit --no-fund
	npx tsc
	npm test 2>&1 | tail -1
	say "nothing was changed or published (${SECONDS} s)"
	exit
fi

on() { # on <host or ''> <command>
	if [ -z "$1" ]; then bash -c "$2"; else ssh -o BatchMode=yes -o ConnectTimeout=10 "$1" "$2"; fi
}
machines=('' ${hosts[@]+"${hosts[@]}"})
for h in "${machines[@]}"; do on "$h" true || die "$h can't be reached: nothing has been changed. Leave it out, or wake it"; done
gone=()
[ -e src/app/agent-tools.ts ] || gone+=(agent-tools)
[ -e src/app/pages.ts ] || gone+=(pages)
for h in "${machines[@]}"; do
	for what in ${gone[@]+"${gone[@]}"}; do say "${h:-this machine}: $(on "$h" "~/.local/bin/t3tui $what off" | cut -d: -f1-2)"; done
done

git push -q origin HEAD:master
say "pushed ${new:0:7}; waiting for it to be tested and published, which takes about 7 minutes"
run=''
while [ -z "$run" ]; do
	sleep 5
	run="$(gh run list --workflow build.yml --commit "$new" --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
done
while :; do
	read -r status result <<<"$(gh run view "$run" --json status,conclusion --jq '.status + " " + .conclusion')"
	[ "$status" = completed ] && break
	say "  $status, $((SECONDS / 60)) min so far"
	sleep 30
done
[ "$result" = success ] || die "the build ended as $result: see gh run view $run --log-failed. ${gone[*]:+What it lacks is off (${gone[*]}). }The build you have stays until this one is published"

for h in "${machines[@]}"; do
	on "$h" 'curl -fsSL https://raw.githubusercontent.com/EspoTek/t3tui/master/scripts/install.sh | bash' >/dev/null 2>&1 || die "${h:-this machine}: the install failed; run it there to see why"
	have="$(on "$h" '~/.local/bin/t3tui --version')"
	[ "$have" = "$new" ] || die "${h:-this machine} has ${have:0:7} and not ${new:0:7}"
	say "${h:-this machine}: back, on ${have:0:7}"
done
say "done in $((SECONDS / 60)) min"
