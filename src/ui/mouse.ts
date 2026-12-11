import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {noteFocus, noteInput} from './activity.ts';

// The mouse: the wheel, clicks, drags and where the pointer is. t3tui draws on
// the terminal's alternate screen, where Terminal.app and Alacritty turn the
// wheel into ↑/↓ key presses unless the program asks for mouse reports, and
// those fake arrows would scroll through your old prompts in the input box. So
// t3tui turns mouse reporting on (SGR encoding, with every movement reported)
// and takes the reports out of stdin before Ink reads it. The wheel then
// arrives here as its own event with the cell it happened over, and so do the
// left button going down, moving while held and coming up, which the
// workspace reads as a click on a link or a drag that selects text. Every
// report also says which cell the pointer is over, which Shifty's eye follows
// on the new-thread screen (Tapir.tsx).
//
// While reporting is on, the terminal's own selection needs a modifier: hold
// Shift (Alacritty and the Dock app) or Fn (Terminal.app) while dragging.
//
// A right-click, or a Ctrl+click (the Mac's right-click), asks for the menu
// of what is under the pointer (see ContextMenu.tsx). So does a ⌘-click in
// the Dock app. A terminal's mouse report has no bit for ⌘, so a ⌘-click
// reaches t3tui looking like a plain click. In the Dock app, though, Alacritty
// reports every key to t3tui, ⌘ itself included (KITTY_KEYBOARD in keys.tsx),
// so this filter knows whether ⌘ is held when the button goes down. The ⌘
// reports are taken out here like the mouse's, since nothing else wants them.

export type Wheel = {
	// -1 is up (back towards older lines), 1 is down.
	delta: 1 | -1;
	// The cell under the pointer, counting from 0 at the top left.
	x: number;
	y: number;
};

// Lines moved per wheel report. The Dock app's Alacritty sends one report per
// notch of a mouse wheel (its scrolling multiplier is set to 1), so a notch
// moves three lines, as its native scrolling does.
export const WHEEL_LINES = 3;

// 1003 reports presses, releases and every movement, with a button held or
// not; 1006 is the SGR encoding, which has no limit on the column.
export const ENABLE_MOUSE = '\u001b[?1003h\u001b[?1006h';
export const DISABLE_MOUSE = '\u001b[?1003l\u001b[?1006l';

// What the left button did, on the cell it happened over (counted as Wheel's
// are): went down, moved to another cell while held, or came up, and whether
// Shift or ⌥ was held (Shift-click carries a selection on, ⌥-drag selects a
// rectangle). The t3tui app's Alacritty keeps Shift+mouse for its own
// selection and never reports it; Terminal.app reports it.
export type Button = {type: 'press' | 'drag' | 'release'; x: number; y: number; shift: boolean; alt: boolean};

// The cell the pointer is over, counted as Wheel's are.
export type Pointer = {x: number; y: number};

const events = new EventEmitter<{wheel: [Wheel]; button: [Button]; pointer: [Pointer]; menu: [Pointer]}>();

// A right-click, Ctrl+click or ⌘-click, on the cell it happened on. Only the
// press is reported: what the button does after that (moving, coming up)
// goes nowhere, so it neither selects nor clicks a link.
export const onMenu = (fn: (at: Pointer) => void) => {
	events.on('menu', fn);
	return () => {
		events.off('menu', fn);
	};
};

export const onPointer = (fn: (pointer: Pointer) => void) => {
	events.on('pointer', fn);
	return () => {
		events.off('pointer', fn);
	};
};

export const onWheel = (fn: (w: Wheel) => void) => {
	events.on('wheel', fn);
	return () => {
		events.off('wheel', fn);
	};
};

export const onButton = (fn: (button: Button) => void) => {
	events.on('button', fn);
	return () => {
		events.off('button', fn);
	};
};

