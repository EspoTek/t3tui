import {useEffect, useReducer, useRef} from 'react';
import {Box, Text, type DOMElement, type Key} from 'ink';
import xterm from '@xterm/headless';
import {c} from './theme.ts';
import {copy} from './copy.ts';
import {useBackend} from './backend.tsx';
import type {Backend, TerminalKind, TerminalSession} from './model.ts';
import {useKeys} from './keys.tsx';
import {selectionOver, xterm256} from './theme.ts';
import {MOD, trunc} from './ui.tsx';
import {WHEEL_LINES} from './mouse.ts';
import {columnsOf, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';

// A T3 terminal session for a thread, drawn through a headless terminal
// emulator so full-screen programs and colours work. Sessions and their
// emulators live here, outside React, so hiding the pane and showing it again
// finds the same screen while the shell keeps running on the server.
// A thread has its shell, and a command (/feedback, an editor opened from the
// menu) gets a terminal of its own so it never
// types into something already running in that shell. Both are on the
// thread's machine; its client terminal (⌘⇧T) is a shell on this one.

type Entry = {emulator: xterm.Terminal; session: TerminalSession | null; error: string | null; listeners: Set<() => void>};
const entries = new Map<string, Entry>();
const keyOf = (threadId: string, kind: TerminalKind) => `${kind}:${threadId}`;
// A command to type into a terminal as soon as its session opens.
const typeahead = new Map<string, string>();

const ensure = (backend: Backend, threadId: string, kind: TerminalKind, cols: number, rows: number): Entry => {
	const key = keyOf(threadId, kind);
	const existing = entries.get(key);
	if (existing) return existing;
	const entry: Entry = {emulator: new xterm.Terminal({cols, rows, scrollback: 2000, allowProposedApi: true}), session: null, error: null, listeners: new Set()};
	entries.set(key, entry);
	const notify = () => entry.listeners.forEach(fn => fn());
	backend.openTerminal(threadId, kind, cols, rows).then(
		session => {
			entry.session = session;
			session.onData(data => entry.emulator.write(data, notify));
			const queued = typeahead.get(key);
			if (queued) {
				typeahead.delete(key);
				session.write(queued);
			}
			notify();
		},
		(error: Error) => {
			entry.error = error.message;
			notify();
		},
	);
	return entry;
};

// Sets up a fresh command terminal for the thread that runs `command` when
// the pane opens it, replacing any earlier one.
export const startCommandTerminal = (threadId: string, command: string) => {
	const key = keyOf(threadId, 'command');
	const old = entries.get(key);
	if (old) {
		old.session?.close();
		old.emulator.dispose();
		entries.delete(key);
	}
	typeahead.set(key, `${command}\r`);
};

// Types into the thread's shell without pressing Enter, once it has opened.
export const typeInShell = (threadId: string, text: string) => {
	const key = keyOf(threadId, 'shell');
	const session = entries.get(key)?.session;
	if (session) session.write(text);
	else typeahead.set(key, text);
};

// The wheel over the pane does what it would in a real terminal: a program
// that asked for mouse reports (less, vim, htop) gets the wheel as reports; a
// full-screen program that didn't gets ↑/↓, as Terminal.app and Alacritty do
// on their alternate screen; otherwise the pane's scrollback moves.
// `x` and `y` are the cell under the pointer within the pane's shell rows.
export const wheelTerminal = (threadId: string, kind: TerminalKind, delta: 1 | -1, x: number, y: number) => {
	const entry = entries.get(keyOf(threadId, kind));
	if (!entry) throw new Error(`wheelTerminal: no ${kind} terminal for thread ${threadId}`);
	const {emulator, session} = entry;
	if (emulator.modes.mouseTrackingMode !== 'none') {
		session?.write(`\u001b[<${delta < 0 ? 64 : 65};${x + 1};${y + 1}M`);
		return;
	}
	if (emulator.buffer.active.type === 'alternate') {
		const arrow = delta < 0 ? 'A' : 'B';
		session?.write((emulator.modes.applicationCursorKeysMode ? `\u001bO${arrow}` : `\u001b[${arrow}`).repeat(WHEEL_LINES));
		return;
	}
	emulator.scrollLines(delta * WHEEL_LINES);
	entry.listeners.forEach(fn => fn());
};

// Named ANSI colours for 0-15 so the shell follows the terminal profile too.
const ansi = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'gray', 'redBright', 'greenBright', 'yellowBright', 'blueBright', 'magentaBright', 'cyanBright', 'whiteBright'];
const colourOf = (palette: boolean, rgb: boolean, value: number): string | undefined => {
	if (rgb) return '#' + value.toString(16).padStart(6, '0');
	if (palette) return value < 16 ? ansi[value] : xterm256(value);
	return undefined;
};

