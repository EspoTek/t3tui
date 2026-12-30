// A thread as one page: what you want to know of it at the moment you look. Three
// things are always there, always on top: whether you can settle it, the answer, and
// what is yours to do. Under them are the results of the thread, and whoever writes the
// page picks how each is shown and where it stands.
//
// It is written between an agent's turns, by a model that does nothing else (writer.ts),
// as JSON in the shape below, and drawn by src/ui/pageRows.ts. Each one takes the place
// of the one before, so nothing on it can be left over from an earlier turn.
import * as z from 'zod/v4';
import {unclearMoney} from '../desk/money.ts';
import {sidesShape} from '../desk/sides.ts';
import {logShape} from './work.ts';

const id = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
	.describe('A short name, like "parcels". Keep it for as long as it is about the same thing.');
const title = z.string().min(1).max(70).describe('What it is, in their words.');
const says = z.string().max(180).nullable().describe('What it comes to, in one sentence; null when the answer or the title says it.');
const folded = z.boolean().describe('true: only its title shows until they open it. For what they may want to look up, but not now.');

const need = z.union([
	z.object({
		kind: z.literal('decide'),
		id,
		text: z.string().min(1).max(200).describe('The question as you would ask it, in one sentence that names the actual thing.'),
		why: z.string().min(1).max(900).describe('All they need to answer it, having forgotten the thread: what the thing does for them or their customers, where it stands, what the other answers would mean, what is recommended. What speaks for and against the first answer is in sides, and not here as well. Markdown.'),
		answers: z
			.array(z.object({label: z.string().min(1).max(120).describe('The answer in full, as they would say it: it is sent to the agent as it stands.'), detail: z.string().max(200).nullable()}))
			.max(4)
			.describe('Only for a choice between a few things you can name, the recommended one first, with one for no or not yet. [] when the answer is in their head.'),
		sides: sidesShape.nullable().describe('The case for and against the first of the answers, which they see as an argument between two. null when there are no answers to pick from, or when it is a question of fact and not a decision.'),
	}),
	z.object({
		kind: z.literal('do'),
		id,
		text: z.string().min(1).max(160).describe('What only they can do, with their hands or their login, starting with a verb.'),
		why: z.string().max(400).nullable().describe('What it is for, or what waits on it.'),
		how: z.array(z.string().max(700)).max(9).describe('The steps, one action each, with what they should see. What they have to paste or open is in the step itself. [] when the sentence says it all.'),
	}),
]);
const result = z.union([
	z.object({show: z.literal('numbers'), id, title, says, folded, items: z.array(z.object({value: z.string().min(1).max(16).describe('"4.5 s", "US$14.31"'), what: z.string().min(1).max(60)})).min(1).max(4)}).describe('One to four figures that say it all, shown large.'),
	z
		.object({
			show: z.literal('table'),
			id,
			title,
			says,
			folded,
			columns: z.array(z.string().max(30)).min(2).max(6),
			rows: z.array(z.array(z.string().max(160))).min(1).max(12).describe('The first cell is what they would call it, as a Markdown link to where they can get or see it, if there is one. "unknown" where it is.'),
			pick: z.number().int().min(0).nullable().describe('The row that is recommended, from 0.'),
		})
		.describe('Things side by side: parts, prices, before and after.'),
	z
		.object({show: z.literal('bars'), id, title, says, folded, unit: z.string().max(30), better: z.enum(['lower', 'higher']), bars: z.array(z.object({name: z.string().max(50), value: z.number(), note: z.string().max(80).nullable()})).min(2).max(8)})
		.describe('One quantity measured for several things. Not the tries at making it better, which the log has.'),
	z
		.object({
			show: z.literal('list'),
			id,
			title,
			says,
			folded,
			items: z.array(z.object({text: z.string().min(1).max(120), state: z.enum(['done', 'doing', 'next', 'yours', 'problem', 'dropped']), note: z.string().max(160).nullable()})).min(2).max(20),
		})
		.describe('Several things, and how each stands: parts, faults, places. When they gave the list: every one of theirs, in their words. Not the work itself, which the log has.'),
	z
		.object({
			show: z.literal('times'),
			id,
			title,
			says,
			folded,
			items: z.array(z.object({when: z.string().min(1).max(24).describe('A time of day or a date where there is one, else "after that".'), text: z.string().min(1).max(140), state: z.enum(['done', 'now', 'next', 'yours'])})).min(2).max(8),
		})
		.describe('What happens when.'),
	z.object({show: z.literal('open'), id, title, says, folded, items: z.array(z.object({name: z.string().min(1).max(70), url: z.string().min(1), note: z.string().max(140).nullable()})).min(1).max(10)}).describe('Things to open and look at: a preview, a page, a listing.'),
	z.object({show: z.literal('text'), id, title, folded, markdown: z.string().min(1).max(3500)}).describe('A plan, a design, a message to copy, facts that belong together. For what no other kind fits.'),
]);
export const pageShape = z.object({
	settle: z.object({
		ready: z.boolean().describe('Whether they can settle the thread now and forget it: all they asked for is there, nothing is running or booked, and nothing is theirs to do. Then yours is [].'),
		until: z.string().max(18).nullable().describe('Not ready, and nothing is theirs: when it will be, short enough for a list: "10:15", "4 January", "parcels, 12 Jan". null when nobody knows, or it is ready, or it waits on them.'),
		why: z.string().min(1).max(130).describe('In a few words. Ready: what they can count on. Not ready: what is still open: "The release is still being built".'),
	}),
	asked: z.string().max(140).nullable().describe('The question the answer is to, in their own words, cut to what they want to know: "How costly would the double-check be with Sonnet?". It stands over the answer. null when their last message asked nothing.'),
	answer: z.string().min(1).max(320).describe('What they read next, in one or two plain sentences. When they asked something: the answer, and its first words are the figure, the name, the yes or the no they asked for. Else: what has come of the thread. Not what settle or yours says already.'),
	yours: z
		.array(need)
		.max(6)
		.describe('All that is theirs to decide or do now, the most urgent first. [] when nothing is. Everything that would cost them something if they missed it is here and not in a caption further down. Not what comes on another day (that goes in times, as "yours"), what only matters if something else happens, or what they may as well leave undone.'),
	results: z.array(result).max(4).describe('What the thread as a whole has given them so far, not just this turn: what exists now that didn\'t, what was found, how it compares. You choose how each is shown: take the form that they\'ll get at a glance. One or two are open, never more than two; what else is worth keeping is folded.'),
	corrected: z.array(z.object({was: z.string().max(160), now: z.string().max(200)})).max(3).describe('What the page, the news or a reply told them that has turned out wrong, and that they could still be going by. [] nearly always. What was right then and has moved on is not wrong.'),
	layout: z.array(z.array(z.string()).min(1).max(3)).max(6).describe('Where it goes under the answer: rows from top to bottom, each with the ids that stand side by side in it. "yours" stands for all that is theirs and goes in the first row, alone or beside a small result they compare to answer it. What the answer rests on comes before the other results. Every result once. A table of more than four columns gets a row to itself.'),
});
export type Page = z.output<typeof pageShape>;
export type PageNeed = Page['yours'][number];
export type PageResult = Page['results'][number];
export const YOURS = 'yours';

