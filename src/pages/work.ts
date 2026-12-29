// The log of a thread, beside its page: what has been done in it, what is still to do,
// and when the work is to make a figure better, every try with its figure.
//
// A page is written afresh each time, so that nothing on it is left over; a log has to
// keep. So the writer never writes it again: it says what is new and what has changed
// (below), and that is added to what there is. Each entry is of the turn it happened in,
// and what is shown is worked out from all of them (logOf), so that what came of a turn
// you take back goes with that turn.
import * as z from 'zod/v4';
import type {SaidTurn} from './threads.ts';

// ------------------------------------------------------------- what is kept

export type JobState = 'next' | 'doing' | 'done' | 'dropped';
const isOpen = (s: JobState) => s === 'next' || s === 'doing';
type Job = {kind: 'job'; text: string; state: JobState; note: string | null};
type Climb = {kind: 'climb'; what: string; unit: string; better: 'lower' | 'higher'; goal: number | null};
type Try = {kind: 'try'; of: number; name: string; value: number | null; kept: boolean; note: string | null};
// `nr` is what an entry goes by, and a later one with the same takes its place. It is
// given here and not by the writer, who gives two different things the same name. `at` is
// when its turn ended.
export type Entry = {nr: number; run: string; at: number} & (Job | Climb | Try);
// `upTo` is when the last turn ended that is in it, and `unread` how many turns never
// were, since the thread was too long to read whole.
export type ThreadLog = {upTo: number; unread: number; entries: Entry[]};
export const NO_LOG: ThreadLog = {upTo: 0, unread: 0, entries: []};

// ------------------------------------------------------------- what it comes to

type Of<K extends Entry['kind']> = Extract<Entry, {kind: K}>;
export type Shown = {
	// What is being done comes before what is next.
	open: Of<'job'>[];
	// Newest first, with what was dropped.
	over: Of<'job'>[];
	// Each with its tries, oldest first.
	climbs: (Of<'climb'> & {tries: Of<'try'>[]})[];
};
export const logOf = (entries: Entry[]): Shown => {
	const now = new Map<number, Entry>();
	for (const e of entries) {
		const before = now.get(e.nr);
		// Put into other words it is still from when it was done.
		const same = before && !(before.kind === 'job' && e.kind === 'job' && before.state !== e.state);
		now.set(e.nr, same ? {...e, at: before.at} : e);
	}
	const all = [...now.values()];
	const of = <K extends Entry['kind']>(kind: K) => all.filter((e): e is Of<K> => e.kind === kind);
	const jobs = of('job');
	return {
		open: [...jobs.filter(j => j.state === 'doing'), ...jobs.filter(j => j.state === 'next')],
		over: jobs.filter(j => j.state === 'done' || j.state === 'dropped').sort((a, b) => b.at - a.at || b.nr - a.nr),
		climbs: of('climb').map(c => ({...c, tries: of('try').filter(t => t.of === c.nr)})),
	};
};
// The log as it was after `turns`, which are fewer than it has when some were taken back.
export const logAfter = (log: ThreadLog, turns: {run: string; end: number}[]): ThreadLog => {
	const left = new Set(turns.map(t => t.run));
	return {...log, upTo: Math.min(log.upTo, turns.at(-1)?.end ?? 0), entries: log.entries.filter(e => left.has(e.run))};
};

// ------------------------------------------------------------- what the agent says of it

// What an agent put in the log itself while it worked (src/desk/tools/log.ts). It goes by
// its own words for things, since it has no numbers.
export type JobsCall = {type: 'jobs'; jobs: {text: string; state: JobState; note: string | null; insteadOf: string | null}[]};
export type TriesCall = {type: 'tries'; figure: string; unit: string; better: 'lower' | 'higher'; goal: number | null; insteadOf: string | null; tries: {name: string; value: number | null; kept: boolean; note: string | null}[]};
export type LogCall = {run: string; at: number} & (JobsCall | TriesCall);

