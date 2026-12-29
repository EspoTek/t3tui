// The real Workspace on a made-up screen, driven by keys and the mouse against
// a fake backend, for the tests of what a key does in which state. Import it
// before anything from src/ui: the settings and history files are named by the
// environment as those modules load.
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, ModelOffer, Snapshot, Thread, ThreadDetail} from '../src/ui/model.ts';
import type {Resume} from '../src/app/resume.ts';
import {acted, withClockStill} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-workspace-'));
const SETTINGS = join(dir, 'settings.json');
process.env['T3TUI_SETTINGS'] = SETTINGS;
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
export const LOG = (process.env['T3TUI_LOG'] = join(dir, 'log.sqlite'));
export const settings = (s: Record<string, unknown>) => writeFileSync(SETTINGS, JSON.stringify(s));
// New threads start on the other machine, Box, in No project.
export const ON_BOX = {defaultMachine: 'env-box', defaultProject: 'none'};
settings(ON_BOX);

const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {DOUBLE_PRESS_MS, KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {mouseStdin} = await import('../src/ui/mouse.ts');

let failures = 0;
export const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail));
};
export const done = () => {
	rmSync(dir, {recursive: true});
	process.exit(failures ? 1 : 0);
};

// Threads on this machine, Mac, which is not where new threads start.
export const thread = (id: string, title: string, patch: Partial<Thread> = {}): Thread => ({
	id,
	machineId: 'mac',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title,
	provider: 'claude',
	model: 'Opus',
	modelId: 'opus',
	effort: null,
	mode: 'full-access',
	modeNext: null,
	providerInstanceId: 'claudeAgent',
	runId: 'run-1',
	status: 'attention',
	reason: 'finished',
	needs: 0, stands: null,
	kickedUntil: null,
	updatedAt: Date.now(),
	lastWroteAt: Date.now(),
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
	...patch,
});
export const said = (text: string): ThreadDetail => ({messages: [{kind: 'user', id: `ask-${text}`, text: `about ${text}`, at: Date.now()}, {kind: 'assistant', id: `say-${text}`, text}], requests: [], problem: null, queued: [], context: null, desk: EMPTY, noPage: null});
const model = (id: string, name: string): ModelOffer => ({provider: 'claude', providerInstanceId: 'claudeAgent', id, name, efforts: [], effortOption: null, aliases: [], legacy: false});
export const MODELS = [model('opus', 'Opus'), model('sonnet', 'Sonnet')];
// Alpha is open and Bravo is the row under it.
export const snapshot = (): Snapshot => ({
	connection: {state: 'ready', detail: null},
	machines: [
		{id: 'mac', environmentId: 'env-mac', name: 'Mac', local: true, online: true, connecting: false, listed: true},
		{id: 'box', environmentId: 'env-box', name: 'Box', local: false, online: true, connecting: false, listed: true},
	],
	machinesListed: true,
	projects: [
		{id: 'p', machineId: 'mac', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 2, scratch: false},
		{id: 'q', machineId: 'box', machineName: 'Box', name: 'shop', path: '~/s', root: '/s', repo: null, lastUsedAt: 1, scratch: false},
		{id: 's', machineId: 'box', machineName: 'Box', name: 'No project', path: '~/.t3/scratch', root: '/x', repo: null, lastUsedAt: 0, scratch: true},
	],
	threads: [thread('A', 'Alpha'), thread('B', 'Bravo', {updatedAt: Date.now() - 1000})],
	details: {A: said('Alpha is fixed.'), B: said('Bravo is fixed.')},
	aside: null,
	usage: [],
	models: {mac: MODELS, box: MODELS},
	modelless: {mac: [], box: []},
	logins: {},
	outputs: new Map(),
	repos: {mac: {state: 'done', repos: []}, box: {state: 'done', repos: []}},
});
// Box while it isn't connected: T3 knows of it, and nothing on it.
export const withoutBox = (s: Snapshot): Snapshot => ({
	...s,
	machines: s.machines.map(m => (m.id === 'box' ? {...m, online: false, listed: false} : m)),
	projects: s.projects.filter(p => p.machineId !== 'box'),
	models: {mac: MODELS},
	modelless: {mac: []},
});

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 130;
const H = 44;
// `calls` is everything the workspace asked the backend to do. A call the
// test gives no answer for (`answers`) stays unanswered.
export const start = async (snap: Snapshot, currentId: string | null, answers: Record<string, (...args: never[]) => unknown> = {}) => {
	const calls: string[] = [];
	let listener = () => {};
	const quiet: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: fn => {
			listener = fn;
			return () => {};
		},
		openThread: () => {},
		readOutputs: () => {},
		findRepos: () => {},
		agentCommands: () => [],
		refreshModelCatalog: async () => {},
	};
	const named = (a: unknown) => (typeof a === 'string' ? a : a && typeof a === 'object' && 'id' in a ? String(a.id) : JSON.stringify(a));
	const backend = new Proxy(quiet, {
		get: (target, name: string) =>
			target[name as keyof Backend] ??
			((...args: unknown[]) => {
				calls.push([name, ...args.filter(a => typeof a !== 'function').map(named)].join(' '));
				return answers[name]?.(...(args as never[])) ?? new Promise(() => {});
			}),
		// ⌘U's background read asks for this only where there is one.
		has: (target, name) => name in target,
	}) as Backend;
	const {bus, dispatch} = createBus();
	const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const stdin = mouseStdin(source as unknown as NodeJS.ReadStream, out);
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	const rows = () => Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)).join('\n');
	// Every frame drawn since the last thing the test did (see notice below).
	let frames: string[] = [];
	out.on('data', (d: Buffer) => term.write(d, () => frames.push(rows())));
	const did = (what: () => unknown) => {
		frames = [];
		return acted(what);
	};
	const resume: Resume | null = currentId === null ? null : {version: 1, currentId, openDraftId: null, drafts: [], draftCount: 0, typed: []};
	let app!: Instance;
	await acted(() => {
		app = render(
			<KeyBusContext.Provider value={bus}>
				<BackendContext.Provider value={backend}>
					<Workspace width={W} height={H} session={{resume, release: null, leftover: null}} />
				</BackendContext.Provider>
			</KeyBusContext.Provider>,
			{stdout: out as unknown as NodeJS.WriteStream, stdin, patchConsole: false, exitOnCtrlC: false},
		);
	});
	const key = (input: string, k: Partial<Key> = {}) => did(() => dispatch(input, {...noKey, ...k}, () => {}));
	const screen = async () => {
		await app.waitUntilRenderFlush();
		await new Promise<void>(drawn => term.write('', drawn));
		return rows();
	};
	// The screen once `shows` holds of it, or as it is when the wait runs out.
	const when = async (shows: (screen: string) => boolean) => {
		let last = '';
		await until(async () => shows((last = await screen())));
		return last;
	};
	// The first frame since the last key or click in which `shows` holds, for a
	// notice that takes itself down again after a few seconds: on a busy machine
	// it can be gone before the test looks at the screen, but it was drawn.
	const notice = async (shows: (screen: string) => boolean) => {
		await when(() => frames.some(shows));
		return frames.find(shows) ?? rows();
	};
	const type = async (text: string) => {
		for (const ch of text) await key(ch);
	};
	const enter = () => key('', {return: true});
	return {
		calls,
		key,
		type,
		enter,
		when,
		notice,
		screen,
		// As the t3tui app's window sends ⌘.
		chord: (letter: string) => key(letter, {super: true}),
		send: async (text: string) => {
			await type(text);
			await enter();
		},
		// Esc twice, once an Esc from before no longer counts towards it.
		escEsc: async () => {
			const after = performance.now() + DOUBLE_PRESS_MS + 20;
			await until(() => performance.now() > after);
			await withClockStill(async () => {
				await key('', {escape: true});
				await key('', {escape: true});
			});
		},
		// A left click on the first row of the screen that holds `text`.
		click: async (text: string) => {
			const lines = (await screen()).split('\n');
			const row = lines.findIndex(l => l.includes(text));
			if (row === -1) throw new Error(`nothing on screen says ${text}:\n${lines.join('\n')}`);
			const at = `0;${lines[row]!.indexOf(text) + 1};${row + 1}`;
			await did(() => source.write(`\u001b[<${at}M\u001b[<${at}m`));
		},
		// The wheel turned down over a cell of the screen, counted from 0.
		wheel: (col: number, row: number, times: number) => did(() => source.write(`\u001b[<65;${col + 1};${row + 1}M`.repeat(times))),
		change: (to: (s: Snapshot) => Snapshot) =>
			did(() => {
				snap = to(snap);
				listener();
			}),
		stop: () => app.unmount(),
	};
};
