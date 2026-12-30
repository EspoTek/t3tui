// The log beside a thread's page (src/pages/work.ts): what the writer says of it is added
// and never written over, what it leaves out is asked for, what comes of a turn goes with
// that turn, and how it is drawn (src/ui/logRows.ts).
//   npx tsx tests/log-test.mts
import {EMPTY, type Desk, type Need} from '../src/desk/desk.ts';
import type {SaidTurn} from '../src/pages/threads.ts';
import {logAfter, logOf, logText, logWith, logWithCalls, newTurns, NO_LOG, problemsOfLog, type LogCall, type LogSaid, type ThreadLog} from '../src/pages/work.ts';
import {copy} from '../src/ui/copy.ts';
import {logRows, logWidth} from '../src/ui/logRows.ts';
import {deskAction, WIDEST, widthOf} from '../src/ui/pageRows.ts';
import type {Row} from '../src/ui/rows.ts';
import {PAGE} from './pages.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `\n${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), {got, want});

// Turn n ends at noon, n days into December.
const day = (n: number) => new Date(2026, 11, n, 12).getTime();
const turn = (nr: number): SaidTurn => ({run: `r${nr}`, nr, start: day(nr) - 1000, end: day(nr), said: [], reply: '', logged: []});
const job = (nr: number | null, text: string, state: LogSaid['jobs'][number]['state'], at: number, note: string | null = null) => ({nr, text, state, note, turn: at});
const jobs = (...all: LogSaid['jobs']): LogSaid => ({jobs: all, climbs: []});
const attempt = (name: string, value: number | null, kept: boolean, at: number, note: string | null = null, nr: number | null = null) => ({nr, name, value, kept, note, turn: at});
const climb = (nr: number | null, ...tries: LogSaid['climbs'][number]['tries']): LogSaid => ({jobs: [], climbs: [{nr, what: 'Time to rebuild', unit: 's', better: 'lower', goal: 30, tries}]});
const texts = (log: ThreadLog) => {
	const {open, over} = logOf(log.entries);
	return {open: open.map(j => j.text), over: over.map(j => j.text)};
};

// ---- what is kept ----------------------------------------------------------------------------
const first = logWith(NO_LOG, jobs(job(null, 'Deploy', 'done', 1), job(null, 'Move the shop', 'next', 2), job(null, 'Test it', 'doing', 2)), [turn(1), turn(2)], 0);
{
	same('what is being done is before what is next, and what is done apart', texts(first), {open: ['Test it', 'Move the shop'], over: ['Deploy']});
	same('each is of the turn it happened in', first.entries.map(e => [e.nr, e.run, e.at]), [[1, 'r1', day(1)], [2, 'r2', day(2)], [3, 'r2', day(2)]]);
	const turns = [turn(1), turn(2), turn(3)];
	const next = logWith(first, jobs(job(2, 'Move the shop', 'next', 3), job(3, 'Tested it: all fine', 'done', 3), job(null, 'Deploy', 'done', 3)), turns, 0);
	same('two things by the same name are two', texts(next), {open: ['Move the shop'], over: ['Deploy', 'Tested it: all fine', 'Deploy']});
	same('and what is only said again adds nothing', next.entries.length, first.entries.length + 2);
	const worded = logWith(next, jobs(job(2, 'Move the shop', 'next', 4), job(1, 'Deployed the site', 'done', 4)), [...turns, turn(4)], 0);
	same('one put into other words is still from when it was done', logOf(worded.entries).over.find(j => j.nr === 1), {nr: 1, run: 'r4', at: day(1), kind: 'job', text: 'Deployed the site', state: 'done', note: null});
	const back = logAfter(worded, [turn(1), turn(2)]);
	same('what came of turns you take back goes, and what they had closed is open again', [texts(back), back.upTo], [texts(first), day(2)]);
	same('with none of them left there is no log', texts(logAfter(worded, [])), {open: [], over: []});
	same('the turn it is written for is new, whenever the one before it ended', newTurns({...NO_LOG, upTo: day(4)}, [turn(2), turn(3)]).map(t => t.nr), [3]);
	same('turns that were never read are counted', logWith({...first, unread: 2}, jobs(), [turn(9)], 3).unread, 5);
}

