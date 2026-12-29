// Threads on other machines kept ready in the background, in the real backend
// against two fake T3 servers on 127.0.0.1, this machine's and another's,
// which answer as T3 Code 0.1.17 does: a thread whole over HTTP, and a stream
// that carries on from the event the client says it has.
//   npx tsx tests/keep-ready-test.mts
import {createServer, type ServerResponse} from 'node:http';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WebSocketServer, type WebSocket} from 'ws';
import {fakeT3Process} from './fake-t3.mts';
import {until} from './until.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-keep-ready-'));
process.env['HOME'] = dir; // where t3tui's log goes
process.env['T3CODE_HOME'] = join(dir, 't3');
process.env['T3TUI_TOKENS'] = join(dir, 'tokens.json');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail));
};

type Item = {id: string; type: string; status: string; startedAt: string; runId: null; messageId: string; text: string};
type FakeThread = {shell: Record<string, unknown> & {id: string}; items: Item[]; sequence: number};
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const item = (id: string, text: string): Item => ({id, type: 'assistant_message', status: 'completed', startedAt: at(0), runId: null, messageId: id, text});
const thread = (id: string, minute: number, more: Record<string, unknown> = {}): FakeThread => ({
	shell: {id, projectId: 'p', title: id, modelSelection: {instanceId: 'claudeAgent', model: 'm', options: []}, runtimeMode: 'full-access', interactionMode: 'default', branch: null, worktreePath: null, status: 'completed', activeRunId: null, latestRunId: 'r', activityRunStatus: null, pendingBackgroundTasks: [], pendingRuntimeRequest: null, lastError: null, settledOverride: null, snoozedUntil: null, snoozedAt: null, latestRunCompletedAt: null, settledAt: null, archivedAt: null, deletedAt: null, updatedAt: at(minute), latestUserAuthoredMessageAt: at(minute), tags: [], ...more},
	items: [item(`${id}-1`, `first in ${id}`)],
	sequence: 100 + minute,
});

