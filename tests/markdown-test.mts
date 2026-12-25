// How an agent's Markdown is drawn: the styles marked reads, what a reply is
// for (its opening outcome, its sections, a question to you, the ★ Insight
// aside), code coloured in Claude Code's colours, lists, tables, entities,
// and what a copy of each gives.
//   npx tsx tests/markdown-test.mts
import stringWidth from 'string-width';
import {markdownRows} from '../src/ui/markdown.tsx';
import {textOf, type Line} from '../src/ui/selection.ts';
import {reply, syntax} from '../src/ui/theme.ts';
import type {Row, Span} from '../src/ui/rows.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const shown = (rows: Row[]) => rows.map(r => r.map(s => s.text).join('').trimEnd());
const spanOf = (rows: Row[], text: string): Span | undefined => rows.flat().find(s => s.text === text);
const copied = (rows: Row[]) =>
	textOf({from: {row: 0, col: 0}, to: {row: rows.length - 1, col: 999}, block: false}, (r): Line | undefined => rows[r] && {parts: rows[r]!.map(s => ({text: s.text, chrome: s.chrome})), join: rows[r]!.at(-1)?.wrap ?? null});
const width = (row: Row) => row.reduce((n, s) => n + s.text.length, 0);

// ---- inline styles ---------------------------------------------------------------
const inline = markdownRows('Some *slanted* and **heavy** and ~~gone~~ and `code`.', 80);
eq('*text* is italic', spanOf(inline, 'slanted')?.italic, true);
eq('**text** is bold, a shade brighter than the text', [spanOf(inline, 'heavy')?.bold, spanOf(inline, 'heavy')?.color], [true, reply.strong]);
eq('~~text~~ is struck through', spanOf(inline, 'gone')?.strikethrough, true);
eq('`code` is a quiet colour with nothing behind it', [spanOf(inline, 'code')?.color, spanOf(inline, 'code')?.backgroundColor], [reply.code, undefined]);
eq('the markers themselves are not drawn', shown(inline), ['Some slanted and heavy and gone and code.']);
eq('a bare web address is a link that opens', spanOf(markdownRows('see https://example.com now', 80), 'https://example.com')?.link, 'https://example.com');
eq('entities ending in ; are decoded, others stay as written', shown(markdownRows('a &lt; b &amp;&amp; &#39;c&#39; ?x=1&copy=2', 80)), ["a < b && 'c' ?x=1&copy=2"]);
eq('a backslash keeps a marker as text', shown(markdownRows('\\*not italic\\*', 80)), ['*not italic*']);

// ---- headings ----------------------------------------------------------------------
const h2 = markdownRows('## Next', 80);
eq('a heading is bold amber behind an amber bar', [shown(h2), spanOf(h2, 'Next')?.bold, spanOf(h2, 'Next')?.color, h2[0]?.[0]?.color], [['▌ Next'], true, reply.heading, reply.heading]);
eq('a copy of a heading leaves out its bar', copied(h2), 'Next\n');
eq('from the third level down the bar is thinner', shown(markdownRows('### Third', 80)), ['┃ Third']);
eq('a heading that wraps keeps its words clear of the bar', shown(markdownRows('# One two three', 9)), ['▌ One two', '  three']);
eq('a rule is a short amber line', markdownRows('---', 80), [[{text: '────────', color: reply.heading}]]);

// ---- sections written in bold, as agents write them --------------------------------
const boldLine = markdownRows('**What changed:**\n\n- one', 80);
eq('a bold line of its own is drawn as a heading', [shown(boldLine)[0], spanOf(boldLine, 'What changed:')?.color], ['▸ What changed:', reply.heading]);
eq('and copies without its marker', copied(boldLine), 'What changed:\n\n• one\n');
eq('a bold line with its paragraph straight under it heads that paragraph', shown(markdownRows('**What it filters**\nOnly these.', 80)), ['▸ What it filters', 'Only these.']);
const leadIn = markdownRows('**To resume:** run it again.', 80);
eq('a bold lead-in ending in a colon is gold, in its sentence', [shown(leadIn), spanOf(leadIn, 'To resume:')?.color], [['To resume: run it again.'], reply.label]);
eq('bold that starts a sentence without a colon is only emphasis', spanOf(markdownRows('**Note** this.', 80), 'Note')?.color, reply.strong);
eq('bold in a list item is that item\'s label, in mint', spanOf(markdownRows('- **Code:** six files', 80), 'Code:')?.color, reply.itemStrong);

