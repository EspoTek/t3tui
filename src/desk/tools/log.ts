import * as z from 'zod/v4';
import {logOf, words} from '../../pages/work.ts';
import {unclearMoney} from '../money.ts';
import {defineTool, oneLine, orNull} from './tool.ts';

// The two parts of the log beside the page (src/pages/work.ts) that an agent fills in
// itself while it works. Without them the log is brought up to date when a turn ends,
// which in the middle of an evening of tries is hours away. They are there at once, and
// what writes the page goes on from them.

const STAYS = 'In their log, where it stays.';

export const tries = defineTool({
	name: 'log_each_try_while_you_work',
	description: `Puts a try in the user's log the moment you have measured it, when your work is to make a figure better by trying one thing after another: faster, smaller, cheaper, a higher score. They see what the figure is now, what it was, and every try as a bar, while you go on.

Call it first with how it was before you changed anything, and then after each try you measured, also one that made it worse, failed or that you took back: those tell them what not to ask for. Always under the same \`figure\`. Send a try again under the same name when its figure or its fate has changed.

Only real measurements, each made the same way. Not for a single check before and after, a test that passes, or numbers that aren't tries at the same thing. If you keep several figures, each is its own call. It stays in their log, so your final reply needs only what came of it.`,
	input: z.object({
		figure: z.string().min(1).max(50).describe('What is to get better, in their words: "Time to rebuild on Windows". The same every time.'),
		unit: z.string().max(12).describe('"s", "MB", "of 10", "US$"; "" for none. The same every time.'),
		better: z.enum(['lower', 'higher']),
		instead_of: z.string().nullable().optional().describe('Only to put a figure right that you logged in this turn under another name or unit: the name you gave it. That one goes.'),
		goal: z.number().nullable().optional().describe('What they said it should come to, if they did.'),
		tries: z
			.array(
				z.object({
					name: z.string().min(1).max(70).describe('What you changed, in a few plain words: "Compiler cache on". For the first: "As it was".'),
					value: z.number().nullable().describe('What it came to, in the unit. null when it gave no figure; the note says why.'),
					kept: z.boolean().describe('Whether it is in what they have now. true for how it was before.'),
					note: z.string().max(120).nullable().optional().describe("Why you didn't keep it, or what it cost. Leave it out when the figure says it."),
				}),
			)
			.min(1)
			.max(20),
	}),
	check: i => (unclearMoney(`${i.unit}1`) ? `Not logged: "${i.unit}" doesn't say whose money it is. Send it again with US$, AU$, CN¥ or the like as the unit.` : null),
	entry: i => ({type: 'tries', figure: oneLine(i.figure), unit: i.unit.trim(), better: i.better, goal: i.goal ?? null, insteadOf: orNull(i.instead_of), tries: i.tries.map(t => ({name: oneLine(t.name), value: t.value, kept: t.kept, note: orNull(t.note)}))}),
	told: (i, {log}) => {
		const {climbs} = logOf(log().entries);
		if (!climbs.length || climbs.some(c => words(c.what) === words(i.figure) && c.unit === i.unit.trim())) return STAYS;
		return `${STAYS} It had these figures before your turn: ${climbs.map(c => `“${c.what}”${c.unit && `, in ${c.unit}`}`).join('; ')}. If yours is one of those, send it again now under that very name and in that unit, with instead_of "${i.figure}", and go on so. If it is another, all is well.`;
	},
});

export const jobs = defineTool({
	name: 'log_jobs_while_you_work',
	description: `Keeps the to-do and done lists in the user's log right while you work, in a turn with several jobs in it or one that takes more than a few minutes. They look at it to see how far you are.

Call it when you know what you are going to do, with each job as next and the one you start on as doing; when one is done, with what came of it, and the next as doing; and when one is added or dropped. Several in one call.

A job is a piece of work they would know by name and miss if it weren't done: "Move the shop to the new server". Two to seven of them in most turns, and never your steps: reading, testing, committing, waiting, tidying up. What is theirs to do isn't here: that is for ask_while_you_work or your final reply.`,
	input: z.object({
		jobs: z
			.array(
				z.object({
					job: z.string().min(1).max(110).describe('What is to be done. Once it is done: what was done and what came of it, "Cut the update from 117 MB to 1 MB".'),
					state: z.enum(['next', 'doing', 'done', 'dropped']),
					note: z.string().max(140).nullable().optional().describe('Only what they would miss: until when it runs, as a time of day, what it waits for, what it left open.'),
					instead_of: z.string().nullable().optional().describe('How the job begins as the log has it, when you now put it another way.'),
				}),
			)
			.min(1)
			.max(20),
	}),
	entry: i => ({type: 'jobs', jobs: i.jobs.map(j => ({text: oneLine(j.job), state: j.state, note: orNull(j.note), insteadOf: orNull(j.instead_of)}))}),
	told: (i, {log}) => {
		const open = logOf(log().entries).open.map(j => j.text);
		// Those it has just named, by all their words or by how they begin, it knows of.
		const unnamed = open.filter(o => !i.jobs.some(j => words(o) === words(j.job) || (j.instead_of && words(o).startsWith(words(j.instead_of)))));
		if (!unnamed.length || i.jobs.every(j => j.instead_of)) return STAYS;
		return `${STAYS} It had these open before your turn: ${unnamed.map(o => `“${o}”`).join(', ')}. If one of yours is one of those, send it once more with that as its instead_of. If not, all is well.`;
	},
});