const fakeT3 = async (environmentId: string, label: string, threads: FakeThread[], links: unknown[]) => {
	const byId = new Map(threads.map(t => [t.shell.id, t]));
	const projection = (t: FakeThread) => ({thread: {...t.shell, activeProviderThreadId: null}, runs: [], attempts: [], messages: [], checkpoints: [], checkpointScopes: [], runtimeRequests: [], visibleTurnItems: t.items.map(i => ({item: i, visibility: 'local'})), plans: [], providerThreads: [], providerTurns: [], providerSessions: [], turnItems: t.items});
	const downloads: {id: string; send: (status?: number) => void; closed: boolean}[] = [];
	const asked: {id: string; afterSequence: number | undefined}[] = [];
	const reads: string[] = [];
	const streams = new Map<string, {ws: WebSocket; request: string}>();
	const sockets = new Set<WebSocket>();
	let shell: {ws: WebSocket; request: string} | null = null;
	// With `hold`, what a stream asked for whole would send waits for release().
	const state = {hold: false, held: [] as (() => void)[]};
	const chunk = (to: {ws: WebSocket; request: string}, values: unknown[]) => to.ws.send(JSON.stringify({_tag: 'Chunk', requestId: to.request, values}));
	const server = createServer((req, res: ServerResponse) => {
		const json = (o: unknown, status = 200) => void res.writeHead(status, {'content-type': 'application/json'}).end(JSON.stringify(o));
		if (req.url === '/.well-known/t3/environment') return json({environmentId, label});
		if (req.url === '/api/auth/websocket-ticket/rpc') return json({ticket: 'x'});
		const id = /^\/api\/orchestration\/threads\/(.+)$/.exec(req.url!)?.[1];
		// T3 refuses a request that doesn't name its protocol, with an empty 400.
		if (!id || req.headers['x-t3-orchestration-protocol'] !== '2' || req.headers.authorization !== 'Bearer login') return void res.writeHead(400).end();
		const t = byId.get(decodeURIComponent(id))!;
		const d = {id: t.shell.id, closed: false, send: (status = 200) => ((d.closed = true), json(status === 200 ? {snapshotSequence: t.sequence, projection: projection(t)} : {reason: 'broken'}, status))};
		res.on('close', () => (d.closed = true));
		downloads.push(d);
	});
	const wss = new WebSocketServer({server});
	wss.on('connection', ws => {
		sockets.add(ws);
		ws.on('message', data => {
			const m = JSON.parse(String(data)) as {_tag: string; id: string; tag: string; requestId: string; payload: {threadId: string; afterSequence?: number}};
			if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
			if (m._tag === 'Interrupt') return void [...streams].forEach(([id, s]) => s.ws === ws && s.request === m.requestId && streams.delete(id));
			if (m._tag !== 'Request') return;
			const to = {ws, request: m.id};
			const answer = (value: unknown) => ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value}}));
			if (m.tag === 'orchestration.subscribeShell') {
				shell = to;
				return chunk(to, [{kind: 'snapshot', snapshot: {threads: [...byId.values()].map(t => t.shell), projects: [{id: 'p', title: 'proj', workspaceRoot: '/p', updatedAt: at(0), archivedAt: null}]}}, {kind: 'synchronized'}]);
			}
			if (m.tag === 'orchestration.subscribeThread') {
				const t = byId.get(m.payload.threadId)!;
				asked.push({id: t.shell.id, afterSequence: m.payload.afterSequence});
				streams.set(t.shell.id, to);
				const send = () => chunk(to, [...(m.payload.afterSequence === undefined ? [{kind: 'snapshot', snapshotSequence: t.sequence, projection: projection(t)}] : []), {kind: 'synchronized'}]);
				return state.hold && m.payload.afterSequence === undefined ? void state.held.push(send) : send();
			}
			if (m.tag === 'orchestration.getThreadProjection') {
				reads.push(m.payload.threadId);
				return answer({projection: projection(byId.get(m.payload.threadId)!)});
			}
			if (m.tag === 'server.getConfig') return answer({providers: [], settings: {projectSettingsOverrides: {}}, scratchWorkspaceRoot: '/scratch'});
			if (m.tag === 'peerLinks.list') return answer({links});
			if (m.tag === 'filesystem.browse') return answer({entries: []});
			answer(null);
		});
	});
	await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
	return {
		origin: `http://127.0.0.1:${(server.address() as {port: number}).port}`,
		downloads,
		asked,
		reads,
		streams,
		state,
		waiting: () => downloads.filter(d => !d.closed),
		// The agent says something: T3 sends the new item to whoever follows the thread.
		says: (id: string, text: string) => {
			const t = byId.get(id)!;
			const i = item(`${id}-${t.items.length + 1}`, text);
			t.items.push(i);
			t.sequence++;
			const s = streams.get(id);
			if (s) chunk(s, [{kind: 'event', sequence: t.sequence, event: {type: 'turn-item.created', payload: i}}]);
		},
		update: (id: string, more: Record<string, unknown>) => {
			const t = byId.get(id)!;
			Object.assign(t.shell, more);
			chunk(shell!, [{kind: 'thread.updated', location: 'active', thread: t.shell}]);
		},
		endStream: (id: string) => {
			const s = streams.get(id)!;
			streams.delete(id);
			s.ws.send(JSON.stringify({_tag: 'Exit', requestId: s.request, exit: {_tag: 'Failure', cause: [{_tag: 'Fail', error: {message: 'stream broke'}}]}}));
		},
		drop: () => {
			streams.clear();
			for (const ws of sockets) ws.terminate();
			sockets.clear();
		},
	};
};

const air = await fakeT3(
	'env-air',
	'Air',
	[
		thread('kicked', 50, {snoozedUntil: '9999-12-31T23:59:59.000Z', snoozedAt: at(51)}),
		thread('old', 10),
		thread('newest', 40),
		thread('settled', 45, {settledOverride: 'settled', settledAt: at(45)}),
		thread('second', 30),
		thread('third', 20),
		thread('broken', 5),
	],
	[],
);
const mini = await fakeT3('env-mini', 'Mini', [thread('here', 60)], [{environmentId: 'env-air', label: 'Air', status: 'linked', urls: [air.origin]}]);

