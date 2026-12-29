// /move in the real Workspace against a fake backend: the picker while T3 is
// asked and once it answers (a project there, several to choose from, a repo
// to clone first, a machine that can't take the thread), what Enter sends for
// each, the progress line while the thread moves, the moved thread opening on
// its new machine, a move T3 refuses, a thread that can't be moved at all, and
// /move kept off the new-thread screen. Each step waits for what it changed
// (acted.mts, until.mts), never a sleep.
//   npx tsx tests/move-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Machine, MovePlan, MoveProgress, MoveTarget, Project, Snapshot, Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-move-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const machine = (id: string, name: string, local = false): Machine => ({id, environmentId: id, name, local, online: true, connecting: false, listed: true});
const MINI = machine('local', 'Mac mini', true);
const AIR = machine('env-air', 'MacBook Air');
const PRO = machine('env-pro', 'MacBook Pro');
const STUDIO = machine('env-studio', 'Mac Studio');
const PROJECT: Project = {id: 'p', machineId: 'local', machineName: 'Mac mini', name: 'proj', path: '~/git/proj', root: '/git/proj', repo: null, lastUsedAt: 1, scratch: false};
const thread = (id: string, m: Machine, title: string): Thread => ({
	id,
	machineId: m.id,
	machineName: m.name,
	projectId: 'p',
	projectName: 'proj',
	title,
	provider: 'claude',
	model: 'Opus',
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeNext: null,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	needs: 0, stands: null,
	kickedUntil: null,
	updatedAt: Date.now(),
	lastWroteAt: Date.now(),
	startedAt: null,
	branch: 't3/work',
	worktree: '/w',
	cwd: '/w',
	pr: null,
});
const SOURCE = thread('t-mini', MINI, 'Fix the tester');
const TARGETS: MoveTarget[] = [
	{name: 'MacBook Air', kind: 'into', machineId: 'env-air', projectId: 'p-air', projectName: '56_controller_tester'},
	{name: 'MacBook Pro', kind: 'clone', machineId: 'env-pro', repository: 'EspoTek/56_controller_tester'},
	{name: 'Mac mini 2', kind: 'add', machineId: 'env-mini2', repository: 'EspoTek/56_controller_tester', repo: {machineId: 'env-mini2', name: '56_controller_tester', path: '~/git/56_controller_tester', root: '/Users/me/git/56_controller_tester'}},
	{name: 'Mac Studio', kind: 'pick', machineId: 'env-studio', choices: [{projectId: 'p-s1', projectName: 'tester'}, {projectId: 'p-s2', projectName: 'tester-old'}]},
	{name: 'omarchy', kind: 'blocked', why: 't3tui isn’t connected to omarchy'},
];