export const words = (text: string) => text.toLowerCase().replace(/[…. ]+$/, '').trim();
// The log with those calls in it, as it is on screen until the turn ends and as the writer
// is then given it.
export const logWithCalls = (log: ThreadLog, calls: LogCall[]): ThreadLog => {
	if (!calls.length) return log;
	let entries = [...log.entries];
	const old = entries.length;
	const latest = (nr: number) => entries.findLast(e => e.nr === nr)!;
	// The last thing that went by such words, whatever it is called now.
	const find = <K extends Entry['kind']>(kind: K, is: (e: Of<K>, now: Of<K>, own: boolean) => boolean) => entries.findLast((e): e is Of<K> => e.kind === kind && is(e as Of<K>, latest(e.nr) as Of<K>, entries.findIndex(x => x.nr === e.nr) >= old))?.nr;
	// What the agent had put there itself under other words goes when it says what it is.
	const drop = (nrs: number[]) => (entries = entries.filter((e, i) => i < old || !(nrs.includes(e.nr) || (e.kind === 'try' && nrs.includes(e.of)))));
	const own = (kind: 'job' | 'climb', text: string, but: number) => entries.slice(old).flatMap(e => (e.nr !== but && ((e.kind === 'job' && kind === 'job' && words(e.text) === words(text)) || (e.kind === 'climb' && kind === 'climb' && words(e.what) === words(text))) ? [e.nr] : []));
	const put = (nr: number | undefined, {run, at}: LogCall, what: Job | Climb | Try): number => {
		const entry = {nr: nr ?? Math.max(0, ...entries.map(e => e.nr)) + 1, run, at, ...what};
		entries.push(entry);
		return entry.nr;
	};
	for (const call of calls) {
		if (call.type === 'jobs') {
			for (const {insteadOf, ...job} of call.jobs) {
				// One that was over before this turn is another one by the same name.
				const same = find('job', (e, now, own) => words(e.text) === words(job.text) && (isOpen(now.state) || own));
				const named = insteadOf === null ? undefined : (find('job', (e, now) => words(e.text).startsWith(words(insteadOf)) && isOpen(now.state)) ?? find('job', e => words(e.text).startsWith(words(insteadOf))));
				const nr = put(named ?? same, call, {kind: 'job', ...job});
				if (named !== undefined) drop(own('job', job.text, nr));
			}
			continue;
		}
		const {figure, unit, better, goal, insteadOf} = call;
		// In another unit it is another figure: what it had would be read in the wrong one.
		const climb = find('climb', (e, now) => words(e.what) === words(figure) && now.unit === unit);
		const was = climb === undefined ? null : (latest(climb) as Of<'climb'>);
		const of = put(climb, call, {kind: 'climb', what: was?.what ?? figure, unit, better, goal: goal ?? was?.goal ?? null});
		for (const one of call.tries) {
			const same = (e: Of<'try'>) => words(e.name) === words(one.name);
			put(find('try', e => e.of === of && same(e)), call, {kind: 'try', of, ...one});
		}
		if (insteadOf !== null) drop(own('climb', insteadOf, of));
	}
	return {...log, entries};
};

// ------------------------------------------------------------- what the writer says of it

