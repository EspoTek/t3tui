// What ↑ finds in the real Workspace against a fake backend: only what was
// sent or typed in the thread on screen, never another thread's, even one in
// the same project, and for a New Thread draft only what was typed there,
// which goes with it into the thread it becomes.
//   npx tsx tests/thread-history-test.tsx
import {PassThrough} from 'node:stream';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Snapshot, Thread, ThreadDetail} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-thread-history-');
const HISTORY = join(dir, 'history.jsonl');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = HISTORY;
// A command sent in each thread before this start, and a line from when the
// history was kept by project.
writeFileSync(
	HISTORY,
	[
		{text: 'from the project', at: 1, project: 'p'},
		{text: '/rename one', at: 2000, thread: 't1'},
		{text: '/rename two', at: 2000, thread: 't2'},
	]
		.map(e => JSON.stringify(e) + '\n')
		.join(''),
);
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {DOUBLE_PRESS_MS, KeyBusContext, createBus} = await import('../src/ui/keys.tsx');

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const thread = (id: string, updatedAt: number): Thread => ({
	id,
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title: `Title ${id}`,
	provider: 'claude',
	model: 'Opus',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	shelved: false,
	updatedAt,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
const detail = (text: string): ThreadDetail => ({messages: [{kind: 'user', id: `u-${text}`, text, at: 1000}], requests: [], problem: null, queued: [], context: null});

let listener = () => {};
let snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
	machinesListed: true,
	projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 1, scratch: false}],
	threads: [thread('t1', 2), thread('t2', 1)],
	details: {t1: detail('asked in one'), t2: detail('asked in two')},
	aside: null,
	usage: [],
	models: {m: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
	modelless: {m: []},
	logins: {},
	outputs: new Map(),
	repos: {m: {state: 'done', repos: []}},
};
let created!: (id: string) => void;
const known: Partial<Backend> = {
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
	send: async () => {},
	createThread: () => new Promise<string>(done => (created = done)),
};
const backend = new Proxy(known, {
	get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
}) as Backend;

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 110;
const H = 40;
const {bus, dispatch} = createBus();
const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
out.on('data', (d: Buffer) => term.write(d));
let app!: Instance;
await acted(() => {
	app = render(
		<KeyBusContext.Provider value={bus}>
			<BackendContext.Provider value={backend}>
				<Workspace width={W} height={H} session={{resume: null, release: null, leftover: null}} />
			</BackendContext.Provider>
		</KeyBusContext.Provider>,
		{stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false},
	);
});
const key = (input: string, k: Partial<Key> = {}) => acted(() => dispatch(input, {...noKey, ...k}, () => {}));
const type = async (text: string) => {
	for (const ch of text) await key(ch);
};
const go = (row: number) => key(String(row), {meta: true});
// What is in the input: the line under the upper of the two rules around it.
const input = async () => {
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => term.write('', done));
	const lines = Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true));
	if (process.env['SHOW']) console.log(lines.join('\n'));
	const rules = lines.flatMap((l, y) => (/─{20,}\s*$/.test(l) ? [y] : []));
	const text = lines[rules.at(-2)! + 1]!.replace(/^.*[❯>]\s?/, '').trim();
	return text === copy.newThread.placeholder ? '' : text;
};
// Everything ↑ finds from an empty input, newest first, and then ↓ back out of it.
const recalled = async () => {
	const found: string[] = [];
	for (;;) {
		await key('', {upArrow: true});
		const now = await input();
		if (now === (found.at(-1) ?? '')) break;
		found.push(now);
	}
	for (const _ of found) await key('', {downArrow: true});
	return found;
};

// A message to a thread in Needs attention opens the all-done page in its
// place (AllDone.tsx); Esc goes back to the thread. An Esc soon after that one
// carries on the same reach for Esc and does nothing (Workspace), so the next
// one is pressed after that wait.
const screen = async () => {
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => term.write('', done));
	return Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)).join('\n');
};
const backFromPage = async () => {
	await until(async () => (await screen()).includes(copy.done.heading));
	await key('', {escape: true});
	const after = performance.now() + DOUBLE_PRESS_MS + 20;
	await until(() => performance.now() > after);
};

await go(1);
same('a thread finds its own messages and commands, and nothing of the project’s', await recalled(), ['/rename one', 'asked in one']);
await type('sent in one');
await key('', {return: true});
await backFromPage();
await type('cleared in one');
await key('', {escape: true});
await key('', {escape: true});
same('and what was sent or cleared in it since', await recalled(), ['cleared in one', 'sent in one', '/rename one', 'asked in one']);
await go(2);
same('another thread of the same project finds only its own', await recalled(), ['/rename two', 'asked in two']);
await go(1);
same('going back finds the first thread’s again', await recalled(), ['cleared in one', 'sent in one', '/rename one', 'asked in one']);
same('what was sent is saved with its thread', (({text, thread: t}) => [text, t])(JSON.parse(readFileSync(HISTORY, 'utf8').trim().split('\n').at(-1)!)), ['sent in one', 't1']);

await key('n', {meta: true});
same('a new thread starts with nothing', await recalled(), []);
await type('cleared in new');
await key('', {escape: true});
await key('', {escape: true});
await type('first message');
await key('', {return: true});
same('once sent, it still has what was typed there', await recalled(), ['first message', 'cleared in new']);
await acted(() => created('t3'));
await acted(() => {
	snap = {...snap, threads: [thread('t3', 3), ...snap.threads], details: {...snap.details, t3: detail('first message')}};
	listener();
});
same('and so does the thread it becomes', await recalled(), ['cleared in new', 'first message']);

app.unmount();
rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
