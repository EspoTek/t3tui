// What writes the pages (`t3tui pages run`, src/pages): which threads it takes and when,
// what it gives Claude to read, what it makes of the answer, where the page ends up, and
// what is kept of all that.
// Against a T3 database of this test's own and a made-up claude; nothing is asked of the
// real one.
//   npx tsx tests/pages-test.mts
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {gunzipSync} from 'node:zlib';
import {until} from './until.mts';
import {page, PAGE, READY} from './pages.mts';
import type {LogSaid} from '../src/pages/work.ts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-pages-'));
process.env['T3CODE_HOME'] = join(dir, 't3');
process.env['T3TUI_PAGES'] = join(dir, 'pages');
process.env['T3TUI_LOG'] = join(dir, 'state', 'log.sqlite');
const {inputFor, TURNS} = await import('../src/pages/brief.ts');
const {PAGE_SCHEMA} = await import('../src/pages/page.ts');
const {serviceFile} = await import('../src/pages/service.ts');
const {fileOf, listedFor, storedIndex, storedPage, storePage} = await import('../src/pages/store.ts');
const {lastTurns, openRecord, turnsUpTo} = await import('../src/pages/threads.ts');
const {writePage} = await import('../src/pages/write.ts');
const {due, givenFor, runWriter} = await import('../src/pages/writer.ts');
const {logOf, NO_LOG} = await import('../src/pages/work.ts');

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail));
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), {got, want});

// ---- a T3 record, with the tables and fields that are read -------------------------------
mkdirSync(join(dir, 't3/userdata'), {recursive: true});
const db = new DatabaseSync(join(dir, 't3/userdata/statev2.sqlite'));
const P = 'orchestration_v2_projection_';
db.exec(`
	CREATE TABLE ${P}threads (thread_id TEXT PRIMARY KEY, title TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT);
	CREATE TABLE ${P}runs (run_id TEXT PRIMARY KEY, thread_id TEXT, ordinal INTEGER, status TEXT, completed_at TEXT, payload_json TEXT);
	CREATE TABLE ${P}turn_items (turn_item_id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, ordinal INTEGER, type TEXT, payload_json TEXT);
	CREATE TABLE ${P}messages (message_id TEXT PRIMARY KEY, thread_id TEXT, role TEXT, created_at TEXT, payload_json TEXT);
`);
let n = 0;
const T0 = Date.now() - 3_600_000;
const iso = (at: number) => new Date(at).toISOString();
const thread = (id: string, more: object = {}, columns: {archived?: string; deleted?: string} = {}) => db.prepare(`INSERT INTO ${P}threads VALUES (?, ?, ?, ?, ?)`).run(id, `Thread ${id}`, columns.archived ?? null, columns.deleted ?? null, JSON.stringify({id, settledAt: null, settledOverride: null, snoozedUntil: null, snoozedAt: null, latestRunCompletedAt: null, lineage: {relationshipToParent: null}, ...more}));
const item = (t: string, run: string, type: string, more: object) => {
	const at = iso(T0 + ++n * 1000);
	db.prepare(`INSERT INTO ${P}turn_items VALUES (?, ?, ?, ?, ?, ?)`).run(`i${n}`, t, run, n, type, JSON.stringify({id: `i${n}`, type, status: 'completed', startedAt: at, updatedAt: at, runId: run, parentItemId: null, ...more}));
};
const message = (t: string, run: string, text: string, by: object = {createdBy: 'user'}) => {
	const id = `m${++n}`;
	db.prepare(`INSERT INTO ${P}messages VALUES (?, ?, 'user', ?, ?)`).run(id, t, iso(T0 + n * 1000), JSON.stringify({id, ...by}));
	item(t, run, 'user_message', {messageId: id, text});
	return id;
};
// A turn: who began it, with what, and how it ended.
const turn = (t: string, text: string, reply: string | null, {status = 'completed', by = {createdBy: 'user'} as object, ended = T0 + 60_000} = {}) => {
	const ordinal = (db.prepare(`SELECT count(*) AS n FROM ${P}runs WHERE thread_id = ?`).get(t) as {n: number}).n + 1;
	const run = `${t}-${ordinal}`;
	const first = message(t, run, text, by);
	if (reply !== null) item(t, run, 'assistant_message', {text: reply});
	db.prepare(`INSERT INTO ${P}runs VALUES (?, ?, ?, ?, ?, ?)`).run(run, t, ordinal, status, status === 'completed' ? iso(ended) : null, JSON.stringify({id: run, status, userMessageId: first, requestedAt: iso(T0), completedAt: status === 'completed' ? iso(ended) : null}));
	return run;
};
const AGENT = {createdBy: 'agent'};

