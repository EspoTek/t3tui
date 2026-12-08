// How an agent's Markdown is drawn: the styles marked reads, code coloured in
// Claude Code's colours, lists, entities, and what a copy of each gives.
//   npx tsx tests/markdown-test.mts
import {markdownRows} from '../src/ui/markdown.tsx';
import {textOf, type Line} from '../src/ui/selection.ts';
import {c, syntax} from '../src/ui/theme.ts';
import type {Row, Span} from '../src/ui/rows.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const shown = (rows: Row[]) => rows.map(r => r.map(s => s.text).join(''));
const spanOf = (rows: Row[], text: string): Span | undefined => rows.flat().find(s => s.text === text);
const copied = (rows: Row[]) =>
	textOf({from: {row: 0, col: 0}, to: {row: rows.length - 1, col: 999}, block: false}, (r): Line | undefined => rows[r] && {parts: rows[r]!.map(s => ({text: s.text, chrome: s.chrome})), join: rows[r]!.at(-1)?.wrap ?? null});

// ---- inline styles ---------------------------------------------------------------
const inline = markdownRows('Some *slanted* and **heavy** and ~~gone~~ and `code`.', 80);
eq('*text* is italic', spanOf(inline, 'slanted')?.italic, true);
eq('**text** is bold', spanOf(inline, 'heavy')?.bold, true);
eq('~~text~~ is struck through', spanOf(inline, 'gone')?.strikethrough, true);
eq('`code` is on a dark chip, in its own colour', [spanOf(inline, 'code')?.color, spanOf(inline, 'code')?.backgroundColor], [c.code, c.codeBg]);
eq('the chip is a space wider than the code on either side', shown(inline), ['Some slanted and heavy and gone and  code .']);
eq('the markers are not drawn, and a copy leaves out the padding', copied(inline), 'Some slanted and heavy and gone and code.\n');
eq('a wrap never parts the padding from the code', shown(markdownRows('aaaa `bb`', 7)), ['aaaa', ' bb ']);
eq('a bare web address is a link that opens', spanOf(markdownRows('see https://example.com now', 80), 'https://example.com')?.link, 'https://example.com');
eq('entities ending in ; are decoded, others stay as written', shown(markdownRows('a &lt; b &amp;&amp; &#39;c&#39; ?x=1&copy=2', 80)), ["a < b && 'c' ?x=1&copy=2"]);
eq('a backslash keeps a marker as text', shown(markdownRows('\\*not italic\\*', 80)), ['*not italic*']);

// ---- headings ----------------------------------------------------------------------
const h2 = markdownRows('## Next', 80);
eq('a heading is bold amber behind an amber bar', [shown(h2), spanOf(h2, 'Next')?.bold, spanOf(h2, 'Next')?.color, h2[0]?.[0]?.color], [['▌ Next'], true, c.heading, c.heading]);
eq('a copy of a heading leaves out its bar', copied(h2), 'Next\n');
eq('from the third level down the bar is thinner', shown(markdownRows('### Third', 80)), ['┃ Third']);
eq('a heading that wraps keeps its words clear of the bar', shown(markdownRows('# One two three', 9)), ['▌ One two', '  three']);
eq('a rule is a short amber line', markdownRows('---', 80), [[{text: '──────', color: c.heading}]]);

// ---- code ----------------------------------------------------------------------------
const ts = markdownRows('```ts\nconst n = 42; // note\n```', 80);
eq('a declaring keyword takes the storage colour', spanOf(ts, 'const')?.color, syntax.storage);
eq('a number is coloured as one', spanOf(ts, '42')?.color, syntax.scopes['number']);
eq('a comment is coloured as one', spanOf(ts, '// note')?.color, syntax.scopes['comment']);
eq('a block with no language is all in the accent colour', markdownRows('```\nplain\n```', 80)[0]?.[1]?.color, c.accent);
eq('code with an unknown language is in the code foreground', markdownRows('```nosuchlang\nplain\n```', 80)[0]?.[1]?.color, syntax.text);
eq('a comment over several lines keeps its colour on each', markdownRows('```js\n/* one\ntwo */\n```', 80).map(r => r[1]?.color), [syntax.scopes['comment'], syntax.scopes['comment']]);
eq('a block still being written is drawn as code', shown(markdownRows('```py\nprint(1)', 80)), ['  print(1)']);

// ---- lists ---------------------------------------------------------------------------
eq('nested lists are indented under their item, numbered 1, a, i as in Claude Code', shown(markdownRows('1. one\n   1. two\n      1. three', 80)), ['1. one', '   a. two', '      i. three']);
eq('numbers line up on their dot', shown(markdownRows('9. nine\n10. ten', 80)), [' 9. nine', '10. ten']);
eq('task items show their box in place of the bullet', shown(markdownRows('- [x] done\n- [ ] not yet', 80)), ['☒ done', '☐ not yet']);
eq('a loose list keeps a blank line between items', shown(markdownRows('- one\n\n- two', 80)), ['• one', '', '• two']);
eq('a nested list is copied nested', copied(markdownRows('- one\n  - two', 80)), '• one\n  • two\n');

// ---- tables --------------------------------------------------------------------------
const table = shown(markdownRows('| l | r |\n|:--|--:|\n| a | **b** |', 80));
eq('a table is drawn in box lines, each column aligned as its divider says', table, ['┌───┬───┐', '│ l │ r │', '├───┼───┤', '│ a │ b │', '└───┴───┘']);

process.exit(failures ? 1 : 0);
