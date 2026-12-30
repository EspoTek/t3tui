// Answers to what a thread's agent needs from you, against a made-up T3 that takes
// messages as the real one does, into the turn that is running, behind it, or as
// a new turn, and that hands over the pages of its threads as the real one does.
// Something no longer waits on you for exactly as long as an answer to it, or anything
// else you wrote after it, stands, in every window of t3tui, and waits again when that
// is taken back. What you dismiss is off this machine's, and its agent is told with
// your next message.
//   npx tsx tests/desk-answers-test.mts
import {createServer} from 'node:http';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WebSocketServer, type WebSocket} from 'ws';
import {fakeT3Process} from './fake-t3.mts';
import {until} from './until.mts';
import {ask} from '../src/desk/tools/ask.ts';
import type {Page} from '../src/pages/page.ts';
import {fileOf, FOLDER, INDEX, listedFor, type Index} from '../src/pages/store.ts';
import {page, READY} from './pages.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-answers-'));
for (const [name, file] of [['HOME', ''], ['T3CODE_HOME', 't3'], ['T3TUI_TOKENS', 'tokens.json'], ['T3TUI_SETTINGS', 'settings.json'], ['T3TUI_DESK', 'desk.json']] as const) process.env[name] = join(dir, file);
writeFileSync(join(dir, 'tokens.json'), '{}');

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};

// ---- the made-up T3 ------------------------------------------------------------------
type Rec = Record<string, any>;
const START = Date.now() - 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const item = (id: string, type: string, runId: string, more: Rec): Rec => ({id, type, status: 'completed', startedAt: iso(START), updatedAt: iso(START), runId, parentItemId: null, ...more});
const run = (id: string, ordinal: number, status: string, userMessageId: string): Rec => ({id, ordinal, status, userMessageId, startedAt: iso(START), completedAt: status === 'completed' ? iso(START) : null, providerInstanceId: 'claudeAgent', providerThreadId: null, queuePosition: null});
// A thread whose agent has asked one question, and is still at work or done.
const thread = (id: string, working: boolean) => ({
	shell: {id, projectId: 'p', title: id, modelSelection: {instanceId: 'claudeAgent', model: 'm'}, runtimeMode: 'full-access', interactionMode: 'default', branch: null, worktreePath: null, status: working ? 'running' : 'completed', activeRunId: working ? 'r1' : null, latestRunId: 'r1', activityRunStatus: working ? 'running' : null, blockedOnThreadWait: false, pendingBackgroundTasks: [], pendingRuntimeRequest: null, hasActionableProposedPlan: false, lastError: null, settledOverride: null, snoozedUntil: null, snoozedAt: null, latestRunCompletedAt: null, settledAt: null, archivedAt: null, updatedAt: iso(START), latestUserAuthoredMessageAt: iso(START)} as Rec,
	runs: [run('r1', 1, working ? 'running' : 'completed', 'm1')],
	messages: [{id: 'm1', createdAt: iso(START), createdBy: 'user', text: 'go'}] as Rec[],
	items: [item('u1', 'user_message', 'r1', {messageId: 'm1', text: 'go'}), item(`ask-${id}`, 'dynamic_tool', 'r1', {toolName: `mcp__t3tui__${ask.name}`, input: {id: 'which', kind: 'question', text: 'Which one?', why: 'It holds up the test.', options: [{label: 'A'}, {label: 'B'}]}})],
	checkpoints: [{id: 'cp', scopeId: 'cs', runId: 'r1', appRunOrdinal: 1, ordinalWithinScope: 1, status: 'ready'}],
	sequence: 1,
});
type Thread = ReturnType<typeof thread>;
// One whose page has several things that need you.
const several = thread('several', false);
several.items = [several.items[0]!, item('said', 'assistant_message', 'r1', {text: 'It works.'})];
const quiet = thread('quiet', false);
quiet.items = [quiet.items[0]!, item('said-2', 'assistant_message', 'r1', {text: 'It works.'})];

