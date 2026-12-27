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
	if (quiet) away = {from: lastInput, to: now};
	lastInput = now;
	if (quiet) events.emit('change');
};

// The last quiet spell: from your last key before it to the one that ended it.
let away = {from: 0, to: 0};
// Up to when you have seen what is on screen, for something there since `since`,
// or null when it has only flashed by. What was there when it came up counts
// once it has been up a moment, whether or not you touched anything. What came
// in a quiet spell doesn't: until you have been back a moment, or at all, if
// it goes off screen by itself meanwhile.
const A_LOOK_MS = 2000;
export const seenOnScreen = (since: number, now: number): number | null => {
	if (now - since < A_LOOK_MS) return null;
	const there = now - lastInput > RECENT_MS ? lastInput : now - away.to < A_LOOK_MS ? away.from : now;
	return Math.max(since, there);
};

export const onActivityChange = (fn: () => void) => {
	events.on('change', fn);
	return () => {
		events.off('change', fn);
	};
};
