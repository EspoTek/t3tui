import * as z from 'zod/v4';
import {oneMoney, unclearMoney} from '../money.ts';
import {defineTool, oneLine, orNull} from './tool.ts';

// What is on the right of your screen: something made to be looked at, in the shape
// that suits it. Each kind is a tool of its own, so that an agent is taught when that
// kind helps and what makes a good one.

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).describe('A short name, like "chip-prices". Send the same one again to update it in place.');
const title = (like: string) => z.string().min(1).max(80).describe(`What it is, like "${like}".`);
const MONEY = 'Every amount says whose it is: US$4.53, AU$4.53, CN¥45, JP¥450, £3, €3. A bare $ or ¥ is sent back.';
// The first amount in it that doesn't say whose it is, as a message to the agent.
const money = (cells: [string, string][]): string | null => {
	const [where, what] = cells.map(([place, text]) => [place, unclearMoney(text)] as const).find(([, m]) => m !== null) ?? [];
	return what ? `Not shown: “${what}” in ${where} doesn't say whose money it is. Write every amount with its currency, such as US$4.53, AU$4.53, CN¥45 or JP¥450, and send it again.` : null;
};
const text = (cell: string | number) => oneMoney(String(cell));

export const showOptions = defineTool({
	name: 'show_options',
	description: `Puts a comparison on the right of the user's screen: things they could buy, use or choose, side by side, with your pick. For when they'd otherwise have to hold several candidates in their head: parts, products, services, approaches.

A good one is what they'd want in front of them while deciding. Two to six candidates that are really in the running, your pick first. The columns are what decides it (price, whether it fits, what's wrong with it, when it arrives), not everything you know. Say "unknown" where you don't know, and never leave the catch out: a candidate that only might fit says so in its row. Show it as soon as the first real numbers are in, and update it as they change. ${MONEY}`,
	input: z
		.object({
			id,
			title: title('9" screens that fit the old housing'),
			verdict: z.string().min(1).max(200).describe('Which one, and the reason that settles it, in one sentence. If something still has to be checked first, that.'),
			columns: z.array(z.string().min(1).max(40)).min(1).max(5).describe('What decides it. The name of each candidate has its own column already.'),
			options: z
				.array(z.object({name: z.string().min(1).max(80).describe('What they would call it. Make it a Markdown link to where they can get it, if there is one.'), values: z.array(z.union([z.string().max(200), z.number()])).describe('One for each column, in a few words.')}))
				.min(2)
				.max(12),
			pick: z.string().optional().describe('The name of the one you recommend, exactly as in options.'),
		})
		.superRefine((i, ctx) => {
			i.options.forEach((o, n) => o.values.length === i.columns.length || ctx.addIssue({code: 'custom', message: `"${o.name}" has ${o.values.length} values for ${i.columns.length} columns`, path: ['options', n]}));
			if (i.pick !== undefined && !i.options.some(o => o.name === i.pick)) ctx.addIssue({code: 'custom', message: `pick is "${i.pick}", which isn't one of the names`, path: ['pick']});
		}),
	check: i => money([['the title', i.title], ['the verdict', i.verdict], ...i.columns.map((c, n): [string, string] => [`column ${n + 1}`, c]), ...i.options.flatMap(o => o.values.map((v): [string, string] => [`“${o.name}”`, String(v)]))]),
	entry: i => ({type: 'show', id: i.id, title: text(oneLine(i.title)), takeaway: text(oneLine(i.verdict)), body: {form: 'table', columns: ['', ...i.columns.map(text)], rows: i.options.map(o => [oneLine(o.name), ...o.values.map(text)]), measure: null, picked: i.pick === undefined ? null : i.options.findIndex(o => o.name === i.pick)}}),
});