// ---- what is sent back ------------------------------------------------------------------------
{
	const turns = [turn(2), turn(3)];
	const wrong = (said: LogSaid, ready = false) => problemsOfLog(said, first, turns, ready);
	const both = [job(2, 'Move the shop', 'next', 3), job(3, 'Test it', 'doing', 3)];
	same('a job that is still open has to be said again', wrong(jobs(both[0]!)).map(w => w.startsWith('job #3 (“Test it”) is still open')), [true]);
	same('and then nothing is wrong', wrong(jobs(...both, job(null, 'Paid', 'done', 3))), []);
	check('what is older than the log can’t be added to it again', wrong(jobs(...both, job(null, 'Deploy', 'done', 2)))[0]?.includes('is given turn 2') === true, wrong(jobs(...both, job(null, 'Deploy', 'done', 2))));
	same('nor a number that isn’t in it', wrong(jobs(...both, job(9, 'Paid', 'done', 3))), ['the log has no job #9']);
	same('nor one twice', wrong(jobs(...both, both[0]!)), ['#2 is in it twice']);
	same('a thread that is ready has nothing left to do', wrong(jobs(...both), true).length, 2);
	same('though what went elsewhere is no hindrance', wrong(jobs(job(2, 'Move the shop', 'dropped', 3, 'in the shop’s thread'), job(3, 'Test it', 'done', 3)), true), []);
	const tried = logWith(first, climb(null, attempt('As it was', 250, true, 3)), [turn(3)], 0);
	same('a try goes with its own figure', problemsOfLog({...climb(5), jobs: both}, tried, [turn(4)], false).length, 1);
	const text = logText(tried, [turn(3), turn(4)], at => `day ${new Date(at).getDate()}`);
	check('the writer is given all of it, by number', ['New, and not in it yet: turn 4.', '#3 doing: Test it', '#4 Time to rebuild, in s, lower is better, goal 30:', '#5 As it was: 250, kept', '#1 [day 1] done: Deploy'].every(x => text.includes(x)), text);
}