// Where each thread's page is kept, as its writer would.
const HOME = '/home/someone';
const files = new Map<string, string>();
const index: Index = {version: 1, at: Date.now(), pid: 1, threads: {}};
const keep = () => files.set(INDEX, JSON.stringify({...index, at: Date.now()}));
const written = (id: string, run: string, p: Page) => {
	const stored = {thread: id, run, at: Date.now(), seconds: 9, page: p};
	files.set(fileOf(id), JSON.stringify(stored));
	index.threads[id] = listedFor(stored);
	keep();
};
const decide = (id: string, text: string) => ({kind: 'decide' as const, id, text, why: 'So that it goes on.', answers: [], sides: null});
const deed = (id: string, text: string) => ({kind: 'do' as const, id, text, why: null, how: []});
written('several', 'r1', page({yours: [{...decide('deploy', 'Shall I deploy it?'), answers: [{label: 'Yes', detail: null}], sides: {for: ['It is fast.'], against: ['It is late.']}}, decide('old', 'Keep the old one?'), deed('plug', 'Plug the board in')]}));
written('quiet', 'r1', READY);
// T3 waiting on you for an approval, in a thread that needs nothing else yet.
const approving = thread('approving', true);
approving.items = [approving.items[0]!, item('may-i', 'approval_request', 'r1', {status: 'waiting', ordinal: 2, requestId: 'req', requestKind: 'command', prompt: 'ls'})];
// An agent held up on T3's own card for a password (request_secret), in the shape
// T3 0.1.18 records it, with nothing of its own on the desk. T3 counts the thread
// as waiting on you by the card (`userOnly`).
const secret = thread('secret', true);
secret.items = [secret.items[0]!, item('card', 'secret_request', 'r1', {status: 'waiting', ordinal: 2, label: 'Laptop login password', reason: 'For one sudo command on the laptop.', delivery: 'file', secretStatus: 'pending'})];
secret.shell['pendingRuntimeRequest'] = {id: 'card', kind: 'user_input', userOnly: true};
const threads = new Map([thread('idle', false), thread('steers', true), thread('queues', true), several, quiet, approving, secret].map(t => [t.shell['id'] as string, t]));
type To = {ws: WebSocket; id: string};
const following = new Map<string, To[]>();
const shells: To[] = [];
const chunk = (to: To, values: unknown[]) => to.ws.send(JSON.stringify({_tag: 'Chunk', requestId: to.id, values}));
const projection = (t: Thread) => ({thread: {...t.shell, activeProviderThreadId: null}, runs: t.runs, attempts: [], messages: t.messages, checkpoints: t.checkpoints, checkpointScopes: [{id: 'cs'}], runtimeRequests: t.shell['id'] === 'approving' ? [{id: 'req', status: 'pending', responseCapability: {type: 'live'}}] : [], visibleTurnItems: t.items.map(i => ({item: i, visibility: 'local'})), plans: [], providerThreads: [], providerTurns: [], providerSessions: []});
// Every event so far: a window that has a copy of a thread is sent what came after
// it when it starts to follow the thread.
const log: Rec[] = [];
const event = (t: Thread, kind: 'run' | 'message' | 'turn-item', payload: Rec) => {
	const list = {run: t.runs, message: t.messages, 'turn-item': t.items}[kind];
	const i = list.findIndex(x => x['id'] === payload['id']);
	if (i === -1) list.push(payload);
	else list[i] = payload;
	t.sequence++;
	const sent = {kind: 'event', sequence: t.sequence, event: {type: `${kind}.updated`, payload}};
	log.push({id: t.shell['id'], ...sent});
	for (const to of following.get(t.shell['id']) ?? []) chunk(to, [sent]);
};
const shell = (t: Thread, more: Rec) => {
	Object.assign(t.shell, more);
	for (const to of shells) chunk(to, [{kind: 'thread.updated', location: 'active', thread: t.shell}]);
};
const commands: Record<string, (t: Thread, c: Rec) => void> = {
	'message.dispatch': (t, c) => {
		event(t, 'message', {id: c['messageId'], createdAt: iso(Date.now()), createdBy: 'user', text: c['text'], context: c['context']});
		const line = (runId: string, status: string) => event(t, 'turn-item', item(`turn-item:message:${c['messageId']}`, 'user_message', runId, {messageId: c['messageId'], text: c['text'], status, startedAt: iso(Date.now())}));
		const next = `r${t.runs.length + 1}`;
		if (t.shell['id'] === 'steers') return line('r1', 'pending');
		if (t.shell['id'] === 'queues') return event(t, 'run', {...run(next, t.runs.length + 1, 'queued', c['messageId']), startedAt: null});
		event(t, 'run', run(next, t.runs.length + 1, 'running', c['messageId']));
		line(next, 'completed');
		shell(t, {status: 'running', activeRunId: next, latestRunId: next, activityRunStatus: 'running'});
	},
	'queued-run.cancel': (t, c) => event(t, 'run', {...t.runs.find(r => r['id'] === c['runId'])!, status: 'cancelled', completedAt: iso(Date.now())}),
	// A message the agent hadn't read when it was stopped never reached it.
	'run.interrupt': t => {
		for (const i of t.items.filter(x => x['status'] === 'pending')) event(t, 'turn-item', {...i, status: 'cancelled'});
		event(t, 'run', {...t.runs[0]!, status: 'interrupted', completedAt: iso(Date.now())});
		shell(t, {status: 'interrupted', activeRunId: null, activityRunStatus: null});
	},
	// What T3 0.1.18 sends: each run taken back, by its status. What those runs
	// wrote is left out of the thread from then on.
	'checkpoint.rollback': t => {
		t.items = t.items.filter(i => i['runId'] === 'r1');
		t.messages = t.messages.slice(0, 1);
		for (const r of t.runs.slice(1)) event(t, 'run', {...r, status: 'rolled_back', completedAt: iso(Date.now())});
		shell(t, {status: 'completed', activeRunId: null, activityRunStatus: null});
	},
};
const server = createServer((req, res) => {
	const json = (o: unknown) => void res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(o));
	if (req.url === '/.well-known/t3/environment') return json({environmentId: 'env', label: 'Fake'});
	if (req.url === '/api/auth/websocket-ticket/rpc') return json({ticket: 'x'});
	const t = threads.get(req.url!.split('/').at(-1)!)!;
	json({snapshotSequence: t.sequence, projection: projection(t)});
});
new WebSocketServer({server}).on('connection', ws =>
	ws.on('message', data => {
		const m = JSON.parse(String(data)) as {_tag: string; id: string; requestId: string; tag: string; payload: Rec};
		if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
		if (m._tag === 'Interrupt') return void following.forEach((l, id) => following.set(id, l.filter(to => !(to.ws === ws && to.id === m.requestId))));
		if (m._tag !== 'Request') return;
		const to = {ws, id: m.id};
		const answer = (value: unknown) => ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value}}));
		const t = threads.get(m.payload['threadId'])!;
		switch (m.tag) {
			case 'orchestration.subscribeShell':
				shells.push(to);
				return chunk(to, [{kind: 'snapshot', snapshot: {threads: [...threads.values()].map(x => x.shell), projects: [{id: 'p', title: 'proj', workspaceRoot: '/tmp', updatedAt: iso(0)}]}}, {kind: 'synchronized'}]);
			case 'orchestration.subscribeThread':
				following.set(t.shell['id'], [...(following.get(t.shell['id']) ?? []), to]);
				return chunk(to, [...(m.payload['afterSequence'] === undefined ? [{kind: 'snapshot', snapshotSequence: t.sequence, projection: projection(t)}] : log.filter(e => e['id'] === t.shell['id'] && e['sequence'] > m.payload['afterSequence'])), {kind: 'synchronized'}]);
			case 'orchestration.getThreadProjection':
				return answer({projection: projection(t)});
			case 'orchestration.dispatchCommand':
				commands[m.payload['type']]?.(t, m.payload);
				return answer({sequence: 1});
			case 'server.getConfig':
				return answer({providers: [], settings: {projectSettingsOverrides: {}}, scratchWorkspaceRoot: '/scratch'});
			case 'filesystem.browse':
				return answer({parentPath: m.payload['partialPath'] === '~/' ? HOME : null, entries: []});
			case 'filesystem.getMetadata':
				return answer({entries: (m.payload['paths'] as string[]).map(p => (p.startsWith(`${HOME}/${FOLDER}/`) && files.has(p.slice(HOME.length + FOLDER.length + 2)) ? {kind: 'file'} : null))});
			case 'projects.readFile': {
				const contents = m.payload['cwd'] === `${HOME}/${FOLDER}` ? files.get(m.payload['relativePath'] as string) : undefined;
				if (contents === undefined) return ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Failure', cause: [{_tag: 'Fail', error: {message: 'Failed to read workspace file'}}]}}));
				return answer({relativePath: m.payload['relativePath'], contents, byteLength: contents.length, truncated: false});
			}
			case 'peerLinks.list':
				return answer({links: []});
			default:
				return answer({entries: []});
		}
	}),
);
await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const t3 = await fakeT3Process(dir);
mkdirSync(join(dir, 't3/userdata'), {recursive: true});
writeFileSync(join(dir, 't3/userdata/server-runtime.json'), JSON.stringify({origin: `http://127.0.0.1:${(server.address() as {port: number}).port}`, pid: t3.pid, serverVersion: '0.1.18', serviceManaged: true}));