// A backend whose answers the test gives when it chooses: where the thread can
// go, and how a move ends. A move that ends well puts the moved thread on its
// new machine and takes the original away, as T3's connections would report.
const fakeBackend = () => {
	let listener = () => {};
	let snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [MINI, AIR, PRO, STUDIO],
		machinesListed: true,
		projects: [PROJECT],
		threads: [SOURCE],
		details: {[SOURCE.id]: {messages: [{kind: 'assistant', id: 'a', text: 'Working on the tester.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY, noPage: null}},
		aside: null,
		usage: [],
		models: {local: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
		modelless: {local: []},
		logins: {},
		outputs: new Map(),
		repos: {},
	};
	const asks: {threadId: string; answer: (t: MoveTarget[] | Error) => Promise<void>}[] = [];
	const moves: {threadId: string; plan: MovePlan; progress: (p: MoveProgress) => Promise<void>; finish: (to: Machine | Error) => Promise<void>}[] = [];
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: fn => ((listener = fn), () => {}),
		openThread: () => {},
		readOutputs: () => {},
		agentCommands: () => [],
		findRepos: () => {},
		moveTargets: threadId =>
			new Promise((resolve, reject) => {
				asks.push({threadId, answer: t => acted(() => (t instanceof Error ? reject(t) : resolve(t)))});
			}),
		moveThread: (threadId, plan, onProgress) =>
			new Promise((resolve, reject) => {
				moves.push({
					threadId,
					plan,
					progress: p => acted(() => onProgress(p)),
					finish: to =>
						acted(() => {
							if (to instanceof Error) return reject(to);
							const moved = {...thread(`t-${to.id}`, to, SOURCE.title)};
							snap = {...snap, threads: [moved], details: {...snap.details, [moved.id]: {messages: [{kind: 'assistant', id: 'b', text: 'Carrying on over here.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY, noPage: null}}};
							listener();
							resolve(moved.id);
						}),
				});
			}),
	};
	const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
	return {backend, asks, moves};
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
const keyOf: Record<string, [string, Key]> = {
	enter: ['', K({return: true})],
	esc: ['', K({escape: true})],
	down: ['', K({downArrow: true})],
	up: ['', K({upArrow: true})],
};
const W = 120;
const H = 40;
// The workspace opened on `currentId` (or the new-thread screen), with a way
// to press keys, type and read the screen.
const start = async (backend: Backend, currentId: string | null) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	out.on('data', (d: Buffer) => term.write(d));
	let app!: Instance;
	const resume = currentId ? {version: 1 as const, currentId, openDraftId: null, drafts: [], draftCount: 0, typed: []} : null;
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
	return {
		press: async (...keys: string[]) => {
			for (const k of keys) {
				const [input, key] = keyOf[k]!;
				await acted(() => dispatch(input, key, () => {}));
				await app.waitUntilRenderFlush();
			}
		},
		type: async (text: string) => {
			for (const ch of text) await acted(() => dispatch(ch, noKey, () => {}));
			await app.waitUntilRenderFlush();
		},
		screenWhen: async (shows: (screen: string) => boolean) => {
			let last = '';
			await until(async () => shows((last = await screen())));
			return last;
		},
		stop: () => app.unmount(),
	};
};

const ASKING = 'Looking for the thread’s project on your other machines…';
// Opens /move on the source thread and answers it with `answer`.
const openMove = async (answer: MoveTarget[] | Error) => {
	const fake = fakeBackend();
	const ui = await start(fake.backend, SOURCE.id);
	await ui.screenWhen(s => s.includes('Working on the tester.'));
	await ui.type('/move');
	await ui.press('enter');
	const asking = await ui.screenWhen(s => s.includes(ASKING));
	await until(() => fake.asks.length > 0);
	await fake.asks[0]!.answer(answer);
	return {...fake, ui, asking};
};

// ---- the picker ------------------------------------------------------------------

{
	const {ui, asks, moves, asking} = await openMove(TARGETS);
	check('picker: says it is looking for the project first', asking.includes('Move thread') && asking.includes(ASKING), asking);
	same('picker: asks about the open thread', asks.map(a => a.threadId), [SOURCE.id]);
	const listed = await ui.screenWhen(s => s.includes('MacBook Air') && s.includes('omarchy'));
	check('picker: a machine with the project names it', listed.includes('into 56_controller_tester'), listed);
	check('picker: a machine without it says the repo is cloned there first', listed.includes('clones EspoTek/56_controller_tester into ~/git there first'), listed);
	check('picker: a machine with the repo in ~/git but not in T3 says it is made a project there first', listed.includes('makes ~/git/56_controller_tester there a T3 project first'), listed);
	check('picker: a machine with several asks for a choice', listed.includes('2 projects there have this repository'), listed);
	check('picker: a machine that can’t take it says why', listed.includes('t3tui isn’t connected to omarchy'), listed);
	await ui.press('down', 'down', 'down', 'down', 'enter');
	const still = await ui.screenWhen(s => s.includes('Move thread'));
	check('picker: Enter on a machine that can’t take the thread does nothing', still.includes('Move thread') && moves.length === 0, still);
	await ui.press('up', 'enter');
	const pick = await ui.screenWhen(s => s.includes('Project on Mac Studio'));
	check('picker: several projects go on to a choice between them', pick.includes('tester-old'), pick);
	await ui.press('esc');
	const back = await ui.screenWhen(s => s.includes('omarchy'));
	check('picker: Esc from the choice goes back to the machines', back.includes('Move thread') && !back.includes('Project on Mac Studio'), back);
	await ui.press('enter', 'down', 'enter');
	await until(() => moves.length > 0);
	same('picker: the project chosen there goes to the move', moves.map(m => [m.threadId, m.plan]), [[SOURCE.id, {machineId: 'env-studio', projectId: 'p-s2'}]]);
	const moving = await ui.screenWhen(s => s.includes('Moving this thread to Mac Studio…'));
	check('move: says it is moving before the first step reports', !moving.includes('Move thread'), moving);
	await moves[0]!.progress({stage: 'copying'});
	const copying = await ui.screenWhen(s => s.includes('Copying the thread’s work and session from Mac mini to Mac Studio…'));
	check('move: then that it is copying the work and session', copying.includes('Copying the thread’s work'), copying);
	await moves[0]!.progress({stage: 'recording'});
	const recording = await ui.screenWhen(s => s.includes('Copying T3’s record of the thread to Mac Studio…'));
	check('move: then T3’s record of the thread', recording.includes('Copying T3’s record of the thread'), recording);
	await moves[0]!.finish(STUDIO);
	const arrived = await ui.screenWhen(s => s.includes('Carrying on over here.'));
	check('move: the thread opens on the machine it moved to', arrived.includes('Mac Studio'), arrived);
	check('move: and says the original is archived', arrived.includes('This thread now runs on Mac Studio, and the original on Mac mini is archived'), arrived);
	ui.stop();
}

// ---- a project there, and a clone first ----------------------------------------------

{
	const {ui, moves} = await openMove(TARGETS);
	await ui.screenWhen(s => s.includes('omarchy'));
	await ui.press('enter');
	await until(() => moves.length > 0);
	same('into: Enter moves the thread into the project there', moves[0]!.plan, {machineId: 'env-air', projectId: 'p-air'});
	await moves[0]!.finish(new Error('MacBook Air: Branch t3/work here has commits the thread’s work doesn’t, so it was left alone; rename or delete it, then move again'));
	const refused = await ui.screenWhen(s => s.includes('has commits the thread’s work doesn’t'));
	check('refused: the reason is shown, and the thread stays open', refused.includes('Working on the tester.') && !refused.includes('Moving this thread'), refused);
	ui.stop();
}
{
	const {ui, moves} = await openMove(TARGETS);
	await ui.screenWhen(s => s.includes('omarchy'));
	await ui.press('down', 'enter');
	await until(() => moves.length > 0);
	same('clone: Enter clones the repo there and moves the thread into it', moves[0]!.plan, {machineId: 'env-pro', clone: 'EspoTek/56_controller_tester'});
	await moves[0]!.progress({stage: 'cloning', clone: {repository: 'EspoTek/56_controller_tester', stage: 'receiving', percent: 40}});
	const cloning = await ui.screenWhen(s => s.includes('Cloning EspoTek/56_controller_tester'));
	// The line is cut to the screen's width, a few characters short of the percentage.
	check('clone: the clone’s progress shows', cloning.includes('Cloning EspoTek/56_controller_tester into ~/git on MacBook Pro: receiving objects'), cloning);
	await moves[0]!.progress({stage: 'copying'});
	await ui.screenWhen(s => s.includes('Copying the thread’s work and session from Mac mini to MacBook Pro…'));
	await moves[0]!.finish(PRO);
	const arrived = await ui.screenWhen(s => s.includes('Carrying on over here.'));
	check('clone: then the thread opens there', arrived.includes('MacBook Pro'), arrived);
	ui.stop();
}

{
	const {ui, moves} = await openMove(TARGETS);
	await ui.screenWhen(s => s.includes('omarchy'));
	await ui.press('down', 'down', 'enter');
	await until(() => moves.length > 0);
	same('add: Enter makes the folder there a project and moves the thread into it', moves[0]!.plan, {machineId: 'env-mini2', add: TARGETS[2]!.kind === 'add' ? TARGETS[2]!.repo : null, repository: 'EspoTek/56_controller_tester'});
	ui.stop();
}

// ---- a thread that can't be moved, and Esc ---------------------------------------------

{
	const {ui} = await openMove(new Error('A No project thread can’t be moved, because a move carries the thread’s work as git history and No project’s folder isn’t a git repository'));
	const s = await ui.screenWhen(s => s.includes('No project thread can’t be moved'));
	check('can’t move: the reason takes the list’s place', s.includes('Move thread') && !s.includes(ASKING), s);
	await ui.press('esc');
	const closed = await ui.screenWhen(s => !s.includes('Move thread'));
	check('Esc closes the picker', closed.includes('Working on the tester.') && !closed.includes('Move thread'), closed);
	ui.stop();
}

// ---- the new-thread screen ----------------------------------------------------------------

{
	const {backend} = fakeBackend();
	const ui = await start(backend, null);
	await ui.screenWhen(s => s.includes('What do you want to build?'));
	await ui.type('/mo');
	const menu = await ui.screenWhen(s => s.includes('/model'));
	check('new thread: /move isn’t offered before there is a thread to move', !menu.includes('/move'), menu);
	ui.stop();
}

rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
