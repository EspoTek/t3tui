// Shift+Tab in the real backend, against a fake T3 on 127.0.0.1 that treats a
// Claude thread's mode as T3 Code 0.1.17 does. A Claude process can't change
// mode once it runs, so while it has background work T3 refuses a runtime mode
// outright, but takes plan and then fails every message after it: "Claude is
// still running background agents or commands, and this model or setting
// change would end them." Shift+Tab passes plan on its way to bypass.
//   npx tsx tests/mode-test.mts
import {createServer} from 'node:http';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WebSocketServer, type WebSocket} from 'ws';
import {fakeT3Process} from './fake-t3.mts';
import {until} from './until.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-mode-'));
process.env['HOME'] = dir; // where t3tui's log goes
process.env['T3CODE_HOME'] = join(dir, 't3');
process.env['T3TUI_TOKENS'] = join(dir, 'tokens.json');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};

const at = new Date(Date.UTC(2026, 0, 1)).toISOString();
type Shell = Record<string, unknown> & {id: string; runtimeMode: string; interactionMode: string; pendingBackgroundTasks: unknown[]};
const thread = (id: string, more: Record<string, unknown> = {}): Shell => ({id, projectId: 'p', title: id, modelSelection: {instanceId: 'claudeAgent', model: 'm', options: []}, runtimeMode: 'auto', interactionMode: 'default', branch: null, worktreePath: null, status: 'completed', activeRunId: null, latestRunId: 'r', activityRunStatus: null, pendingBackgroundTasks: [], pendingRuntimeRequest: null, lastError: null, settledOverride: null, snoozedUntil: null, snoozedAt: null, latestRunCompletedAt: null, settledAt: null, archivedAt: null, deletedAt: null, updatedAt: at, latestUserAuthoredMessageAt: at, tags: [], ...more});
const task = {taskId: 'task', description: 'npm run watch'};
const threads = new Map(
	[
		thread('background', {pendingBackgroundTasks: [task]}),
		thread('turn', {status: 'running', activeRunId: 'r', activityRunStatus: 'running'}),
		thread('idle'),
		thread('codex', {modelSelection: {instanceId: 'codex', model: 'm', options: []}, status: 'running', activeRunId: 'r', activityRunStatus: 'running'}),
	].map(t => [t.id, t]),
);

type Command = {type: string; threadId: string; runtimeMode?: string; interactionMode?: string};
const commands: Command[] = [];
const sentTo = (id: string) => commands.filter(c => c.threadId === id).map(c => c.runtimeMode ?? c.interactionMode ?? c.type);
let shell: {ws: WebSocket; request: string} | null = null;
const chunk = (to: {ws: WebSocket; request: string}, values: unknown[]) => to.ws.send(JSON.stringify({_tag: 'Chunk', requestId: to.request, values}));
const update = (id: string, more: Record<string, unknown>) => chunk(shell!, [{kind: 'thread.updated', location: 'active', thread: Object.assign(threads.get(id)!, more)}]);

const server = createServer((req, res) => {
	const json = (o: unknown) => void res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(o));
	if (req.url === '/.well-known/t3/environment') return json({environmentId: 'env', label: 'Mini'});
	if (req.url === '/api/auth/websocket-ticket/rpc') return json({ticket: 'x'});
	res.writeHead(404).end();
});
new WebSocketServer({server}).on('connection', ws =>
	ws.on('message', data => {
		const m = JSON.parse(String(data)) as {_tag: string; id: string; tag: string; payload: Command};
		if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
		if (m._tag !== 'Request') return;
		const answer = (value: unknown) => ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value}}));
		if (m.tag === 'orchestration.subscribeShell') {
			shell = {ws, request: m.id};
			return chunk(shell, [{kind: 'snapshot', snapshot: {threads: [...threads.values()], projects: [{id: 'p', title: 'proj', workspaceRoot: '/p', updatedAt: at, archivedAt: null}]}}, {kind: 'synchronized'}]);
		}
		if (m.tag === 'orchestration.dispatchCommand') {
			const c = m.payload;
			commands.push(c);
			answer({sequence: commands.length});
			// T3 gathers what it reports for up to 50 ms, so a change is reported
			// well after the command that made it is answered.
			if (c.type === 'thread.runtime-mode.set') setTimeout(() => update(c.threadId, {runtimeMode: c.runtimeMode}), 50);
			if (c.type === 'thread.interaction-mode.set') setTimeout(() => update(c.threadId, {interactionMode: c.interactionMode}), 50);
			return;
		}
		if (m.tag === 'server.getConfig') return answer({providers: [], settings: {projectSettingsOverrides: {}}, scratchWorkspaceRoot: '/scratch'});
		if (m.tag === 'peerLinks.list') return answer({links: []});
		if (m.tag === 'filesystem.browse') return answer({entries: []});
		answer(null);
	}),
);
await new Promise<void>(done => server.listen(0, '127.0.0.1', done));