// What the writer answers with: the page, and what goes in the log beside it (work.ts).
export const writtenShape = pageShape.extend({log: logShape.describe('What is new or has changed in the log that stands beside the page.')});

// The shape as Claude is given it, which knows `anyOf` and not `oneOf`.
export const PAGE_SCHEMA: string = (() => {
	const {$schema: _, ...schema} = z.toJSONSchema(writtenShape) as Record<string, unknown>;
	return JSON.stringify(schema).replaceAll('"oneOf"', '"anyOf"');
})();

const textsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : v !== null && typeof v === 'object' ? Object.values(v).flatMap(textsIn) : []);
// What a page that has the right shape can still have wrong with it, said to the one
// that wrote it. A page that says two things at once isn't shown.
export const problemsOf = (p: Page): string[] => {
	const ids = p.results.map(r => r.id);
	const placed = p.layout.flat();
	return [
		...(p.settle.ready && p.yours.length ? ['settle says it is ready, but something is still theirs to do'] : []),
		...(p.yours.length && !p.layout[0]?.includes(YOURS) ? [`"${YOURS}" belongs in the first row of the layout`] : []),
		...placed.filter(x => x !== YOURS && !ids.includes(x)).map(x => `the layout names "${x}", which is no result`),
		...ids.filter(x => placed.filter(y => y === x).length !== 1).map(x => `"${x}" is ${placed.includes(x) ? 'in the layout twice' : 'missing from the layout'}`),
		...[...ids, ...p.yours.map(n => n.id)].filter((x, i, all) => all.indexOf(x) !== i).map(x => `two things are called "${x}"`),
		...p.yours.flatMap(n => (n.kind === 'decide' && n.sides && !n.answers.length ? [`"${n.id}" has sides but no answers, and they are about the first answer`] : [])),
		...p.results.flatMap(r => (r.show !== 'table' ? [] : [...(r.rows.some(row => row.length !== r.columns.length) ? [`"${r.id}": a row has a different number of cells than there are columns`] : []), ...(r.pick !== null && r.pick >= r.rows.length ? [`"${r.id}": pick is past the last row`] : [])])),
	];
};
export const moneyProblems = (v: unknown): string[] => textsIn(v).flatMap(t => unclearMoney(t) ?? []).map(x => `"${x}" doesn't say whose money it is: US$4.53, AU$4.53, CN¥45`);
