// What a selection copies: the text without gutters or padding, wrapped lines
// joined as they were written.
//   npx tsx tests/selection-test.mts
import {columnsOf, highlighted, ordered, textOf, type Line} from '../src/ui/selection.ts';
import {markdownRows} from '../src/ui/markdown.tsx';
import type {Row} from '../src/ui/rows.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const lineOf = (rows: Row[]) => (r: number): Line | undefined => rows[r] && {parts: rows[r]!.map(s => ({text: s.text, chrome: s.chrome})), join: rows[r]!.at(-1)?.wrap ?? null};
const all = (rows: Row[]) => textOf({from: {row: 0, col: 0}, to: {row: rows.length - 1, col: 999}}, lineOf(rows));

eq('a drag backwards is the same range', ordered({row: 3, col: 1}, {row: 1, col: 5}), {from: {row: 1, col: 5}, to: {row: 3, col: 1}});
eq('first row from its column, middle rows whole, last row to its column', [columnsOf({from: {row: 1, col: 4}, to: {row: 3, col: 2}}, 1), columnsOf({from: {row: 1, col: 4}, to: {row: 3, col: 2}}, 2)?.[0], columnsOf({from: {row: 1, col: 4}, to: {row: 3, col: 2}}, 3), columnsOf({from: {row: 1, col: 4}, to: {row: 3, col: 2}}, 4)], [[4, null], 0, [0, 3], null]);

const para = markdownRows('The quick brown tapir wallows in the river while the others graze.', 24);
eq('a wrapped paragraph is three rows', para.length, 3);
eq('and is copied as its one line', all(para), 'The quick brown tapir wallows in the river while the others graze.');
const long = markdownRows('see /a/very/long/path/that/does/not/fit/on/one/row/at/all.txt now', 20);
eq('a word cut by the edge is joined with nothing', all(long), 'see /a/very/long/path/that/does/not/fit/on/one/row/at/all.txt now');
eq('separate lines stay separate', all(markdownRows('one\ntwo\n\nthree', 40)), 'one\ntwo\n\nthree');
eq('a bullet keeps its marker, and its wrapped rows lose their indent', all(markdownRows('- first item that is long enough to wrap\n- second', 22)), '• first item that is long enough to wrap\n• second');
eq('a quote loses its bar', all(markdownRows('> quoted words', 40)), 'quoted words');
eq('code keeps its own indent and loses the gutter', all(markdownRows('```\nif (x) {\n  y();\n}\n```', 40)), 'if (x) {\n  y();\n}');
eq('part of one row', textOf({from: {row: 0, col: 4}, to: {row: 0, col: 8}}, lineOf(para)), 'quick');
eq('padding at the end of a line is dropped', textOf({from: {row: 0, col: 0}, to: {row: 1, col: 99}}, r => [{parts: [{text: 'ab   '}], join: null}, {parts: [{text: 'cd  '}], join: null}][r]), 'ab\ncd');
eq('wide characters count two columns', textOf({from: {row: 0, col: 2}, to: {row: 0, col: 4}}, () => ({parts: [{text: '日本語x'}], join: null})), '本語');
const lit = highlighted([{text: 'ab'}, {text: 'cdef', bold: true}], [1, 4]);
eq('the selected columns are drawn inverse and nothing else changes', lit.map(s => `${s.text}:${s.inverse ? 'v' : '-'}${s.bold ? 'b' : ''}`), ['a:-', 'b:v', 'cd:vb', 'ef:-b']);
process.exit(failures ? 1 : 0);
