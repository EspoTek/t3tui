import {Lexer, type MarkedToken, type Token, type Tokens} from 'marked';
import {common, createLowlight} from 'lowlight';
import {decodeHTMLStrict} from 'entities/decode';
import stringWidth from 'string-width';
import {c, reply, syntax} from './theme.ts';
import {wrapText} from './ui.tsx';
import {markdownOpens} from './links.ts';
import {expandRowTabs, type Row, type Span} from './rows.ts';

// Agent replies and plans. marked, the parser Claude Code uses, reads the
// Markdown as GitHub does, and this file turns its tokens into terminal rows
// (see rows.ts), each one row tall.
//
// The look is the "Amber command deck" (colours in theme.ts `reply`), picked
// from proposals drawn over real replies. It is built around what a person
// reads a reply for, not around Markdown's marks:
// - The opening outcome sits on a faint green band, when the reply has more
//   than one block.
// - Sections stand out in amber and gold. Agents mark them with **bold**
//   lead-ins far more often than with # headings, so a bold line of its own is
//   drawn as a heading (behind ▸), and a bold lead-in ending in a colon is
//   drawn in gold.
// - A paragraph that asks you something becomes an amber card with a
//   ? QUESTION badge, its question sentence picked out in gold.
// - `code` is a quiet slate-cyan with nothing behind it, because agents put
//   hashes, branches and paths in backticks and those are rarely what a
//   person needs to read first.
// - The ★ Insight aside that Claude Code's Explanatory output style writes
//   (framed by two backticked rules) is lifted out before parsing and drawn
//   on a recessed panel, so its closing rule can't fall into the last bullet.
// Fenced code is coloured by highlight.js (through lowlight) in Claude Code's
// colours; tables are drawn in box lines; a link t3tui can open (see
// links.ts) is underlined in the accent colour and carries its target, so a
// click on it can be followed. Bars, badges and the padding of a band are
// chrome, so a copy gives the text alone. A paragraph is wrapped on the text
// it shows, so a link counts only its text towards the width, and a style
// split by the wrap keeps its look on both rows.

