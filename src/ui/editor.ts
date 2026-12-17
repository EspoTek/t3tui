import type {Key} from 'ink';
import stringWidth from 'string-width';
import {copy} from './copy.ts';
import type {PastedImage} from './model.ts';

// The composer's editing logic as pure functions: a state goes in and a new
// state comes out, so every rule can be tested without React or a terminal.
// The shared state is the kill ring, which all composers in the process use,
// as in a shell, and the pasted images (see pastedImages). Nothing here
// touches the disk: what you type and don't send stays in memory (prompts can
// hold secrets), and what you send is saved by history.ts.

export type ComposerResult = {type: 'submit'; text: string} | {type: 'handled'} | {type: 'unhandled'};

// Long pastes sit in the text as a placeholder; this maps each placeholder to
// the text it stands for.
export type Pastes = ReadonlyMap<string, string>;

type Snapshot = {value: string; cursor: number; pastes: Pastes};

export type EditorState = {
	value: string;
	cursor: number; // a UTF-16 offset into value, always on a grapheme boundary
	pastes: Pastes;
	pasteCount: number;
	undo: readonly Snapshot[];
	redo: readonly Snapshot[];
	typedAt: number | null; // when the last key of the current typing run arrived
	killRun: boolean; // the previous key was a kill
	yank: {start: number; end: number; index: number} | null; // the text the previous key yanked
	base: readonly string[]; // history from outside, oldest first
	place: string; // the thread or draft the history is of; '' until setHistory names one
	// This session's texts in `place`, oldest first: what was sent, and what was
	// typed and then cleared or replaced without being sent, so ↑ can bring any
	// of it back.
	session: readonly string[];
	elsewhere: ReadonlyMap<string, readonly string[]>; // the same for every place left so far
	historyIndex: number | null;
	draft: Snapshot | null; // what was in the input before history recall began
	notice: string | null;
};

export type Outcome = {state: EditorState; result: ComposerResult};

const UNDO_LIMIT = 50;
const RING_LIMIT = 10;
const TYPING_PAUSE = 1000;
const PASTE_CHARS = 800;
const PASTE_LINES = 2;

// Newest first. Exported so tests can inspect and reset it.
export const killRing: string[] = [];

const handled: ComposerResult = {type: 'handled'};
const unhandled: ComposerResult = {type: 'unhandled'};

export const createEditor = (value = '', base: readonly string[] = []): EditorState => ({
	value,
	cursor: value.length,
	pastes: new Map(),
	pasteCount: 0,
	undo: [],
	redo: [],
	typedAt: null,
	killRun: false,
	yank: null,
	base,
	place: '',
	session: [],
	elsewhere: new Map(),
	historyIndex: null,
	draft: null,
	notice: null,
});

// ---------------------------------------------------------------------------
// Text units

const graphemeSegmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const wordSegmenter = new Intl.Segmenter(undefined, {granularity: 'word'});

export const prevGrapheme = (value: string, at: number) => (at <= 0 ? 0 : graphemeSegmenter.segment(value).containing(at - 1)!.index);

export const nextGrapheme = (value: string, at: number) => {
	if (at >= value.length) return value.length;
	const seg = graphemeSegmenter.segment(value).containing(at)!;
	return seg.index + seg.segment.length;
};

// The start of the last word that begins before the cursor: the word the
// cursor is in or just after, or else the one before it.
export const wordLeft = (value: string, at: number) => {
	let start = 0;
	for (const seg of wordSegmenter.segment(value)) {
		if (seg.index >= at) break;
		if (seg.isWordLike) start = seg.index;
	}
	return start;
};

export const wordRight = (value: string, at: number) => {
	for (const seg of wordSegmenter.segment(value)) if (seg.index > at && seg.isWordLike) return seg.index;
	return value.length;
};

// CSI and OSC sequences and two-byte escapes, which a raw paste can carry.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]?/g;
const clean = (text: string) => text.replace(ANSI, '').replace(/\r\n?/g, '\n');

// ---------------------------------------------------------------------------
// Layout: the rows the text is drawn as

