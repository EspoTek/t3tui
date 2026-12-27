import * as z from 'zod/v4';
import {defineTool, oneLine, orNull} from './tool.ts';

export const result = defineTool({
	name: 'result',
	description:
		'RESULTS, the right side of the user\'s screen for this thread: tables they will want to look at again, which stay there while you work. A comparison of options, timings before and after, an audit, what each test found. A table in your reply belongs here instead. Send it as soon as the numbers are real, and send it again with the same id whenever they change: it is updated in place, and what changed is marked. With `measure`, one column is drawn as bars, which suits speeds, prices and sizes. Not for prose, logs or commands.',
	input: z
		.object({
			id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).describe('A short name that stays the same each time you update it, like "chip-prices".'),
			title: z.string().min(1).max(80).describe('What is compared, like "Price of the chip, for 100".'),
			takeaway: z.string().max(200).optional().describe('What it shows, in one sentence.'),
			columns: z.array(z.string().max(60)).min(2).max(8).describe('Column headings. The first column names each row.'),
			rows: z.array(z.array(z.union([z.string().max(400), z.number()]))).min(1).max(40).describe('One list for each row, with a value for every column. Say "unknown" where you don\'t know.'),
			measure: z
				.object({
					column: z.string().describe('The heading of the column to draw as bars. Every row needs a number there, in the same unit (31.6, "31.6 s", "$4.53", "about 40 ms").'),
					better: z.enum(['lower', 'higher']),
					goal: z.number().optional().describe('The target, if there is one, in the same unit.'),
					picked: z.string().optional().describe('The first column of the row that was chosen, if one was.'),
				})
				.optional(),
		})
		.superRefine((i, ctx) => {
			i.rows.forEach((r, n) => r.length === i.columns.length || ctx.addIssue({code: 'custom', message: `row ${n + 1} has ${r.length} values for ${i.columns.length} columns`, path: ['rows', n]}));
			if (!i.measure) return;
			const at = i.columns.indexOf(i.measure.column);
			if (at === -1) return ctx.addIssue({code: 'custom', message: `measure.column is "${i.measure.column}", which isn't one of the columns`, path: ['measure', 'column']});
			i.rows.forEach((r, n) => numberIn(String(r[at] ?? '')) !== null || ctx.addIssue({code: 'custom', message: `row ${n + 1} has no number in "${i.measure!.column}" to draw a bar for`, path: ['rows', n]}));
			const units = new Set(i.rows.map(r => unitIn(String(r[at] ?? ''))).filter(u => u !== null));
			if (units.size > 1) ctx.addIssue({code: 'custom', message: `"${i.measure.column}" mixes ${[...units].join(' and ')}, so its bars would mislead: give every row in one unit`, path: ['measure', 'column']});
			if (i.measure.picked !== undefined && !i.rows.some(r => String(r[0]) === i.measure!.picked)) ctx.addIssue({code: 'custom', message: `measure.picked is "${i.measure.picked}", which isn't in the first column`, path: ['measure', 'picked']});
		}),
	entry: i => ({
		type: 'result',
		id: i.id,
		title: oneLine(i.title),
		takeaway: orNull(i.takeaway && oneLine(i.takeaway)),
		columns: i.columns,
		rows: i.rows.map(r => r.map(String)),
		measure: i.measure ? {column: i.columns.indexOf(i.measure.column), better: i.measure.better, goal: i.measure.goal ?? null, picked: i.measure.picked === undefined ? null : i.rows.findIndex(r => String(r[0]) === i.measure!.picked)} : null,
	}),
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
// The unit after it, where it is one that comes in several sizes, so that
// "850 ms" is never drawn as more than "1.2 s". Anything else isn't compared.
const UNITS = /^\s*(ns|µs|us|ms|s|sec|secs|seconds?|min|mins|minutes?|h|hrs?|hours?|b|bytes|kb|mb|gb|tb|kib|mib|gib)\b/i;
const unitIn = (cell: string): string | null => {
	const text = ascii(cell);
	const m = NUMBER.exec(text);
	const unit = m && UNITS.exec(text.slice(m[0].length))?.[1]?.toLowerCase();
	return unit ? unit.replace(/^(sec|secs|seconds?)$/, 's').replace(/^(mins|minutes?)$/, 'min').replace(/^(hrs?|hours?)$/, 'h').replace(/^us$/, 'µs').replace(/^bytes$/, 'b') : null;
};
