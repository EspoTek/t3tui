// The conversation is drawn as a flat list of terminal rows, so the view can
// mount only the rows on screen. A row is exactly one terminal row: whatever
// wraps is wrapped while the rows are built, and a row that is too long is cut
// by Ink at the edge (truncate-end), as the views they replace did for the
// same lines.

export type Span = {
	text: string;
	color?: string;
	backgroundColor?: string;
	bold?: boolean;
	dimColor?: boolean;
	italic?: boolean;
	underline?: boolean;
	strikethrough?: boolean;
	inverse?: boolean;
	// Where a click on this text goes: the target of a Markdown link that t3tui
	// can open (a file by its absolute path, or a web address).
	link?: string;
	// Drawn, but not part of the text: a bullet, a gutter, an indent. Left out
	// when the row is copied.
	chrome?: boolean;
	// On the first span of each row of a fenced code block: the block's whole
	// text, which its menu copies (see ContextMenu.tsx).
	code?: string;
	// On the last span of a row whose line carries on in the next row: what the
	// wrap took out between the two ('' when the line was cut mid-word, a space
	// when it was wrapped at one). Copying puts it back, so a wrapped paragraph
	// is copied as the one line it is.
	wrap?: string;
};
export type Row = Span[];

// Ink turns a tab into spaces up to the next multiple of eight, counted from
// the start of the <Text> it sits in. A row starts at the left edge, while
// some of the text it carries (everything after the ⏺ gutter) was laid out
// from a column further in, so those tabs are expanded here, from where that
// text starts.
const TAB = 8;

export const expandTabs = (text: string): string => {
	if (!text.includes('\t')) return text;
	let out = '';
	for (const ch of text) out += ch === '\t' ? ' '.repeat(TAB - (out.length % TAB)) : ch;
	return out;
};

export const expandRowTabs = (row: Row): Row => {
	if (!row.some(s => s.text.includes('\t'))) return row;
	let col = 0;
	return row.map(s => {
		let text = '';
		for (const ch of s.text) {
			if (ch === '\t') {
				const n = TAB - (col % TAB);
				text += ' '.repeat(n);
				col += n;
			} else {
				text += ch;
				col++;
			}
		}
		return {...s, text};
	});
};