// ESC [ < button ; column ; row, then M (press) or m (release).
const REPORT = /\u001b\[<(\d+);(\d+);(\d+)([Mm])/g;
// A modifier key going down, repeating or coming up, as the kitty keyboard
// protocol reports it when every key is reported: ESC [ code ; modifiers :
// event u, where the codes 57441 to 57454 are the modifier keys and the event
// is 1 (or nothing) for down, 2 for a repeat and 3 for up. 57444 and 57450 are
// the left and right ⌘ (the protocol's "super").
const MODIFIER_KEY = /\u001b\[(5744[1-9]|5745[0-4])(?:;\d*(?::(\d))?)?(?:;[\d:]*)?u/;
const SUPER_KEYS = new Set(['57444', '57450']);
// The start of a report cut off at the end of a read; the rest is in the
// next one. A mouse report, or a modifier key's (which starts 57).
const PARTIAL = /\u001b\[(?:<[\d;]*|57[\d;:]*)$/;
// Shift, Meta (⌥) and Ctrl add 4, 8 and 16 to the button number.
const SHIFT = 4;
const META = 8;
const CTRL = 16;
const MODIFIERS = SHIFT | META | CTRL;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;

const LEFT_BUTTON = 0;
const RIGHT_BUTTON = 2;
// Added to the button number of a report made by moving with the button held.
const MOVED = 32;

// Whether either ⌘ key is down, from the reports of the keys themselves.
// Only the Dock app sends those, so it is never true anywhere else. A key
// that comes up while the window is behind another one is reported to that
// one, so losing focus counts as letting go (⌘Tab away and back, say).
let superHeld = false;

// Every report says where the pointer is. Moving with no button held (button
// 3 plus MOVED) is reported for that alone; the wheel and the left button go
// on to their own events too. A right press, or a left press with Ctrl or ⌘
// held, is a menu instead, and what the left button does after it (moving
// and coming up) is dropped.
let menuHeld = false;
const report = (button: number, column: number, row: number, pressed: boolean) => {
	const at = {x: column - 1, y: row - 1};
	events.emit('pointer', at);
	const b = button & ~MODIFIERS;
	if (b === WHEEL_UP || b === WHEEL_DOWN) return void events.emit('wheel', {delta: b === WHEEL_UP ? -1 : 1, ...at});
	if (pressed && (b === RIGHT_BUTTON || (b === LEFT_BUTTON && (button & CTRL || superHeld)))) {
		menuHeld = b === LEFT_BUTTON;
		return void events.emit('menu', at);
	}
	if (b !== LEFT_BUTTON && b !== LEFT_BUTTON + MOVED) return;
	if (menuHeld) {
		if (!pressed) menuHeld = false;
		return;
	}
	const held = {...at, shift: !!(button & SHIFT), alt: !!(button & META)};
	if (b === LEFT_BUTTON) events.emit('button', {type: pressed ? 'press' : 'release', ...held});
	else events.emit('button', {type: 'drag', ...held});
};

// ESC [ I when the terminal's window gains focus, ESC [ O when it loses it;
// or a modifier key's report (MODIFIER_KEY).
const FOCUS_OR_MODIFIER = new RegExp(`\\u001b\\[([IO])|${MODIFIER_KEY.source}`, 'g');

// A stand-in for process.stdin that Ink reads instead: the same keys, minus
// the mouse and focus reports. Raw mode and ref/unref go straight to the real
// stdin. Anything else that arrives, mouse reports included, counts as using
// t3tui (activity.ts).
export const mouseStdin = (source: NodeJS.ReadStream): NodeJS.ReadStream => {
	const out = new PassThrough({encoding: 'utf8'});
	let held = '';
	source.setEncoding('utf8');
	source.on('data', (chunk: string) => {
		let text = held + chunk;
		held = '';
		const partial = PARTIAL.exec(text);
		if (partial) {
			held = partial[0];
			text = text.slice(0, partial.index);
		}
		// In the order they came: ⌘ going down and then the window losing focus
		// leaves ⌘ let go.
		text = text.replace(FOCUS_OR_MODIFIER, (_all, way: string | undefined, code: string | undefined, event: string | undefined) => {
			if (way === undefined) {
				if (SUPER_KEYS.has(code!)) superHeld = event !== '3';
				return '';
			}
			if (way === 'O') superHeld = false;
			noteFocus(way === 'I');
			return '';
		});
		if (text) noteInput(Date.now());
		text = text.replace(REPORT, (_all, button: string, column: string, row: string, state: string) => {
			report(Number(button), Number(column), Number(row), state === 'M');
			return '';
		});
		if (text) out.write(text);
	});
	return Object.assign(out, {
		isTTY: true,
		setRawMode: (on: boolean) => {
			source.setRawMode(on);
			return out;
		},
		ref: () => {
			source.ref();
			return out;
		},
		unref: () => {
			source.unref();
			return out;
		},
	}) as unknown as NodeJS.ReadStream;
};
