// What a thread shows while its conversation is on its way, in the real
// Workspace against a fake backend: a turning spinner and the machine it is
// synced from, one whose connection has dropped, this machine's own, and the
// conversation taking the line's place once it arrives. Each step waits for
// what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/syncing-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {type Instance} from 'ink';
import {render} from '../src/ui/spinners.ts';
import xterm from '@xterm/headless';
import type {Backend, Machine, Project, Snapshot, Thread, ThreadDetail} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-syncing-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {g} = await import('../src/ui/theme.ts');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};

const machine = (id: string, name: string, state: Partial<Machine> = {}): Machine => ({id, environmentId: `env-${name}`, name, local: false, online: true, connecting: false, listed: true, ...state});
const MINI = machine('local', 'Mac mini', {local: true});
const AIR = machine('env-air', 'MacBook Air');
const thread = (id: string, m: Machine): Thread => ({
	id,
	machineId: m.id,
	machineName: m.name,
	projectId: 'p',
	projectName: 'proj',
	title: `Thread on ${m.name}`,
	provider: 'claude',
	model: 'Opus',
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	asking: 0, needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: Date.now(),
	lastWroteAt: Date.now(),
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
const detail = (text: string): ThreadDetail => ({messages: [{kind: 'user', id: 'u1', text, at: Date.now()}], requests: [], problem: null, queued: [], context: null, desk: EMPTY});

// A backend whose snapshot the test changes, as T3's connections would.
const PROJECT: Project = {id: 'p', machineId: 'local', machineName: 'Mac mini', name: 'proj', path: '~/git/proj', root: '/git/proj', repo: null, lastUsedAt: 1, scratch: false};
const fakeBackend = (threads: Thread[], air: Machine, projects: Project[] = []) => {
	let listener = () => {};
	let snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [MINI, air],
		machinesListed: true,
		projects,
		threads,
		details: {},
		aside: null,
		usage: [],
		models: {local: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
		modelless: {local: []},
		logins: {},
		outputs: new Map(),
		repos: {},
	};
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: fn => ((listener = fn), () => {}),
		openThread: () => {},
		readOutputs: () => {},
		agentCommands: () => [],
	};
	const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
	const arrive = (id: string, d: ThreadDetail) =>
		acted(() => {
			snap = {...snap, details: {...snap.details, [id]: d}};
			listener();
		});
	// A machine connecting, listing its threads or failing, as T3 would report it.
	const change = (next: Partial<Snapshot>) =>
		acted(() => {
			snap = {...snap, ...next};
			listener();
		});
	return {backend, arrive, change};
};

const W = 100;
const H = 30;
// The workspace opened on `currentId`, as a restart leaves it, and a way to read the screen.
const start = async (backend: Backend, currentId: string) => {
	const {bus} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	out.on('data', (d: Buffer) => term.write(d));
	let app!: Instance;
	const resume = {version: 1 as const, currentId, openDraftId: null, drafts: [], draftCount: 0, typed: []};
	await acted(() => {
		app = render(
			<KeyBusContext.Provider value={bus}>
				<BackendContext.Provider value={backend}>
					<Workspace width={W} height={H} session={{resume, release: null, leftover: null}} />
				</BackendContext.Provider>
			</KeyBusContext.Provider>,
			{stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false},
		);
	});
	const screen = async () => {
		await app.waitUntilRenderFlush();
		await new Promise<void>(done => term.write('', done));
		const lines: string[] = [];
		for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
		lastFrame = lines.slice(-H).join('\n');
		return lastFrame;
	};
	const screenWhen = async (shows: (screen: string) => boolean) => {
		let last = '';
		await until(async () => shows((last = await screen())));
		return last;
	};
	return {screen, screenWhen, stop: () => app.unmount()};
};
const spinnerOn = (screen: string, text: string) => g.spinner.find(f => screen.includes(`${f} ${text}`)) ?? null;

// ---- a thread on another machine ------------------------------------------------

{
	const t = thread('t-air', AIR);
	const {backend, arrive} = fakeBackend([t], AIR);
	const ui = await start(backend, t.id);
	const SYNCING = 'Syncing this thread from MacBook Air…';
	const first = await ui.screenWhen(s => s.includes(SYNCING));
	const frame = spinnerOn(first, SYNCING);
	check('another machine: says the thread is syncing from it, with a spinner', frame !== null, first);
	check('another machine: the old dim "Loading…" is gone', !/^\s*Loading…\s*$/m.test(first));
	const later = await ui.screenWhen(s => spinnerOn(s, SYNCING) !== frame);
	check('another machine: the spinner turns', spinnerOn(later, SYNCING) !== null && spinnerOn(later, SYNCING) !== frame);
	await arrive(t.id, detail('hello from the air'));
	const arrived = await ui.screenWhen(s => s.includes('hello from the air'));
	check('another machine: the conversation takes the line’s place', !arrived.includes(SYNCING), arrived);
	ui.stop();
}

// ---- a restart onto a thread on a machine that hasn't connected yet ---------------

{
	const t = thread('t-air', AIR);
	const connecting = {...AIR, online: false, connecting: true, listed: false};
	const {backend, change} = fakeBackend([], connecting, [PROJECT]);
	const ui = await start(backend, t.id);
	const REOPENING = 'Syncing with MacBook Air to reopen your thread…';
	const waiting = await ui.screenWhen(s => s.includes(REOPENING));
	check('restart: waits for the machine, with a spinner, naming it', spinnerOn(waiting, REOPENING) !== null, waiting);
	check('restart: and doesn’t open the new-thread screen meanwhile', !waiting.includes('What do you want to build?'), waiting);
	await change({machines: [MINI, {...AIR, online: true, connecting: false, listed: false}]});
	check('restart: still waits while the machine is connected but its threads are not listed', (await ui.screen()).includes(REOPENING), lastFrame);
	await change({machines: [MINI, AIR], threads: [t]});
	const opened = await ui.screenWhen(s => s.includes('Syncing this thread from MacBook Air…'));
	check('restart: the thread opens once its machine lists it, and says it is syncing', opened.includes('Opus · MacBook Air') && !opened.includes(REOPENING), opened);
	ui.stop();
}
{
	const connecting = {...AIR, online: false, connecting: true, listed: false};
	const {backend, change} = fakeBackend([], connecting, [PROJECT]);
	const ui = await start(backend, 't-air');
	await ui.screenWhen(s => s.includes('to reopen your thread'));
	await change({machines: [MINI, {...AIR, online: false, connecting: false, listed: false}]});
	const gave = await ui.screenWhen(s => s.includes('What do you want to build?'));
	check('restart: a machine that fails to connect ends the wait, on the new-thread screen', gave.includes('What do you want to build?') && !gave.includes('to reopen your thread'), gave);
	ui.stop();
}

// ---- a machine whose connection has dropped -------------------------------------

{
	const air = {...AIR, online: false};
	const t = thread('t-air', air);
	const {backend} = fakeBackend([t], air);
	const ui = await start(backend, t.id);
	const s = await ui.screenWhen(s => s.includes('Reconnecting to MacBook Air…'));
	check('dropped machine: says it is reconnecting instead of syncing', spinnerOn(s, 'Reconnecting to MacBook Air…') !== null && !s.includes('Syncing'), s);
	ui.stop();
}

// ---- this machine ------------------------------------------------------------------

{
	const t = thread('t-mini', MINI);
	const {backend} = fakeBackend([t], AIR);
	const ui = await start(backend, t.id);
	const s = await ui.screenWhen(s => s.includes('Loading this thread…'));
	check('this machine: says it is loading, with no machine named', spinnerOn(s, 'Loading this thread…') !== null && !s.includes('Syncing'), s);
	ui.stop();
}

rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