// ---- the opening outcome -------------------------------------------------------------
const opened = markdownRows('It is live, see [the log](https://e.com/log).\n\nMore detail here.', 40);
eq('the opening paragraph sits on a band behind a green edge', [opened[0]?.[0]?.text, opened[0]?.[0]?.color, opened[0]?.[1]?.backgroundColor], ['▎ ', reply.leadEdge, reply.leadBg]);
eq('the band runs to the edge of the width', width(opened[0]!), 40);
eq('a link on the band still opens', spanOf(opened, 'the log')?.link, 'https://e.com/log');
eq('a copy gives the words alone, joined as written', copied(opened), 'It is live, see the log.\n\nMore detail here.\n');
eq('a reply of one paragraph gets no band', markdownRows('Checking the log now.', 40)[0]?.[0]?.backgroundColor, undefined);

// ---- a question to you ---------------------------------------------------------------
const asked = markdownRows('Paused.\n\n**One question:** the check still says ok. Should I change it? It is two lines.', 50);
const rows = shown(asked);
eq('a paragraph that asks something gets a ? QUESTION badge above it', rows[2], '▌  ? QUESTION');
eq('and an amber bar beside it', [rows[3]?.startsWith('▌ One question:'), asked[3]?.[0]?.color], [true, reply.questionEdge]);
const question = asked.map(r => r.filter(s => s.color === reply.question).map(s => s.text).join('')).filter(Boolean).join(' ');
eq('the question sentence itself is picked out', question.replace(/\s+/g, ' ').trim(), 'Should I change it?');
eq('the card runs to the edge of the width', asked.slice(2).map(width), asked.slice(2).map(() => 50));
eq('a copy gives the paragraph, with no badge and no blank line above it', copied(asked), 'Paused.\n\nOne question: the check still says ok. Should I change it? It is two lines.\n');
eq('a ? inside a web address is not a question', shown(markdownRows('See https://e.com/?a=1 for it.', 40)).some(r => r.includes('QUESTION')), false);

// ---- the ★ Insight aside -------------------------------------------------------------
const insight = markdownRows('Done.\n\n`★ Insight ─────────────────`\n- one point\n- two points\n`─────────────────────────`\n\nAfter.', 40);
eq('the Insight is drawn on its panel, its frame gone', shown(insight), ['▎ Done.', '', '│ ★ Insight', '│ • one point', '│ • two points', '', 'After.']);
eq('its rows carry the panel', insight.slice(2, 5).every(r => r.every(s => s.backgroundColor === reply.insightBg)), true);
eq('a copy keeps its title and points but not its bar', copied(insight), 'Done.\n\n★ Insight\n• one point\n• two points\n\nAfter.\n');
eq('an Insight still arriving, with no closing line, stays as written until it closes', shown(markdownRows('`★ Insight ─────────`\n- one', 40)), ['▎ ★ Insight ─────────', '• one']);
eq('an Insight inside a code block is left alone', shown(markdownRows('```\n`★ Insight ──────`\nx\n`──────────────────`\n```', 40))[0], '  `★ Insight ──────`');

// ---- code ----------------------------------------------------------------------------
const ts = markdownRows('```ts\nconst n = 42; // note\n```', 80);
eq('a declaring keyword takes the storage colour', spanOf(ts, 'const')?.color, syntax.storage);
eq('a number is coloured as one', spanOf(ts, '42')?.color, syntax.scopes['number']);
eq('a comment is coloured as one', spanOf(ts, '// note')?.color, syntax.scopes['comment']);
eq('a block with no language is in the colour of code', markdownRows('```\nplain\n```', 80)[0]?.[1]?.color, reply.code);
eq('code with an unknown language is in the code foreground', markdownRows('```nosuchlang\nplain\n```', 80)[0]?.[1]?.color, syntax.text);
eq('a comment over several lines keeps its colour on each', markdownRows('```js\n/* one\ntwo */\n```', 80).map(r => r[1]?.color), [syntax.scopes['comment'], syntax.scopes['comment']]);
eq('a block still being written is drawn as code', shown(markdownRows('```py\nprint(1)', 80)), ['  print(1)']);

// A command to run, longer than the transcript is wide, as an agent writes one.
const command = "cd ~/.scratch/2026-01-02-look-into-the-drive-0a1b2c3d && ssh me@192.0.2.7 'mkdir -p ~/fix' && scp drive install.sh me@192.0.2.7:fix/ && ssh -t me@192.0.2.7 'sudo bash ~/fix/install.sh'";
const fenced = (code: string, lang = '') => `\`\`\`${lang}\n${code}\n\`\`\``;
eq('a line of code too long for the width wraps at its spaces', shown(markdownRows(fenced('scp one.sh two.sh host:'), 14)), ['  scp one.sh', '  two.sh host:']);
eq('and mid-word where a word is longer than the width', shown(markdownRows(fenced('cd /a/long/path/here'), 10)), ['  cd', '  /a/long/', '  path/her', '  e']);
for (const lang of ['', 'sh', 'nosuchlang'])
	for (const w of [12, 24, 40, 79, 120]) {
		const rows = markdownRows(fenced(command, lang), w);
		eq(`a long command (${lang || 'no language'}, ${w} wide) copies whole and fits`, [copied(rows), rows.every(r => width(r) <= w)], [command + '\n', true]);
	}
