import {Lexer, type MarkedToken, type Token, type Tokens} from 'marked';
import {common, createLowlight} from 'lowlight';
import {decodeHTMLStrict} from 'entities/decode';
import {c, syntax} from './theme.ts';
import {wrapText} from './ui.tsx';
import {markdownOpens} from './links.ts';
import {expandRowTabs, type Row, type Span} from './rows.ts';

// Agent replies and plans. marked, the parser Claude Code uses, reads the
// Markdown as GitHub does, and this file turns its tokens into terminal rows
// (see rows.ts), each one row tall. The look was picked from a gallery of
// candidates: Claude Code's, with the heading markers and code chips of
// glamour's pink theme, in amber. Headings are bold amber behind a ▌ (┃ from
// the third level down); **bold**, *italic* and ~~struck~~ as written; `code`
// on a dark chip; fenced code coloured by highlight.js (through lowlight) in
// Claude Code's colours; lists with bullets, numbers or task boxes; quotes
// behind a bar; tables in box lines; a rule as a short amber line. A link
// t3tui can open (see links.ts) is underlined in the accent colour and
// carries its target, so a click on it can be followed; any other link is
// underlined only. A paragraph is wrapped on the text it shows, so a link
// counts only its text towards the width, and a style split by the wrap
// keeps its look on both rows.

// How a character is drawn: a span without its text. A character marked as
// chrome is drawn but left out of a copy, as a code chip's padding is.
type Look = Omit<Span, 'text' | 'wrap'>;
const sameLook = (a: Look, b: Look) =>
	a === b ||
	(a.color === b.color &&
		a.backgroundColor === b.backgroundColor &&
		a.bold === b.bold &&
		a.italic === b.italic &&
		a.underline === b.underline &&
		a.strikethrough === b.strikethrough &&
		a.link === b.link &&
		a.chrome === b.chrome);

// wrapText on text whose characters carry a mark (one for each UTF-16 unit),
// giving each wrapped line its marks. wrapText only drops line breaks and
// drops or merges spaces, so walking both strings in step lines every kept
// character up with the one it came from.
// `wrap` says how a line that carries on in the next one was broken: at a
// space (which the wrap dropped) or, for a word longer than the width, mid-word.
// It is undefined where the text itself starts a new line.
export const wrapMarked = <T,>(text: string, mark: T[], width: number): {text: string; mark: T[]; wrap: string | undefined}[] => {
	let p = 0;
	return wrapText(text, width).map(line => {
		const out: T[] = [];
		for (let i = 0; i < line.length; i++) {
			while (text[p] === '\n' || (line[i] !== ' ' && text[p] === ' ')) p++;
			out.push(mark[p]!);
			p++;
		}
		const wrap = p >= text.length || text[p] === '\n' ? undefined : text[p] === ' ' ? ' ' : '';
		return {text: line, mark: out, wrap};
	});
};

// Marks a row's last span with how the row was wrapped (see rows.ts).
export const wrapping = (spans: Span[], wrap: string | undefined): Span[] => (wrap === undefined || !spans.length ? spans : [...spans.slice(0, -1), {...spans.at(-1)!, wrap}]);

// ---- inline text

// Inline tokens as the text they show, with a look for each UTF-16 unit of it.
type Styled = {text: string; look: Look[]};
const add = (out: Styled, text: string, look: Look) => {
	out.text += text;
	for (let i = 0; i < text.length; i++) out.look.push(look);
};

const linked = (look: Look, href: string): Look => (markdownOpens(href) ? {...look, underline: true, color: c.accent, link: href} : {...look, underline: true});

