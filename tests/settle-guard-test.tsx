// Settling checks first whether the thread's work is finished, and asks when
// it isn't: the end of the conversation Claude is shown, how `claude` is run
// (against a stand-in `claude` on PATH that records what it was given), then
// the real Workspace driven by its keys against a fake backend that records
// what it is asked to do.
//   npx tsx tests/settle-guard-test.tsx
import {PassThrough} from 'node:stream';
import {chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render, type Key} from 'ink';
import xterm from '@xterm/headless';
import {askIfFinished, conversationTail, type Said} from '../src/t3/finished.ts';
import {Workspace} from '../src/ui/Workspace.tsx';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import type {Backend, FinishedCheck, Snapshot, Thread} from '../src/ui/model.ts';

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ---- 1. the end of the conversation Claude reads ------------------------------

const exchanges = (n: number): Said[] => Array.from({length: n}, (_, i) => [{who: 'person' as const, text: `ask ${i + 1}`}, {who: 'agent' as const, text: `report ${i + 1}`}]).flat();
same('tail: nothing when the agent has said nothing', conversationTail([{who: 'person', text: 'hello'}]), null);
const eight = conversationTail(exchanges(8))!;
check('tail: from your sixth-last message on', eight.startsWith('### The person\n\nask 3') && eight.includes('report 8') && !eight.includes('ask 2'));
check('tail: oldest first, each message under who wrote it', eight.indexOf('ask 3') < eight.indexOf('report 3') && eight.indexOf('report 3') < eight.indexOf('ask 4') && eight.includes('### The agent\n\nreport 3'));
same('tail: all of it with fewer than six of yours', conversationTail(exchanges(2)), '### The person\n\nask 1\n\n### The agent\n\nreport 1\n\n### The person\n\nask 2\n\n### The agent\n\nreport 2');
check('tail: a reply the agent ends on with no ask before it is kept', conversationTail([{who: 'agent', text: 'hi'}]) === '### The agent\n\nhi');
const long = conversationTail([
	{who: 'person', text: 'first ask'},
	{who: 'agent', text: `${'old '.repeat(15_000)}end of old`},
	{who: 'person', text: 'second ask'},
	{who: 'agent', text: `${'new '.repeat(10_000)}end of new`},
])!;
check('tail: past 80,000 characters the oldest text goes first', !long.includes('first ask') && long.includes('### The agent\n\n…') && long.includes('end of old') && long.includes('second ask') && long.endsWith('end of new'));
check('tail: and what is kept stays within the limit', long.replace(/### The (person|agent)\n\n/g, '').replace(/\n\n/g, '').length <= 80_001);

// ---- 2. how claude is run --------------------------------------------------------

const bin = mkdtempSync(join(tmpdir(), 't3tui-fake-claude-'));
const fakeClaude = (body: string) => {
	writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${bin}/args"\ncat > "${bin}/stdin"\n${body}\n`);
	chmodSync(join(bin, 'claude'), 0o755);
};
const withPath = async <T,>(path: string, fn: () => Promise<T>) => {
	const before = process.env['PATH'];
	process.env['PATH'] = path;
	try {
		return await fn();
	} finally {
		process.env['PATH'] = before;
	}
};
fakeClaude(`echo '{"type":"result","is_error":false,"result":"","structured_output":{"finished":false,"why":"The change is not deployed. Putting it away would lose it."}}'`);
same('claude: the verdict comes back', await withPath(`${bin}:/usr/bin:/bin`, () => askIfFinished('### The agent\n\nSay "deploy x".')), {finished: false, why: 'The change is not deployed. Putting it away would lose it.'});
const args = readFileSync(join(bin, 'args'), 'utf8').split('\n');
check('claude: run headless on Haiku', args.includes('-p') && args[args.indexOf('--model') + 1] === 'haiku');
check('claude: with no tools, MCP servers, settings or saved session', args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config') && args[args.indexOf('--setting-sources') + 1] === '' && args.includes('--no-session-persistence') && args.includes('--disable-slash-commands'));
check('claude: our instructions as the whole system prompt, the answer as JSON', args[args.indexOf('--system-prompt') + 1]!.startsWith('You read the end of a thread') && args.includes('--json-schema') && args[args.indexOf('--output-format') + 1] === 'json');
check('claude: the conversation goes in on stdin', readFileSync(join(bin, 'stdin'), 'utf8') === 'The end of the thread, oldest first:\n\n### The agent\n\nSay "deploy x".');
const rejection = async (path: string) => withPath(path, () => askIfFinished('x').then(() => 'resolved', (e: Error) => e.message));
fakeClaude(`echo 'Not logged in · Please run /login' >&2; exit 1`);
check('claude: a failed run rejects with what it said', (await rejection(`${bin}:/usr/bin:/bin`)).includes('Not logged in'));
fakeClaude(`echo '{"type":"result","is_error":true,"result":"Credit balance is too low"}'`);
check('claude: an error answer rejects with it', (await rejection(`${bin}:/usr/bin:/bin`)).includes('Credit balance is too low'));
fakeClaude(`echo '{"type":"result","is_error":false,"result":"I think it is done"}'`);
check('claude: an answer without the verdict rejects', (await rejection(`${bin}:/usr/bin:/bin`)).includes('without the verdict'));
check('claude: no claude on PATH rejects', (await rejection('/usr/bin:/bin')).includes("Couldn't run claude"));
rmSync(bin, {recursive: true});

// ---- 3. the workspace, driven by its keys --------------------------------------

const OPEN = 'The change is not deployed yet. Putting the thread away would leave it uncommitted.';
const thread = (id: string, title: string, minutesAgo: number): Thread => ({
	id,
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title,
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
	updatedAt: Date.now() - minutesAgo * 60_000,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
// A backend whose threads' checks come back after `ms` with `verdicts` (an
// Error makes the check fail). It records every check and every settle.
const fakeBackend = (threads: Thread[], verdicts: Record<string, FinishedCheck | Error>, ms = 100) => {
	const settled: string[] = [];
	const checked: string[] = [];
	const kicks: string[] = [];
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: 'm', name: 'Mac', local: true, online: true}],
		projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads,
		details: Object.fromEntries(threads.map(t => [t.id, {messages: [{kind: 'assistant', id: 'a', text: 'Report.'}], requests: [], problem: null, queued: [], context: null}])),
		usage: [],
		models: [],
		outputs: new Map(),
		repos: {m: {state: 'done', repos: []}},
	};
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: () => () => {},
		openThread: () => {},
		readOutputs: () => {},
		findRepos: () => {},
		agentCommands: () => [],
		checkFinished: async id => {
			checked.push(id);
			await sleep(ms);
			const v = verdicts[id]!;
			if (v instanceof Error) throw v;
			return v;
		},
		settle: async id => {
			settled.push(id);
		},
		setShelved: async (id, shelved) => {
			kicks.push(`${id} ${shelved}`);
		},
	};
	const backend = new Proxy(known, {
		get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
	}) as Backend;
	return {backend, settled, checked, kicks};
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
// t3tui's shortcuts are ⌥ keys outside the Dock app (meta, as Ink reads them).
const keyOf: Record<string, [string, Key]> = {enter: ['', K({return: true})], esc: ['', K({escape: true})], down: ['', K({downArrow: true})], 'opt+s': ['s', K({meta: true})], 'opt+k': ['k', K({meta: true})], 'opt+f': ['f', K({meta: true})], 'opt+1': ['1', K({meta: true})]};
const W = 110;
const H = 40;
// The question takes no key until none has come for a second (ARM_MS).
const ARMED = 1150;
// Renders the workspace and returns a way to press keys and read the screen.
const start = async (backend: Backend) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const chunks: string[] = [];
	out.on('data', (d: Buffer) => chunks.push(d.toString()));
	const app = render(
		<KeyBusContext.Provider value={bus}>
			<BackendContext.Provider value={backend}>
				<Workspace width={W} height={H} session={{resume: null, release: null, leftover: null}} />
			</BackendContext.Provider>
		</KeyBusContext.Provider>,
		{stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false},
	);
	await sleep(300);
	return {
		press: async (...keys: string[]) => {
			for (const k of keys) {
				const [input, key] = keyOf[k]!;
				dispatch(input, key, () => {});
				await sleep(60);
			}
		},
		// Ink redraws only what changed, so the screen is read from a terminal.
		screen: async () => {
			const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
			await new Promise<void>(done => term.write(chunks.join(''), done));
			const lines: string[] = [];
			for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
			lastFrame = lines.slice(-H).join('\n');
			return lastFrame;
		},
		stop: () => app.unmount(),
	};
};
const ASKED = "This thread isn't finished. Are you sure you want to settle it?";
const UNKNOWN = "t3tui couldn't tell whether this thread is finished. Are you sure you want to settle it?";
const bottom = (screen: string) => screen.split('\n').slice(-14).join('\n');

{
	const {backend, settled, checked} = fakeBackend([thread('t1', 'Queue change', 1)], {t1: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	check('open: while it checks, it says so', (await ws.screen()).includes('Checking whether "Queue change" is finished'));
	await ws.press('opt+s');
	await sleep(200);
	same('open: settling again while it checks doesn’t check twice', checked, ['t1']);
	let screen = await ws.screen();
	check('open: it asks, with the two sentences on why', screen.includes(ASKED) && screen.includes('The change is not deployed yet.') && screen.includes('would leave it uncommitted.') && screen.includes('Queue change'));
	same('open: nothing is settled while it asks', settled, []);
	await ws.press('down', 'enter');
	same('open: keys in its first second do nothing', settled, []);
	await ws.press('opt+s');
	same('open: nor does settling again', settled, []);
	await sleep(ARMED);
	await ws.press('enter');
	screen = await ws.screen();
	same('open: Enter on the first choice leaves it as it is', settled, []);
	check('open: and the question is gone', !bottom(screen).includes(ASKED));
	await ws.press('opt+s');
	await sleep(200 + ARMED);
	await ws.press('esc');
	same('open: Esc leaves it as it is', settled, []);
	await ws.press('opt+s');
	await sleep(200 + ARMED);
	await ws.press('down', 'enter');
	same('open: "Yes, settle it" settles it', settled, ['t1']);
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('t2', 'Finished change', 1)], {t2: {finished: true, why: ''}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	await sleep(200);
	const screen = await ws.screen();
	same('finished: a finished thread is settled without asking', settled, ['t2']);
	check('finished: and says so', !screen.includes(ASKED) && screen.includes('Settled "Finished change"'));
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('t3', 'Offline thread', 1)], {t3: new Error('MacBook Pro is not connected')});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	await sleep(200);
	const screen = await ws.screen();
	check('failed: a check that fails asks, saying what went wrong', screen.includes(UNKNOWN) && screen.includes('The check failed: MacBook Pro is not connected'));
	same('failed: and settles nothing by itself', settled, []);
	await sleep(ARMED);
	await ws.press('down', 'enter');
	same('failed: "Yes, settle it" still settles it', settled, ['t3']);
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('a', 'First thread', 1), thread('b', 'Second thread', 2)], {a: {finished: false, why: 'First is open. It would be lost.'}, b: {finished: false, why: 'Second is open. It would be lost too.'}}, 400);
	const ws = await start(backend);
	// Both are settled before either check has come back.
	await ws.press('opt+f', 'opt+s', 'down', 'opt+s');
	await sleep(500);
	let screen = await ws.screen();
	check('search: settling from Search asks under the search screen', screen.includes(ASKED) && screen.includes('Search') && screen.includes('First is open.'));
	await sleep(ARMED);
	await ws.press('enter');
	screen = await ws.screen();
	check('search: two settles ask one after the other', screen.includes('Second is open.') && !screen.includes('First is open.'));
	await sleep(ARMED);
	await ws.press('down', 'enter');
	same('search: each is answered on its own', settled, ['b']);
	screen = await ws.screen();
	check('search: and Search stays open throughout', !bottom(screen).includes(ASKED) && screen.includes('Search'));
	ws.stop();
}
{
	// A settled thread is in Settled whatever its Kicked tag says, so kicking
	// one would change nothing on screen; it says what to do instead.
	const {backend, kicks} = fakeBackend([{...thread('t4', 'Done thread', 1), status: 'settled', reason: null}], {});
	const ws = await start(backend);
	// Search covers the line toasts are drawn on, so it is closed to read it.
	await ws.press('opt+f', 'opt+k', 'esc');
	await sleep(100);
	same('kick: a settled thread is not kicked', kicks, []);
	check('kick: and it says to unsettle it first', (await ws.screen()).includes('"Done thread" is settled, so unsettle it before kicking it'));
	ws.stop();
}

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
