import * as z from 'zod/v4';
import {oneMoney} from '../money.ts';
import {numberIn} from './show.ts';
import {defineTool, oneLine, orNull, type DeskTool} from './tool.ts';
import {needOf, needsInputBefore} from './waiting.ts';

// The tools of builds 115 to 121 (27 Dec 2026), which are in T3's record of threads
// for good, so t3tui goes on reading their calls. No agent is offered them any more.
const note = z.object({kind: z.enum(['found', 'did', 'decided', 'problem']), text: z.string(), detail: z.string().optional()});
const measure = z.object({column: z.string(), better: z.enum(['lower', 'higher']), goal: z.number().optional(), picked: z.string().optional()});
export const EARLIER: DeskTool[] = [
	defineTool({
		name: 'needs_you_call_before_every_final_reply',
		description: '',
		// Builds 115 and 116 had no answer in it.
		input: z.object({answer: z.string().nullable().optional(), items: needsInputBefore}),
		entry: i => ({type: 'handover', answer: orNull(i.answer ?? undefined), needs: i.items.map(needOf), know: null, corrections: [], untested: null, ahead: null, keep: null}),
	}),
	defineTool({name: 'news_call_as_you_work', description: '', input: z.object({items: z.array(note)}), entry: i => ({type: 'news', items: i.items.map(x => ({kind: x.kind, text: oneLine(x.text), detail: orNull(x.detail)})), insteadOf: null})}),
	defineTool({
		name: 'todo',
		description: '',
		input: z.object({todo: z.array(z.object({text: z.string(), state: z.enum(['open', 'doing', 'done'])})).optional(), untested: z.array(z.string()).optional(), minutes_left: z.number().optional()}),
		entry: i => ({type: 'lists', todo: i.todo?.map(t => ({text: oneLine(t.text), state: t.state})) ?? null, untested: i.untested?.map(oneLine) ?? null, minutesLeft: i.minutes_left ?? null}),
	}),
	defineTool({
		name: 'result',
		description: '',
		input: z.object({id: z.string(), title: z.string(), takeaway: z.string().optional(), columns: z.array(z.string()).min(2), rows: z.array(z.array(z.union([z.string(), z.number()]))).min(1), measure: measure.optional()}).refine(i => {
			const at = i.measure ? i.columns.indexOf(i.measure.column) : 0;
			return i.rows.every(r => r.length === i.columns.length) && at !== -1 && (!i.measure || i.rows.every(r => numberIn(String(r[at])) !== null));
		}),
		entry: i => ({
			type: 'show',
			id: i.id,
			title: oneMoney(oneLine(i.title)),
			takeaway: orNull(i.takeaway && oneMoney(oneLine(i.takeaway))),
			body: {form: 'table', columns: i.columns.map(oneMoney), rows: i.rows.map(r => r.map(c => oneMoney(String(c)))), measure: i.measure ? {column: i.columns.indexOf(i.measure.column), better: i.measure.better, goal: i.measure.goal ?? null} : null, picked: i.measure?.picked === undefined ? null : i.rows.findIndex(r => String(r[0]) === i.measure!.picked)},
		}),
	}),
];