// How a character is drawn: a span without its text. A character marked as
// chrome is drawn but left out of a copy.
type Look = Omit<Span, 'text' | 'wrap'>;
const sameLook = (a: Look, b: Look) =>
	a === b ||
	(a.color === b.color &&
		a.backgroundColor === b.backgroundColor &&
		a.bold === b.bold &&
		a.italic === b.italic &&
		a.underline === b.underline &&
		a.strikethrough === b.strikethrough &&
		a.dimColor === b.dimColor &&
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

// A row on a band of colour out to `width`: the prefix (a bar, a badge), then
// the row with the band behind whatever has no background of its own, then
// chrome padding to the edge. The padding takes over the row's wrap mark, as
// the row's last span.
const banded = (prefix: Span[], row: Row, width: number, bg: string): Row => {
	const wrap = row.at(-1)?.wrap;
	const body = row.map(({wrap: _wrap, ...s}) => ({...s, backgroundColor: s.backgroundColor ?? bg}));
	const used = [...prefix, ...body].reduce((n, s) => n + s.text.length, 0);
	return [...prefix, ...body, {text: ' '.repeat(Math.max(0, width - used)), backgroundColor: bg, chrome: true, ...(wrap === undefined ? {} : {wrap})}];
};

// ---- the ★ Insight aside

// Claude Code's Explanatory output style frames an insight with two lines of
// code: "`★ Insight ───…`" and "`───…`". Markdown would read the closing line
// as part of the last bullet above it, so the aside is cut out of the source
// before it is parsed. An opening line with no closing line yet (a reply still
// arriving) is left in place until the closing line comes.
const INSIGHT_OPEN = /^\s*`?★\s*Insight\s*[─━—-]{3,}`?\s*$/;
const INSIGHT_CLOSE = /^\s*`?[─━—-]{10,}`?\s*$/;

type Segment = {kind: 'markdown' | 'insight'; text: string};

const splitInsights = (source: string): Segment[] => {
	const lines = source.split('\n');
	const segments: Segment[] = [];
	let buf: string[] = [];
	let fence = false;
	const flush = () => {
		if (buf.length) segments.push({kind: 'markdown', text: buf.join('\n')});
		buf = [];
	};
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		if (/^\s*(?:```|~~~)/.test(line)) fence = !fence;
		if (!fence && INSIGHT_OPEN.test(line)) {
			const end = lines.findIndex((l, j) => j > i && INSIGHT_CLOSE.test(l));
			if (end !== -1) {
				flush();
				segments.push({kind: 'insight', text: lines.slice(i + 1, end).join('\n')});
				i = end;
				continue;
			}
		}
		buf.push(line);
	}
	flush();
	return segments;
};

// ---- inline text

// Where a run of blocks sits: how deep in lists, the look its text starts
// from, and the colours **bold** and `code` take there.
type Context = {depth: number; look: Look; insight?: boolean; strong?: string; code?: string};

// Inline tokens as the text they show, with a look for each UTF-16 unit of it.
type Styled = {text: string; look: Look[]};
const add = (out: Styled, text: string, look: Look) => {
	out.text += text;
	for (let i = 0; i < text.length; i++) out.look.push(look);
};

const linked = (look: Look, href: string): Look => (markdownOpens(href) ? {...look, underline: true, color: c.accent, link: href} : {...look, underline: true});

const styledText = (tokens: Token[], look: Look, cx: Context, out: Styled = {text: '', look: []}): Styled => {
	const code = cx.code ?? (cx.insight ? reply.insightCode : reply.code);
	const strong = cx.strong ?? (cx.insight ? reply.insightStrong : reply.strong);
	for (const token of tokens) {
		const t = token as MarkedToken;
		switch (t.type) {
			case 'text':
				// In a tight list item, the item's text is a token holding its inline tokens.
				// marked leaves named entities such as &amp; for HTML to decode, and
				// turns & into &amp; when the text also has a numbered one, so a
				// terminal decodes them itself. Only an entity that ends in ; counts,
				// as in CommonMark, so "?a=1&copy=2" in a sentence stays as written.
				if (t.tokens) styledText(t.tokens, look, cx, out);
				else add(out, decodeHTMLStrict(t.text), look);
				break;
			case 'escape':
				add(out, t.text, look);
				break;
			case 'strong':
				// Bold inside a link keeps the link's colour.
				styledText(t.tokens, {...look, bold: true, color: look.link ? look.color : strong}, cx, out);
				break;
			case 'em':
				styledText(t.tokens, {...look, italic: true}, cx, out);
				break;
			case 'del':
				styledText(t.tokens, {...look, strikethrough: true}, cx, out);
				break;
			case 'codespan':
				add(out, t.text, {...look, color: code});
				break;
			case 'br':
				add(out, '\n', look);
				break;
			case 'link':
				styledText(t.tokens, linked(look, t.href), cx, out);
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
		spans.push({...look[at]!, text: text.slice(at, end)});
		at = end;
	}
	return spans;
};

const wrappedRows = ({text, look}: Styled, width: number): Row[] => wrapMarked(text, look, width).map(l => wrapping(spansOf(l.text, l.mark), l.wrap));
const plainRows = (text: string, width: number, look: Look): Row[] => wrappedRows({text, look: new Array<Look>(text.length).fill(look)}, width);

// ---- what a paragraph is for

// The words a run of inline tokens shows, without code: enough to judge
// whether it asks a question or is short enough to be a heading.
const proseOf = (tokens: Token[]): string => {
	let s = '';
	for (const token of tokens) {
		const t = token as MarkedToken;
		if (t.type === 'text') s += t.tokens ? proseOf(t.tokens) : decodeHTMLStrict(t.text);
		else if (t.type === 'escape') s += t.text;
		else if (t.type === 'strong' || t.type === 'em' || t.type === 'del' || t.type === 'link') s += proseOf(t.tokens);
		else if (t.type === 'br') s += '\n';
	}
	return s;
};

// A sentence ending in ? (perhaps inside a closing quote or bracket). A ? in
// a web address or in code doesn't count.
const asks = (tokens: Token[]): boolean => /\?(?:["')\]”’])?(?:\s|$)/.test(proseOf(tokens));

// The question sentences of a paragraph in the question look, leaving links
// and code as they are.
const questionsPicked = (styled: Styled, question: Look): Styled => {
	const look = styled.look.slice();
	const sentence = /[^.!?\n]+[.!?]+(?:["')\]”’])?/g;
	for (let m: RegExpExecArray | null; (m = sentence.exec(styled.text)) !== null; ) {
		if (!/\?(?:["')\]”’])?$/.test(m[0])) continue;
		let start = m.index;
		while (start < m.index + m[0].length && /\s/.test(styled.text[start]!)) start++;
		for (let i = start; i < m.index + m[0].length; i++) {
			const at = look[i]!;
			if (!at.link && at.color !== reply.code && at.color !== reply.insightCode) look[i] = {...at, ...question};
		}
	}
	return {text: styled.text, look};
};

// What a top-level paragraph that opens with **bold** is: a bold line of its
// own is a heading; a bold line with the paragraph carrying on under it is a
// heading over that paragraph; bold ending in a colon that runs into the
// sentence is a section's lead-in. Bold longer than a heading would be (72
// characters) is just emphasis.
type Shape = {kind: 'heading'; heading: Tokens.Strong} | {kind: 'headed'; heading: Tokens.Strong; rest: Token[]} | {kind: 'lead-in'; lead: Tokens.Strong; rest: Token[]} | {kind: 'plain'};

const shapeOf = (tokens: Token[]): Shape => {
	const first = tokens[0] as MarkedToken | undefined;
	if (first?.type !== 'strong') return {kind: 'plain'};
	const words = proseOf(first.tokens);
	if (!words || words.length > 72 || words.includes('\n')) return {kind: 'plain'};
	if (tokens.slice(1).every(t => t.type === 'text' && /^\s*$/.test((t as Tokens.Text).text))) return {kind: 'heading', heading: first};
	const second = tokens[1] as MarkedToken | undefined;
	if (second?.type === 'text' && second.text.startsWith('\n')) {
		const after = second.text.replace(/^\n+/, '');
		return {kind: 'headed', heading: first, rest: after ? [{...second, text: after, tokens: undefined} as Tokens.Text, ...tokens.slice(2)] : tokens.slice(2)};
	}
	if (words.trimEnd().endsWith(':')) return {kind: 'lead-in', lead: first, rest: tokens.slice(1)};
	return {kind: 'plain'};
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

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// A line of code wrapped to a width in terminal columns, so a command you are
// meant to run is there to the end. It breaks at the last space that fits, or
// mid-word where there is none. Unlike wrapText it keeps every other space,
// since an indent or a run of spaces is part of the code: the one space a break
// takes out is in the row's wrap mark, so a copy gives the line back exactly.
// Copying trims the blanks before such a space, so a space after another blank
// is no place to break.
const wrappedCode = (line: Row, width: number): Row[] => {
	if (line.reduce((n, s) => n + stringWidth(s.text), 0) <= width) return [line];
	const cells = line.flatMap(({text, ...look}) => [...graphemes.segment(text)].map(({segment}) => ({text: segment, look, width: stringWidth(segment)})));
	// Blanks that pad a line out past the edge would wrap onto an empty row.
	while (cells.length && /^\s+$/.test(cells.at(-1)!.text)) cells.pop();
	const rows: Row[] = [];
	const push = (from: number, to: number, wrap: string | undefined) => {
		const row = cells.slice(from, to);
		rows.push(wrapping(spansOf(row.map(c => c.text).join(''), row.flatMap(c => new Array<Look>(c.text.length).fill(c.look))), wrap));
	};
	let start = 0;
	let space = -1;
	let used = 0;
	for (let i = 0; i < cells.length; i++) {
		if (i > start && cells[i]!.text === ' ' && /\S/.test(cells[i - 1]!.text)) space = i;
		used += cells[i]!.width;
		if (used <= width || i === start) continue;
		const at = space === -1 ? i : space;
		push(start, at, space === -1 ? '' : ' ');
		start = space === -1 ? at : at + 1;
		// Measured again from the new row's first cell.
		i = start - 1;
		space = -1;
		used = 0;
	}
	push(start, cells.length, undefined);
	return rows;
};

// A fenced block: with a language highlight.js knows, coloured as Claude Code
// colours it; with one it doesn't, in the code's own foreground; with none,
// all in the colour of `code` in a sentence. Each line sits behind a
// two-column gutter and wraps at the edge. Tabs are expanded first, so a
// tab-indented line is measured as wide as it is drawn.
const codeRows = (code: Tokens.Code, width: number): Row[] => {
	const lang = code.lang ?? '';
	const word = /^[\w.+#-]+/.exec(lang)?.[0] ?? '';
	const lines =
		!lang && code.codeBlockStyle !== 'indented'
			? code.text.split('\n').map((line): Row => (line ? [{text: line, color: reply.code}] : []))
			: highlightedLines(code.text, lowlight.registered(lang) ? lang : lowlight.registered(word) ? word : 'plaintext');
	return lines.flatMap(line => wrappedCode(expandRowTabs(line), width - 2).map((row): Row => [{text: '  ', chrome: true, code: code.text}, ...row]));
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

// Each item behind its bullet, number or task box (☒ done, ☐ not yet), with
// the rows under its first indented to line up with its text. **Bold** in an
// item, usually its label, is a bright mint. The indent of a row that carries
// on a wrapped line is only layout, so a copy leaves it out; a row that starts
// a line of its own keeps it, so a nested list is copied nested. Inside the
// Insight panel the bullets and indents carry the panel's background.
const listRows = (list: Tokens.List, width: number, cx: Context): Row[] => {
	const first = list.start === '' ? 1 : list.start;
	const last = first + list.items.length - 1;
	const number = (n: number) => (cx.depth === 1 && first >= 1 ? letters(n) : cx.depth === 2 && first >= 1 && last <= 3999 ? roman(n) : String(n));
	const markers = list.items.map((item, i) => {
		const box = item.task ? (item.checked ? '☒' : '☐') : '';
		return list.ordered ? `${number(first + i)}.${box ? ` ${box}` : ''}` : box || '•';
	});
	const room = Math.max(...markers.map(m => m.length));
	const bullet = cx.insight ? reply.insightEdge : reply.muted;
	const bg = cx.look.backgroundColor === undefined ? {} : {backgroundColor: cx.look.backgroundColor};
	const out: Row[] = [];
	list.items.forEach((item, i) => {
		if (i > 0 && list.loose) out.push([]);
		const lead = `${markers[i]!.padStart(room)} `;
		const hang = ' '.repeat(lead.length);
		const body = blockRows(item.tokens, Math.max(10, width - lead.length), {...cx, depth: cx.depth + 1, strong: cx.insight ? reply.insightStrong : reply.itemStrong});
		if (!body.length) out.push([{text: lead.trimEnd(), color: bullet, ...bg}]);
		body.forEach((row, k) => {
			if (k === 0) out.push([{text: lead, color: bullet, ...bg}, ...row]);
			else if (!row.length) out.push(row);
			else out.push([{text: hang, ...bg, ...(body[k - 1]!.at(-1)?.wrap !== undefined ? {chrome: true} : {})}, ...row]);
		});
	});
	return out;
};

// ---- tables

// A table drawn with quiet box lines and a bold gold header. Each column is
// aligned as its divider says, and a column the divider leaves unaligned whose
// cells are all figures (64, ~26M, 11%) is aligned right.
//
// A table too wide for the width keeps all its text: its cells wrap inside
// their columns, as GitHub and Claude Code wrap them. Each column gets room for
// its longest word, and the width left over goes to the columns in proportion
// to how much more they need to show their longest line whole. A column whose
// longest word won't fit either is narrowed from the widest down, and its words
// break mid-word. Once any row runs over more than one line, a rule is drawn
// between rows, so you can tell where one row ends and the next begins.
const FIGURE = /^[~≈<>]?[$€£]?\d[\d.,]*[kKmMbB%]?$/;
const longest = (parts: string[]) => Math.max(1, ...parts.map(p => p.length));
const columnWidths = (grid: Styled[][], cols: number, room: number): number[] => {
	const column = (i: number) => grid.map(r => r[i]?.text ?? '');
	const whole = Array.from({length: cols}, (_, i) => longest(column(i).flatMap(t => t.split('\n'))));
	const fits = whole.reduce((a, b) => a + b, 0);
	if (fits <= room) return whole;
	const widths = Array.from({length: cols}, (_, i) => longest(column(i).flatMap(t => t.split(/[ \n]+/))));
	const spare = room - widths.reduce((a, b) => a + b, 0);
	if (spare <= 0) {
		while (widths.reduce((a, b) => a + b, 0) > room && Math.max(...widths) > 1) widths[widths.indexOf(Math.max(...widths))]!--;
		return widths;
	}
	const want = whole.map((w, i) => w - widths[i]!);
	const wanted = want.reduce((a, b) => a + b, 0);
	const share = want.map(n => (spare * n) / wanted);
	share.forEach((s, i) => (widths[i]! += Math.floor(s)));
	// The columns left furthest short of their share get the odd columns over.
	const order = share.map((s, i) => ({i, rest: s - Math.floor(s)})).sort((a, b) => b.rest - a.rest);
	for (let left = room - widths.reduce((a, b) => a + b, 0), k = 0; left > 0; left--, k++) widths[order[k % cols]!.i]!++;
	return widths;
};
const tableRows = (table: Tokens.Table, width: number, cx: Context): Row[] => {
	const grid = [table.header, ...table.rows].map((cells, r) => cells.map(cell => styledText(cell.tokens, r === 0 ? {bold: true, color: reply.label} : cx.look, cx)));
	const cols = table.header.length;
	const widths = columnWidths(grid, cols, width - (cols * 3 + 1));
	const align = widths.map((_, i) => {
		if (table.align[i]) return table.align[i];
		const figures = grid.slice(1).map(r => (r[i]?.text ?? '').trim()).filter(Boolean);
		return figures.length && figures.every(v => FIGURE.test(v)) ? 'right' : 'left';
	});
	const line = (l: string, m: string, r: string): Row => [{text: l + widths.map(w => '─'.repeat(w + 2)).join(m) + r, color: reply.tableLine}];
	// A row of the table as the terminal rows its tallest cell needs.
	const rows = (cells: Styled[]): Row[] => {
		const wrapped = widths.map((w, i) => {
			const cell = cells[i] ?? {text: '', look: []};
			return wrapMarked(cell.text, cell.look, w).map(l => ({text: l.text, spans: spansOf(l.text, l.mark)}));
		});
		const height = Math.max(...wrapped.map(lines => lines.length));
		return Array.from({length: height}, (_, k): Row => [
			...widths.flatMap((w, i): Span[] => {
				const part = wrapped[i]![k] ?? {text: '', spans: []};
				const gap = Math.max(0, w - part.text.length);
				const before = align[i] === 'right' ? gap : align[i] === 'center' ? Math.floor(gap / 2) : 0;
				return [
					{text: i === 0 ? '│ ' : ' │ ', color: reply.tableLine},
					...(before ? [{text: ' '.repeat(before)}] : []),
					...part.spans,
					...(gap > before ? [{text: ' '.repeat(gap - before)}] : []),
				];
			}),
			{text: ' │', color: reply.tableLine},
		]);
	};
	const body = grid.slice(1).map(rows);
	const between = body.some(r => r.length > 1) ? [line('├', '┼', '┤')] : [];
	return [line('┌', '┬', '┐'), ...rows(grid[0]!), line('├', '┼', '┤'), ...body.flatMap((r, i) => (i ? [...between, ...r] : r)), line('└', '┴', '┘')];
};

// ---- headings and paragraphs

// A heading in bold amber behind its bar: ▌ for a # or ## heading, ┃ further
// down, ▸ for a bold line standing in for one. The bar is chrome, so a copy
// of a heading gives its words alone.
const headingRows = (tokens: Token[], width: number, bar: string, cx: Context): Row[] =>
	wrappedRows(styledText(tokens, {...cx.look, bold: true, color: reply.heading}, {...cx, strong: reply.heading}), width - bar.length).map((r, i): Row => [
		{text: i === 0 ? bar : ' '.repeat(bar.length), color: reply.heading, bold: true, chrome: true},
		...r,
	]);

// A paragraph that asks you something, as an amber card: a ? QUESTION badge
// above it, an amber bar beside it, and the question sentence picked out in
// gold. The badge's row is all chrome and is marked as running straight on
// into the next row, so a copy gives the paragraph with no blank line above.
const questionRows = (tokens: Token[], shape: Shape, width: number, cx: Context): Row[] => {
	const bg = reply.questionBg;
	const bar: Span = {text: '▌ ', color: reply.questionEdge, backgroundColor: bg, bold: true, chrome: true};
	const inCard: Context = {...cx, strong: reply.questionStrong};
	let styled: Styled;
	if (shape.kind === 'lead-in') {
		styled = styledText(shape.lead.tokens, {bold: true, color: reply.questionLabel, backgroundColor: bg}, {...inCard, strong: reply.questionLabel});
		styledText(shape.rest, {color: reply.questionText, backgroundColor: bg}, inCard, styled);
	} else styled = styledText(tokens, {color: reply.questionText, backgroundColor: bg}, inCard);
	styled = questionsPicked(styled, {bold: true, color: reply.question, backgroundColor: bg});
	const badge = wrapping(banded([bar, {text: ' ? QUESTION ', color: reply.questionBadgeText, backgroundColor: reply.questionEdge, bold: true, chrome: true}], [], width, bg), '');
	return [badge, ...wrappedRows(styled, width - bar.text.length - 1).map(r => banded([bar], r, width, bg))];
};

// The opening outcome on its band, behind a green edge.
const leadRows = (tokens: Token[], width: number, cx: Context): Row[] => {
	const edge: Span = {text: '▎ ', color: reply.leadEdge, backgroundColor: reply.leadBg, chrome: true};
	const styled = styledText(tokens, {color: reply.leadText, backgroundColor: reply.leadBg}, {...cx, strong: reply.leadStrong});
	return wrappedRows(styled, width - edge.text.length - 1).map(r => banded([edge], r, width, reply.leadBg));
};

// A paragraph at the top level of a reply is drawn for what it is: a question
// to you, a bold heading, a section's lead-in or the opening outcome. Inside a
// list or the Insight panel, a paragraph is just text.
const paragraphRows = (tokens: Token[], width: number, cx: Context, opening: boolean): Row[] => {
	if (cx.depth === 0 && !cx.insight) {
		const shape = shapeOf(tokens);
		if (shape.kind !== 'heading' && asks(tokens)) return questionRows(tokens, shape, width, cx);
		if (shape.kind === 'heading') return headingRows(shape.heading.tokens, width, '▸ ', cx);
		if (shape.kind === 'headed') return [...headingRows(shape.heading.tokens, width, '▸ ', cx), ...wrappedRows(styledText(shape.rest, cx.look, cx), width)];
		if (shape.kind === 'lead-in') {
			const styled = styledText(shape.lead.tokens, {...cx.look, bold: true, color: reply.label}, {...cx, strong: reply.label});
			return wrappedRows(styledText(shape.rest, cx.look, cx, styled), width);
		}
		if (opening) return leadRows(tokens, width, cx);
	}
	return wrappedRows(styledText(tokens, cx.look, cx), width);
};

const blockRow = (token: Token, width: number, cx: Context, opening: boolean): Row[] => {
	const t = token as MarkedToken;
	switch (t.type) {
		case 'space':
			// One or more blank lines between blocks.
			return [[]];
		case 'paragraph':
			return paragraphRows(t.tokens, width, cx, opening);
		case 'text':
			// A tight list item's text, which holds its inline tokens.
			return wrappedRows(styledText([t], cx.look, cx), width);
		case 'heading':
			return headingRows(t.tokens, width, t.depth <= 2 ? '▌ ' : '┃ ', cx);
		case 'hr':
			return [[{text: '─'.repeat(Math.min(width, 8)), color: reply.heading}]];
		case 'code':
			return codeRows(t, width);
		case 'blockquote':
			return blockRows(t.tokens, width - 2, {...cx, look: {...cx.look, italic: true}}).map((r): Row => [{text: '│ ', color: reply.muted, chrome: true}, ...r]);
		case 'list':
			return listRows(t, width, cx);
		case 'table':
			return tableRows(t, width, cx);
		case 'def':
		case 'checkbox':
			// A link's definition shows nowhere; a task's box is drawn by its item.
			return [];
		default:
			// An HTML block, as written.
			return plainRows(t.raw.replace(/\n+$/, ''), width, cx.look);
	}
};

// Blank lines before the first block or after the last are left out: the gap
// around a block is the business of whatever holds it. `opening` is the index
// of the block that is the reply's opening outcome, if there is one here.
const blockRows = (tokens: Token[], width: number, cx: Context, opening = -1): Row[] => {
	let from = 0;
	let to = tokens.length;
	while (from < to && tokens[from]!.type === 'space') from++;
	while (to > from && tokens[to - 1]!.type === 'space') to--;
	const out: Row[] = [];
	for (let i = from; i < to; i++) out.push(...blockRow(tokens[i]!, width, cx, i === opening));
	return out;
};

// The ★ Insight aside on its recessed panel, its title in quiet italic (part
// of the text, so a copy keeps it) and its bar as chrome.
const insightRows = (body: string, width: number): Row[] => {
	const bg = reply.insightBg;
	const bar: Span = {text: '│ ', color: reply.insightEdge, backgroundColor: bg, chrome: true};
	const inner = blockRows(Lexer.lex(body), Math.max(12, width - bar.text.length - 1), {
		depth: 0,
		look: {color: reply.insightText, backgroundColor: bg},
		insight: true,
		strong: reply.insightStrong,
		code: reply.insightCode,
	});
	return [banded([bar], [{text: '★ Insight', color: reply.insightTitle, backgroundColor: bg, italic: true}], width, bg), ...inner.map(r => banded([bar], r, width, bg))];
};

// marked's defaults read GitHub's flavour of Markdown. A line break inside a
// paragraph stays in its text, and is drawn as a line break, as the agent
// wrote it (and as Claude Code draws it), rather than joined into one line as
// a browser would. The opening outcome is the reply's first paragraph (or the
// one under a first heading), and only when the reply has more than that one
// block, so a one-line progress note isn't put on a band.
export const markdownRows = (text: string, width: number): Row[] => {
	const segments = splitInsights(text).filter(s => s.text.trim());
	const out: Row[] = [];
	segments.forEach((segment, n) => {
		if (out.length) out.push([]);
		if (segment.kind === 'insight') {
			out.push(...insightRows(segment.text, width));
			return;
		}
		const tokens = Lexer.lex(segment.text);
		let opening = -1;
		if (n === 0) {
			const blocks = tokens.map((t, i) => ({t, i})).filter(b => b.t.type !== 'space');
			if (blocks.length > 1 || segments.length > 1) {
				if (blocks[0]?.t.type === 'paragraph') opening = blocks[0].i;
				else if (blocks[0]?.t.type === 'heading' && blocks[1]?.t.type === 'paragraph') opening = blocks[1].i;
			}
		}
		out.push(...blockRows(tokens, width, {depth: 0, look: {}}, opening));
	});
	return out;
};
