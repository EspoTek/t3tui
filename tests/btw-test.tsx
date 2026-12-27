// /btw in the real Workspace against a fake backend: the question goes to a
// side chat (askAside), its answer shows in a box above the input while the
// thread stays on screen, a request it waits on you for takes the input's
// place saying where it is from, and Esc closes the box, stopping a side chat
// that is still answering. Each step waits for what it changed (acted.mts,
// until.mts), never a sleep.
//   npx tsx tests/btw-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Approval, Aside, Backend, Msg, Snapshot, Thread} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-btw-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {DOUBLE_PRESS_MS, KeyBusContext, createBus} = await import('../src/ui/keys.tsx');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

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
	modeNext: null,
	providerInstanceId: 'claudeAgent',
	runId: 'run-1',
	status: 'working',
	reason: null,
	needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: Date.now(),
	lastWroteAt: Date.now(),
	startedAt: Date.now(),
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
};

let listener = () => {};
let snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
	machinesListed: true,
	projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 1, scratch: false}],
	threads: [THREAD],
	details: {T: {messages: [{kind: 'assistant', id: 'a', text: 'Reading the updater now.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY}},
	aside: null,
	usage: [],
	models: {m: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
	modelless: {m: []},
	logins: {},
	outputs: new Map(),
	repos: {m: {state: 'done', repos: []}},
};
const report = (aside: Aside | null) =>
	acted(() => {
		snap = {...snap, aside};
		listener();
	});

// What the Workspace asked of the backend, and the answer to each askAside,
// which the test gives when it is ready.
const asked: [string, string][] = [];
const followed: ({threadId: string; parentId: string} | null)[] = [];
const stopped: string[] = [];
let answer!: {resolve: (id: string) => void; reject: (e: Error) => void};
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
	askAside: (threadId, question) => {
		asked.push([threadId, question]);
		return new Promise<string>((resolve, reject) => (answer = {resolve, reject}));
	},
	followAside: next => {
		followed.push(next);
	},
	stop: async threadId => {
		stopped.push(threadId);
	},
};
const backend = new Proxy(known, {
	get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
}) as Backend;

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 100;
const H = 40;
const {bus, dispatch} = createBus();
const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
const rows = () => Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)).join('\n');
// Every frame as it was drawn, for a notice that takes itself down again: on a
// busy machine it can be gone before the test next looks at the screen.
const frames: string[] = [];
out.on('data', (d: Buffer) => term.write(d, () => frames.push(rows())));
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
	lastFrame = rows();
	return lastFrame;
};
const screenWhen = async (shows: (screen: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
// An Esc right after one that closed something carries on that reach for Esc
// and does nothing (Workspace), so each Esc here comes after that wait.
const escape = async () => {
	const after = performance.now() + DOUBLE_PRESS_MS + 20;
	await until(() => performance.now() > after);
	await key('', {escape: true});
};
const boxOn = (s: string) => s.includes(copy.aside.close);
const side = (messages: Msg[], working: boolean, requests: Aside['requests'] = []): Aside => ({threadId: 'S1', parentId: 'T', messages, requests, problem: null, working});

await screenWhen(s => s.includes('Reading the updater now.'));

// ---- /btw on its own says how to ask -----------------------------------------
await type('/btw');
await key('', {return: true});
const saysHow = (s: string) => s.includes(copy.toasts.btwHow);
await until(() => frames.some(saysHow));
check('/btw alone: says to type the question after it', frames.some(saysHow), frames.at(-1));
same('/btw alone: asks nothing yet', asked, []);

// ---- a question: the box, while T3 makes the side chat ------------------------
await type('what does listedThreadOf do?');
await key('', {return: true});
same('the question goes to a side chat of the thread on screen', asked, [['T', 'what does listedThreadOf do?']]);
const starting = await screenWhen(s => s.includes(copy.aside.starting));
check('the box shows the question and that the side chat is starting', boxOn(starting) && starting.includes('❯ what does listedThreadOf do?') && starting.includes(copy.aside.starting), starting);
check('the thread stays on screen behind it', starting.includes('Reading the updater now.'), starting);

// ---- the side chat answers -------------------------------------------------------
await acted(() => answer.resolve('S1'));
same('once T3 has made it, t3tui follows it', followed, [{threadId: 'S1', parentId: 'T'}]);
const asking: Msg = {kind: 'user', id: 'u', text: 'what does listedThreadOf do?', at: 1};
await report(side([asking], true));
const working = await screenWhen(s => !s.includes(copy.aside.starting) && /\(\d+s\)/.test(s.split(copy.aside.close)[1] ?? ''));
check('while it answers, the box shows the working line', boxOn(working), working);
await report(side([asking, {kind: 'assistant', id: 'a1', text: 'It walks up from a **subagent** to the thread that shows its requests.'}], false));
const done = await screenWhen(s => s.includes('It walks up from a subagent to the thread that shows its requests.'));
check('the answer shows in the box, drawn as Markdown', done.includes('⏺ It walks up from a subagent'), done);
check('the question is not repeated under it', done.split('what does listedThreadOf do?').length === 2, done);

// ---- a request from the side chat takes the input's place ----------------------
const approval: Approval = {kind: 'approval', threadId: 'S1', from: copy.aside.from, requestId: 'r1', requestKind: 'command', prompt: 'rg listedThreadOf', reason: '', options: (['accept', 'decline'] as const).map(decision => ({decision, label: null, warning: null})), feedback: false, live: true, whyAsked: null};
await report(side([asking], true, [approval]));
const prompt = await screenWhen(s => s.includes('rg listedThreadOf'));
check('the side chat’s approval shows as a prompt, saying it is from the side chat', prompt.includes(copy.aside.from) && boxOn(prompt), prompt);
await report(side([asking, {kind: 'assistant', id: 'a1', text: 'Done.'}], false));
await screenWhen(s => !s.includes('rg listedThreadOf'));

// ---- Esc closes a finished side chat without stopping anything ----------------
await escape();
const closed = await screenWhen(s => !boxOn(s));
check('Esc closes the box', !boxOn(closed) && closed.includes('Reading the updater now.'), closed);
same('and stops following the side chat', followed.at(-1), null);
same('a side chat that had finished is left alone', stopped, []);

// ---- Esc on a side chat still answering stops it ---------------------------------
await type('/btw and the second?');
await key('', {return: true});
await acted(() => answer.resolve('S2'));
await report({...side([], true), threadId: 'S2'});
await screenWhen(s => boxOn(s) && !s.includes(copy.aside.starting));
await escape();
await screenWhen(s => !boxOn(s));
same('Esc stops a side chat that is still answering', stopped, ['S2']);
await report(null);

// ---- closed before T3 had made it: stopped as it arrives ----------------------
await type('/btw a third');
await key('', {return: true});
await screenWhen(s => s.includes(copy.aside.starting));
await escape();
await screenWhen(s => !boxOn(s));
const before = followed.length;
await acted(() => answer.resolve('S3'));
await until(() => stopped.length === 2);
same('a side chat closed before it arrived is stopped when it does', stopped, ['S2', 'S3']);
same('and isn’t followed', followed.length, before);

// ---- refused: the question goes back into the input ---------------------------
await type('/btw a fourth');
await key('', {return: true});
await acted(() => answer.reject(new Error(copy.aside.unsupported('Mac'))));
const refused = await screenWhen(s => s.includes(copy.aside.unsupported('Mac')));
check('a refusal is said, and the box goes', !boxOn(refused), refused);
check('the question is back in the input, to send again', refused.includes('/btw a fourth'), refused);

await acted(() => app.unmount());
rmSync(dir, {recursive: true, force: true});
if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