// ---- what the agent puts there itself ----------------------------------------------------------
{
	let clock = day(3) - 500;
	const said = (...all: {text: string; state: 'next' | 'doing' | 'done' | 'dropped'; note?: string; insteadOf?: string}[]): LogCall => ({run: 'r3', at: ++clock, type: 'jobs', jobs: all.map(j => ({note: null, insteadOf: null, ...j}))});
	const tried = (figure: string, name: string, value: number | null, kept = true, goal: number | null = null): LogCall => ({run: 'r3', at: ++clock, type: 'tries', figure, unit: 's', better: 'lower', goal, insteadOf: null, tries: [{name, value, kept, note: null}]});
	const jobsNow = logWithCalls(first, [said({text: 'move the shop', state: 'doing'}, {text: 'Pay', state: 'next'}), said({text: 'Moved the shop: nothing lost', state: 'done', insteadOf: 'Move the shop'}, {text: 'Pay', state: 'doing'}), said({text: 'Deploy', state: 'doing'})]);
	same('a job it names is the one in the log, by its words or how they begin', texts(jobsNow), {open: ['Test it', 'Pay', 'Deploy'], over: ['Moved the shop: nothing lost', 'Deploy']});
	same('one that was over by the same name before stays over', logOf(jobsNow.entries).over.at(-1)?.nr, 1);
	same('said twice it is there once', texts(logWithCalls(first, [said({text: 'Pay', state: 'done'}), said({text: 'Pay', state: 'done'})])).over, ['Pay', 'Deploy']);
	const known = logWith(first, climb(null, attempt('As it was', 250, true, 2)), [turn(2)], 0);
	const live = logWithCalls(known, [tried('time to rebuild', 'Compiler cache on', 60), tried('Time to rebuild', 'Compiler cache on', 58), tried('Time to rebuild', 'As it was', 251)]);
	same('a try goes to the figure of that name, and one sent again takes its own place', logOf(live.entries).climbs.map(c => [c.what, c.goal, c.tries.map(t => [t.name, t.value])]), [['Time to rebuild', 30, [['As it was', 251], ['Compiler cache on', 58]]]]);
	const right = (call: LogCall, insteadOf: string): LogCall => ({...(call as LogCall & {type: 'tries'}), insteadOf});
	const moved = logWithCalls(known, [tried('Rebuild', 'Compiler cache on', 60), right(tried('Time to rebuild', 'Compiler cache on', 60), 'Rebuild')]);
	same('put right, the one by the wrong name is gone', logOf(moved.entries).climbs.map(c => [c.what, c.tries.length]), [['Time to rebuild', 2]]);
	same('but never one from before the turn', logOf(logWithCalls(known, [right(tried('Size', 'As it was', 7), 'Time to rebuild')]).entries).climbs.length, 2);
	same('and so is a job’s, once it says which it is', texts(logWithCalls(first, [said({text: 'Get the shop moved', state: 'doing'}), said({text: 'Get the shop moved', state: 'doing', insteadOf: 'Move the shop'})])).open, ['Get the shop moved', 'Test it']);
	const ms = (value: number, unit: string): LogCall => ({...(tried('Time to rebuild', 'Compiler cache on', value) as LogCall & {type: 'tries'}), unit});
	same('in another unit it is another figure, so that nothing is read in the wrong one', logOf(logWithCalls(known, [ms(60_000, 'ms')]).entries).climbs.map(c => [c.unit, c.tries.map(t => t.value)]), [['s', [250]], ['ms', [60_000]]]);
	same('until it is sent again in the right one', logOf(logWithCalls(known, [ms(60_000, 'ms'), right(ms(60, 's'), 'Time to rebuild')]).entries).climbs.map(c => [c.unit, c.tries.map(t => t.value)]), [['s', [250, 60]]]);
	check('nor can the writer give a figure another unit', problemsOfLog({jobs: [job(2, 'Move the shop', 'next', 3), job(3, 'Test it', 'doing', 3)], climbs: [{...climb(4).climbs[0]!, unit: 'ms'}]}, known, [turn(3)], false)[0]?.includes('has to stay so') === true);
	same('but the same change can be a try at two figures', logOf(logWithCalls(known, [tried('Size', 'Compiler cache on', 7), tried('Time to rebuild', 'Compiler cache on', 60)]).entries).climbs.map(c => c.tries.length), [2, 1]);
	const turns = [turn(3)];
	const all = [job(2, 'Move the shop', 'next', 3), job(3, 'Test it', 'doing', 3)];
	const own = logWithCalls(known, [said({text: 'Paid', state: 'done'}), tried('Time to rebuild', 'Compiler cache on', 60)]);
	same('the writer can’t give again as new what the agent put there', problemsOfLog({jobs: [...all, job(null, 'Paid', 'done', 3)], climbs: climb(4, attempt('Compiler cache on', 60, true, 3)).climbs}, own, turns, false).map(w => w.endsWith('is in the log already, as #6') || w.endsWith('is in the log already, as #7')), [true, true]);
	check('and is told that it is there', logText(own, turns, String).includes('turn 3, but for what the agent has put in it itself') && !logText(known, turns, String).includes('itself'), logText(own, turns, String));
	same('what it leaves open has to be accounted for', problemsOfLog({jobs: all, climbs: []}, logWithCalls(first, [said({text: 'Pay', state: 'doing'})]), turns, false).length, 1);
}

