import {EventEmitter} from 'node:events';

// Whether you are using t3tui right now. T3's server checks its agents (sign-in,
// models, usage limits) only while a client tells it someone is looking, so
// t3tui tells every server it is connected to, as T3's own app does (see
// reportActivity in src/t3/backend.ts). The terminal says when its window
// gains or loses focus (focus reporting, turned on with ENABLE_FOCUS), and
// any key, paste or mouse report counts as using it. mouseStdin (mouse.ts)
// takes both out of stdin and passes them on here.

export const ENABLE_FOCUS = '\u001b[?1004h';
export const DISABLE_FOCUS = '\u001b[?1004l';

// How long after the last key or mouse report t3tui still counts as in use,
// the same 45 seconds T3's own app counts.
export const RECENT_MS = 45_000;

// A terminal reports focus only when it changes, so until the first report
// t3tui counts as focused: it has just been opened, in front of you.
let focused = true;
let lastInput = Date.now();

const events = new EventEmitter<{change: []}>();

export const activity = (now: number) => ({focused, recentlyInteracted: now - lastInput <= RECENT_MS});

export const noteFocus = (inFront: boolean) => {
	if (inFront === focused) return;
	focused = inFront;
	events.emit('change');
};

// Coming back after a quiet spell is told straight away rather than with the
// next regular report.
export const noteInput = (now: number) => {
	const quiet = now - lastInput > RECENT_MS;
	lastInput = now;
	if (quiet) events.emit('change');
};

export const onActivityChange = (fn: () => void) => {
	events.on('change', fn);
	return () => {
		events.off('change', fn);
	};
};