// value.slice(start, end) is what the row shows. When nl is true the '\n' at
// `end` belongs to this row and the next row starts after it; otherwise the
// row was wrapped and the next row starts at `end`.
export type Row = {start: number; end: number; nl: boolean};

// The columns a row of text may use at a given composer width: the width less
// the two-column prompt and one column kept free, so the cursor still fits
// after a line that fills the row, and a space at a wrap point can hang there.
export const textColumns = (width: number) => Math.max(1, width - 3);

const wrapLine = (value: string, from: number, to: number, cols: number, rows: Row[]) => {
	const gs = [...graphemeSegmenter.segment(value.slice(from, to))];
	const n = gs.length;
	const at = (k: number) => (k < n ? from + gs[k]!.index : to);
	let i = 0;
	do {
		const start = i;
		let col = 0;
		let afterSpace = -1;
		let j = i;
		for (; j < n; j++) {
			const w = stringWidth(gs[j]!.segment);
			if (col + w > cols) break;
			col += w;
			if (gs[j]!.segment === ' ') afterSpace = j + 1;
		}
		let end: number;
		if (j === n) end = n;
		// A space that does not fit hangs in the spare column, unless it ends
		// the line, where the cursor may need that column.
		else if (gs[j]!.segment === ' ' && j + 1 < n) end = j + 1;
		else if (afterSpace > start) end = afterSpace;
		else end = Math.max(j, start + 1); // a word longer than the row, cut where it overflows
		rows.push({start: at(start), end: at(end), nl: false});
		i = end;
	} while (i < n);
};

let layoutCache: {value: string; cols: number; rows: Row[]} | null = null;

export const layout = (value: string, cols: number): Row[] => {
	if (layoutCache && layoutCache.value === value && layoutCache.cols === cols) return layoutCache.rows;
	const rows: Row[] = [];
	let from = 0;
	for (;;) {
		const nl = value.indexOf('\n', from);
		wrapLine(value, from, nl === -1 ? value.length : nl, cols, rows);
		if (nl === -1) break;
		rows[rows.length - 1]!.nl = true;
		from = nl + 1;
	}
	layoutCache = {value, cols, rows};
	return rows;
};

// The row an offset is drawn on is the last row starting at or before it, so
// the offset at the end of a wrapped row shows at the start of the next one.
export const rowOf = (rows: readonly Row[], offset: number) => {
	let lo = 0;
	let hi = rows.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (rows[mid]!.start <= offset) lo = mid;
		else hi = mid - 1;
	}
	return lo;
};

export const locate = (value: string, rows: readonly Row[], offset: number) => {
	const row = rowOf(rows, offset);
	return {row, col: stringWidth(value.slice(rows[row]!.start, offset))};
};

const isWrapped = (rows: readonly Row[], i: number) => !rows[i]!.nl && i < rows.length - 1;

// The offset in a row nearest to a display column without passing it. A
// wrapped row's end belongs to the next row, so it stops one grapheme short.
export const offsetAt = (value: string, rows: readonly Row[], row: number, col: number) => {
	const r = rows[row]!;
	let offset = r.start;
	let acc = 0;
	for (const g of graphemeSegmenter.segment(value.slice(r.start, r.end))) {
		const w = stringWidth(g.segment);
		if (acc + w > col) break;
		acc += w;
		offset = r.start + g.index + g.segment.length;
	}
	return offset === r.end && isWrapped(rows, row) ? prevGrapheme(value, r.end) : offset;
};

const rowEnd = (value: string, rows: readonly Row[], i: number) => (isWrapped(rows, i) ? prevGrapheme(value, rows[i]!.end) : rows[i]!.end);

// ---------------------------------------------------------------------------
// Pastes

export const expand = (value: string, pastes: Pastes) => {
	let out = value;
	for (const [label, text] of pastes) out = out.split(label).join(text);
	return out;
};

export const text = (s: EditorState) => expand(s.value, s.pastes);