const nr = z.number().int().nullable().describe('Its number in the log as it was, when it is in there; null for what is new.');
const turn = z.number().int().describe('The number of the turn it happened in.');
export const logShape = z.object({
	jobs: z
		.array(
			z.object({
				nr,
				text: z.string().min(1).max(110).describe('Done: what was done and what came of it, "Cut the update from 117 MB to 1 MB". Else what is to be done.'),
				state: z.enum(['next', 'doing', 'done', 'dropped']).describe('doing: under way now, in the background or in another thread. dropped: this thread isn\'t going to do it any more.'),
				note: z.string().max(140).nullable().describe('Only what they would miss: what it waits for, until when, what it left open. Nearly always null.'),
				turn,
			}),
		)
		.max(60)
		.describe('Every job that was still open, with how it stands now, and every one that is new. One that was over is here only when what the log says of it is wrong.'),
	climbs: z
		.array(
			z.object({
				nr,
				what: z.string().min(1).max(50).describe('The figure that is to get better: "Time to rebuild on Windows".'),
				unit: z.string().max(12).describe('"s", "MB", "of 10", "US$"; "" for none.'),
				better: z.enum(['lower', 'higher']),
				goal: z.number().nullable().describe('What they said it should come to, or null.'),
				tries: z
					.array(
						z.object({
							nr,
							name: z.string().min(1).max(70).describe('What was changed, in a few words: "Compiler cache on". The first is how it was before.'),
							value: z.number().nullable().describe('What it came to, in the unit. null when it gave no figure, for the note to say why.'),
							kept: z.boolean().describe('Whether what they have now has it in it. true for how it was before.'),
							note: z.string().max(120).nullable().describe('Why it wasn\'t kept, or what it cost. null when the figure says it.'),
							turn,
						}),
					)
					.max(60)
					.describe('Those that are new, in the order they were tried, and any whose figure or fate has changed.'),
			}),
		)
		.max(4)
		.describe('Only when the work is to make a figure better, by trying one thing after another and measuring each. [] otherwise, and when nothing was tried.'),
});
export type LogSaid = z.output<typeof logShape>;

// The turns the log doesn't have yet, of those the writer was given: at least the last,
// which it writes for. One that was stopped can end after the turn that came next.
export const newTurns = (log: ThreadLog, turns: SaidTurn[]): SaidTurn[] => turns.filter((t, i) => t.end > log.upTo || i === turns.length - 1);

const known = (log: ThreadLog) => new Map(log.entries.map(e => [e.nr, e]));
// What is wrong with what the writer said, in words for the writer.
export const problemsOfLog = (said: LogSaid, log: ThreadLog, turns: SaidTurn[], ready: boolean): string[] => {
	const before = known(log);
	const fresh = newTurns(log, turns).map(t => t.nr);
	const [first, last] = [fresh[0], fresh.at(-1)];
	const wrongTurn = (n: number) => !fresh.includes(n);
	const from = `the turns that are new are ${first} to ${last}`;
	const listed = new Set(said.jobs.map(j => j.nr));
	// What the agent put there itself in these turns, which the writer may say again as new.
	const {over, climbs} = logOf(log.entries);
	const runs = new Set(newTurns(log, turns).map(t => t.run));
	const again = [
		...said.jobs.filter(j => j.nr === null).flatMap(j => over.filter(o => runs.has(o.run) && words(o.text) === words(j.text))),
		...said.climbs.flatMap(c => c.tries.filter(t => t.nr === null).flatMap(t => climbs.find(x => x.nr === c.nr)?.tries.filter(o => words(o.name) === words(t.name)) ?? [])),
	];
	const tries = said.climbs.flatMap(c => c.tries.map(t => ({...t, of: c.nr})));
	return [
		...logOf(log.entries).open.filter(j => !listed.has(j.nr)).map(j => `job #${j.nr} (“${j.text}”) is still open in the log, and you don't say how it stands now`),
		...said.jobs.flatMap(j => {
			const old = j.nr === null ? null : before.get(j.nr);
			if (old === undefined || (old && old.kind !== 'job')) return [`the log has no job #${j.nr}`];
			return (!old || old.state !== j.state) && wrongTurn(j.turn) ? [`“${j.text}” is given turn ${j.turn}, and ${from}; what is older is in the log already`] : [];
		}),
		...said.climbs.flatMap(c => {
			const old = c.nr === null ? null : before.get(c.nr);
			if (old === null) return [];
			if (old?.kind !== 'climb') return [`the log has no figure #${c.nr}`];
			return old.unit === c.unit ? [] : [`figure #${c.nr} is in “${old.unit}” in the log and has to stay so: give its tries in that`];
		}),
		...tries.flatMap(t => {
			if (t.nr === null) return wrongTurn(t.turn) ? [`the try “${t.name}” is given turn ${t.turn}, and ${from}`] : [];
			const old = before.get(t.nr);
			return old?.kind === 'try' && old.of === t.of ? [] : [`that figure has no try #${t.nr} in the log`];
		}),
		...[...said.jobs, ...said.climbs, ...tries].map(x => x.nr).filter((x, i, all) => x !== null && all.indexOf(x) !== i).map(x => `#${x} is in it twice`),
		...again.map(e => `“${e.kind === 'job' ? e.text : e.name}” is in the log already, as #${e.nr}`),
		...(ready ? said.jobs.filter(j => isOpen(j.state)).map(j => `settle says it is ready, but “${j.text}” is still to be done: if this thread is going to do it, it isn't ready, and else the job is dropped, with where it went as its note`) : []),
	];
};