thread('one');
turn('one', 'Make it fast', 'It is.');
turn('one', 'Never mind', null, {status: 'rolled_back'});
thread('two');
turn('two', 'Look at the timer', 'It ran.');
turn('two', 'From another thread: done', 'Then so am I.', {by: AGENT, ended: Date.now() - 1000});
thread('busy');
turn('busy', 'Go', 'Gone.');
turn('busy', 'And again', null, {status: 'running'});
thread('stopped');
turn('stopped', 'Go', null, {status: 'interrupted'});
thread('settled', {settledAt: iso(T0), settledOverride: 'settled'});
turn('settled', 'Go', 'Done.');
thread('back', {settledAt: iso(T0), settledOverride: 'active'});
turn('back', 'Go', 'Done.');
thread('sub', {lineage: {relationshipToParent: 'subagent'}});
turn('sub', 'Go', 'Done.', {by: AGENT});
thread('side', {lineage: {relationshipToParent: 'fork', sideChat: true}});
turn('side', 'Why?', 'Because.');
thread('delegated', {delegatedFrom: {threadId: 'x'}});
turn('delegated', 'Go', 'Done.', {by: AGENT});
thread('taken-over', {delegatedFrom: {threadId: 'x'}});
turn('taken-over', 'Go', 'Done.', {by: AGENT});
turn('taken-over', 'And this', 'Done too.');
thread('archived', {}, {archived: iso(T0)});
turn('archived', 'Go', 'Done.');
thread('deleted', {}, {deleted: iso(T0)});
turn('deleted', 'Go', 'Done.');

// ---- which threads, and when -----------------------------------------------------------------
const record = openRecord();
const last = lastTurns(record);
same('the threads you can see and haven’t put away', last.map(l => l.thread).sort(), ['back', 'busy', 'one', 'stopped', 'taken-over', 'two']);
same('each with the last turn that wasn’t taken back', last.find(l => l.thread === 'one')?.run, 'one-1');
same('one at work, or that you stopped, has nothing to write from yet', last.filter(l => l.ended === null).map(l => l.thread).sort(), ['busy', 'stopped']);
{
	const now = Date.now();
	const order = (threads = {}, tried = new Map(), busy = new Set<string>(), at = now) => due(last, threads, tried, busy, at).map(l => l.thread);
	check('those you wait for are first, and one that was woken by an agent waits until it is quiet', order().slice(0, 3).every(t => ['one', 'back', 'taken-over'].includes(t)) && !order().includes('two'), order());
	check('which is after a while', order({}, new Map(), new Set(), now + 60_000).at(-1) === 'two', order({}, new Map(), new Set(), now + 60_000));
	const listed = listedFor({thread: 'one', run: 'one-1', at: now, seconds: 1, page: PAGE});
	check('one that has its page is left alone', !order({one: listed}).includes('one') && order({one: {...listed, page: {...listed.page!, run: 'one-0'}}}).includes('one'));
	check('as is one being written', !order({}, new Map(), new Set(['one'])).includes('one'));
	const tried = new Map([['one', {run: 'one-1', times: 1, next: now + 1000}]]);
	check('and one that failed, for a while', !order({}, tried).includes('one') && order({}, tried, new Set(), now + 2000).includes('one'));
}