// Images pasted with Ctrl+V, by the label that stands in for each one in the
// text. Unlike a long paste, a label is not swapped back for anything: it is
// sent as typed, so the message can refer to its images by number, and each
// image goes with it as an attachment. One store serves every composer in the
// process, so a label keeps its image wherever the text goes: into another
// thread's draft and back, into the history, or out of T3's queue and into
// the input again. Numbers never repeat, so no two images share a label.
// Exported so tests can inspect and reset it.
export const pastedImages = new Map<string, PastedImage>();

// Keeps an image and gives it its label.
export const keepImage = (image: {mimeType: string; data: Buffer}): PastedImage => {
	const n = pastedImages.size + 1;
	const label = copy.composer.image(n);
	const kept = {label, name: `image-${n}.${image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType.slice('image/'.length)}`, mimeType: image.mimeType, data: image.data};
	pastedImages.set(label, kept);
	return kept;
};

// The images a text carries: one for each label in it, in the order they
// first appear.
export const imagesIn = (t: string): PastedImage[] =>
	[...pastedImages.values()].filter(image => t.includes(image.label)).sort((a, b) => t.indexOf(a.label) - t.indexOf(b.label));

// Every label that stands in for something: the long pastes and the images.
const labels = (pastes: Pastes) => [...pastes.keys(), ...pastedImages.keys()];

// [start, end) of every placeholder in the value, for drawing.
export const pasteRanges = (value: string, pastes: Pastes) => {
	const ranges: [number, number][] = [];
	for (const label of labels(pastes)) {
		for (let i = value.indexOf(label); i !== -1; i = value.indexOf(label, i + label.length)) ranges.push([i, i + label.length]);
	}
	return ranges.sort((a, b) => a[0] - b[0]);
};

// ---------------------------------------------------------------------------
// Changes

const snap = (s: EditorState): Snapshot => ({value: s.value, cursor: s.cursor, pastes: s.pastes});

// Adds a text to the session's history, as its newest entry.
const keep = (session: readonly string[], t: string): readonly string[] => (t.trim() ? [...session.filter(e => e !== t), t] : session);
// What you were typing when ↑ took you into the history. Leaving the history
// any other way than back down to it would drop it, so it joins the history.
const keepDraft = (s: EditorState) => (s.draft ? keep(s.session, expand(s.draft.value, s.draft.pastes)) : s.session);
const pushUndo = (s: EditorState) => [...s.undo, snap(s)].slice(-UNDO_LIMIT);

// Every edit goes through here: it saves the undo state (unless the caller is
// in the middle of a typing run), leaves history recall and clears the notice.
const edit = (s: EditorState, value: string, cursor: number, opts: {save?: boolean; pastes?: Pastes} = {}): EditorState => {
	if (value === s.value && !opts.pastes) return s.cursor === cursor ? s : {...s, cursor};
	return {
		...s,
		value,
		cursor,
		pastes: opts.pastes ?? s.pastes,
		undo: opts.save === false ? s.undo : pushUndo(s),
		redo: [],
		session: keepDraft(s),
		historyIndex: null,
		draft: null,
		notice: null,
	};
};

const insert = (s: EditorState, t: string, opts: {save?: boolean; pastes?: Pastes} = {}) =>
	edit(s, s.value.slice(0, s.cursor) + t + s.value.slice(s.cursor), s.cursor + t.length, opts);

const remove = (s: EditorState, from: number, to: number) => (from === to ? s : edit(s, s.value.slice(0, from) + s.value.slice(to), from));

const kill = (s: EditorState, from: number, to: number, append: boolean) => {
	if (from === to) return s;
	const t = s.value.slice(from, to);
	if (s.killRun && killRing.length) killRing[0] = append ? killRing[0] + t : t + killRing[0];
	else {
		killRing.unshift(t);
		killRing.length = Math.min(killRing.length, RING_LIMIT);
	}
	return remove(s, from, to);
};

// A placeholder goes in one press. An image stays in the store, so undo can
// bring its label back with it.
const backspace = (s: EditorState) => {
	const before = s.value.slice(0, s.cursor);
	for (const label of labels(s.pastes)) {
		if (!before.endsWith(label)) continue;
		const value = before.slice(0, -label.length) + s.value.slice(s.cursor);
		const pastes = new Map(s.pastes);
		if (!value.includes(label)) pastes.delete(label);
		return edit(s, value, s.cursor - label.length, {pastes});
	}
	return remove(s, prevGrapheme(s.value, s.cursor), s.cursor);
};

