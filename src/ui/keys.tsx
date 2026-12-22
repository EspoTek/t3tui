import {createContext, useContext, useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {Key, KittyKeyboardOptions} from 'ink';
import {DOCK} from '../app/launch.ts';

// In the app's own window, t3tui turns on two parts of the kitty keyboard
// protocol: "disambiguate", which has Alacritty send the ⌘ keys it lets
// through (dock/alacritty.toml) as super + key, and "report event types",
// which marks a held key's repeats and reports keys coming up, so that a ⌘
// shortcut acts once per press however long it is held (see dispatch below).
// Terminal.app has no such protocol.
export const KITTY_KEYBOARD: KittyKeyboardOptions | undefined = DOCK ? {mode: 'enabled', flags: ['disambiguateEscapeCodes', 'reportEventTypes']} : undefined;

// One Ink useInput lives in the harness. It hands every key that isn't a
// harness command to a single handler: the one with the highest priority,
// and among equals the most recently registered. Priorities matter because
// React runs a child's effects before its parent's, so a popup that is open
// from the first render would otherwise register underneath its workspace.
//   0 workspace / scene   5 inline prompt or focused terminal   10 popup

export type Handler = (input: string, key: Key) => void;
// The priority popups register at.
export const POPUP = 10;
// What a handler does with pasted text. Without one, the text arrives as if
// typed on one line.
export type PasteHandler = (text: string) => void;

type Entry = {h: Handler; priority: number; seq: number; ctrlC: boolean; paste: PasteHandler | null};
type Bus = {
	register: (h: Handler, priority: number, ctrlC: boolean, paste: PasteHandler | null) => () => void;
	// What Ctrl+C does when the handler on top doesn't take it for itself.
	onInterrupt: (fn: () => void) => () => void;
	// Offered t3tui's own shortcuts before a popup sees them; returns whether it used the key.
	onChord: (fn: Handled) => () => void;
	// When Esc last went to a handler above the workspace (a popup, a prompt
	// or the terminal pane) rather than to the workspace itself.
	escapeTakenAt: () => number;
};
type Handled = (input: string, key: Key) => boolean;

export const KeyBusContext = createContext<Bus | null>(null);

const NO_KEY: Key = {
	upArrow: false,
	downArrow: false,
	leftArrow: false,
	rightArrow: false,
	pageDown: false,
	pageUp: false,
	home: false,
	end: false,
	return: false,
	escape: false,
	ctrl: false,
	shift: false,
	tab: false,
	backspace: false,
	delete: false,
	meta: false,
	super: false,
	hyper: false,
	capsLock: false,
	numLock: false,
};

export const createBus = () => {
	const entries: Entry[] = [];
	let seq = 0;
	let interrupt: (() => void) | null = null;
	let chord: Handled | null = null;
	let escapeTaken = 0;
	const bus: Bus = {
		register: (h, priority, ctrlC, paste) => {
			const entry = {h, priority, seq: seq++, ctrlC, paste};
			entries.push(entry);
			return () => {
				const i = entries.indexOf(entry);
				if (i !== -1) entries.splice(i, 1);
			};
		},
		onInterrupt: fn => {
			interrupt = fn;
			return () => {
				if (interrupt === fn) interrupt = null;
			};
		},
		onChord: fn => {
			chord = fn;
			return () => {
				if (chord === fn) chord = null;
			};
		},
		escapeTakenAt: () => escapeTaken,
	};
	const top = () => {
		let best: Entry | undefined;
		for (const e of entries) if (!best || e.priority > best.priority || (e.priority === best.priority && e.seq > best.seq)) best = e;
		return best;
	};
	// Ctrl+C goes to the workspace (which asks for a second press before
	// quitting) wherever you are, except in a handler that takes it for itself:
	// the terminal pane, which passes it to the shell. `quit` is for when there
	// is no workspace to ask (the window is too small to draw one).
	const dispatch = (input: string, key: Key, quit: () => void) => {
		// In the t3tui app's window the terminal also reports each key coming
		// up, and marks a held key's repeats (KITTY_KEYBOARD above). Nothing
		// here acts on a key coming up. A shortcut acts once for each press
		// however long it is held, so holding ⌘S is one ⌘S and only pressing
		// it again counts as a second; a held arrow, letter or Backspace
		// repeats as it does anywhere.
		if (key.eventType === 'release') return;
		if (key.eventType === 'repeat' && isChord(key)) return;
		const t = top();
		if (isCtrl(input, key, 'c') && !t?.ctrlC) return (interrupt ?? quit)();
		// A shortcut means the same thing with a popup open as without one: the
		// workspace is offered it first, and the popup gets what it leaves. (The
		// prompts and the terminal pass shortcuts on themselves.)
		if (t && t.priority >= POPUP && isChord(key) && chord?.(input, key)) return;
		if (key.escape && t && t.priority > 0) escapeTaken = Date.now();
		t?.h(input, key);
	};
	// Pasted text arrives whole, however many lines it has.
	const paste = (text: string) => {
		const t = top();
		if (!t) return;
		if (t.paste) return t.paste(text);
		t.h(text.replace(/\s*[\r\n]+\s*/g, ' '), NO_KEY);
	};
	return {bus, dispatch, paste};
};

const useBus = () => {
	const bus = useContext(KeyBusContext);
	if (!bus) throw new Error('useKeys used outside the key bus provider');
	return bus;
};

export const useKeys = (handler: Handler, priority = 0, active = true, ctrlC = false, onPaste?: PasteHandler) => {
	const bus = useBus();
	const ref = useRef(handler);
	ref.current = handler;
	const pasteRef = useRef(onPaste);
	pasteRef.current = onPaste;
	const pastes = onPaste !== undefined;
	// A layout effect, so a handler is on the bus (and the one it replaces
	// gone) before Ink draws what it belongs to: a plain effect can run after
	// the frame is drawn, and on a busy machine a key pressed in between went
	// to a dialog that had just closed and was lost.
	useLayoutEffect(() => {
		if (!active) return;
		return bus.register((i, k) => ref.current(i, k), priority, ctrlC, pastes ? text => pasteRef.current?.(text) : null);
	}, [bus, active, priority, ctrlC, pastes]);
};

export const useChords = (handler: Handled) => {
	const bus = useBus();
	const ref = useRef(handler);
	ref.current = handler;
	useEffect(() => bus.onChord((i, k) => ref.current(i, k)), [bus]);
};

export const useInterrupt = (handler: () => void) => {
	const bus = useBus();
	const ref = useRef(handler);
	ref.current = handler;
	useEffect(() => bus.onInterrupt(() => ref.current()), [bus]);
};

// When Esc last closed or answered something above the workspace (see Bus).
export const useEscapeTakenAt = () => useBus().escapeTakenAt;

// A ticking counter for spinners and fake progress. Only runs while mounted.
export const useTick = (ms: number, running = true) => {
	const [n, setN] = useState(0);
	useEffect(() => {
		if (!running) return;
		const id = setInterval(() => setN(x => x + 1), ms);
		return () => clearInterval(id);
	}, [ms, running]);
	return n;
};

// The same once a second, for elapsed times. It keeps to the clock's own
// seconds, so a time counted from any moment goes up by one at each tick, and
// the views that count are drawn together.
export const useEverySecond = (running = true) => {
	const [, setN] = useState(0);
	useEffect(() => {
		if (!running) return;
		let timer: NodeJS.Timeout;
		const next = () => {
			timer = setTimeout(() => {
				setN(x => x + 1);
				next();
			}, 1005 - (Date.now() % 1000));
		};
		next();
		return () => clearTimeout(timer);
	}, [running]);
};

export const isCtrl = (input: string, key: Key, letter: string) => key.ctrl && input.toLowerCase() === letter;

// A key that types text rather than moving, editing or being a shortcut.
// (Ink gives Backspace, Delete, PgUp and the like an empty input.)
export const isText = (input: string, key: Key) =>
	input !== '' && !key.ctrl && !key.meta && !key.super && !key.escape && !key.return && !key.tab && !key.upArrow && !key.downArrow && !key.leftArrow && !key.rightArrow;

// t3tui's own shortcuts are ⌘ keys in the t3tui app, whose window sends ⌘ as
// the "super" modifier and leaves ⌥ for editing (⌥← back a word, as in any
// Mac text field). In Terminal.app and over SSH there is no ⌘ to be had, so
// they are ⌥ (Meta) keys there.
export const isChord = (key: Key) => key.super || (!DOCK && key.meta);
// Two presses within this long count as a double press (Esc Esc, Ctrl+C twice).
export const DOUBLE_PRESS_MS = 800;
