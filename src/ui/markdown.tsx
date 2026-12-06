import {c} from './theme.ts';
import {trunc, wrapText} from './ui.tsx';
import {linkTarget} from './links.ts';
import {expandTabs, type Row, type Span} from './rows.ts';

// Enough Markdown for agent replies, drawn the way Claude Code does: headings
// and **bold** in bold, `code` in the accent colour, fenced blocks unwrapped in
// grey, bullets as •, links as their text. A link t3tui can open (see
// links.ts) is underlined in the accent colour and carries its target, so a
// click on it can be followed; any other link is underlined only. Styling
// carries across wrapped lines, so a bold phrase or a link split by the wrap
// keeps its look on both rows. The result is a list of terminal rows (see
// rows.ts), each one row tall.

type State = {bold: boolean; code: boolean};

const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)/;

// A line with its links replaced by their text, and for each character of link
// text, where its link goes. Links are only read outside `code`, which starts
// from `code` and is toggled by each backtick met outside a link.
type Links = (string | undefined)[];
const resolveLinks = (line: string, code: boolean): {text: string; link: Links} => {
	let text = '';
	const link: Links = [];
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		const m = !code && ch === '[' ? LINK.exec(line.slice(i)) : null;
		if (m) {
			text += m[1]!;
			for (let k = 0; k < m[1]!.length; k++) link.push(m[2]!);
			i += m[0].length - 1;
			continue;
		}
		if (ch === '`') code = !code;
		text += ch;
		link.push(undefined);
	}
	return {text, link};
};

// The spans of one row of text: backticks toggle code and ** toggles bold,
// both carried in `state` from row to row. Link text is shown as it is.
const styled = (text: string, link: Links, state: State, bold = false): Span[] => {
	const spans: Span[] = [];
	let buf = '';
	let target: string | undefined;
	const flush = () => {
		if (buf) {
			const opens = target !== undefined && linkTarget(target) !== null;
			spans.push({text: buf, bold: state.bold || bold, color: state.code || opens ? c.accent : undefined, underline: target !== undefined, ...(opens ? {link: target} : {})});
		}
		buf = '';
	};
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (link[i] !== target) {
			flush();
			target = link[i];
		}
		const underline = target !== undefined;
		if (!underline && ch === '`') {
			flush();
			state.code = !state.code;
			continue;
		}
		if (!underline && !state.code && ch === '*' && text[i + 1] === '*' && link[i + 1] === undefined) {
			flush();
			state.bold = !state.bold;
			i++;
			continue;
		}
		buf += ch;
	}
	flush();
	return spans;
};

// One already-wrapped line of Markdown source as spans.
const inline = (line: string, state: State, bold = false): Span[] => {
	const {text, link} = resolveLinks(line, state.code);
	return styled(text, link, state, bold);
};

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

// A run of Markdown text wrapped on the text it shows, so a link counts only
// its text towards the width and stays underlined on both sides of a break.
const wrapped = (source: string, width: number, state: State, bold = false): Span[][] => {
	const {text, link} = resolveLinks(source, false);
	return wrapMarked(text, link, width).map(l => wrapping(styled(l.text, l.mark, state, bold), l.wrap));
};

// `chrome` is for a prefix that is only layout: the indent under a bullet, a quote's bar.
const prefixed = (prefix: string, spans: Span[], chrome = false): Row => [{text: prefix, color: c.muted, ...(chrome ? {chrome} : {})}, ...spans];

// ---- tables

const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const cellsOf = (line: string) =>
	line
		.trim()
		.replace(/^\|/, '')
		.replace(/\|$/, '')
		.split('|')
		.map(cell => cell.trim());
// Markdown links count only their text towards the width.
const visible = (line: string) => line.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1');
// What a cell shows once its **bold** and `code` markers are drawn as styles.
const shown = (cell: string) => visible(cell).replace(/\*\*|`/g, '');

// A Markdown table drawn with box lines, its header bold. Columns that don't
// fit are narrowed from the widest down, and their cells end in …
const tableRows = (rows: string[][], width: number): Row[] => {
	const cols = Math.max(...rows.map(r => r.length));
	const widths = Array.from({length: cols}, (_, i) => Math.max(1, ...rows.map(r => shown(r[i] ?? '').length)));
	const room = width - (cols * 3 + 1);
	while (widths.reduce((a, b) => a + b, 0) > room && Math.max(...widths) > 3) widths[widths.indexOf(Math.max(...widths))]!--;
	const line = (l: string, m: string, r: string): Row => [{text: l + widths.map(w => '─'.repeat(w + 2)).join(m) + r, color: c.muted}];
	const row = (r: string[], header: boolean): Row => [
		...widths.flatMap((w, i): Span[] => {
			const cell = r[i] ?? '';
			const fits = shown(cell).length <= w;
			return [
				{text: i === 0 ? '│ ' : ' │ ', color: c.muted},
				...(fits ? inline(cell, {bold: false, code: false}, header) : [{text: trunc(shown(cell), w), bold: header}]),
				{text: ' '.repeat(Math.max(0, w - Math.min(w, shown(cell).length)))},
			];
		}),
		{text: ' │', color: c.muted},
	];
	return [line('┌', '┬', '┐'), row(rows[0]!, true), line('├', '┼', '┤'), ...rows.slice(1).map(r => row(r, false)), line('└', '┴', '┘')];
};

export const markdownRows = (text: string, width: number): Row[] => {
	const out: Row[] = [];
	let fence = false;
	const all = text.split('\n');
	for (let n = 0; n < all.length; n++) {
		const raw = all[n]!;
		// A header row followed by a |---| divider starts a table.
		if (!fence && isRow(raw) && isDivider(all[n + 1] ?? '')) {
			const rows = [cellsOf(raw)];
			n += 2;
			while (n < all.length && isRow(all[n]!)) rows.push(cellsOf(all[n++]!));
			n--;
			out.push(...tableRows(rows, width));
			continue;
		}
		if (/^\s*```/.test(raw)) {
			fence = !fence;
			continue;
		}
		if (fence) {
			// Tabs are expanded before the line is cut, so a tab-indented line
			// that is too long ends in … at the edge like any other.
			const line = trunc(expandTabs('  ' + raw), width);
			out.push([{text: line.slice(0, 2), color: c.muted, chrome: true}, {text: line.slice(2), color: c.muted}]);
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
		const bullet = /^(\s*)[-*]\s+(.*)$/.exec(raw);
		const numbered = /^(\s*)(\d+\.)\s+(.*)$/.exec(raw);
		const quote = /^>\s?(.*)$/.exec(raw);
		const state = {bold: false, code: false};
		if (/^\s*(---|\*\*\*|___)\s*$/.test(raw)) {
			out.push([{text: '─'.repeat(Math.min(width, 40)), color: c.rule}]);
		} else if (heading) {
			out.push(...wrapped(heading[2]!, width, state, true));
		} else if (bullet || numbered) {
			const indent = (bullet ? bullet[1]! : numbered![1]!).length;
			const marker = bullet ? '• ' : `${numbered![2]} `;
			const body = bullet ? bullet[2]! : numbered![3]!;
			const lead = ' '.repeat(indent) + marker;
			wrapped(body, Math.max(10, width - lead.length), state).forEach((spans, i) => out.push(prefixed(i === 0 ? lead : ' '.repeat(lead.length), spans, i > 0)));
		} else if (quote) {
			for (const spans of wrapped(quote[1]!, width - 2, state)) out.push(prefixed('│ ', spans, true));
		} else if (raw.trim() === '') {
			out.push([]);
		} else {
			out.push(...wrapped(raw, width, state));
		}
	}
	return out;
};