// ---- two windows ------------------------------------------------------------------------
const {createT3Backend} = await import('../src/t3/backend.ts');
const here = createT3Backend();
const other = createT3Backend();
const windows = {here, other};
const state = (b: typeof here, id: string) => {
	const s = b.snapshot();
	const d = s.details[id];
	const t = s.threads.find(x => x.id === id);
	return d && t ? {needs: t.needs, reason: t.reason, listed: d.desk.needs.length, prompts: d.requests.length} : null;
};
const both = async (name: string, id: string, open: boolean) => {
	const want = open ? 1 : 0;
	const right = (b: typeof here) => {
		const s = state(b, id);
		return s !== null && s.needs === want && s.listed === want && s.prompts === want;
	};
	await until(() => right(here) && right(other));
	check(name, right(here) && right(other), Object.fromEntries(Object.entries(windows).map(([k, b]) => [k, state(b, id)])));
};
const answer = (id: string) => {
	const asked = here.snapshot().details[id]!.requests.find(r => r.kind === 'question')!;
	return here.answerQuestion(asked, {[asked.items[0]!.id]: 'B'});
};

// The second window has another thread on screen throughout.
await until(() => other.snapshot().threads.length === threads.size);
other.openThread('steers');
await both('a question its agent asked and stopped at waits, in both windows', 'idle', true);
here.openThread('idle');
await answer('idle');
await both('answered, it no longer waits', 'idle', false);
const mine = threads.get('idle')!.items.at(-1)!['id'] as string;
await here.rewind('idle', mine);
await both('rewound to before the answer, it waits again', 'idle', true);