// ---- what Claude reads -------------------------------------------------------------------------
{
	thread('told');
	const first = turn('told', 'Which kit?', 'The blue one.');
	const run = turn('told', '> Shall I order it?\n\nYes', 'Ordered. It comes on Friday.');
	item('told', run, 'assistant_message', {text: 'A helper’s words', parentItemId: 'x'});
	item('told', run, 'dynamic_tool', {toolName: 'mcp__t3tui__news_while_you_work', input: {line: 'It is in the cart'}});
	item('told', run, 'dynamic_tool', {toolName: 'mcp__t3tui__ask_while_you_work', input: {id: 'pay', kind: 'question', text: 'Pay by card?', why: 'The shop takes both.', options: [{label: 'Yes'}]}});
	item('told', run, 'dynamic_tool', {toolName: 'mcp__t3-code__send_to_user', input: {message: 'The receipt: 14'}});
	item('told', run, 'dynamic_tool', {toolName: 'Read', input: {file_path: '/secret'}, output: 'a file'});
	item('told', run, 'command_execution', {input: 'cat /secret', output: 'a file'});
	item('told', run, 'user_input_request', {questions: [{id: 'q', question: 'Red or blue?'}], questionAnswer: {answers: {q: 'Blue'}}});
	item('told', run, 'dynamic_tool', {toolName: 'mcp__t3tui__withdraw_question_while_you_work', input: {id: 'pay', because: 'It takes only cards'}});
	message('told', run, 'From the shop’s thread: it has shipped', AGENT);
	const turns = turnsUpTo(record, 'told', run, TURNS);
	same('a turn is what was said in it, and by whom', turns.at(-1)!.said.map(s => s.who), ['you', 'news', 'ask', 'news', 'ask', 'answered', 'withdrew', 'other']);
	const input = inputFor('Kits', turns, null, NO_LOG, [], Date.now()).text;
	check('with its reply, and the turns before', ['THE AGENT TOOK BACK what it had asked, which needs no answer any more: Pay by card?: It takes only cards', 'Which kit?', 'The blue one.', 'Ordered. It comes on Friday.', 'It is in the cart', 'Pay by card?', 'The shop takes both.', 'The receipt: 14', 'Red or blue?', 'THEY ANSWERED: Blue', 'ANOTHER AGENT OR AN AUTOMATIC CHECK: From the shop'].every(x => input.includes(x)), input);
	check('and nothing of what it did, or a helper said', !input.includes('/secret') && !input.includes('a file') && !input.includes('A helper'), input);
	const log = {...NO_LOG, upTo: turns.find(t => t.run === first)!.end};
	const on = inputFor('Kits', turns, PAGE, log, [], Date.now()).text;
	check('it goes on from the page there was', on.includes('<page_as_it_was>') && on.includes(PAGE.answer) && !input.includes(PAGE.answer), on);
	{
		thread('live');
		const one = turn('live', 'Make it fast', 'It takes 60 s now.');
		item('live', one, 'dynamic_tool', {toolName: 'mcp__t3tui__log_each_try_while_you_work', input: {figure: 'Time to rebuild', unit: 's', better: 'lower', tries: [{name: 'As it was', value: 250, kept: true}, {name: 'Cache on', value: 60, kept: true}]}});
		const given = givenFor(record, lastTurns(record).find(l => l.thread === 'live')!, null, Date.now());
		check('what the agent logged itself is in the log it goes on from', given.input.includes('Time to rebuild, in s, lower is better') && given.input.includes('Cache on: 60, kept') && given.log.entries.length === 3, given.input);
		db.exec(`UPDATE ${P}threads SET deleted_at = 'x' WHERE thread_id = 'live'`);
	}
	{
		thread('lead');
		turn('lead', 'Split it up', 'Three threads are at it.');
		thread('launched', {launchedFrom: {threadId: 'lead'}});
		turn('launched', 'A brief from the lead', 'May I push?', {by: AGENT});
		const yes = turn('launched', '> May I push?\n\nYes, push it', 'Pushed.');
		item('launched', yes, 'user_input_request', {questions: [{id: 'q', question: 'To which branch?'}], questionAnswer: {answers: {q: 'The new one'}}});
		item('launched', yes, 'user_input_request', {questions: [{id: 'r', question: 'Still open?'}]});
		message('launched', yes, 'A note from the lead', AGENT);
		turn('launched', 'The check has ended', 'It is green.', {by: AGENT});
		thread('quiet', {launchedFrom: {threadId: 'lead'}});
		turn('quiet', 'Another brief', null, {by: AGENT, status: 'running'});
		thread('of-another', {launchedFrom: {threadId: 'one'}});
		turn('of-another', 'Not the lead’s', 'No.');
		thread('launched-gone', {launchedFrom: {threadId: 'lead'}}, {deleted: iso(T0)});
		turn('launched-gone', 'In one that was deleted', 'No.');
		const lead = givenFor(record, lastTurns(record).find(l => l.thread === 'lead')!, null, Date.now()).input;
		const part = /<threads_it_launched>\n([^]*)\n<\/threads_it_launched>/.exec(lead)?.[1] ?? '';
		check('of the threads launched from it, it is told what you decided there', ['“Thread launched”', 'THEY WROTE: > May I push?\n\nYes, push it', 'To which branch?', 'THEY ANSWERED: The new one', '“Thread quiet”\n(they wrote nothing in it)'].every(x => part.includes(x)), lead);
		check('and not what agents said there, what is still open there, or what is in other threads', !['brief', 'A note', 'The check', 'green', 'Still open?', 'Not the lead', 'deleted'].some(x => part.includes(x)), part);
		check('and last of all, that those threads ask you themselves', lead.slice(lead.lastIndexOf('</this_turn>')).includes('What one of those threads asks or needs of them'), lead.slice(-900));
		check('a thread that launched none hears nothing of it', !input.includes('threads_it_launched'));
		db.exec(`UPDATE ${P}threads SET deleted_at = 'x' WHERE thread_id IN ('lead', 'launched', 'quiet', 'of-another')`);
	}
	thread('long');
	for (let i = 0; i < 80; i++) turn('long', `Question ${i}.`, `Answer ${i}. ${'x'.repeat(1800)}`, {ended: T0 + i * 1000});
	const long = inputFor('Long', turnsUpTo(record, 'long', 'long-80', TURNS), null, NO_LOG, [], Date.now()).text;
	check('a long thread is read from its end back, for as long as there is room', long.includes('Question 79.') && long.includes('Question 60.') && !long.includes('Question 10.') && long.length < 70_000, long.length);
	const of = lastTurns(record).find(l => l.thread === 'long')!;
	const stored = (n: number, log = {...NO_LOG, upTo: T0 + (n - 1) * 1000}) => ({thread: 'long', run: `long-${n}`, at: 1, seconds: 1, page: PAGE, log});
	const all = givenFor(record, of, null, Date.now());
	check('with a log that says how many turns it was too long to read', all.unread === all.turns[0]!.nr - 1 && all.unread > 20 && all.turns.at(-1)!.nr === 80, all.unread);
	same('and nothing is unread when the log goes on from the turn before', givenFor(record, of, stored(79), Date.now()).unread, 0);
	const older = givenFor(record, of, {...stored(79), log: undefined}, Date.now());
	check('a page from before there were logs is gone on from, with the thread read from its start', older.unread === all.unread && older.turns.length === all.turns.length && older.input.includes(PAGE.answer) && older.input.includes('Shall I deploy it?'), older.unread);
	const entry = (nr: number, run: string) => ({nr, run, at: 1, kind: 'job' as const, text: `From ${run}`, state: 'done' as const, note: null});
	const rewound = givenFor(record, of, {...stored(99, {upTo: T0 + 99_000, unread: 0, entries: [entry(1, 'long-70'), entry(2, 'long-99')]})}, Date.now());
	check('one from a turn you took back is not gone on from, and its log keeps the rest', !rewound.input.includes(PAGE.answer) && rewound.log.entries.map(e => e.run).join() === 'long-70' && rewound.input.includes('New, and not in it yet: turn 80.'), rewound.log);
	const since = inputFor('Long', turnsUpTo(record, 'long', 'long-80', TURNS), PAGE, stored(78).log, [], Date.now()).text;
	check('and with a page to go on from, from a little before that', since.includes('Question 73.') && !since.includes('Question 70.'), since.length);
	check('the shape it answers in has no word Claude’s doesn’t know', !PAGE_SCHEMA.includes('oneOf') && !PAGE_SCHEMA.includes('$schema') && PAGE_SCHEMA.length > 2000);
}