const server = await fakeT3Process(dir);
mkdirSync(join(dir, 't3/userdata'), {recursive: true});
writeFileSync(join(dir, 't3/userdata/server-runtime.json'), JSON.stringify({origin: mini.origin, pid: server.pid, serverVersion: '0.1.17', serviceManaged: true}));
writeFileSync(join(dir, 'tokens.json'), JSON.stringify({'env-air': {label: 'Air', url: air.origin, token: 'login'}}));

const {createT3Backend} = await import('../src/t3/backend.ts');
const {KICKED_FOR_GOOD} = await import('../src/ui/model.ts');
const {LOG_FILE} = await import('../src/app/log.ts');
if (!LOG_FILE.startsWith(dir)) throw new Error(`this test would write in your own log, ${LOG_FILE}`);
const backend = createT3Backend();
let redraws = 0;
backend.subscribe(() => redraws++);
const says = (id: string) => backend.snapshot().details[id]?.messages.map(m => ('text' in m ? m.text : 'markdown' in m ? m.markdown : m.kind));

// ---- what is downloaded, and in what order ---------------------------------

await until(() => air.downloads.length === 4);
check('the fake’s snoozed thread is kicked, for good', backend.snapshot().threads.find(t => t.id === 'kicked')?.kickedUntil === KICKED_FOR_GOOD, backend.snapshot().threads);
// Asked for at the same moment, on four connections, they come in in any order.
const download = (id: string) => {
	const found = air.downloads.find(d => d.id === id);
	if (!found) throw new Error(`${id} was never downloaded, only ${air.downloads.map(d => d.id).join(', ')}`);
	return found;
};
check('the unsettled threads are downloaded, the four newest first and at once', air.downloads.map(d => d.id).sort().join() === 'newest,old,second,third', air.downloads.map(d => d.id));
download('newest').send();
await until(() => air.downloads.length === 5);
check('one done starts the next', air.downloads[4]?.id === 'broken' && air.waiting().length === 4, air.downloads.map(d => d.id));
await until(() => air.streams.has('newest'));
check('a downloaded thread is followed from where the download ended', air.asked.some(a => a.id === 'newest' && a.afterSequence === 140), air.asked);

// ---- opening one while it, or others, are on their way ----------------------

backend.openThread('second');
check('a thread opened while it is being downloaded is not asked for twice', !air.asked.some(a => a.id === 'second'), air.asked);
download('second').send();
await until(() => says('second') !== undefined);
check('and shows once the download is in', says('second')?.join() === 'first in second', says('second'));
await until(() => air.downloads.length === 6);
check('a kicked thread is downloaded last', air.downloads[5]?.id === 'kicked', air.downloads.map(d => d.id));

air.state.hold = true;
backend.openThread('settled');
await until(() => air.state.held.length === 1);
check('a settled thread is asked for only once opened, whole', air.asked.filter(a => a.id === 'settled').length === 1 && air.asked.find(a => a.id === 'settled')!.afterSequence === undefined, air.asked);
download('third').send();
download('old').send();
download('kicked').send();
download('broken').send(500);
await until(() => existsSync(LOG_FILE) && ['third', 'old', 'kicked'].every(id => air.streams.has(id)));
check('a download that fails is written in the log', readFileSync(LOG_FILE, 'utf8').includes('thread broken on Air synced: HTTP 500'), existsSync(LOG_FILE) ? readFileSync(LOG_FILE, 'utf8') : 'no log');
air.update('broken', {updatedAt: at(6)});
air.update('old', {title: 'renamed'});
await until(() => backend.snapshot().threads.some(t => t.title === 'renamed'));
check('nothing is downloaded while the open thread is loading', air.waiting().length === 0, air.waiting().map(d => d.id));
air.state.hold = false;
air.state.held[0]!();
await until(() => air.waiting().length === 1);
check('once it has loaded, the failed one, which has changed, is tried again', says('settled')?.join() === 'first in settled' && air.waiting()[0]?.id === 'broken', air.waiting().map(d => d.id));
air.waiting()[0]!.send(500);
await until(() => readFileSync(LOG_FILE, 'utf8').trim().split('\n').length === 2);
backend.openThread('broken');
await until(() => says('broken') !== undefined);
check('one that can’t be downloaded still opens the ordinary way', says('broken')?.join() === 'first in broken' && air.asked.some(a => a.id === 'broken' && a.afterSequence === undefined), air.asked);

