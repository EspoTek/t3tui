// The words the input colours, checked against Claude Code 2.1.332's own rules
// (its matcher is in keywords.ts) and against link targets.
//   npx tsx tests/keywords-test.mts
import {keywordColours} from '../src/ui/keywords.ts';
import {linkTarget} from '../src/ui/links.ts';
import {markdownRows, wrapMarked} from '../src/ui/markdown.tsx';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
// The coloured stretches of a text, as the words they cover.
const coloured = (text: string) => {
	const c = keywordColours(text);
	const out: string[] = [];
	let run = '';
	for (let i = 0; i <= text.length; i++) {
		if (c[i]) run += text[i];
		else if (run) {
			out.push(run);
			run = '';
		}
	}
	return out;
};
eq('ultrathink is coloured', coloured('please ultrathink about it'), ['ultrathink']);
eq('any case', coloured('ULTRATHINK now, Ultracode later'), ['ULTRATHINK', 'Ultracode']);
eq('seven rainbow colours, then round again', new Set(keywordColours('ultrathink').slice(0, 7)).size, 7);
eq('the eighth letter takes the first colour', keywordColours('ultrathink')[7], keywordColours('ultrathink')[0]);
eq('ultracode is one colour', new Set(keywordColours('ultracode')).size, 1);
eq('hyphenated is not the keyword', coloured('ultra-think and ultrathink-mode and pre-ultrathink'), []);
eq('quoted, backticked and bracketed are not', coloured('say "ultrathink" or `ultrathink` or (ultrathink) or \'ultrathink\''), []);
eq('an apostrophe in a word quotes nothing', coloured("don't ultrathink, it's fine"), ['ultrathink']);
eq('part of a path is not', coloured('see docs/ultrathink and ultrathink/notes'), []);
eq('a file name is not', coloured('open ultrathink.md'), []);
eq('the end of a sentence is', coloured('Now ultrathink.'), ['ultrathink']);
eq('a question about it is not', coloured('what is ultrathink?'), []);
eq('a command is not', coloured('/rename ultrathink'), []);
eq('part of a longer word is not', coloured('ultrathinking megaultrathink'), []);
eq('ultraplan and ultrareview stay plain', coloured('ultraplan ultrareview'), []);

eq('a file path', linkTarget('/Users/x/index.html'), {kind: 'file', path: '/Users/x/index.html'});
eq('the line is dropped', linkTarget('/Users/x/http.ts:42'), {kind: 'file', path: '/Users/x/http.ts'});
eq('line and column are dropped', linkTarget('/Users/x/http.ts:42:7'), {kind: 'file', path: '/Users/x/http.ts'});
eq('a web address', linkTarget('https://example.com/a:1'), {kind: 'url', url: 'https://example.com/a:1'});
eq('a relative path is not opened', linkTarget('src/http.ts'), null);
eq('a thread link is not opened', linkTarget('t3-thread://v2/a/b'), null);

const spans = markdownRows('Open [index.html](/a/index.html) and [the docs](https://e.com) and [that thread](t3-thread://x) please', 22).flatMap(r => r);
// The text drawn for each target, however the wrap split it.
const byTarget = (pick: (s: (typeof spans)[number]) => string | undefined) => {
	const out: Record<string, string> = {};
	for (const s of spans) {
		const key = pick(s);
		if (key !== undefined) out[key] = `${out[key] ?? ''}${s.text.replace(/ /g, '')}`;
	}
	return out;
};
eq('the rows wrap inside a link', markdownRows('Open [index.html](/a/index.html) and [the docs](https://e.com) and [that thread](t3-thread://x) please', 22).length, 3);
eq('a link keeps its target across a wrap', byTarget(s => s.link), {'/a/index.html': 'index.html', 'https://e.com': 'thedocs'});
eq('a link that cannot be opened is underlined without a target', byTarget(s => (s.underline && !s.link ? 'plain' : undefined)), {plain: 'thatthread'});
eq('marks follow the text through wrapping and line breaks', wrapMarked('ab  cd\nef', [1, 2, 0, 0, 3, 4, 0, 5, 6], 3).map(l => l.mark), [[1, 2], [3, 4], [5, 6]]);
process.exit(failures ? 1 : 0);