eq('every row of a wrapped line knows its whole block, for Copy code', markdownRows(fenced(command), 40).every(r => r[0]?.code === command), true);
const spaced = "    printf  '%s   %s'   a  b   #   aligned    comment";
for (const w of [6, 9, 13, 20, 31]) eq(`indents and runs of spaces survive the wrap (${w} wide)`, copied(markdownRows(fenced(spaced), w)), spaced + '\n');
eq('blanks padding a line past the edge take no row of their own', shown(markdownRows(fenced(`ab${' '.repeat(30)}\n${' '.repeat(30)}\ncd`), 12)), ['  ab', '', '  cd']);
const cjk = markdownRows(fenced('echo 日本語日本語日本語 done'), 12);
eq('wide characters are measured in columns', [cjk.every(r => stringWidth(r.map(s => s.text).join('')) <= 12), copied(cjk)], [true, 'echo 日本語日本語日本語 done\n']);
eq('a long command in a list item copies whole', copied(markdownRows(`- run\n  \`\`\`\n  ${command}\n  \`\`\``, 40)).replace(/\s+/g, ' ').includes(command), true);

// ---- lists ---------------------------------------------------------------------------
eq('nested lists are indented under their item, numbered 1, a, i as in Claude Code', shown(markdownRows('1. one\n   1. two\n      1. three', 80)), ['1. one', '   a. two', '      i. three']);
eq('numbers line up on their dot', shown(markdownRows('9. nine\n10. ten', 80)), [' 9. nine', '10. ten']);
eq('task items show their box in place of the bullet', shown(markdownRows('- [x] done\n- [ ] not yet', 80)), ['☒ done', '☐ not yet']);
eq('a loose list keeps a blank line between items', shown(markdownRows('- one\n\n- two', 80)), ['• one', '', '• two']);
eq('a nested list is copied nested', copied(markdownRows('- one\n  - two', 80)), '• one\n  • two\n');

// ---- tables --------------------------------------------------------------------------
const table = markdownRows('| l | r |\n|:--|--:|\n| a | **b** |', 80);
eq('a table is drawn in box lines, each column aligned as its divider says', shown(table), ['┌───┬───┐', '│ l │ r │', '├───┼───┤', '│ a │ b │', '└───┴───┘']);
eq('its header is bold gold', [spanOf(table, 'l')?.bold, spanOf(table, 'l')?.color], [true, reply.label]);
eq('a column of figures with no alignment of its own is aligned right', shown(markdownRows('| what | n |\n|---|---|\n| x | 64 |\n| y | 9 |', 80)).slice(3, 5), ['│ x    │ 64 │', '│ y    │  9 │']);
// A research reply's table of sentences, wider than the transcript: its cells
// wrap in their columns instead of being cut, and rules part the rows.
const wide = markdownRows(
	'| Material | Watch for |\n|---|---|\n| **Kovax Super Buflex** K-3000 | Sold for dry use, so wet behaviour is unknown. |\n| Micro-Mesh | The set only finds the grade. |',
	36,
);
eq('a table too wide for the width wraps its cells in their columns', shown(wide), [
	'┌───────────────┬──────────────────┐',
	'│ Material      │ Watch for        │',
	'├───────────────┼──────────────────┤',
	'│ Kovax Super   │ Sold for dry     │',
	'│ Buflex K-3000 │ use, so wet      │',
	'│               │ behaviour is     │',
	'│               │ unknown.         │',
	'├───────────────┼──────────────────┤',
	'│ Micro-Mesh    │ The set only     │',
	'│               │ finds the grade. │',
	'└───────────────┴──────────────────┘',
]);
eq('every row of a wrapped table is exactly the width', wide.map(width), new Array(wide.length).fill(36));
eq('bold split by the wrap stays bold on both lines', [spanOf(wide, 'Kovax Super')?.bold, spanOf(wide, 'Buflex')?.bold], [true, true]);
eq('a word longer than its column breaks mid-word', shown(markdownRows('| a | b |\n|---|---|\n| abcdefghij | x |', 11)).slice(3, 7), ['│ abc │ x │', '│ def │   │', '│ ghi │   │', '│ j   │   │']);

process.exit(failures ? 1 : 0);
