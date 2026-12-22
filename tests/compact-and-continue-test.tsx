// /compact-and-continue in the real Workspace against a fake backend: it runs
// on the thread on screen, isn't offered where there is no thread yet, and
// leaves the agent's own /compact as what `/compact` and Enter does.
//   npx tsx tests/compact-and-continue-test.tsx
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {AgentCommand, Backend, Snapshot, Thread} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-compact-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {slashMatches} = await import('../src/ui/prompts.tsx');

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// ---- the menu's order -------------------------------------------------------
const command = (name: string): AgentCommand => ({name, description: name, hint: null});
const agent = [command('compact'), command('context')];
const names = (typed: string, offered = agent, hidden = new Set<string>()) => slashMatches(typed, offered, hidden).map(i => i.name);
same('/compact: the agent’s own comes first', names('/compact'), ['/compact', '/compact-and-continue']);
same('/comp: so does it part-typed', names('/comp'), ['/compact', '/compact-and-continue']);
same('/compact-: only t3tui’s is left', names('/compact-'), ['/compact-and-continue']);
same('/c: other commands keep their places', names('/c').slice(0, 4), ['/clear', '/continue', '/compact', '/compact-and-continue']);
same('/co before the agent’s commands are known', names('/co', []), ['/compact-and-continue', '/continue']);

// ---- in the workspace -------------------------------------------------------
const THREAD: Thread = {
	id: 'T',
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title: 'Fix the updater',
	provider: 'claude',
	model: 'Opus',
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: 'run-1',
	status: 'attention',
	reason: null,
	shelved: false,
	updatedAt: 1,
	lastWroteAt: 1,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
};
const snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
	machinesListed: true,
	projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 1, scratch: false}],
	threads: [THREAD],
	details: {T: {messages: [{kind: 'assistant', id: 'a', text: 'Reading the updater now.'}], requests: [], problem: null, queued: [], context: null}},
	aside: null,
	usage: [],
	models: {m: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
	modelless: {m: []},
	logins: {},
	outputs: new Map(),
	repos: {m: {state: 'done', repos: []}},
};
const calls: string[][] = [];
let refuse: string | null = null;
const known: Partial<Backend> = {
	snapshot: () => snap,
	subscribe: () => () => {},
	openThread: () => {},
	readOutputs: () => {},
	findRepos: () => {},
	agentCommands: () => agent,
	refreshModelCatalog: async () => {},
	send: async (threadId, text) => {
		calls.push(['send', threadId, text]);
	},
	compactAndContinue: async threadId => {
		calls.push(['compactAndContinue', threadId]);
		if (refuse) throw new Error(refuse);
	},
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
const resume = {version: 1 as const, currentId: 'T', openDraftId: null, drafts: [], draftCount: 0, typed: []};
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
const key = (input: string, k: Partial<Key> = {}) => acted(() => dispatch(input, {...noKey, ...k}, () => {}));
const type = async (text: string) => {
	for (const ch of text) await key(ch);
};
const screen = async () => {
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => term.write('', done));
	return Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)).join('\n');
};
const screenWhen = async (shows: (screen: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
await screenWhen(s => s.includes('Reading the updater now.'));

await type('/compact');
await key('', {return: true});
same('/compact and Enter goes to the agent as it is', calls.splice(0), [['send', 'T', '/compact']]);

await type('/compact-and-continue');
await key('', {return: true});
same('/compact-and-continue runs on the thread on screen', calls.splice(0), [['compactAndContinue', 'T']]);

refuse = 'T3 said no';
await type('/compact-and-continue');
await key('', {return: true});
same('a refusal is said', (await screenWhen(s => s.includes('T3 said no'))).includes('T3 said no'), true);
calls.splice(0);

await key('n', {meta: true});
await screenWhen(s => s.includes(copy.newThread.placeholder));
await type('/compact');
const menu = await screen();
same('a new thread has nothing to compact, so it isn’t offered there', menu.includes('/compact-and-continue'), false);

await acted(() => app.unmount());
rmSync(dir, {recursive: true, force: true});
if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
console.log('all passed');
process.exit(0);
