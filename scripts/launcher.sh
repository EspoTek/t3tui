#!/bin/sh
# t3tui's launcher in a release (bin/t3tui inside the installed copy): runs
# the bundle with the Node that came with it.
#
# t3tui exits with 75 to be started again, which it does after /update has
# installed a newer build. This file's own folder is looked up afresh each
# time round, so the restart runs whatever is installed by then. T3TUI_RESUME
# names the file a restart leaves its state in (the open thread and unsent
# text) for the next start to pick up; the t3tui app passes one on when it
# reopens itself, and otherwise each launcher has its own, cleared of
# anything an earlier process with the same id left behind.
#
# The installer asks running copies to restart with SIGUSR2, which ends a
# process that has no handler for it. It is ignored here, so that t3tui
# starts with it ignored until it has put its own handler in place
# (src/app/restart-signal.ts).
#
# With nothing after it, `agent-tools` is a program of its own, which T3 runs
# beside an agent (src/app/agent-tools.ts). It restarts for no update: it loads
# the new tools from here while it runs (src/desk/server.ts).
if [ "$*" = agent-tools ]; then
	here="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)" || exit 1
	exec "$here/node" "$here/agent-tools.mjs"
fi
# So is `pages run`, which writes the pages of this machine's threads
# (src/app/pages.ts). It ends when an update has replaced it, and the service
# that runs it (src/pages/service.ts) starts the new one.
if [ "$*" = 'pages run' ]; then
	here="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)" || exit 1
	exec "$here/node" "$here/pages.mjs"
fi
trap '' USR2
if [ -z "${T3TUI_RESUME:-}" ]; then
	T3TUI_RESUME="$HOME/.config/t3tui/resume/$$.json"
	rm -f "$T3TUI_RESUME"
fi
export T3TUI_RESUME
while :; do
	here="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)" || exit 1
	"$here/node" "$here/t3tui.mjs" "$@"
	code=$?
	[ "$code" -eq 75 ] || exit "$code"
done
