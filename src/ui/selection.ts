import {useEffect, useRef} from 'react';
import type {DOMElement} from 'ink';
import stringWidth from 'string-width';
import type {Row} from './rows.ts';
import {selectionOver} from './theme.ts';

// Selecting text with the mouse, as Terminal.app does it, within the pane the
// drag began in (the conversation, the terminal, the input or the prompt that
// has taken the input's place), so a drag down the conversation never takes
// the thread list beside it:
//
//   drag           selects from the cell it began on to the cell it is over,
//                  taking whole rows in between
//   double-click   selects a word, and a drag from there goes word by word
//   triple-click   selects a line (the rows a wrapped line takes), and a drag
//                  from there goes line by line
//   ⌥-drag         selects a rectangle
//   Shift-click    carries the selection on to where you click
//
// A selection stays until a click somewhere, and ⌘C copies it. It is drawn in
// Terminal.app's selection colour, the text keeping its own colour, with
// every row that is selected to its end lit to the pane's right edge. Each
// pane tells the workspace where it is on screen and what its rows say, and
// draws the range it is given; the workspace follows the mouse and does the
// copying.

// A cell of a pane's content: `row` counts the pane's rows of content from its
// first (not from the top of what is on screen, so a selection stays on its
// text when the pane scrolls), `col` counts terminal columns from its left edge.
export type Cell = {row: number; col: number};
// From one cell to another, in reading order; both ends are selected, and
// `to.col` is Infinity for a range that runs to the end of its last row. A
// block takes the same columns on every row, between `from.col` and `to.col`
// in either order.
export type Range = {from: Cell; to: Cell; block: boolean};
export type Rect = {x: number; y: number; width: number; height: number};
// What a click selects, and what a drag from it goes by.
export type Unit = 'char' | 'word' | 'line';

// One row of a pane for copying: its text in parts, left to right. A part
// marked `chrome` is drawn but isn't text (a bullet, a gutter, an indent).
// `join` is what goes between this row and the next when both are copied: null
// for a new line, or what the wrap took out when the next row carries on the
// same line ('' for a line cut mid-word, a space for one wrapped at a space).
export type Line = {parts: {text: string; chrome?: boolean}[]; join: string | null};

export type PaneHandle = {
	// Where the pane's rows are on screen.
	rect: () => Rect;
	// The row of content drawn at the top of the rect.
	top: () => number;
	// A row of the pane's content, or undefined past its first or last.
	line: (row: number) => Line | undefined;
	// Moves the content by some rows (negative is back), for a drag held past
	// the pane's top or bottom. The input has no scrolling of its own.
	scroll: ((rows: number) => void) | null;
	// The target of the link drawn at a cell of the content (see links.ts), or
	// null where there is none. A click asks the pane it landed in. Null for a
	// pane that draws no links of its own (the terminal, the input).
	link: ((cell: Cell) => string | null) | null;
	// The whole text of the fenced code block a row of the content is part
	// of, or null where there is none; for the menu (ContextMenu.tsx). Null for
	// a pane that draws no Markdown.
	code: ((cell: Cell) => string | null) | null;
};

// What a pane drawn from rows (rows.ts: the conversation, a prompt) says of
// one of them: its spans as the parts of a line, joined to the next row as the
// wrap that split them says.
export const rowLine = (row: Row | undefined): Line | undefined => row && {parts: row.map(s => ({text: s.text, chrome: s.chrome})), join: row.at(-1)?.wrap ?? null};

// The target of the link drawn at a column of a row, or null.
export const linkIn = (row: Row | undefined, col: number): string | null => {
	let at = 0;
	for (const span of row ?? []) {
		at += stringWidth(span.text);
		if (col < at) return span.link ?? null;
	}
	return null;
};

// The whole text of the code block a row is part of, or null (see Span.code).
export const codeIn = (row: Row | undefined): string | null => row?.find(s => s.code !== undefined)?.code ?? null;

// How a pane hands itself to the workspace: on every draw, and taken back when
// the pane goes away (unless another pane of the same kind has taken its place).
export const usePane = (pane: {current: PaneHandle | null}, handle: PaneHandle) => {
	const mine = useRef(handle);
	mine.current = handle;
	pane.current = handle;
	useEffect(
		() => () => {
			if (pane.current === mine.current) pane.current = null;
		},
		[pane],
	);
};

const before = (a: Cell, b: Cell) => a.row < b.row || (a.row === b.row && a.col < b.col);

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// A row's graphemes with the column each starts at.
const cellsOf = (line: Line) => {
	const cells: {text: string; col: number; width: number; chrome: boolean}[] = [];
	let col = 0;
	for (const part of line.parts) {
		for (const {segment} of graphemes.segment(part.text)) {
			const width = stringWidth(segment);
			cells.push({text: segment, col, width, chrome: !!part.chrome});
			col += width;
		}
	}
	return {cells, width: col};
};

// What a double-click takes: a run of letters, digits and underscores, or a
// run of blanks; anything else is taken alone. A slash ends a word, as in
// Terminal.app, so a double-click takes one part of a path.
const kindOf = (cell: {text: string; chrome: boolean}) => (cell.chrome ? 'chrome' : /^[\p{L}\p{N}_]/u.test(cell.text) ? 'word' : /^\s*$/.test(cell.text) ? 'blank' : 'mark');