here.openThread('queues');
await both('one asked by an agent at work waits too', 'queues', true);
check('and its thread is at work all the same', here.snapshot().threads.find(t => t.id === 'queues')?.status === 'working');
await answer('queues');
await both('with your answer still in the queue, no window asks again', 'queues', false);
const third = createT3Backend();
await until(() => state(third, 'queues') !== null);
check('nor does a t3tui started since', state(third, 'queues')?.needs === 0, state(third, 'queues'));
await here.cancelQueued('queues');
await both('taken back out of the queue, it is asked again', 'queues', true);

other.openThread('idle');
here.openThread('steers');
await answer('steers');
await both('an answer on its way into the turn counts', 'steers', false);
await here.interrupt('steers');
await both('stopped before the agent read it, it doesn’t', 'steers', true);

// ---- what a page has for you -----------------------------------------------------------------
const seen = (b: typeof here, id: string) => {
	const s = b.snapshot();
	const d = s.details[id];
	const t = s.threads.find(x => x.id === id);
	return d && t && {needs: t.needs, reason: t.reason, stands: t.stands?.look ?? null, listed: d.desk.needs.map(n => n.id).join(), prompts: d.requests.map(r => (r.kind === 'question' ? r.items.length : 0)).join()};
};
await until(() => seen(here, 'several')?.needs === 3 && seen(here, 'quiet')?.stands === 'ready' && seen(other, 'several')?.needs === 3);
const all = seen(here, 'several')!;
check('all of it counts on its thread, in every window', all.needs === 3 && all.stands === 'yours' && seen(other, 'several')?.needs === 3, [all, seen(other, 'several')]);
check('what to answer is one prompt, and an errand one of its own', all.prompts === '2,1', all);
check('and a page with nothing for you says the thread can be settled', seen(here, 'quiet')?.stands === 'ready' && seen(here, 'quiet')?.needs === 0, seen(here, 'quiet'));
check('which is what settling it goes by', here.checkFinished('quiet').finished);
const still = here.checkFinished('several');
check('or what is still open, in one that can’t be', !still.finished && still.known && still.why === 'The new version waits for your yes. Shall I deploy it? Keep the old one? Plug the board in.', still);