const typeText = (s: EditorState, t: string, now: number) => {
	const runOpen = s.typedAt !== null && now - s.typedAt <= TYPING_PAUSE;
	return insert(s, t, {save: !runOpen});
};

const submit = (s: EditorState): Outcome => {
	const t = text(s);
	if (!t.trim()) return {state: s, result: handled};
	const state: EditorState = {
		...s,
		value: '',
		cursor: 0,
		pastes: new Map(),
		undo: [],
		redo: [],
		session: keep(keepDraft(s), t),
		historyIndex: null,
		draft: null,
		notice: null,
	};
	return {state, result: {type: 'submit', text: t}};
};

// Pasted text as it goes into the input: without colour codes, with Unix line
// ends and with tabs as four spaces.
export const cleanPaste = (raw: string) => clean(raw).replace(/\t/g, '    ');

// A long paste goes in as a placeholder, unless `whole` (⌘⇧V in the t3tui
// app), which puts it in as it is, however long.
export const paste = (s: EditorState, raw: string, whole = false): EditorState => {
	const t = cleanPaste(raw);
	if (!t) return s;
	const lines = t.split('\n').length - 1;
	const base = {...s, typedAt: null, killRun: false, yank: null};
	if (whole || (t.length <= PASTE_CHARS && lines + 1 <= PASTE_LINES)) return insert(base, t);
	const n = s.pasteCount + 1;
	const label = copy.composer.pasted(n, lines);
	return {...insert(base, label, {pastes: new Map(s.pastes).set(label, t)}), pasteCount: n};
};

// Puts text in at the cursor as it is, however long: what the menu's Quote
// in your message adds, which you mean to see and answer under, so it is
// never folded into a placeholder as a long paste is.
export const insertText = (s: EditorState, t: string): EditorState => insert({...s, typedAt: null, killRun: false, yank: null}, t);

// Puts a kept image's label in at the cursor, with a space after it, as
// Claude Code does, so you can type straight on, and one before it when it
// would otherwise run into a word.
export const attachImage = (s: EditorState, image: PastedImage): EditorState => {
	const before = s.value[s.cursor - 1];
	const gap = before === undefined || /\s/.test(before) ? '' : ' ';
	return insert({...s, typedAt: null, killRun: false, yank: null}, `${gap}${image.label} `);
};

// Puts a text in the input in place of what is there. `keepCurrent` is for
// when what is there would otherwise be lost: it joins the history.
export const setValue = (s: EditorState, value: string, keepCurrent = false): EditorState => ({
	...s,
	session: keepCurrent ? keep(keepDraft(s), text(s)) : keepDraft(s),
	value,
	cursor: value.length,
	pastes: new Map(),
	redo: [],
	typedAt: null,
	killRun: false,
	yank: null,
	historyIndex: null,
	draft: null,
	notice: null,
});

export const clear = (s: EditorState, withNotice: boolean): EditorState => {
	const n = text(s).length;
	if (!s.value) return s;
	// What is cleared can come back two ways: ctrl+z now, or ↑ later.
	const cleared = edit(s, '', 0, {pastes: new Map()});
	return {
		...cleared,
		session: keep(cleared.session, text(s)),
		typedAt: null,
		killRun: false,
		yank: null,
		notice: withNotice ? copy.composer.cleared(n) : null,
	};
};

// The history ↑ reaches is that of one place, a thread or a draft: `entries`
// from outside, and this session's texts there, which wait while you are
// somewhere else.
export const setHistory = (s: EditorState, place: string, entries: readonly string[]): EditorState => {
	if (place === s.place && entries.length === s.base.length && entries.every((e, i) => e === s.base[i])) return s;
	const elsewhere = new Map(s.elsewhere).set(s.place, keepDraft(s));
	return {...s, place, base: [...entries], session: elsewhere.get(place) ?? [], elsewhere, historyIndex: null, draft: null};
};