type Run = {text: string; fg?: string; bg?: string; bold: boolean; dim: boolean; italic: boolean; underline: boolean; inverse: boolean};

// `selected` is the columns of the row that are selected, if any; they are
// drawn in the selection colour (see selectionOver), but for a cell drawn in
// reverse (the cursor), which stays as it is.
const rowRuns = (emulator: xterm.Terminal, y: number, cursorX: number | null, selected: [number, number] | null): Run[] => {
	const buf = emulator.buffer.active;
	const line = buf.getLine(buf.viewportY + y);
	const runs: Run[] = [];
	if (!line) return runs;
	const cell = buf.getNullCell();
	for (let x = 0; x < emulator.cols; x++) {
		line.getCell(x, cell);
		if (cell.getWidth() === 0) continue;
		const inverse = !!cell.isInverse() !== (x === cursorX);
		const bg = colourOf(cell.isBgPalette(), cell.isBgRGB(), cell.getBgColor());
		const run: Run = {
			text: cell.getChars() || ' ',
			fg: colourOf(cell.isFgPalette(), cell.isFgRGB(), cell.getFgColor()),
			bg: selected && x >= selected[0] && x < selected[1] && !inverse ? selectionOver(bg) : bg,
			bold: !!cell.isBold(),
			dim: !!cell.isDim(),
			italic: !!cell.isItalic(),
			underline: !!cell.isUnderline(),
			inverse,
		};
		const last = runs.at(-1);
		if (last && last.fg === run.fg && last.bg === run.bg && last.bold === run.bold && last.dim === run.dim && last.italic === run.italic && last.underline === run.underline && last.inverse === run.inverse) {
			last.text += run.text;
		} else runs.push(run);
	}
	return runs;
};

// Ink's key events back into the bytes a shell expects.
const bytesFor = (input: string, key: Key, appCursor: boolean): string => {
	const arrow = (ch: string) => (appCursor ? `\u001bO${ch}` : `\u001b[${ch}`);
	if (key.upArrow) return arrow('A');
	if (key.downArrow) return arrow('B');
	// ⌥→ and ⌥← move by a word in a shell, which reads them as ESC f and ESC b.
	if (key.rightArrow) return key.meta ? '\u001bf' : arrow('C');
	if (key.leftArrow) return key.meta ? '\u001bb' : arrow('D');
	if (key.return) return '\r';
	if (key.backspace) return key.meta ? '\u001b\u007f' : '\u007f';
	if (key.delete) return '\u001b[3~';
	if (key.tab) return key.shift ? '\u001b[Z' : '\t';
	if (key.escape) return '\u001b';
	if (key.pageUp) return '\u001b[5~';
	if (key.pageDown) return '\u001b[6~';
	if (key.home) return '\u001b[H';
	if (key.end) return '\u001b[F';
	if (key.ctrl && input.length === 1) return String.fromCharCode(input.toLowerCase().charCodeAt(0) & 0x1f);
	// A ⌘ key the workspace had no use for is not something a shell can take.
	if (key.super) return '';
	if (key.meta) return '\u001b' + input;
	return input;
};