// ---- a made-up claude ----------------------------------------------------------------------------
// It says what is in answers/<n>, for the nth time it is asked, and keeps what it was given.
const claude = join(dir, 'claude');
mkdirSync(join(dir, 'answers'));
writeFileSync(claude, `#!/bin/sh\ncd "${dir}"\nn=$(ls asked-* 2>/dev/null | wc -l | tr -d ' ')\ncat > "asked-$n"\necho "$*" > "args-$n"\nenv > "env-$n"\n[ -f "answers/$n" ] || n=last\ncat "answers/$n"\n`, {mode: 0o755});
const answers = (all: unknown[]) => {
	for (const f of ['asked', 'args', 'env']) for (let i = 0; i < 40; i++) rmSync(join(dir, `${f}-${i}`), {force: true});
	rmSync(join(dir, 'answers'), {recursive: true});
	mkdirSync(join(dir, 'answers'));
	all.forEach((a, i) => writeFileSync(join(dir, 'answers', i === all.length - 1 ? 'last' : String(i)), JSON.stringify(a)));
};
const USE = {'claude-sonnet-5-6': {inputTokens: 2, cacheCreationInputTokens: 9000, cacheReadInputTokens: 4000, outputTokens: 1200, costUSD: 0.05, costBasis: 'list'}};
const SAID: LogSaid = {jobs: [{nr: null, text: 'Made the scan fast', state: 'done', note: null, turn: 1}], climbs: []};
const good = (p: object, log: LogSaid = {jobs: [], climbs: []}) => ({is_error: false, result: '', structured_output: {...p, log}, modelUsage: USE});
const GIVEN = {input: 'The thread.', turns: [{run: 'T-1', nr: 1, start: 1, end: 2, said: [], reply: '', logged: []}], log: NO_LOG, unread: 0};
const ABOUT = {thread: 'T', run: 'T-1', title: 'A thread'};
// What the log has since it was last looked at.
let looked = 0;
const logged = () => {
	const log = new DatabaseSync(process.env['T3TUI_LOG']!, {readOnly: true});
	const asks = log.prepare('SELECT * FROM asks WHERE id > ? ORDER BY id').all(looked) as {id: number; thread: string; run: string; title: string; input: Uint8Array; output: string | null; wrong: string | null; at: number; ms: number}[];
	const spend = log.prepare('SELECT ask, model, input, cache_write AS written, cache_read AS read, output, usd FROM spend WHERE ask > ? ORDER BY ask').all(looked).map(s => ({...s}));
	log.close();
	looked = asks.at(-1)?.id ?? looked;
	return {asks: asks.map(a => ({...a, input: gunzipSync(a.input).toString()})), spend};
};
const asked = (i: number) => readFileSync(join(dir, `asked-${i}`), 'utf8');
const signal = new AbortController().signal;
{
	process.env['CLAUDECODE'] = '1';
	process.env['T3CODE_THREAD_ID'] = 'T';
	answers([good(PAGE, SAID)]);
	const wrote = await writePage(claude, ABOUT, GIVEN, signal);
	same('a page it wrote is the page', wrote.page, PAGE);
	same('and what it said of the log is in the log', logOf(wrote.log.entries).over.map(j => [j.text, j.run, j.at]), [['Made the scan fast', 'T-1', 2]]);
	const args = readFileSync(join(dir, 'args-0'), 'utf8');
	check('Sonnet is asked, with no tools, no settings of yours and nothing kept', ['--model sonnet', '--tools  ', '--setting-sources  ', '--strict-mcp-config', '--no-session-persistence', '--json-schema'].every(x => args.includes(x)), args.replace(PAGE_SCHEMA, ''));
	check('the thread is given on stdin, not where other programs can read it', asked(0) === 'The thread.' && !args.includes('The thread.'));
	check('and nothing says that it runs in an agent’s thread', !/^(CLAUDE|T3CODE_)/m.test(readFileSync(join(dir, 'env-0'), 'utf8')));
	answers([good(page({settle: {ready: true, until: null, why: 'Done.'}})), good(PAGE)]);
	logged();
	await writePage(claude, ABOUT, GIVEN, signal);
	check('one that says two things at once is sent back, saying what is wrong', asked(1).includes('something is still theirs to do') && asked(1).startsWith('The thread.'), asked(1));
	{
		const {asks, spend} = logged();
		same('both times are in the log, with the thread, what it was given and what was wrong', asks.map(a => [a.thread, a.run, a.title, a.input === asked(asks.indexOf(a)), a.wrong?.includes('something is still theirs to do') ?? null]), [['T', 'T-1', 'A thread', true, true], ['T', 'T-1', 'A thread', true, null]]);
		same('and the page as it came back', JSON.parse(asks[1]!.output!), good(PAGE).structured_output);
		same('with what each used, in Claude’s own count', spend.map(({ask: _, ...s}) => s), Array(2).fill({model: 'claude-sonnet-5-6', input: 2, written: 9000, read: 4000, output: 1200, usd: 0.05}));
	}
	const fails = async (all: unknown[]) => {
		answers(all);
		return writePage(claude, ABOUT, GIVEN, signal).then(() => '', (e: Error) => e.message);
	};
	check('but only once', (await fails([good({})])).includes('wrong twice'));
	check('a limit that has been reached is what it says', (await fails([{is_error: true, result: 'You’ve hit your limit · resets 3pm', modelUsage: {}}])).includes('You’ve hit your limit'));
	const limit = logged();
	same('which is in the log, and used nothing', [limit.asks.at(-1)!.output, limit.asks.at(-1)!.wrong?.includes('hit your limit'), limit.spend.filter(s => s['ask'] === limit.asks.at(-1)!.id)], [null, true, []]);
	const odd = await fails([{is_error: false, structured_output: PAGE}]);
	same('an answer that doesn’t say what it used is no page, and its use is logged as not known', [odd.includes('modelUsage'), logged().spend.map(s => [s['model'], s['usd']])], [true, [['use not reported', null]]]);
	const slow = new AbortController();
	writeFileSync(join(dir, 'slow'), '#!/bin/sh\nexec sleep 30\n', {mode: 0o755});
	const stopped = writePage(join(dir, 'slow'), ABOUT, GIVEN, slow.signal).then(() => '', (e: Error) => e.name);
	setTimeout(() => slow.abort(), 100);
	same('one that is stopped, for an update say, is logged the same way', [await stopped, logged().spend.map(s => s['usd'])], ['AbortError', [null]]);
	check('no Claude there is said', (await writePage(join(dir, 'nowhere'), ABOUT, GIVEN, signal).then(() => '', (e: Error) => e.message)).includes('couldn’t run'.replace('’', "'")));
	check('only you can read the log', statSync(join(dir, 'state')).mode % 0o100 === 0);
}

