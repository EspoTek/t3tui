import {lexer, type Tokens} from 'marked';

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
// What a reply opens with: its first paragraph, in plain words.
const opening = (markdown: string): string => {
	const blocks = lexer(withoutAsides(markdown)).filter(t => t.type !== 'space' && t.type !== 'hr');
	const first = blocks.find(t => t.type === 'paragraph' || t.type === 'text' || t.type === 'list' || t.type === 'blockquote') ?? blocks[0];
	return first ? plain(first.type === 'list' ? ((first as Tokens.List).items[0]?.text.split('\n')[0] ?? '') : first.raw.replace(/^>\s?/gm, '')) : '';
};
// What a message comes to, on one line: the first sentence of that, with the
// one after it when that is only a word or two ("Done.").
export const headline = (markdown: string): string => {
	const text = opening(markdown);
	let end = 0;
	while (end < text.length && end < SHORT) {
		const at = SENTENCE.exec(text.slice(end));
		if (!at) return text;
		end += at.index + at[0].length;
	}
	return text.slice(0, end).trim();
};

// Cells as a Markdown table.
export const tableText = (columns: string[], rows: string[][]): string => {
	const row = (cells: string[]) => `| ${cells.map(x => x.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`;
	return [row(columns), row(columns.map(() => '---')), ...rows.map(row)].join('\n');
};

// A figure with its unit: 4.5 s, US$1.04.
const MONEY = /^[A-Z]{2}[$¥£]$|^€$/;
export const figure = (n: number, unit: string): string => (MONEY.test(unit) ? `${unit}${n.toLocaleString('en-AU', {minimumFractionDigits: 2, maximumFractionDigits: 2})}` : `${n.toLocaleString('en-AU', {maximumFractionDigits: 3})}${unit ? ` ${unit}` : ''}`);
