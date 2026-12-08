// What a selection covers, copies and looks like, as Terminal.app's does: the
// text without gutters or padding, wrapped lines joined as they were written,
// words and lines for double and triple clicks, rectangles for ⌥-drag, and
// the selection colour laid over the text's own background.
//   npx tsx tests/selection-test.mts
import {columnsOf, highlighted, lineAt, rangeOf, textOf, wordAt, type Line, type Range} from '../src/ui/selection.ts';
import {selectionOver} from '../src/ui/theme.ts';
import {markdownRows} from '../src/ui/markdown.tsx';
import type {Row} from '../src/ui/rows.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const lineOf = (rows: Row[]) => (r: number): Line | undefined => rows[r] && {parts: rows[r]!.map(s => ({text: s.text, chrome: s.chrome})), join: rows[r]!.at(-1)?.wrap ?? null};
const range = (from: [number, number], to: [number, number], block = false): Range => ({from: {row: from[0], col: from[1]}, to: {row: to[0], col: to[1]}, block});
// Everything, dragged to past the end of the last row.
const all = (rows: Row[]) => textOf(range([0, 0], [rows.length - 1, 999]), lineOf(rows));
const plain = (...texts: string[]) => (r: number): Line | undefined => (texts[r] === undefined ? undefined : {parts: [{text: texts[r]!}], join: null});

// ---- what a drag covers --------------------------------------------------------
eq('a drag backwards is the same range', rangeOf({row: 3, col: 1}, {row: 1, col: 5}, 'char', false, plain()), range([1, 5], [3, 1]));
const r = range([1, 4], [3, 2]);
eq('first row from its column, middle rows whole, last row to its column', [columnsOf(r, 1), columnsOf(r, 2)?.[0], columnsOf(r, 3), columnsOf(r, 4)], [[4, null], 0, [0, 3], null]);
eq('a rectangle takes the same columns on every row, whichever way it was dragged', [columnsOf(range([1, 6], [3, 2], true), 1), columnsOf(range([1, 6], [3, 2], true), 2)], [[2, 7], [2, 7]]);

// ---- double and triple clicks ---------------------------------------------------
const words = plain('cd /usr/local_bin && ls -la', 'next');
eq('a double-click takes a word', wordAt(words(0), 6), [4, 7]);
eq('underscores are part of a word', wordAt(words(0), 10), [8, 17]);
eq('a slash is taken alone, as Terminal.app takes it', wordAt(words(0), 3), [3, 4]);
eq('a double-click on blanks takes the blanks', wordAt(plain('a    b')(0), 2), [1, 5]);
eq('past the end of the text, the blank runs to the edge', wordAt(words(0), 40), [27, Infinity]);
eq('a drag from a double-click goes word by word', textOf(rangeOf({row: 0, col: 5}, {row: 0, col: 9}, 'word', false, words), words), 'usr/local_bin');
eq('and backwards too', textOf(rangeOf({row: 0, col: 10}, {row: 0, col: 1}, 'word', false, words), words), 'cd /usr/local_bin');
const para = markdownRows('The quick brown tapir wallows in the river while the others graze.', 24);
eq('a wrapped paragraph is three rows', para.length, 3);
eq('a triple-click takes the whole line, every row it wrapped onto', lineAt(lineOf(para), 1), [0, 2]);
eq('and copies it with its line break, as Terminal.app does', textOf(rangeOf({row: 1, col: 3}, {row: 1, col: 3}, 'line', false, lineOf(para)), lineOf(para)), 'The quick brown tapir wallows in the river while the others graze.\n');

// ---- copying -------------------------------------------------------------------
eq('a wrapped paragraph is copied as its one line', all(para), 'The quick brown tapir wallows in the river while the others graze.\n');
const long = markdownRows('see /a/very/long/path/that/does/not/fit/on/one/row/at/all.txt now', 20);
eq('a word cut by the edge is joined with nothing', all(long), 'see /a/very/long/path/that/does/not/fit/on/one/row/at/all.txt now\n');
eq('separate lines stay separate', all(markdownRows('one\ntwo\n\nthree', 40)), 'one\ntwo\n\nthree\n');
eq('a bullet keeps its marker, and its wrapped rows lose their indent', all(markdownRows('- first item that is long enough to wrap\n- second', 22)), '• first item that is long enough to wrap\n• second\n');
eq('a quote loses its bar', all(markdownRows('> quoted words', 40)), 'quoted words\n');
eq('code keeps its own indent and loses the gutter', all(markdownRows('```\nif (x) {\n  y();\n}\n```', 40)), 'if (x) {\n  y();\n}\n');
eq('part of one row', textOf(range([0, 4], [0, 8]), lineOf(para)), 'quick');
eq('ending on the last character takes no line break', textOf(range([0, 0], [0, 2]), plain('abc')), 'abc');
eq('padding at the end of a line is dropped', textOf(range([0, 0], [1, 99]), r => [{parts: [{text: 'ab   '}], join: null}, {parts: [{text: 'cd  '}], join: null}][r]), 'ab\ncd\n');
eq('wide characters count two columns', textOf(range([0, 2], [0, 4]), () => ({parts: [{text: '日本語x'}], join: null})), '本語');
eq('a rectangle is copied a row to a line, each without its trailing blanks', textOf(range([0, 2], [2, 4], true), plain('abcdef', 'gh', 'ijklmn')), 'cde\n\nklm');

// ---- how it looks ---------------------------------------------------------------
eq('the selection colour is Terminal.app Homebrew blue at 65% over black', selectionOver(undefined), '#081e9b');
eq('and over a background, blended with it', selectionOver('#373737'), '#1b31ae');
const lit = highlighted([{text: 'ab'}, {text: 'cdef', bold: true, color: '#ffffff'}], [1, 4], 10);
eq('selected columns get the selection colour behind them, and the text keeps its own', lit.map(s => `${s.text}:${s.backgroundColor ?? '-'}${s.bold ? ':b' : ''}${s.color ? ':' + s.color : ''}`), ['a:-', 'b:#081e9b', 'cd:#081e9b:b:#ffffff', 'ef:-:b:#ffffff']);
const toEdge = highlighted([{text: 'ab'}], [1, Infinity], 6);
eq('a row selected to its end is lit to the pane edge', toEdge.map(s => `${JSON.stringify(s.text)}:${s.backgroundColor ?? '-'}`), ['"a":-', '"b":#081e9b', '"    ":#081e9b']);
const cursor = highlighted([{text: 'a'}, {text: 'b', inverse: true}], [0, 2], 2);
eq('the cursor stays drawn in reverse inside a selection', cursor.map(s => `${s.text}:${s.inverse ? 'v' : '-'}:${s.backgroundColor ?? '-'}`), ['a:-:#081e9b', 'b:v:-']);
process.exit(failures ? 1 : 0);
