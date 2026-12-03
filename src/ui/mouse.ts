import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';

// The mouse wheel. t3tui draws on the terminal's alternate screen, where
// Terminal.app and Alacritty turn the wheel into ↑/↓ key presses unless the
// program asks for mouse reports, and those fake arrows would scroll through
// your old prompts in the input box. So t3tui turns mouse reporting on (SGR
// encoding) and takes the reports out of stdin before Ink reads it; the wheel
// then arrives here as its own event, with the cell it happened over.
//
// While reporting is on, the terminal no longer selects text on a plain drag:
// hold Shift (Alacritty and the Dock app) or Fn (Terminal.app) while dragging.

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

export const ENABLE_MOUSE ='\u001b[?1000h\u001b[?1006h';
export const DISABLE_MOUSE = '\u001b[?1000l\u001b[?1006l';

const wheel = new EventEmitter<{wheel: [Wheel]}>();

export const onWheel = (fn: (w: Wheel) => void) => {
	wheel.on('wheel', fn);
	return () => {
		wheel.off('wheel', fn);
	};
};

// ESC [ < button ; column ; row, then M (press) or m (release).
const REPORT = /\u001b\[<(\d+);(\d+);(\d+)([Mm])/g;
// The start of a report cut off at the end of a read; the rest is in the next one.
const PARTIAL = /\u001b\[<[\d;]*$/;
// Shift, Meta and Ctrl add 4, 8 and 16 to the button number.
const MODIFIERS = 4 | 8 | 16;
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;

const report = (button: number, column: number, row: number) => {
	const b = button & ~MODIFIERS;
	if (b !== WHEEL_UP && b !== WHEEL_DOWN) return; // clicks: nothing uses them yet
	wheel.emit('wheel', {delta: b === WHEEL_UP ? -1 : 1, x: column - 1, y: row - 1});
};

// A stand-in for process.stdin that Ink reads instead: the same keys, minus
// the mouse reports. Raw mode and ref/unref go straight to the real stdin.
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
		text = text.replace(REPORT, (_all, button: string, column: string, row: string) => {
			report(Number(button), Number(column), Number(row));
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
