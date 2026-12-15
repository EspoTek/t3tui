// Finding text in the conversation (⌘⇧F): what is found, where it is marked,
// and which match the bar starts on.
//   npx tsx tests/find-test.mts
import {findIn, nearest, painted} from '../src/ui/find.ts';
import {markdownRows} from '../src/ui/markdown.tsx';
import type {Row} from '../src/ui/rows.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const plain = (...texts: string[]): Row[] => texts.map(t => [{text: t}]);

// ---- what is found --------------------------------------------------------------
eq('every match on a row, left to right', findIn(plain('a tapir and a tapir'), 'tapir'), [[{row: 0, first: 2, end: 7}], [{row: 0, first: 14, end: 19}]]);
eq('case is ignored', findIn(plain('Tapir TAPIR'), 'tapir').length, 2);
eq('nothing typed finds nothing', findIn(plain('anything'), ''), []);
eq('matches don’t overlap', findIn(plain('aaaa'), 'aa').length, 2);
eq('rows top to bottom', findIn(plain('x', 'tapir', 'x', 'tapir'), 'tapir').map(m => m[0]!.row), [1, 3]);

// A paragraph wrapped at spaces: the phrase the wrap split is found, with a
// piece on each row, and the space the wrap took out is marked on neither.
const para = markdownRows('The quick brown tapir wallows in the river while the others graze.', 24);
eq('the paragraph wraps', para.length, 3);
const split = findIn(para, 'tapir wallows');
eq('a phrase split by a wrap is found once', split.length, 1);
eq('with a piece on each of its rows', split[0]!.map(p => p.row), [0, 1]);
eq('and the pieces cover the words only', split[0]!.map(p => p.end - p.first), ['tapir'.length, 'wallows'.length]);

// A word cut mid-way by the edge is joined with nothing.
const cut = markdownRows('see /a/very/long/path/that/does/not/fit/on/one/row now', 20);
eq('a word the edge cut in two is found', findIn(cut, 'path/that').length, 1);

// Gutters and bullets are chrome, and are not searched.
const chromed: Row[] = [[{text: '⏺ ', chrome: true}, {text: 'hello'}]];
eq('chrome is not searched', findIn(chromed, '⏺'), []);
eq('and columns count past it', findIn(chromed, 'hello'), [[{row: 0, first: 2, end: 7}]]);
eq('wide characters count two columns', findIn(plain('日本語x'), 'x'), [[{row: 0, first: 6, end: 7}]]);

// ---- how it is marked -------------------------------------------------------------
const lit = painted([{text: 'ab'}, {text: 'cdef', bold: true}], [{first: 1, end: 4, backgroundColor: '#111111', color: '#000000'}]);
eq('a mark splits spans at its edges and keeps their style', lit, [
	{text: 'a'},
	{text: 'b', backgroundColor: '#111111', color: '#000000'},
	{text: 'cd', bold: true, backgroundColor: '#111111', color: '#000000'},
	{text: 'ef', bold: true},
]);
const wrapped = painted([{text: 'abc', wrap: ' '}], [{first: 0, end: 1, backgroundColor: '#111111'}]);
eq('the wrap mark stays on the row’s last span, where copying reads it', wrapped.at(-1)!.wrap, ' ');

// ---- where it starts ---------------------------------------------------------------
const spread = findIn(plain('tapir', 'x', 'tapir', 'x', 'tapir'), 'tapir');
eq('the last match above the bottom of the view', nearest(spread, 3), 1);
eq('the first when every match is below the view', nearest(spread, 0), 0);
eq('the last when the view is at the end', nearest(spread, 5), 2);

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
console.log('all passed');