const t3 = await fakeT3Process(dir);
mkdirSync(join(dir, 't3/userdata'), {recursive: true});
writeFileSync(join(dir, 't3/userdata/server-runtime.json'), JSON.stringify({origin: `http://127.0.0.1:${(server.address() as {port: number}).port}`, pid: t3.pid, serverVersion: '0.1.17', serviceManaged: true}));

const {createT3Backend} = await import('../src/t3/backend.ts');
const {MODES} = await import('../src/ui/ui.tsx');
const backend = createT3Backend();
const shown = (id: string) => backend.snapshot().threads.find(t => t.id === id);
await until(() => shown('idle') !== undefined);

// Shift+Tab from auto to bypass, as Workspace's cycleMode steps through MODES.
const toBypass = MODES.slice(MODES.indexOf('auto') + 1, MODES.indexOf('full-access') + 1);
check('plan is on the way from auto to bypass', toBypass.includes('plan') && toBypass.at(-1) === 'full-access', toBypass);

for (const [id, ended] of [
	['background', {pendingBackgroundTasks: []}],
	['turn', {status: 'completed', activeRunId: null, activityRunStatus: null}],
] as const) {
	const chosen = toBypass.map(mode => {
		const settled = backend.setMode(id, mode);
		check(`${id}: ${mode} shows at once as waiting, beside the mode Claude is in`, shown(id)?.mode === 'auto' && shown(id)?.modeNext === mode, {mode: shown(id)?.mode, next: shown(id)?.modeNext});
		return settled;
	});
	// A command sent after them on the same socket: whatever they sent is in by then.
	await backend.rename(id, `${id} renamed`);
	check(`${id}: nothing on the way to bypass reaches T3 while Claude is at work`, sentTo(id).join() === 'thread.metadata.update', sentTo(id));
	update(id, ended);
	await Promise.all(chosen);
	check(`${id}: once it stops, T3 is sent bypass, with plan off, and nothing of the way there`, sentTo(id).slice(1).join() === 'default,full-access', sentTo(id));
	await until(() => shown(id)?.modeNext === null);
	check(`${id}: and bypass is on`, shown(id)?.mode === 'full-access' && threads.get(id)!.interactionMode === 'default', shown(id)?.mode);
}

// Plan itself, chosen while Claude is at work.
update('background', {pendingBackgroundTasks: [task]});
await until(() => shown('background')?.status === 'working');
const plan = backend.setMode('background', 'plan');
check('plan chosen on its own waits too', shown('background')?.mode === 'full-access' && shown('background')?.modeNext === 'plan');
update('background', {pendingBackgroundTasks: []});
await plan;
check('and is turned on once the work ends', sentTo('background').at(-1) === 'plan', sentTo('background'));

// Where nothing would be ended, every mode still switches at once.
await backend.setMode('idle', 'plan');
check('an idle Claude thread goes to plan at once', sentTo('idle').join() === 'plan' && shown('idle')?.modeNext === null, sentTo('idle'));
await backend.setMode('idle', 'full-access');
check('and leaves it for bypass at once', sentTo('idle').join() === 'plan,default,full-access', sentTo('idle'));
// Pressed again before T3 has answered, as Shift+Tab held down does.
await Promise.all(['auto', 'plan', 'full-access', 'auto'].map(mode => backend.setMode('idle', mode)));
check('and going past plan without waiting leaves it off, in the last mode chosen', sentTo('idle').slice(3).join() === 'default,auto,plan,default,full-access,default,auto', sentTo('idle'));
await backend.setMode('codex', 'plan');
check('Codex goes to plan mid-turn', sentTo('codex').join() === 'plan' && shown('codex')?.modeNext === null, sentTo('codex'));

rmSync(dir, {recursive: true});
if (failures) console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
