import {RELEASE} from './build.ts';

// scripts/install.sh, having replaced the installed copy, asks every t3tui
// running from it to restart as the new build with SIGUSR2, which ends a
// process that has no handler for it. So main.tsx imports this before
// anything else, and the handler is in place before the rest of t3tui has
// loaded. A request that comes before the workspace can act on it waits here
// until it can. (scripts/launcher.sh has the signal ignored until then.)
let waiting = false;
let listener: (() => void) | null = null;

// Only a release build restarts itself; a dev build is never asked to.
if (RELEASE !== null) {
	process.on('SIGUSR2', () => {
		if (listener) listener();
		else waiting = true;
	});
}

// `fn` is called for each request to restart, straight away for one that is
// waiting.
// One listener at a time; the function returned removes it.
export const onRestartAsked = (fn: () => void) => {
	if (listener) throw new Error('something is already listening for requests to restart');
	listener = fn;
	if (waiting) {
		waiting = false;
		// Not from inside this call: the workspace asks while it is still
		// being put on screen, and a restart needs it there.
		setImmediate(() => {
			if (listener === fn) fn();
		});
	}
	return () => {
		if (listener === fn) listener = null;
	};
};