const [prompt, errand] = here.snapshot().details['several']!.requests.filter(r => r.kind === 'question');
check('what speaks for and against it is with why it is asked', prompt!.items[0]!.about === 'So that it goes on.\n\n**For:**\n- It is fast.\n\n**Against:**\n- It is late.', prompt);
await here.answerQuestion(prompt!, {[prompt!.items[0]!.id]: 'Yes'});
const sent = threads.get('several')!.messages.at(-1)!;
check('your answer goes under what it is to', sent['text'] === '> Shall I deploy it?\n\nYes', sent['text']);
await until(() => seen(other, 'several')?.listed === 'old,plug');
check('and only that no longer waits, in both windows', seen(here, 'several')?.listed === 'old,plug' && seen(other, 'several')?.listed === 'old,plug', [seen(here, 'several'), seen(other, 'several')]);
await here.answerQuestion(errand!, {[errand!.items[0]!.id]: 'Done'});
await until(() => seen(other, 'several')?.listed === 'old');
check('an errand is answered the same way', seen(here, 'several')?.listed === 'old', seen(here, 'several'));

here.openThread('approving');
const kinds = () => here.snapshot().details['approving']?.requests.map(r => (r.kind === 'question' ? r.items[0]!.question : r.kind)).join();
await until(() => kinds() === 'approval');
await here.answerApproval(here.snapshot().details['approving']!.requests[0]! as Parameters<typeof here.answerApproval>[0], 'accept', null);
event(threads.get('approving')!, 'turn-item', item('list-2', 'dynamic_tool', 'r1', {toolName: `t3tui.${ask.name}`, input: {id: 'next', kind: 'question', text: 'What next?', why: 'To go on.'}}));
await until(() => kinds() === 'What next?');
check('what the agent needs takes the place of an approval you have just given', kinds() === 'What next?', kinds());

