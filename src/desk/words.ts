import {lexer, type Tokens} from 'marked';
import type {Body} from './tools/tool.ts';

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
// What a reply opens with: its first paragraph, in plain words.
export const opening = (markdown: string): string => {
	const blocks = lexer(withoutAsides(markdown)).filter(t => t.type !== 'space' && t.type !== 'hr');
	const first = blocks.find(t => t.type === 'paragraph' || t.type === 'text' || t.type === 'list' || t.type === 'blockquote') ?? blocks[0];
	return first ? plain(first.type === 'list' ? ((first as Tokens.List).items[0]?.text.split('\n')[0] ?? '') : first.raw.replace(/^>\s?/gm, '')) : '';
};
// What it comes to, for one line of the inbox: the first sentence of that, with the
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
// Something shown on the right, as Markdown, to read in the conversation or to copy.
const BOX = {done: '[x]', ready: '[ ]', doing: '[ ]', open: '[ ]', yours: '[ ]', dropped: '[-]'} as const;
export const markdownOf = (b: Body): string =>
	b.form === 'table' ? tableText(b.columns, b.rows) : b.form === 'page' ? b.markdown : b.items.map(i => `- ${BOX[i.state]} ${i.text}${i.note ? `: ${i.note}` : ''}`).join('\n');
