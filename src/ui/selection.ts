import {useEffect, useRef} from 'react';
import type {DOMElement} from 'ink';
import stringWidth from 'string-width';
import type {Row} from './rows.ts';

// Selecting text with the mouse. A drag selects within the pane it started in
// (the conversation, the terminal or the input), the way a drag does in any
// text view: from the cell it began on to the cell it is over, taking whole
// rows in between. Each pane tells the workspace where it is on screen and
// what its rows say, and draws the selection it is given; the workspace
// follows the mouse and does the copying.

// A cell of a pane's content: `row` counts the pane's rows of content from its
// first (not from the top of what is on screen, so a selection stays on its
// text when the pane scrolls), `col` counts terminal columns from its left edge.
export type Cell = {row: number; col: number};
// From one cell to another, in reading order; both ends are selected.
export type Range = {from: Cell; to: Cell};
export type Rect = {x: number; y: number; width: number; height: number};

export type PaneHandle = {
	// Where the pane's rows are on screen.
	rect: () => Rect;
	// The row of content drawn at the top of the rect.
	top: () => number;
	// What a range says, as it should be copied.
	text: (range: Range) => string;
};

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

export const ordered = (a: Cell, b: Cell): Range => (a.row < b.row || (a.row === b.row && a.col <= b.col) ? {from: a, to: b} : {from: b, to: a});

// The columns of a row that a range covers, as [first, one past the last], or
// null when it covers none of the row.
export const columnsOf = (range: Range | null, row: number): [number, number] | null => {
	if (!range || row < range.from.row || row > range.to.row) return null;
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

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// One row of a pane for copying: its text in parts, left to right. A part
// marked `chrome` is drawn but isn't text (a bullet, a gutter, an indent).
// `join` is what goes between this row and the next when both are copied: null
// for a new line, or what the wrap took out when the next row carries on the
// same line ('' for a line cut mid-word, a space for one wrapped at a space).
export type Line = {parts: {text: string; chrome?: boolean}[]; join: string | null};

// The text of a range: each row's selected columns without its chrome, rows
// joined as their lines were. Padding at the end of a line is dropped.
export const textOf = (range: Range, lineOf: (row: number) => Line | undefined): string => {
	let out = '';
	for (let row = range.from.row; row <= range.to.row; row++) {
		const line = lineOf(row);
		if (!line) continue;
		const [first, end] = columnsOf(range, row)!;
		let piece = '';
		let col = 0;
		for (const part of line.parts) {
			for (const {segment} of graphemes.segment(part.text)) {
				if (!part.chrome && col >= first && col < end) piece += segment;
				col += stringWidth(segment);
			}
		}
		const join = row < range.to.row ? (line.join ?? '\n') : '\n';
		// A row cut mid-word is full to its edge, and a space at its end is the text's own.
		out += join === '' ? piece : piece.trimEnd() + (row < range.to.row ? join : '');
	}
	return out;
};

// A drawn row with the columns [first, end) shown selected.
export const highlighted = (row: Row, [first, end]: [number, number]): Row => {
	const out: Row = [];
	let col = 0;
	for (const span of row) {
		let run = '';
		let runSelected = false;
		const flush = () => {
			if (run) out.push({...span, text: run, inverse: runSelected ? !span.inverse : span.inverse});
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
	return out;
};