// ---- kept up to date without drawing anything --------------------------------

backend.openThread('here');
await until(() => says('here') !== undefined);
await until(() => air.streams.has('broken'));
const before = redraws;
const readsBefore = air.reads.length;
air.says('newest', 'said in the background');
// The same socket carries this after it, so once it shows the event is in too.
air.update('old', {title: 'renamed again'});
await until(() => backend.snapshot().threads.some(t => t.title === 'renamed again'));
check('a change to a thread that isn’t on screen draws nothing by itself', redraws === before + 1, `${redraws - before} redraws`);
check('and doesn’t have the thread read again', air.reads.length === readsBefore, air.reads);
const askedBefore = air.asked.length;
backend.openThread('newest');
check('opening it shows it at once, up to date', says('newest')?.join() === 'first in newest,said in the background', says('newest'));
await until(() => air.reads.length > readsBefore);
check('and reads its newest part again, asking for nothing else', air.reads.at(-1) === 'newest' && air.asked.length === askedBefore, {reads: air.reads, asked: air.asked.slice(askedBefore)});

// ---- the machine's connection dropping ----------------------------------------

const downloaded = air.downloads.length;
const askedSoFar = air.asked.length;
air.drop();
air.says('third', 'said while it was down');
await until(() => air.asked.length >= askedSoFar + 5, 15_000);
const again = air.asked.slice(askedSoFar);
check('after a reconnect each carries on from its last event', again.find(a => a.id === 'newest')?.afterSequence === 141 && again.every(a => a.afterSequence !== undefined), again);
check('and none is downloaded again', air.downloads.length === downloaded, air.downloads.slice(downloaded).map(d => d.id));

// ---- leaving Needs attention and Working ----------------------------------------

air.update('old', {settledOverride: 'settled', settledAt: at(61)});
await until(() => !air.streams.has('old'));
check('a thread that settles is no longer followed', !air.streams.has('old'));
check('and its copy is let go, as it was never opened', backend.snapshot().details['old'] === undefined);
air.update('settled', {settledOverride: 'active', settledAt: null});
await until(() => air.streams.has('settled'));
check('one that is unsettled is followed again, from the copy kept since it was open', air.asked.at(-1)?.id === 'settled' && air.asked.at(-1)?.afterSequence === 145, air.asked.at(-1));

air.endStream('kicked');
await until(() => readFileSync(LOG_FILE, 'utf8').includes('kicked'));
check('a stream T3 ends is written in the log', /thread kicked on Air synced: .*stream broke/.test(readFileSync(LOG_FILE, 'utf8')), readFileSync(LOG_FILE, 'utf8'));
air.update('old', {title: 'renamed once more'});
await until(() => backend.snapshot().threads.some(t => t.title === 'renamed once more'));
check('and the thread is left alone until it changes', !air.streams.has('kicked'));
air.update('kicked', {updatedAt: at(62)});
await until(() => air.streams.has('kicked'));
check('when it is followed again from the copy t3tui has', air.asked.at(-1)?.id === 'kicked' && air.asked.at(-1)?.afterSequence === 150, air.asked.at(-1));
check('this machine’s own threads are kept ready too, so that the list can say what each has for you', mini.downloads.map(d => d.id).join() === 'here' || mini.asked.some(a => a.id === 'here'), {downloads: mini.downloads.map(d => d.id), asked: mini.asked});

// ---- kicked until a time -----------------------------------------------------------

const until1 = Date.now() + 1200;
const untilOf = (id: string) => backend.snapshot().threads.find(t => t.id === id)!.kickedUntil;
air.update('third', {snoozedUntil: new Date(until1).toISOString(), snoozedAt: new Date().toISOString()});
await until(() => untilOf('third') !== null);
check('a thread snoozed until a time is kicked until then', untilOf('third') === until1, untilOf('third'));
const drawn = redraws;
await until(() => redraws > drawn);
check('when it comes, the list is drawn again though T3 says nothing, and the thread is back', Date.now() >= until1 && untilOf('third') === null, {late: Date.now() - until1, until: untilOf('third')});

rmSync(dir, {recursive: true});
if (failures) console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