// ---- how it is drawn ----------------------------------------------------------------------------
{
	const NOW = day(5) + 3_600_000;
	const text = (rows: Row[] | null) => (rows ?? []).map(r => r.map(s => s.text).join('').trimEnd()).join('\n');
	const falling = (s: string, ...x: string[]) => x.map(y => s.indexOf(y)).every((n, i, all) => n > (all[i - 1] ?? -1));
	const needs: Need[] = [{key: 'page:plug', id: 'plug', kind: 'action', text: 'Plug the board in, in the left socket and not in the right one', why: null, options: [], sides: null, command: null, place: null, how: []}];
	const desk = (log: ThreadLog, more: Partial<Desk> = {}): Desk => ({...EMPTY, page: {page: PAGE, run: 'r5', at: NOW}, log, current: true, needs, ...more});
	const tried = logWith(first, climb(null, attempt('As it was', 250, true, 3), attempt('Compiler cache on', 60, true, 4), attempt('Without the last step', 29, false, 5, 'You chose to keep it'), attempt('Twice the memory', null, false, 5, 'It crashed')), [turn(3), turn(4), turn(5)], 0);
	const full = logWith(tried, jobs(job(2, 'Move the shop', 'dropped', 5, 'The shop’s thread does it'), job(null, 'Paid', 'done', 5)), [turn(5)], 7);
	const rows = logRows(desk(full), 50, NOW)!;
	const s = text(rows);
	check('what is yours, what is to be done, what was tried, and what was done, the newest first', falling(s, 'To do', '◆ Plug the board in', '◐ Test it', 'Time to rebuild', 'Done', 'Paid', 'Deploy', copy.log.unread(7)), s);
	check('what is yours is one line that goes to it', rows.filter(r => r.some(x => x.link)).length === 1 && deskAction(rows.flat().find(x => x.link)!.link!)?.on === 'page:plug', s);
	check('and gone once you have seen to it', !text(logRows(desk(full, {needs: []}), 50, NOW)).includes('Plug'));
	check('a figure says what it is now and what it was', s.includes('60 s now, from 250 s · goal 30 s'), s);
	const bar = (name: string) => (s.split('\n').find(l => l.includes(name))?.match(/▇/g) ?? []).length;
	check('each try has a bar as long as its figure, the newest first', falling(s, '✗ Twice the memory', '★ Without the last', '✓ Compiler cache on', '○ As it was') && bar('As it was') > bar('Compiler cache') && bar('Compiler cache') > bar('Without the last') && bar('Without the last') > 0, s);
	check('one that gave no figure says so, and why', s.includes(copy.log.noFigure) && s.includes('It crashed') && bar('Twice the memory') === 0, s);
	check('today’s is under today and the rest under its day', falling(s, 'today', 'Paid', '1 Dec', 'Deploy'), s);
	check('what was dropped is there, struck out, with where it went', falling(s, 'Done', 'Move the shop', 'The shop’s thread does it') && rows.flat().some(x => x.text.includes('Move the shop') && x.strikethrough), s);
	const money = logWith(NO_LOG, {jobs: [], climbs: [{nr: null, what: 'Parts', unit: 'US$', better: 'lower', goal: null, tries: [attempt('As it was', 1.7, true, 5)]}]}, [turn(5)], 0);
	check('money is written as money', text(logRows(desk(money), 50, NOW)).includes('US$1.70 now'), text(logRows(desk(money), 50, NOW)));
	for (const w of [36, 54, 118]) check(`nothing is wider than ${w} columns`, logRows(desk(full), w, NOW)!.every(r => widthOf(r) <= w), logRows(desk(full), w, NOW)!.map(widthOf));
	same('a thread with nothing in its log has none', logRows(desk(NO_LOG), 50, NOW), null);
	const widths = [80, 110, 111, 121, 171, 400].map(w => [w, logWidth(w)] as const);
	check('it stands beside the page where both have room', widths.every(([w, l]) => (w < 111 ? l === null : l !== null && l >= 36 && l <= 60 && w - 3 - l >= 72)), widths);
	check('and takes what the page has no use for', logWidth(174) === 174 - 3 - WIDEST, widths);
}

process.exit(failures ? 1 : 0);