export const showMeasurements = defineTool({
	name: 'show_measurements',
	description: `Puts measured numbers on the right of the user's screen as bars: before and after a change, one way or setting against another, each version's speed or size. For numbers you measured yourself that show what is wrong, or whether something helped.

A good one answers a question at a glance: "did it help?", "which is fastest?". One quantity, in one unit, two to eight bars, named so that someone who hasn't followed your work knows what each is ("Today's release", "With the fix"), not by build or commit. Show it when the first pair of numbers is in, and update it as more come. If a number can't be compared with the others, leave it out or say why in its note.`,
	input: z
		.object({
			id,
			title: title('Frames lost on your laptop, before and after'),
			verdict: z.string().min(1).max(200).describe('What the numbers say, in one sentence.'),
			unit: z.string().min(1).max(30).describe('What the numbers count, like "s", "MB" or "% of frames lost".'),
			better: z.enum(['lower', 'higher']),
			bars: z.array(z.object({name: z.string().min(1).max(60), value: z.number(), note: z.string().max(120).optional().describe('Only what they need to read the number right.')})).min(2).max(12),
			goal: z.number().optional().describe('The target, if there is one.'),
		}),
	entry: i => ({type: 'show', id: i.id, title: oneLine(i.title), takeaway: oneLine(i.verdict), body: {form: 'table', columns: ['', oneLine(i.unit), ''], rows: i.bars.map(b => [oneLine(b.name), `${b.value}${/^[%°]/.test(i.unit) ? '' : ' '}${oneLine(i.unit)}`, b.note ? oneLine(b.note) : '']), measure: {column: 1, better: i.better, goal: i.goal ?? null}, picked: null}}),
});

export const showTheirList = defineTool({
	name: 'show_their_list',
	description: `Puts a list of theirs on the right of the user's screen, with where each thing stands. For when they gave you several things in one go (notes from a drive, a list of bugs, a shopping list, a set of orders), so that they can see at a glance that none was forgotten.

A good one has their items, in their words and their order, and nothing of yours: not the steps you break them into. Every one is there, the ones you can't or won't do too, with the reason. Send it once you've understood the list, and update it as things change. The note says what they have now or what is in the way, in a few words, and for an order what it costs. ${MONEY}`,
	input: z.object({
		id,
		title: title('Your notes from the drive'),
		summary: z.string().max(200).optional().describe('Where it stands as a whole, in one sentence.'),
		items: z
			.array(z.object({item: z.string().min(1).max(120).describe('As they would recognise it.'), state: z.enum(['done', 'ready', 'doing', 'open', 'yours', 'dropped']).describe('done: they have it now. ready: made, but not with them yet (not installed, sent or released). doing, open: you are on it, or will be. yours: it can\'t go on without them. dropped: not happening.'), note: z.string().max(200).optional()}))
			.min(2)
			.max(30),
	}),
	check: i => money([['the summary', i.summary ?? ''], ...i.items.map((x): [string, string] => [`“${x.item}”`, `${x.item} ${x.note ?? ''}`])]),
	entry: i => ({type: 'show', id: i.id, title: text(oneLine(i.title)), takeaway: orNull(i.summary && text(oneLine(i.summary))), body: {form: 'list', items: i.items.map(x => ({text: text(oneLine(x.item)), state: x.state, note: orNull(x.note && text(oneLine(x.note)))}))}}),
});

export const showPage = defineTool({
	name: 'show_page',
	description: `Puts something to read on the right of the user's screen, in Markdown: a plan for them to approve, instructions to follow with their hands full, a design, a summary they asked for. For what they need whole and in front of them, away from the conversation.

A plan has every decision made, with your reason, and the few that are really theirs marked; what it will cost and break; and how to go back. Don't ask them questions one at a time that a plan could answer. The numbers in it are the ones that follow from what you recommend. Instructions are numbered, one action a line, with what they should see. Keep it to what fits a screen or two. ${MONEY}`,
	input: z.object({id, title: title('Moving the backups off the old server'), markdown: z.string().min(1).max(12_000)}),
	check: i => money([['the title', i.title], ...i.markdown.replace(/```[^]*?```/g, '').split('\n').map((l, n): [string, string] => [`line ${n + 1}`, l])]),
	entry: i => ({type: 'show', id: i.id, title: text(oneLine(i.title)), takeaway: null, body: {form: 'page', markdown: i.markdown.trim()}}),
});

// The number a cell starts with, past a currency sign or a word: 31.6 for
// "31.6 s", 4.53 for "$4.53", 220000 for "about 220,000 ms". Null for a cell
// with none, "unknown" say.
const NUMBER = /^[^\d.-]{0,12}(-?(?:\d[\d,]*(?:\.\d+)?|\.\d+))/;
// A real minus sign, and the dash often typed for one, as the hyphen they mean.
const ascii = (cell: string) => cell.trim().replace(/[\u2212\u2013](?=[\d.])/, '-');
export const numberIn = (cell: string): number | null => {
	const m = NUMBER.exec(ascii(cell));
	return m ? Number(m[1]!.replace(/,/g, '')) : null;
};