// ---- anything else you write ---------------------------------------------------------------------
const listed = (b: typeof here, id: string) => {
	const d = b.snapshot().details[id]?.desk;
	return d && `${d.needs.map(n => n.id).join()}|${d.passed.map(n => n.id).join()}`;
};
here.openThread('several');
await until(() => listed(here, 'several') === 'old,|' || listed(here, 'several') === 'old|');
const sending = here.send('several', 'Keep it. And make it blue.', []);
check('what was asked before no longer waits, from the moment you send it', listed(here, 'several') === '|old' && here.snapshot().threads.find(t => t.id === 'several')!.needs === 0, listed(here, 'several'));
await sending;
await until(() => listed(other, 'several') === '|old');
check('nor in the other window, once T3 has it', listed(here, 'several') === '|old' && listed(other, 'several') === '|old', [listed(here, 'several'), listed(other, 'several')]);
// The turns end, and the page of the last one asks again for what is still open.
const endTurn = (t: Thread, p: Page) => {
	const run = t.runs.at(-1)!;
	event(t, 'turn-item', item(`said-${run['id']}`, 'assistant_message', run['id'], {text: 'Now it is so.', startedAt: iso(Date.now())}));
	for (const r of t.runs.filter(r => r['status'] === 'running')) event(t, 'run', {...r, status: 'completed', completedAt: iso(Date.now())});
	shell(t, {status: 'completed', activeRunId: null, activityRunStatus: null, updatedAt: iso(Date.now())});
	return () => written(t.shell['id'], run['id'], p);
};
const writePage = endTurn(several, page({yours: [decide('old', 'Keep the old one?'), deed('plug', 'Plug the board in')]}));
await until(() => here.snapshot().details['several']!.desk.reply !== null);
check('a turn that has just ended says what it came to, and is told apart in the list', here.snapshot().details['several']!.desk.reply?.text === 'Now it is so.' && here.snapshot().threads.find(t => t.id === 'several')!.stands?.look === 'writing', here.snapshot().threads.find(t => t.id === 'several'));
writePage();
await until(() => listed(here, 'several') === 'old,plug|' && listed(other, 'several') === 'old,plug|');
check('its page reaches every window, and what it asks again waits again', listed(here, 'several') === 'old,plug|' && listed(other, 'several') === 'old,plug|' && here.snapshot().details['several']!.desk.current, [listed(here, 'several'), listed(other, 'several')]);

here.dismissNeeds('several', here.snapshot().details['several']!.desk.needs.filter(n => n.id === 'plug'));
check('one you dismiss is gone at once, and sends nothing', listed(here, 'several') === 'old|' && here.snapshot().threads.find(t => t.id === 'several')!.needs === 1 && several.messages.at(-1)!['text'] === 'Keep it. And make it blue.', listed(here, 'several'));
written('several', several.runs.at(-1)!['id'], page({yours: [decide('old', 'Keep the old one?'), deed('plug', 'Plug in the board')], answer: 'Another page.'}));
await until(() => here.snapshot().details['several']!.desk.page?.page.answer === 'Another page.');
check('and stays away when the next page, whose writer hasn’t heard, has it again', listed(here, 'several') === 'old|', listed(here, 'several'));
await here.send('several', 'Go on.', []);
const payload = (m: Rec) => m['context'].records[0].payload as Rec;
check('its agent is told with your next message', JSON.stringify(payload(several.messages.at(-1)!)['dismissed']) === '[{"id":"plug","text":"Plug the board in"}]', payload(several.messages.at(-1)!));
await until(() => listed(here, 'several') === '|old');
await here.send('several', 'And on.', []);
check('once', payload(several.messages.at(-1)!)['dismissed'] === undefined, payload(several.messages.at(-1)!));

here.openThread('quiet');
const starting = here.send('quiet', 'Which is faster?', []);
const begun = here.snapshot().details['quiet']!.desk;
check('one that starts a turn has its agent at work at once, over the page from before', begun.going?.byYou === true && !begun.current && begun.page !== null && begun.yours?.text === 'Which is faster?', begun);
await starting;
await until(() => here.snapshot().details['quiet']!.desk.going?.run === 'r2');
check('and stays so when T3 has it', here.snapshot().details['quiet']!.desk.yours?.text === 'Which is faster?', here.snapshot().details['quiet']!.desk);
index.threads['quiet'] = {...index.threads['quiet']!, problem: {run: 'r2', text: 'out of quota'}};
endTurn(quiet, READY);
keep();
await until(() => here.snapshot().details['quiet']!.noPage !== null);
check('when a page can’t be written its thread says why', here.snapshot().details['quiet']!.noPage === 'No page for the last turn: out of quota' && here.snapshot().threads.find(t => t.id === 'quiet')!.stands === null, [here.snapshot().details['quiet']!.noPage, here.snapshot().threads.find(t => t.id === 'quiet')!.stands]);