// History oldest first: the base, then this session's prompts that the base
// does not already hold, with repeats in a row shown once.
export const historyEntries = (s: EditorState) => {
	const all = [...s.base, ...s.session.filter(e => !s.base.includes(e))];
	return all.filter((e, i) => i === 0 || e !== all[i - 1]);
};

const recall = (s: EditorState, dir: -1 | 1): Outcome => {
	const list = historyEntries(s);
	if (dir === 1 && s.historyIndex === null) return {state: s, result: unhandled};
	const i = (s.historyIndex ?? list.length) + dir;
	if (i < 0) return {state: s, result: handled};
	if (i >= list.length) {
		const d = s.draft!;
		return {state: {...s, value: d.value, cursor: d.cursor, pastes: d.pastes, historyIndex: null, draft: null, notice: null}, result: handled};
	}
	const entry = list[i]!;
	// Going into the history from something you were typing keeps it three
	// ways: ↓ returns to it, ctrl+z undoes the recall, and if you go on to edit
	// the recalled message it becomes the newest history entry.
	const entering = s.historyIndex === null;
	const draft = entering ? snap(s) : s.draft;
	const typed = entering && s.value !== '';
	return {
		state: {...s, value: entry, cursor: entry.length, pastes: new Map(), historyIndex: i, draft, undo: typed ? pushUndo(s) : s.undo, redo: [], notice: typed ? copy.composer.draftKept : entering ? null : s.notice},
		result: handled,
	};
};

// The two stacks share the 50-step limit. Each undo or redo moves one
// snapshot across, and only a fresh edit can grow the history.
const restore = (s: EditorState, direction: 'undo' | 'redo'): EditorState => {
	const target = s[direction].at(-1);
	if (!target) return {...s, notice: direction === 'undo' ? copy.composer.nothingToRestore : copy.composer.nothingToRedo};
	const gained = expand(target.value, target.pastes).length - text(s).length;
	return {
		...s,
		...target,
		undo: direction === 'undo' ? s.undo.slice(0, -1) : pushUndo(s),
		redo: direction === 'undo' ? [...s.redo, snap(s)] : s.redo.slice(0, -1),
		historyIndex: null,
		draft: null,
		notice: gained > 0 ? copy.composer.restored(gained) : null,
	};
};

// ---------------------------------------------------------------------------
// Keys

type Kind = 'type' | 'kill' | 'yank' | 'other';
type Step = {state: EditorState; result: ComposerResult; kind: Kind};

const step = (state: EditorState, kind: Kind = 'other', result: ComposerResult = handled): Step => ({state, result, kind});
const pass = (s: EditorState): Step => ({state: s, result: unhandled, kind: 'other'});