// The log with what the writer said added to it. What it only said again adds nothing.
export const logWith = (log: ThreadLog, said: LogSaid, turns: SaidTurn[], unread: number): ThreadLog => {
	const before = known(log);
	const last = turns.at(-1)!;
	const entries: Entry[] = [];
	let free = Math.max(0, ...before.keys()) + 1;
	const add = (n: number | null, turn: number | null, what: Job | Climb | Try): number => {
		const at = turns.find(t => t.nr === turn) ?? last;
		const entry: Entry = {nr: n ?? free++, run: at.run, at: at.end, ...what};
		const old = before.get(entry.nr);
		if (!old || Object.entries(what).some(([k, v]) => (old as Record<string, unknown>)[k] !== v)) entries.push(entry);
		return entry.nr;
	};
	for (const {nr, turn, ...job} of said.jobs) {
		// What is only put into other words is said in this turn, whatever turn it gives.
		const old = nr === null ? undefined : before.get(nr);
		add(nr, old?.kind === 'job' && old.state === job.state ? null : turn, {kind: 'job', ...job});
	}
	for (const {nr, tries, ...climb} of said.climbs) {
		const of = add(nr, tries.find(t => t.nr === null)?.turn ?? null, {kind: 'climb', ...climb});
		for (const {nr: n, turn, ...one} of tries) add(n, n === null ? turn : null, {kind: 'try', of, ...one});
	}
	return {upTo: last.end, unread: log.unread + unread, entries: [...log.entries, ...entries]};
};

// The log as the writer is given it: all that is open, and the end of what is over.
const MOST_OVER = 40;
export const logText = (log: ThreadLog, turns: SaidTurn[], timeOf: (at: number) => string): string => {
	const {open, over, climbs} = logOf(log.entries);
	const fresh = newTurns(log, turns);
	const note = (x: {note: string | null}) => (x.note ? ` (${x.note})` : '');
	const part = (title: string, lines: string[]) => (lines.length ? [`${title}\n${lines.join('\n')}`] : []);
	const own = log.entries.some(e => fresh.some(t => t.run === e.run));
	return [
		`New, and not in it yet: turn${fresh.length === 1 ? ` ${fresh[0]!.nr}` : `s ${fresh[0]!.nr} to ${fresh.at(-1)!.nr}`}${own ? ', but for what the agent has put in it itself while working' : ''}.`,
		...part('Still open; say of each how it stands now:', open.map(j => `#${j.nr} ${j.state}: ${j.text}${note(j)}`)),
		...climbs.flatMap(c => part(`#${c.nr} ${c.what}, in ${c.unit || 'no unit'}, ${c.better} is better${c.goal === null ? '' : `, goal ${c.goal}`}:`, c.tries.map(t => `#${t.nr} ${t.name}: ${t.value ?? 'no figure'}, ${t.kept ? 'kept' : 'not kept'}${note(t)}`))),
		...part(over.length > MOST_OVER ? `Over, the last ${MOST_OVER}:` : 'Over:', over.slice(0, MOST_OVER).map(j => `#${j.nr} [${timeOf(j.at)}] ${j.state}: ${j.text}${note(j)}`)),
		...(log.entries.length ? [] : ['(nothing is in it yet)']),
	].join('\n\n');
};
