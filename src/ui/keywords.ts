import {c} from './theme.ts';

// The words Claude Code colours in its prompt input because they change how
// the turn runs, found the way Claude Code 2.1.332 finds them (its matcher is
// copied here rule for rule) and drawn in its dark theme's colours:
//
//   ultrathink  raises the turn's reasoning; each letter takes the next colour
//               of a seven-colour rainbow
//   ultracode   asks for a multi-agent workflow; drawn in the accept-edits violet
//
// Claude Code also knows `ultraplan` and `ultrareview`. Both start cloud
// sessions from its own terminal, which a T3 thread has no part in, so they
// are left as plain text here. Only Claude agents read these words, so the
// callers colour them for Claude threads only.

const RAINBOW = ['#eb5f57', '#f58b57', '#fac35f', '#91c882', '#82aadc', '#9b82c8', '#c882b4'];
const WORDS: {word: string; colour: (i: number) => string}[] = [
	{word: 'ultrathink', colour: i => RAINBOW[i % RAINBOW.length]!},
	{word: 'ultracode', colour: () => c.acceptEdits},
];

const CLOSERS: Record<string, string> = {'`': '`', '"': '"', '<': '>', '{': '}', '[': ']', '(': ')', "'": "'"};
const wordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

// The stretches of text inside quotes, backticks, brackets and tags, where a
// keyword is being talked about and not used. An apostrophe inside a word
// neither opens nor closes one.
const quoted = (text: string): [number, number][] => {
	const ranges: [number, number][] = [];
	let open: string | null = null;
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (open) {
			if (open === '[' && ch === '[') {
				from = i;
				continue;
			}
			if (ch !== CLOSERS[open]) continue;
			if (open === "'" && wordChar(text[i + 1])) continue;
			ranges.push([from, i + 1]);
			open = null;
		} else if ((ch === '<' && /[a-zA-Z/]/.test(text[i + 1] ?? '')) || (ch === "'" && !wordChar(text[i - 1])) || (ch !== '<' && ch !== "'" && ch in CLOSERS)) {
			open = ch;
			from = i;
		}
	}
	return ranges;
};

// The colour of each UTF-16 unit of `text`: undefined everywhere but on a
// keyword. A prompt that starts with / is a command, where nothing is coloured.
export const keywordColours = (text: string): (string | undefined)[] => {
	const out = new Array<string | undefined>(text.length).fill(undefined);
	if (!/ultra/i.test(text) || text.startsWith('/')) return out;
	const skip = quoted(text);
	for (const {word, colour} of WORDS) {
		for (const m of text.matchAll(new RegExp(`\\b${word}\\b`, 'gi'))) {
			const start = m.index;
			const end = start + m[0].length;
			if (skip.some(([a, b]) => start >= a && start < b)) continue;
			// Part of a path, a flag or a hyphenated word, or a question about the word.
			const before = text[start - 1];
			const after = text[end];
			if (before === '/' || before === '\\' || before === '-') continue;
			if (after === '/' || after === '\\' || after === '-' || after === '?') continue;
			if (after === '.' && wordChar(text[end + 1])) continue;
			for (let i = start; i < end; i++) out[i] = colour(i - start);
		}
	}
	return out;
};
