import {lexer, type Token, type Tokens} from 'marked';

// Markdown as plain words, on one line.
export const plain = (markdown: string): string =>
	markdown
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/(\*\*|__)(?=\S)([^]*?\S)\1/g, '$2')
		.replace(/(^|[\s(])[*_](?=\S)([^*_\n]*\S)[*_](?=$|[\s).,;:!?])/g, '$1$2')
		.replace(/`+/g, '')
		.replace(/\s+/g, ' ')
		.trim();

// The ★ Insight asides some agents put in a reply, which are never its point.
const withoutAsides = (text: string) => text.replace(/`★[^`\n]*`[^]*?`─{5,}`/g, '');

// Where a sentence ends: a full stop with a capital, a digit or an opening mark
// after it, so that "0.5 A", "e.g. this" and "backend.ts" don't end one.
const SENTENCE = /[.!?…](?:["”’)]*)(?=\s+["“‘(]?[\p{Lu}\d]|\s*$)/u;
const SHORT = 40;
// Where a text has got to: its last sentence, which in a progress note is what
// comes next.
export const lastSentence = (markdown: string): string => {
	const text = plain(lexer(withoutAsides(markdown)).filter(t => t.type === 'paragraph' || t.type === 'text').at(-1)?.raw ?? markdown);
	let start = 0;
	for (;;) {
		const at = SENTENCE.exec(text.slice(start));
		if (!at || start + at.index + at[0].length >= text.trimEnd().length) return text.slice(start).trim();
		start += at.index + at[0].length;
	}
};
// What a reply comes to, for one line of news: its first sentence, with the one
// after it when that is only a word or two ("Done.").
export const headline = (markdown: string): string => {
	const blocks = lexer(withoutAsides(markdown)).filter(t => t.type !== 'space' && t.type !== 'hr');
	const first = blocks.find(t => t.type === 'paragraph' || t.type === 'text' || t.type === 'list' || t.type === 'blockquote') ?? blocks[0];
	if (!first) return '';
	const text = plain(first.type === 'list' ? ((first as Tokens.List).items[0]?.text.split('\n')[0] ?? '') : first.raw.replace(/^>\s?/gm, ''));
	let end = 0;
	while (end < text.length && end < SHORT) {
		const at = SENTENCE.exec(text.slice(end));
		if (!at) return text;
		end += at.index + at[0].length;
	}
	return text.slice(0, end).trim();
};

// A table in a reply, with what names it: the heading or bold line above it,
// or the line that leads into it. Null when nothing does.
export type Table = {title: string | null; columns: string[]; rows: string[][]};
const bold = (t: Token): string | null => {
	const text = t.raw.trim();
	return /^\*\*[^*]+\*\*[.:]?$/.test(text) ? text : (/^\*\*([^*]+)\*\*/.exec(text)?.[1] ?? null);
};
// Too little to tell one table from another: a list number, "Yes", "Note".
const vague = (name: string) => name.replace(/[^\p{L}]/gu, '').length < 5;
export const tablesIn = (markdown: string): Table[] => {
	const out: Table[] = [];
	let heading: string | null = null;
	let lead: string | null = null;
	for (const t of lexer(withoutAsides(markdown))) {
		if (t.type === 'heading') {
			heading = plain((t as Tokens.Heading).text);
			lead = null;
		} else if (t.type === 'paragraph' || t.type === 'text') {
			lead = plain(bold(t) ?? '') || null;
			// "Here are the numbers:" names the table under it, if nothing better does.
			const last = plain(t.raw);
			if (lead === null && /:$/.test(last) && last.length <= 70) lead = last;
		} else if (t.type === 'table') {
			const table = t as Tokens.Table;
			const name = [lead, heading].find((x): x is string => x !== null && !vague(x)) ?? null;
			out.push({title: name && name.replace(/[.:]$/, '').replace(/^\d+[.)]\s+/, ''), columns: table.header.map(x => x.text), rows: table.rows.map(r => r.map(x => x.text))});
			lead = null;
		}
	}
	return out;
};

// Cells as a Markdown table.
export const tableText = (columns: string[], rows: string[][]): string => {
	const row = (cells: string[]) => `| ${cells.map(x => x.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
	return [row(columns), row(columns.map(() => '---')), ...rows.map(row)].join('\n');
};