// One whose turn is over while a command it left running goes on, as T3 counts it.
written('idle', threads.get('idle')!.runs.at(-1)!['id'], page({yours: [], settle: {ready: false, until: '13:00', why: 'The long test runs.'}}));
endTurn(threads.get('idle')!, READY);
index.threads['idle'] = {...index.threads['idle']!, page: {...index.threads['idle']!.page!}};
shell(threads.get('idle')!, {pendingBackgroundTasks: [{taskId: 't', kind: 'command'}]});
const idle = () => here.snapshot().threads.find(t => t.id === 'idle')!;
await until(() => idle().status === 'working' && idle().stands?.look === 'later');
check('a thread that waits for something it left running says until when', idle().status === 'working' && JSON.stringify(idle().stands) === '{"look":"later","until":"13:00"}', idle());

// ---- a kicked thread whose agent asks in its reply ------------------------------------------------
const kickedNow = () => here.snapshot().threads.find(t => t.id === 'quiet')!;
await here.send('quiet', 'And now?', []);
shell(quiet, {snoozedUntil: '9999-12-31T23:59:59.000Z', snoozedAt: iso(Date.now())});
await until(() => kickedNow().kickedUntil !== null && kickedNow().status === 'working');
endTurn(quiet, READY)();
shell(quiet, {latestRunCompletedAt: iso(Date.now() + 5)});
await until(() => kickedNow().stands?.look === 'ready');
check('a kicked thread whose turn ends with nothing for you stays kicked', kickedNow().stands?.look === 'ready' && kickedNow().kickedUntil !== null, kickedNow());
written('quiet', quiet.runs.at(-1)!['id'], page({yours: [decide('ship', 'Shall I ship it?')]}));
await until(() => kickedNow().needs === 1);
check('one that ends with a question comes back', kickedNow().needs === 1 && kickedNow().kickedUntil === null, kickedNow());
shell(quiet, {snoozedAt: iso(Date.now() + 10)});
await until(() => kickedNow().kickedUntil !== null);
check('kicked again, that question doesn’t bring it back', kickedNow().needs === 1 && kickedNow().kickedUntil !== null, kickedNow());

// ---- a secret T3 asks for ----------------------------------------------------------------------
const secretNow = (b: typeof here) => {
	const s = seen(b, 'secret');
	return s && {...s, reason: b.snapshot().threads.find(x => x.id === 'secret')!.reason, secrets: b.snapshot().details['secret']!.desk.secrets.map(x => x.label).join(), prompt: b.snapshot().details['secret']!.requests.map(r => r.kind).join()};
};
here.openThread('secret');
other.openThread('secret');
await until(() => secretNow(here)?.prompt === 'secret' && secretNow(other)?.secrets !== '');
const card = secretNow(here)!;
check('T3’s card for a password is among what needs you, by its label, and its masked prompt is up', card.secrets === 'Laptop login password' && card.prompt === 'secret' && card.listed === '', card);
check('and it counts on its thread, as something to answer', card.needs === 1 && card.reason === 'question', card);
await here.answerSecret(here.snapshot().details['secret']!.requests[0] as Parameters<typeof here.answerSecret>[0], {'': 'not-a-real-one'});
check('typed, it is gone at once, before T3 says so', secretNow(here)?.secrets === '' && secretNow(here)?.needs === 0 && secretNow(here)?.prompt === '', secretNow(here));
event(secret, 'turn-item', {...secret.items[1]!, status: 'completed', secretStatus: 'saved'});
shell(secret, {pendingRuntimeRequest: null});
await until(() => secretNow(other)?.secrets === '');
check('and in the other window once T3 has it', secretNow(other)?.secrets === '' && secretNow(other)?.needs === 0, secretNow(other));
check('the value is in no window’s screen', !JSON.stringify([here.snapshot(), other.snapshot()]).includes('not-a-real-one'));

rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