const styledText = (tokens: Token[], look: Look, out: Styled = {text: '', look: []}): Styled => {
	for (const token of tokens) {
		const t = token as MarkedToken;
		switch (t.type) {
			case 'text':
				// In a tight list item, the item's text is a token holding its inline tokens.
				// marked leaves named entities such as &amp; for HTML to decode, and
				// turns & into &amp; when the text also has a numbered one, so a
				// terminal decodes them itself. Only an entity that ends in ; counts,
				// as in CommonMark, so "?a=1&copy=2" in a sentence stays as written.
				if (t.tokens) styledText(t.tokens, look, out);
				else add(out, decodeHTMLStrict(t.text), look);
				break;
			case 'escape':
				add(out, t.text, look);
				break;
			case 'strong':
				styledText(t.tokens, {...look, bold: true}, out);
				break;
			case 'em':
				styledText(t.tokens, {...look, italic: true}, out);
				break;
			case 'del':
				styledText(t.tokens, {...look, strikethrough: true}, out);
				break;
			case 'codespan': {
				// On a chip one space wider than the code on either side. The
				// padding is a non-breaking space, so a wrap never parts it from
				// the code, and it is chrome, so a copy gives the code alone.
				const pad: Look = {backgroundColor: c.codeBg, chrome: true};
				add(out, ' ', pad);
				add(out, t.text, {...look, color: c.code, backgroundColor: c.codeBg});
				add(out, ' ', pad);
				break;
			}
			case 'br':
				add(out, '\n', look);
				break;
			case 'link':
				styledText(t.tokens, linked(look, t.href), out);
				break;
			case 'image':
				add(out, t.text || t.href, linked(look, t.href));
				break;
			case 'checkbox':
				// Drawn by the list item, in place of its bullet.
				break;
			default:
				// Inline HTML, as written, as Claude Code shows it.
				add(out, t.raw, look);
		}
	}
	return out;
};

// Text as spans: one for each run of characters that look the same.
const spansOf = (text: string, look: Look[]): Span[] => {
	const spans: Span[] = [];
	for (let at = 0; at < text.length; ) {
		let end = at + 1;
		while (end < text.length && sameLook(look[end]!, look[at]!)) end++;
		const piece = text.slice(at, end);
		spans.push({...look[at]!, text: look[at]!.chrome ? piece.replace(/ /g, ' ') : piece});
		at = end;
	}
	return spans;
};

const wrappedRows = ({text, look}: Styled, width: number): Row[] => wrapMarked(text, look, width).map(l => wrapping(spansOf(l.text, l.mark), l.wrap));
const plainRows = (text: string, width: number, look: Look): Row[] => wrappedRows({text, look: new Array<Look>(text.length).fill(look)}, width);

// Spans cut to a width, ending in … when they don't fit.
const cut = (spans: Span[], width: number): Span[] => {
	if (spans.reduce((n, s) => n + s.text.length, 0) <= width) return spans;
	const out: Span[] = [];
	let room = width - 1;
	for (const s of spans) {
		if (room <= 0) break;
		out.push({...s, text: s.text.slice(0, room)});
		room -= s.text.length;
	}
	return width > 0 ? [...out, {text: '…', color: c.muted}] : [];
};

// ---- code

const lowlight = createLowlight(common);
type Hast = ReturnType<typeof lowlight.highlight>['children'][number];

// highlight.js writes the scope "title.function" as the classes
// "hljs-title function_", and "title.class.inherited" as
// "hljs-title class_ inherited__".
const scopeOf = (classes: string[]): string => {
	const [base, ...rest] = classes.filter(k => k.startsWith('hljs-') || k.endsWith('_'));
	return base?.startsWith('hljs-') ? [base.slice(5), ...rest.map(k => k.replace(/_+$/, ''))].join('.') : '';
};
// The most specific colour listed for a scope, or the colour around it.
const colourOf = (scope: string, around: string): string => {
	for (let s = scope; s; s = s.includes('.') ? s.slice(0, s.lastIndexOf('.')) : '') {
		const colour = syntax.scopes[s];
		if (colour) return colour;
	}
	return around;
};

