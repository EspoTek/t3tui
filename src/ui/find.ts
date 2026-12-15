import stringWidth from 'string-width';
import type {Row} from './rows.ts';

// Finding text in the conversation (⌘⇧F), as a browser finds in a page: what
// is drawn is what is searched, so folded tool output is searched as far as it
// is shown, and ⌘O's expanded view searches all of it. A line wrapped onto
// several rows is searched as the one line it is, joined the way copying joins
// it (see textOf in selection.ts), so a phrase the wrap split is still found.
// Gutters, bullets and borders (chrome) are left out. Case is ignored.

// The columns [first, end) of one row that a match covers. A match that runs
// over a wrap has a piece on each row.
export type Piece = {row: number; first: number; end: number};
export type Match = Piece[];

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// A row's text without its chrome.
const textOfRow = (row: Row) => {
	let text = '';
	for (const span of row) if (!span.chrome) text += span.text;
	return text;
};

// How a row joins the next: what the wrap took out between them, or null
// where the line ends.
const joinOf = (rows: Row[], r: number) => (r < rows.length - 1 ? (rows[r]!.at(-1)?.wrap ?? null) : null);

// Every match of `query` in the rows, top to bottom, none overlapping.
export const findIn = (rows: Row[], query: string): Match[] => {
	const q = query.toLowerCase();
	if (!q) return [];
	const out: Match[] = [];
	let start = 0;
	for (let r = 0; r < rows.length; r++) {
		if (joinOf(rows, r) !== null) continue;
		lineMatches(rows, start, r, q, out);
		start = r + 1;
	}
	return out;
};

// The matches in the line drawn on rows [from, to].
const lineMatches = (rows: Row[], from: number, to: number, q: string, out: Match[]) => {
	// Most lines don't have it at all, which plain string work tells cheaply.
	let plain = '';
	for (let r = from; r <= to; r++) {
		const join = joinOf(rows, r);
		const text = textOfRow(rows[r]!);
		// A row cut mid-word is full to its edge, and a space at its end is the
		// text's own; a row wrapped at a space was padded out to the edge.
		plain += join === null || join === '' ? text : text.trimEnd() + join;
	}
	if (!plain.toLowerCase().includes(q)) return;

	// Each character of the line, with the row and column it is drawn at (the
	// wrap's space is drawn nowhere), and the line's text in lower case with
	// the character each of its code units came from.
	const cells: {row: number; col: number; width: number}[] = [];
	let lower = '';
	const owner: number[] = [];
	const push = (text: string, row: number, col: number, width: number) => {
		const l = text.toLowerCase();
		for (let i = 0; i < l.length; i++) owner.push(cells.length);
		lower += l;
		cells.push({row, col, width});
	};
	for (let r = from; r <= to; r++) {
		const row: {text: string; col: number; width: number}[] = [];
		let col = 0;
		for (const span of rows[r]!) {
			for (const {segment} of graphemes.segment(span.text)) {
				const width = stringWidth(segment);
				if (!span.chrome) row.push({text: segment, col, width});
				col += width;
			}
		}
		const join = joinOf(rows, r);
		if (join !== null && join !== '') while (row.length && /^\s+$/.test(row.at(-1)!.text)) row.pop();
		for (const cell of row) push(cell.text, r, cell.col, cell.width);
		if (join) push(join, -1, 0, 0);
	}

	for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, at + q.length)) {
		const pieces: Piece[] = [];
		for (let i = owner[at]!; i <= owner[at + q.length - 1]!; i++) {
			const cell = cells[i]!;
			if (cell.row === -1) continue;
			const last = pieces.at(-1);
			if (last?.row === cell.row) last.end = cell.col + cell.width;
			else pieces.push({row: cell.row, first: cell.col, end: cell.col + cell.width});
		}
		// A space the wrap took out is drawn nowhere, so a match of nothing else has no piece to show.
		if (pieces.length) out.push(pieces);
	}
};

// A drawn row with the columns of each piece given a background (and a text
// colour, for the match you are on).
export type Paint = {first: number; end: number; backgroundColor: string; color?: string};
export const painted = (row: Row, paints: Paint[]): Row => {
	if (!paints.length) return row;
	const paintAt = (col: number) => paints.find(p => col >= p.first && col < p.end);
	const out: Row = [];
	let col = 0;
	for (const span of row) {
		let run = '';
		let runPaint: Paint | undefined;
		const flush = () => {
			if (run) out.push(runPaint ? {...span, text: run, backgroundColor: runPaint.backgroundColor, ...(runPaint.color ? {color: runPaint.color} : {})} : {...span, text: run});
			run = '';
		};
		for (const {segment} of graphemes.segment(span.text)) {
			const paint = paintAt(col);
			if (paint !== runPaint) {
				flush();
				runPaint = paint;
			}
			run += segment;
			col += stringWidth(segment);
		}
		flush();
	}
	return out;
};

// Which match to start on when the search changes: the last one that starts
// above the bottom of the view, so the one nearest what you were reading,
// looking back; the first if every match is below it.
export const nearest = (matches: Match[], bottom: number): number => {
	let at = 0;
	matches.forEach((m, i) => {
		if (m[0]!.row < bottom) at = i;
	});
	return at;
};