// The columns [start, end) of the word at a column. Past the end of the row's
// text, the blank there runs to the row's edge.
export const wordAt = (line: Line | undefined, col: number): [number, number] => {
	if (!line) return [col, col + 1];
	const {cells, width} = cellsOf(line);
	const i = cells.findIndex(c => col >= c.col && col < c.col + c.width);
	if (i === -1) return [width, Infinity];
	const kind = kindOf(cells[i]!);
	if (kind === 'mark' || kind === 'chrome') return [cells[i]!.col, cells[i]!.col + cells[i]!.width];
	let a = i;
	let b = i;
	while (a > 0 && kindOf(cells[a - 1]!) === kind) a--;
	while (b < cells.length - 1 && kindOf(cells[b + 1]!) === kind) b++;
	return [cells[a]!.col, kind === 'blank' && b === cells.length - 1 ? Infinity : cells[b]!.col + cells[b]!.width];
};

// The rows [first, last] of the line a row is part of: the rows a wrap split it into.
export const lineAt = (lineOf: (row: number) => Line | undefined, row: number): [number, number] => {
	let first = row;
	let last = row;
	while (lineOf(first - 1) && lineOf(first - 1)!.join !== null) first--;
	while (lineOf(last) && lineOf(last)!.join !== null && lineOf(last + 1)) last++;
	return [first, last];
};

// What a selection covers: from its anchor to its head, each end widened to
// the word or line it is in. A block is a rectangle of cells, in characters.
export const rangeOf = (anchor: Cell, head: Cell, unit: Unit, block: boolean, lineOf: (row: number) => Line | undefined): Range => {
	const back = before(head, anchor);
	const [start, end] = back ? [head, anchor] : [anchor, head];
	if (block || unit === 'char') return {from: start, to: end, block};
	if (unit === 'word') {
		const a = wordAt(lineOf(start.row), start.col);
		const b = wordAt(lineOf(end.row), end.col);
		return {from: {row: start.row, col: a[0]}, to: {row: end.row, col: b[1] - 1}, block: false};
	}
	return {from: {row: lineAt(lineOf, start.row)[0], col: 0}, to: {row: lineAt(lineOf, end.row)[1], col: Infinity}, block: false};
};

// The columns of a row that a range covers, as [first, one past the last], or
// null when it covers none of the row.
export const columnsOf = (range: Range | null, row: number): [number, number] | null => {
	if (!range || row < range.from.row || row > range.to.row) return null;
	if (range.block) return [Math.min(range.from.col, range.to.col), Math.max(range.from.col, range.to.col) + 1];
	return [row === range.from.row ? range.from.col : 0, row === range.to.row ? range.to.col + 1 : Infinity];
};

// Where an element is on screen. Ink lays out with Yoga, which keeps each
// node's place relative to its parent.
export const screenRect = (el: DOMElement): Rect => {
	let x = 0;
	let y = 0;
	for (let node: DOMElement | undefined = el; node?.yogaNode; node = node.parentNode) {
		x += node.yogaNode.getComputedLeft();
		y += node.yogaNode.getComputedTop();
	}
	return {x, y, width: el.yogaNode!.getComputedWidth(), height: el.yogaNode!.getComputedHeight()};
};

// The text of a range, as Terminal.app copies it: each row's selected columns
// without its chrome, rows joined as their lines were, and blanks at the end
// of a line dropped. A selection that runs past the end of its last line
// takes the line break too. A block is its rows, one to a line.
export const textOf = (range: Range, lineOf: (row: number) => Line | undefined): string => {
	let out = '';
	for (let row = range.from.row; row <= range.to.row; row++) {
		const line = lineOf(row);
		if (!line) continue;
		const [first, end] = columnsOf(range, row)!;
		let piece = '';
		for (const cell of cellsOf(line).cells) if (!cell.chrome && cell.col >= first && cell.col < end) piece += cell.text;
		if (range.block) {
			out += piece.trimEnd() + (row < range.to.row ? '\n' : '');
			continue;
		}
		const join = row < range.to.row ? (line.join ?? '\n') : '\n';
		// A row cut mid-word is full to its edge, and a space at its end is the text's own.
		out += join === '' ? piece : piece.trimEnd() + (row < range.to.row ? join : '');
	}
	const last = lineOf(range.to.row);
	if (!range.block && last && last.join === null && columnsOf(range, range.to.row)![1] > cellsOf(last).width) out += '\n';
	return out;
};

// A drawn row with the columns [first, end) shown selected, out to `width`
// when the selection runs past the row's text. A cell drawn in reverse (the
// input's cursor) stays as it is, so it can still be seen.
export const highlighted = (row: Row, [first, end]: [number, number], width: number): Row => {
	const out: Row = [];
	let col = 0;
	for (const span of row) {
		let run = '';
		let runSelected = false;
		const flush = () => {
			if (run) out.push(runSelected && !span.inverse ? {...span, text: run, backgroundColor: selectionOver(span.backgroundColor)} : {...span, text: run});
			run = '';
		};
		for (const {segment} of graphemes.segment(span.text)) {
			const selected = col >= first && col < end;
			if (selected !== runSelected) {
				flush();
				runSelected = selected;
			}
			run += segment;
			col += stringWidth(segment);
		}
		flush();
	}
	const from = Math.max(col, first);
	const to = Math.min(end, width);
	if (to > from) out.push(...(from > col ? [{text: ' '.repeat(from - col)}] : []), {text: ' '.repeat(to - from), backgroundColor: selectionOver(undefined)});
	return out;
};