// ---- all of it ---------------------------------------------------------------------------------------
{
	const said: string[] = [];
	db.exec(`UPDATE ${P}threads SET deleted_at = 'x' WHERE thread_id IN ('long', 'told', 'back', 'taken-over')`);
	storePage({thread: 'long', run: 'long-1', at: 1, seconds: 1, page: PAGE});
	storePage({thread: 'settled', run: 'settled-1', at: 1, seconds: 1, page: READY});
	answers([good(PAGE, SAID), good(READY)]);
	const bundle = join(dir, 'pages.mjs');
	writeFileSync(bundle, '1');
	const running = runWriter(() => claude, bundle, line => said.push(line));
	await until(() => storedPage('one') !== null);
	const one = storedPage('one')!;
	same('a thread whose turn has ended has its page', [one.run, one.page.answer], ['one-1', PAGE.answer]);
	same('and its log', logOf(one.log!.entries).over.map(j => [j.text, j.run]), [['Made the scan fast', 'one-1']]);
	await until(() => storedIndex()?.threads['one']?.page != null && storedIndex()?.threads['one']?.writing === null);
	const index = storedIndex()!;
	same('and the index has what the list needs of it', [index.threads['one']!.page?.settle, index.threads['one']!.page?.yours.map(y => y.id)], [PAGE.settle, ['deploy', 'plug']]);
	same('with every thread that isn’t put away in it', Object.keys(index.threads).sort(), ['busy', 'one', 'stopped', 'two']);
	check('a page of a thread that is gone goes, and one you put away keeps its own', !existsSync(join(dir, 'pages', fileOf('long'))) && storedPage('settled')?.page.answer === READY.answer);
	check('only you can read them', statSync(join(dir, 'pages', fileOf('one'))).mode % 0o100 === 0);
	check('a second one doesn’t start beside it', (await runWriter(() => claude, null, () => {}).then(() => '', (e: Error) => e.message)).includes('another one is writing them already'));
	check('the one an agent woke is still waiting to be quiet', storedPage('two') === null);

	const next = turn('one', 'And the backups?', 'They are fast too.');
	await until(() => storedPage('one')!.run === next);
	check('its log keeps what the page forgets', logOf(storedPage('one')!.log!.entries).over.length === 1 && asked(1).includes('#1 [') && asked(1).includes('done: Made the scan fast'), asked(1));
	check('the next turn’s page is written from the one before', storedPage('one')!.page.settle.ready && asked(1).includes(PAGE.answer) && asked(1).includes('They are fast too.'), asked(1));

	answers([{is_error: true, result: 'You’ve hit your limit', modelUsage: {}}]);
	const third = turn('one', 'And the rest?', 'Slow.');
	await until(() => storedIndex()!.threads['one']!.problem !== null);
	same('one that can’t be written says why, and keeps the page there was', [storedIndex()!.threads['one']!.problem?.run, storedIndex()!.threads['one']!.problem?.text.includes('hit your limit'), storedPage('one')!.run], [third, true, next]);

	db.exec(`UPDATE ${P}threads SET payload_json = json_set(payload_json, '$.settledOverride', 'settled') WHERE thread_id = 'one'`);
	await until(() => !('one' in storedIndex()!.threads));
	check('one you settle leaves the index', !('one' in storedIndex()!.threads));

	rmSync(bundle);
	writeFileSync(bundle, '2');
	await running;
	check('it ends once an update has put another in its place, for the service to start that', true);
	check('what it did is in its log, by the thread’s name', said.some(l => /^Thread one: page written in \d+ s$/.test(l)) && said.some(l => l.startsWith('Thread one: no page: ')), said);
}

// ---- the service -------------------------------------------------------------------------------------
{
	const unit = serviceFile('linux-x64', '/home/someone');
	check('on Linux a user service that is always there', unit.path === '/home/someone/.config/systemd/user/t3tui-pages.service' && ['ExecStart=%h/.local/bin/t3tui pages run', 'Restart=always', 'WantedBy=default.target'].every(x => unit.text.includes(x)), unit);
	const plist = serviceFile('macos-arm64', '/Users/some & one');
	check('on a Mac an agent of your own session', plist.path.endsWith('Library/LaunchAgents/local.t3tui.pages.plist') && /<string>\/Users\/some &amp; one\/.local\/bin\/t3tui<\/string>\s*<string>pages<\/string>\s*<string>run<\/string>/.test(plist.text) && /<key>KeepAlive<\/key>\s*<true\/>/.test(plist.text) && !plist.text.includes('some & one'), plist);
}

record.close();
db.close();
rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