const act = (s: EditorState, input: string, key: Key, cols: number, now: number): Step => {
	const {value, cursor} = s;
	const rows = layout(value, cols);
	const row = rowOf(rows, cursor);
	const r = rows[row]!;
	const move = (to: number) => step(to === cursor ? s : {...s, cursor: to});
	const vertical = (dir: -1 | 1): Step => {
		const target = row + dir;
		if (target < 0 || target >= rows.length) {
			const o = recall(s, dir);
			return {...o, kind: 'other'};
		}
		return move(offsetAt(value, rows, target, locate(value, rows, cursor).col));
	};
	const lineStart = () => move(cursor === r.start && row > 0 ? rows[row - 1]!.start : r.start);
	const newline = () => step(insert(s, '\n'));
	const killToEnd = () => step(value[cursor] === '\n' ? kill(s, cursor, cursor + 1, true) : kill(s, cursor, r.end, true), 'kill');
	const killToStart = () => {
		if (value[cursor - 1] === '\n') return step(kill(s, cursor - 1, cursor, false), 'kill');
		// At the start of a wrapped row there is nothing to its left on the
		// row, so take the row above instead, and repeated presses keep going up.
		const from = cursor === r.start && row > 0 ? rows[row - 1]!.start : r.start;
		return step(kill(s, from, cursor, false), 'kill');
	};
	const killWordLeft = () => step(kill(s, wordLeft(value, cursor), cursor, false), 'kill');
	const deleteForward = () => step(remove(s, cursor, nextGrapheme(value, cursor)));
	const yank = () => {
		const t = killRing[0];
		if (t === undefined) return step(s);
		return step({...insert(s, t), yank: {start: cursor, end: cursor + t.length, index: 0}}, 'yank');
	};
	const yankPop = () => {
		if (!s.yank) return step(s);
		const index = (s.yank.index + 1) % killRing.length;
		const t = killRing[index]!;
		const next = edit(s, value.slice(0, s.yank.start) + t + value.slice(s.yank.end), s.yank.start + t.length);
		return step({...next, yank: {start: s.yank.start, end: s.yank.start + t.length, index}}, 'yank');
	};

	if (key.super && key.shift && input === 'z') return step(restore(s, 'redo'));
	if (key.super || key.escape || key.tab || key.pageUp || key.pageDown) return pass(s);
	if (key.return) {
		if (key.meta || key.shift) return newline();
		if (value[cursor - 1] === '\\') return step(edit(s, value.slice(0, cursor - 1) + '\n' + value.slice(cursor), cursor));
		return {...submit(s), kind: 'other'};
	}
	if (key.backspace) return key.meta || key.ctrl ? killWordLeft() : step(backspace(s));
	if (key.delete) return key.meta ? killToEnd() : deleteForward();
	if (key.leftArrow) return move(key.meta || key.ctrl ? wordLeft(value, cursor) : prevGrapheme(value, cursor));
	if (key.rightArrow) return move(key.meta || key.ctrl ? wordRight(value, cursor) : nextGrapheme(value, cursor));
	if (key.upArrow || key.downArrow) return key.shift ? pass(s) : vertical(key.upArrow ? -1 : 1);
	if (key.home) return lineStart();
	if (key.end) return move(rowEnd(value, rows, row));
	if (key.ctrl) {
		switch (input) {
			case 'a':
				return lineStart();
			case 'e':
				return move(rowEnd(value, rows, row));
			case 'b':
				return move(prevGrapheme(value, cursor));
			case 'f':
				return move(nextGrapheme(value, cursor));
			case 'p':
				return vertical(-1);
			case 'n':
				return vertical(1);
			case 'h':
				return step(backspace(s));
			// Ctrl+J as the kitty keyboard protocol sends it, in the t3tui app's
			// window (keys.tsx). Other terminals send it as '\n', below.
			case 'j':
				return newline();
			case 'd':
				return value ? deleteForward() : pass(s);
			case 'k':
				return killToEnd();
			case 'u':
				return killToStart();
			case 'w':
				return killWordLeft();
			case 'y':
				return yank();
			case 'z':
			case '_':
				return step(restore(s, 'undo'));
			default:
				return pass(s);
		}
	}
	if (key.meta) {
		switch (input) {
			case 'b':
				return move(wordLeft(value, cursor));
			case 'f':
				return move(wordRight(value, cursor));
			case 'd':
				return step(remove(s, cursor, wordRight(value, cursor)));
			case 'y':
				return yankPop();
			default:
				return pass(s);
		}
	}
	if (input === '\n') return newline();
	if (!input) return pass(s);
	// An Enter that arrived glued to the end of the text typed before it.
	const glued = /^([^\r]+)\r$/.exec(input);
	if (glued && !glued[1]!.endsWith('\\')) {
		const typed = typeText(s, clean(glued[1]!), now);
		return {...submit(typed), kind: 'other'};
	}
	const t = clean(input);
	return t ? step(typeText(s, t, now), 'type') : step(s);
};

export const handleKey = (s: EditorState, input: string, key: Key, cols: number, now: number): Outcome => {
	const {state, result, kind} = act(s, input, key, cols, now);
	// A key the composer leaves alone changes nothing, not even the runs.
	if (result.type === 'unhandled') return {state: s, result};
	const typedAt = kind === 'type' ? now : null;
	const killRun = kind === 'kill';
	const yank = kind === 'yank' ? state.yank : null;
	if (state.typedAt === typedAt && state.killRun === killRun && state.yank === yank) return {state, result};
	return {state: {...state, typedAt, killRun, yank}, result};
};