export const TerminalPane = ({
	threadId,
	kind,
	machine,
	width,
	height,
	focused,
	onGlobal,
	pane,
	selected,
	onChanged,
}: {
	threadId: string;
	kind: TerminalKind;
	// The machine the shell runs on; the folder comes from T3 once it is open.
	machine: string;
	width: number;
	height: number;
	focused: boolean;
	// t3tui's own shortcuts go to the workspace first (⌘T or ⌘⇧T hides this pane);
	// anything it doesn't use is passed to the shell.
	onGlobal: (input: string, key: Key) => boolean;
	// For selecting text with the mouse (see selection.ts): the pane fills in
	// `pane`, and draws `selected`, which counts rows from the first line of
	// the scrollback. `onChanged` runs when what is on screen changes (output,
	// or the scrollback moving), after which the text a selection was on may
	// have changed.
	pane: {current: PaneHandle | null};
	selected: Range | null;
	onChanged: () => void;
}) => {
	const backend = useBackend();
	const cols = Math.max(10, width);
	const rows = Math.max(2, height - 1);
	// Looked up on every render, so a fresh command terminal replaces the old one.
	const entry = ensure(backend, threadId, kind, cols, rows);
	const [, redraw] = useReducer((x: number) => x + 1, 0);

	const changed = useRef(onChanged);
	changed.current = onChanged;
	useEffect(() => {
		const update = () => {
			changed.current();
			redraw();
		};
		entry.listeners.add(update);
		return () => {
			entry.listeners.delete(update);
		};
	}, [entry]);

	const shell = useRef<DOMElement>(null);
	// Rows are counted from the first line of the scrollback, so a selection
	// stays on its text when the pane scrolls.
	usePane(pane, {
		rect: () => screenRect(shell.current!),
		top: () => entry.emulator.buffer.active.viewportY,
		line: y => {
			const buf = entry.emulator.buffer.active;
			const line = y < 0 ? undefined : buf.getLine(y);
			// A line the shell wrapped carries on in the next one with nothing between.
			return line && {parts: [{text: line.translateToString(false)}], join: buf.getLine(y + 1)?.isWrapped ? '' : null};
		},
		// Only a screen with scrollback scrolls; a full-screen program's has none.
		scroll: rows => {
			if (entry.emulator.buffer.active.type === 'alternate') return;
			entry.emulator.scrollLines(rows);
			redraw();
		},
		link: null,
		code: null,
	});

	useEffect(() => {
		if (entry.emulator.cols === cols && entry.emulator.rows === rows) return;
		entry.emulator.resize(cols, rows);
		entry.session?.resize(cols, rows);
	}, [entry, cols, rows]);

	const send = (data: string) => {
		if (!data || !entry.session) return;
		// Typing brings a pane scrolled back through its history down to the prompt.
		if (entry.emulator.buffer.active.viewportY !== entry.emulator.buffer.active.baseY) {
			entry.emulator.scrollToBottom();
			redraw();
		}
		entry.session.write(data);
	};
	useKeys(
		(input, key) => {
			if ((key.meta || key.super) && onGlobal(input, key)) return;
			send(bytesFor(input, key, entry.emulator.modes.applicationCursorKeysMode));
		},
		5,
		focused,
		true,
		// A paste goes in marked as one when the program in the shell asked for that.
		text => send(entry.emulator.modes.bracketedPasteMode ? `\u001b[200~${text}\u001b[201~` : text),
	);

	const title = copy.terminal.title(entry.session ? `${machine}  ${entry.session.cwd}` : machine);
	const hint = `${MOD}+${kind === 'client' ? 'shift+' : ''}t ${focused ? copy.terminal.hide : copy.terminal.focus}`;
	const buf = entry.emulator.buffer.active;
	const cursorRow = focused && buf.viewportY === buf.baseY ? buf.cursorY : -1;
	return (
		<Box width={width} height={height} flexDirection="column" flexShrink={0} overflow="hidden">
			<Text wrap="truncate-end">
				<Text color={focused ? c.accent : c.faint}>{'── '}</Text>
				<Text color={focused ? c.accent : c.muted} bold={focused}>
					{trunc(title, Math.max(8, width - hint.length - 8))}
				</Text>
				<Text color={focused ? c.accent : c.faint}>{' ' + '─'.repeat(Math.max(0, width - Math.min(title.length, width - hint.length - 8) - hint.length - 6)) + ' '}</Text>
				<Text color={c.faint}>{hint}</Text>
			</Text>
			{entry.error ? (
				<Text color={c.err}>{entry.error}</Text>
			) : !entry.session ? (
				<Text color={c.muted}>{copy.terminal.opening}</Text>
			) : (
				<Box ref={shell} flexDirection="column" flexShrink={0}>
					{Array.from({length: rows}, (_, y) => (
						<Text key={y} wrap="truncate-end">
							{rowRuns(entry.emulator, y, y === cursorRow ? buf.cursorX : null, columnsOf(selected, buf.viewportY + y)).map((r, i) => (
								<Text key={i} color={r.fg} backgroundColor={r.bg} bold={r.bold} dimColor={r.dim} italic={r.italic} underline={r.underline} inverse={r.inverse}>
									{r.text}
								</Text>
							))}
						</Text>
					))}
				</Box>
			)}
		</Box>
	);
};