// Code coloured by highlight.js, a row for each of its lines. The whole block
// is highlighted at once, so a comment or string that runs over several lines
// keeps its colour on all of them.
const highlightedLines = (code: string, language: string): Row[] => {
	const lines: Row[] = [[]];
	const walk = (nodes: Hast[], colour: string) => {
		for (const node of nodes) {
			if (node.type === 'text') {
				node.value.split('\n').forEach((part, i) => {
					if (i > 0) lines.push([]);
					if (part) lines.at(-1)!.push({text: part, color: colour});
				});
			} else if (node.type === 'element') {
				const className = node.properties['className'];
				const scope = scopeOf(Array.isArray(className) ? className.map(String) : []);
				const only = node.children.length === 1 && node.children[0]!.type === 'text' ? node.children[0]!.value.trim() : '';
				walk(node.children, scope === 'keyword' && syntax.declares.has(only) ? syntax.storage : colourOf(scope, colour));
			}
		}
	};
	walk(lowlight.highlight(language, code).children, syntax.text);
	return lines;
};

// A fenced block as Claude Code draws it: with a language highlight.js knows,
// coloured; with one it doesn't, in the code's own foreground; with none, all
// in the accent colour, like `code` in a sentence. Each line sits behind a
// two-column gutter and is cut with … at the edge. Tabs are expanded first, so
// a tab-indented line that is too long is cut like any other.
const codeRows = (code: Tokens.Code, width: number): Row[] => {
	const lang = code.lang ?? '';
	const word = /^[\w.+#-]+/.exec(lang)?.[0] ?? '';
	const lines =
		!lang && code.codeBlockStyle !== 'indented'
			? code.text.split('\n').map((line): Row => (line ? [{text: line, color: c.accent}] : []))
			: highlightedLines(code.text, lowlight.registered(lang) ? lang : lowlight.registered(word) ? word : 'plaintext');
	return lines.map((line): Row => [{text: '  ', chrome: true}, ...cut(expandRowTabs(line), width - 2)]);
};

// ---- lists

// Claude Code numbers a list 1, 2, 3; a list inside one a, b, c; and a list
// inside that i, ii, iii.
const letters = (n: number): string => {
	let s = '';
	for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
	return s;
};
const ROMAN: [number, string][] = [
	[1000, 'm'],
	[900, 'cm'],
	[500, 'd'],
	[400, 'cd'],
	[100, 'c'],
	[90, 'xc'],
	[50, 'l'],
	[40, 'xl'],
	[10, 'x'],
	[9, 'ix'],
	[5, 'v'],
	[4, 'iv'],
	[1, 'i'],
];
const roman = (n: number): string => {
	let s = '';
	for (const [value, numeral] of ROMAN) for (; n >= value; n -= value) s += numeral;
	return s;
};

type Context = {depth: number; look: Look};

// Each item behind its bullet, number or task box (☒ done, ☐ not yet), with
// the rows under its first indented to line up with its text. The indent of a
// row that carries on a wrapped line is only layout, so a copy leaves it out;
// a row that starts a line of its own keeps it, so a nested list is copied
// nested.
const listRows = (list: Tokens.List, width: number, context: Context): Row[] => {
	const first = list.start === '' ? 1 : list.start;
	const last = first + list.items.length - 1;
	const number = (n: number) => (context.depth === 1 && first >= 1 ? letters(n) : context.depth === 2 && first >= 1 && last <= 3999 ? roman(n) : String(n));
	const markers = list.items.map((item, i) => {
		const box = item.task ? (item.checked ? '☒' : '☐') : '';
		return list.ordered ? `${number(first + i)}.${box ? ` ${box}` : ''}` : box || '•';
	});
	const room = Math.max(...markers.map(m => m.length));
	const out: Row[] = [];
	list.items.forEach((item, i) => {
		if (i > 0 && list.loose) out.push([]);
		const lead = `${markers[i]!.padStart(room)} `;
		const hang = ' '.repeat(lead.length);
		const body = blockRows(item.tokens, Math.max(10, width - lead.length), {depth: context.depth + 1, look: context.look});
		if (!body.length) out.push([{text: lead.trimEnd(), color: c.muted}]);
		body.forEach((row, k) => {
			if (k === 0) out.push([{text: lead, color: c.muted}, ...row]);
			else if (!row.length) out.push(row);
			else out.push([{text: hang, ...(body[k - 1]!.at(-1)?.wrap !== undefined ? {chrome: true} : {})}, ...row]);
		});
	});
	return out;
};

// ---- tables

// A table drawn with box lines, its header bold and each column aligned as
// its divider says. Columns that don't fit are narrowed from the widest down,
// and their cells end in …
const tableRows = (table: Tokens.Table, width: number): Row[] => {
	const grid = [table.header, ...table.rows].map((cells, r) => cells.map(cell => styledText(cell.tokens, r === 0 ? {bold: true} : {})));
	const cols = table.header.length;
	const widths = Array.from({length: cols}, (_, i) => Math.max(1, ...grid.map(r => r[i]?.text.length ?? 0)));
	const room = width - (cols * 3 + 1);
	while (widths.reduce((a, b) => a + b, 0) > room && Math.max(...widths) > 3) widths[widths.indexOf(Math.max(...widths))]!--;
	const line = (l: string, m: string, r: string): Row => [{text: l + widths.map(w => '─'.repeat(w + 2)).join(m) + r, color: c.muted}];
	const row = (cells: Styled[]): Row => [
		...widths.flatMap((w, i): Span[] => {
			const cell = cells[i] ?? {text: '', look: []};
			const gap = Math.max(0, w - cell.text.length);
			const before = table.align[i] === 'right' ? gap : table.align[i] === 'center' ? Math.floor(gap / 2) : 0;
			return [
				{text: i === 0 ? '│ ' : ' │ ', color: c.muted},
				...(before ? [{text: ' '.repeat(before)}] : []),
				...cut(spansOf(cell.text, cell.look), w),
				...(gap > before ? [{text: ' '.repeat(gap - before)}] : []),
			];
		}),
		{text: ' │', color: c.muted},
	];
	return [line('┌', '┬', '┐'), row(grid[0]!), line('├', '┼', '┤'), ...grid.slice(1).map(row), line('└', '┴', '┘')];
};

// ---- blocks

const blockRow = (token: Token, width: number, context: Context): Row[] => {
	const t = token as MarkedToken;
	switch (t.type) {
		case 'space':
			// One or more blank lines between blocks.
			return [[]];
		case 'paragraph':
			return wrappedRows(styledText(t.tokens, context.look), width);
		case 'text':
			// A tight list item's text, which holds its inline tokens.
			return wrappedRows(styledText([t], context.look), width);
		case 'heading': {
			// The bar is layout, so a copy of a heading gives its words alone.
			const bar = t.depth <= 2 ? '▌ ' : '┃ ';
			return wrappedRows(styledText(t.tokens, {...context.look, bold: true, color: c.heading}), width - bar.length).map((r, i): Row => [
				{text: i === 0 ? bar : ' '.repeat(bar.length), color: c.heading, bold: true, chrome: true},
				...r,
			]);
		}
		case 'hr':
			return [[{text: '─'.repeat(Math.min(width, 6)), color: c.heading}]];
		case 'code':
			return codeRows(t, width);
		case 'blockquote':
			return blockRows(t.tokens, width - 2, {...context, look: {...context.look, italic: true}}).map((r): Row => [{text: '│ ', color: c.muted, chrome: true}, ...r]);
		case 'list':
			return listRows(t, width, context);
		case 'table':
			return tableRows(t, width);
		case 'def':
		case 'checkbox':
			// A link's definition shows nowhere; a task's box is drawn by its item.
			return [];
		default:
			// An HTML block, as written.
			return plainRows(t.raw.replace(/\n+$/, ''), width, context.look);
	}
};

// Blank lines before the first block or after the last are left out: the gap
// around a block is the business of whatever holds it.
const blockRows = (tokens: Token[], width: number, context: Context): Row[] => {
	let from = 0;
	let to = tokens.length;
	while (from < to && tokens[from]!.type === 'space') from++;
	while (to > from && tokens[to - 1]!.type === 'space') to--;
	return tokens.slice(from, to).flatMap(t => blockRow(t, width, context));
};

// marked's defaults read GitHub's flavour of Markdown. A line break inside a
// paragraph stays in its text, and is drawn as a line break, as the agent
// wrote it (and as Claude Code draws it), rather than joined into one line as
// a browser would.
export const markdownRows = (text: string, width: number): Row[] => blockRows(Lexer.lex(text), width, {depth: 0, look: {}});
