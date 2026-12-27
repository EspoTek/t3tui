// The mouse on a prompt, end to end in the real Workspace against a fake
// backend, with mouse reports sent through the app's own filter (mouse.ts): a
// click on a link in a prompt opens it, a drag selects the prompt's text and
// ⌘C copies it, and both still work in the conversation above. What t3tui
// says of it (the link opened, or why it didn't) is on the line above the
// prompt. What would be opened and what would be copied go to stand-in
// programs that write them to files. Each step waits for what it changed
// (acted.mts, until.mts).
//   npx tsx tests/prompt-mouse-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Approval, Backend, Msg, PendingRequest, PlanReady, Snapshot, Thread} from '../src/ui/model.ts';
import type {Projection} from '../src/t3/backend.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

// links.ts and clipboard.ts find their programs when they load, and settings
// and history their files, so the stand-ins are named first and the modules
// are loaded after. Each stand-in writes what it was given to the next
// numbered file, moved into place whole. The one that opens refuses an
// address with "refused" in it, the way xdg-open refuses one nothing handles:
// a line for each thing it tried, then what went wrong.
const dir = mkdtempSync(join(tmpdir(), 't3tui-prompt-mouse-'));
const recorder = (name: string, take: string, first = '') => {
	mkdirSync(join(dir, name));
	const script = join(dir, `${name}.sh`);
	writeFileSync(script, `#!/bin/sh\n${first}\nn=$(ls "${dir}/${name}" | wc -l | tr -d ' ')\n${take} > "${dir}/${name}.part" && mv "${dir}/${name}.part" "${dir}/${name}/$n"\n`);
	chmodSync(script, 0o755);
	let taken = 0;
	// What the program was given the next time it ran, or null if it didn't run.
	const next = async () => {
		const file = join(dir, name, String(taken));
		if (!(await until(() => existsSync(file), 5000))) return null;
		taken++;
		return readFileSync(file, 'utf8');
	};
	return {script, next};
};
const opens = recorder('opened', 'printf "%s" "$1"', `case "$1" in *refused*) echo "tried: a-browser" >&2; echo "no method available for opening '$1'" >&2; exit 3;; esac`);
const copies = recorder('copied', 'cat');
process.env['T3TUI_OPEN'] = opens.script;
process.env['T3TUI_COPY'] = copies.script;
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
// Over SSH a copy goes to the terminal instead of the program (clipboard.ts).
delete process.env['SSH_TTY'];
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {mouseStdin} = await import('../src/ui/mouse.ts');
const {pendingRequests} = await import('../src/t3/backend.ts');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const thread: Thread = {
	id: 'T',
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title: 'Tunnel',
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
};
const messages: Msg[] = [
	{kind: 'user', id: 'u', text: 'Set up the tunnel.', at: Date.now()},
	{kind: 'assistant', id: 'a', text: 'Working on it.\n\nSee [the docs](https://example.com/docs) meanwhile, not [the old page](https://example.com/refused).'},
];
const fakeBackend = (request: PendingRequest): Backend => {
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
		machinesListed: true,
		projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads: [thread],
		details: {T: {messages, requests: [request], problem: null, queued: [], context: null, desk: EMPTY}},
		aside: null,
		usage: [],
		models: {},
		modelless: {},
		logins: {},
		outputs: new Map(),
		repos: {m: {state: 'done', repos: []}},
	};
	const known: Partial<Backend> = {snapshot: () => snap, subscribe: () => () => {}, openThread: () => {}, readOutputs: () => {}, findRepos: () => {}, agentCommands: () => []};
	return new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 100;
const H = 40;
// Renders the workspace with the thread open, and returns the mouse, ⌘C and
// the screen. Cells count from 0 at the top left.
const start = async (request: PendingRequest) => {
	const {bus, dispatch} = createBus();
	// What the terminal would send, read through the app's mouse filter.
	const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
	const stdin = mouseStdin(source as unknown as NodeJS.ReadStream);
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	out.on('data', (d: Buffer) => term.write(d));
	let app!: Instance;
	await acted(() => {
		app = render(
			<KeyBusContext.Provider value={bus}>
				<BackendContext.Provider value={fakeBackend(request)}>
					<Workspace width={W} height={H} session={{resume: null, release: null, leftover: null}} />
				</BackendContext.Provider>
			</KeyBusContext.Provider>,
			{stdout: out as unknown as NodeJS.WriteStream, stdin, patchConsole: false, exitOnCtrlC: false},
		);
	});
	const key = async (input: string, k: Partial<Key>) => {
		await acted(() => dispatch(input, {...noKey, ...k}, () => {}));
		await app.waitUntilRenderFlush();
	};
	// A report goes through the filter's stream, so it is given a turn to arrive.
	const report = async (text: string) => {
		await acted(async () => {
			source.write(text);
			await new Promise(done => setImmediate(done));
		});
		await app.waitUntilRenderFlush();
	};
	const cell = (col: number, row: number) => `${col + 1};${row + 1}`;
	// The thread list's first row (⌥1 outside the app's own window).
	await key('1', {meta: true});
	const screen = async () => {
		await app.waitUntilRenderFlush();
		await new Promise<void>(done => term.write('', done));
		const lines: string[] = [];
		for (let y = 0; y < H; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
		lastFrame = lines.join('\n');
		return lines;
	};
	const lines = await screen();
	return {
		lines,
		// The screen once a row of it holds `text`: that row and the one two
		// under it (past a prompt's rule, its title), or null if it never does.
		said: async (text: string) => {
			let now: string[] = [];
			const there = await until(async () => (now = await screen()).some(l => l.includes(text)), 5000);
			const row = now.findIndex(l => l.includes(text));
			return there ? {row: now[row]!, under: now[row + 2] ?? ''} : null;
		},
		// The row of the screen that holds some text, and the column it starts at.
		find: (text: string) => {
			const row = lines.findIndex(l => l.includes(text));
			if (row === -1) throw new Error(`not on screen: ${text}`);
			return {row, col: lines[row]!.indexOf(text)};
		},
		// `times` presses and releases on one cell: a click, a double or a triple click.
		click: (col: number, row: number, times = 1) => report(`\x1b[<0;${cell(col, row)}M\x1b[<0;${cell(col, row)}m`.repeat(times)),
		drag: async (from: [number, number], to: [number, number]) => {
			await report(`\x1b[<0;${cell(...from)}M`);
			await report(`\x1b[<32;${cell(...to)}M`);
			await report(`\x1b[<0;${cell(...to)}m`);
		},
		copy: async () => {
			await key('c', {meta: true});
			return copies.next();
		},
		stop: () => app.unmount(),
	};
};

// ---- 1. a secret request with an address ---------------------------------------

// The item as T3 0.1.12 stores it for a request made with a url and one field
// that isn't hidden (label, reason, url, delivery, fields, secretStatus), with
// made-up values; the address is longer than the prompt is wide, as a sign-in
// link with a callback in it is.
const ADDRESS = `https://dash.example.com/authorise?aud=&callback=https%3A%2F%2Flogin.example.org%2F${'k3Y'.repeat(20)}%3D`;
const REASON = 'Press the button, sign in and choose the example.com zone. That is all I need from you. Afterwards I create the tunnel and carry on with the deploy. Type "done" below once it says it succeeded.';
const item = {
	id: 'item-1',
	type: 'secret_request',
	status: 'waiting',
	ordinal: 5,
	title: 'Sign-in for the tunnel',
	startedAt: '2026-12-09T11:05:03.805Z',
	updatedAt: '2026-12-09T11:05:03.805Z',
	threadId: 'T',
	runId: 'run-1',
	label: 'Sign-in for the tunnel',
	reason: REASON,
	url: ADDRESS,
	delivery: 'file',
	fields: [{name: 'confirm', label: 'Type done after authorising', placeholder: 'done', secret: false}],
	secretStatus: 'pending',
};
const [secret] = pendingRequests({thread: {id: 'T', interactionMode: 'default', guestShare: null}, runs: [], plans: [], messages: [], runtimeRequests: [], visibleTurnItems: [{item, visibility: 'local'}]} as unknown as Projection, null);
{
	const ws = await start(secret!);
	const first = ws.find(ADDRESS.slice(0, 40));
	const last = ws.find(ADDRESS.slice(-20));
	check('secret: an address longer than the prompt goes on to a second row, whole', last.row === first.row + 1 && ws.lines.slice(first.row, last.row + 1).map(l => l.trim()).join('') === ADDRESS);
	await ws.click(first.col + 8, first.row);
	same('secret: a click on the address opens it', await opens.next(), ADDRESS);
	const opened = await ws.said('Opened https://dash.example.com');
	check('secret: and the line above the prompt says so', opened !== null && opened.under.includes('Sign-in for the tunnel'), JSON.stringify(opened));
	await ws.click(last.col + 2, last.row);
	same('secret: so does a click on the row it carries on in', await opens.next(), ADDRESS);
	await ws.drag([first.col, first.row], [last.col + 20 - 1, last.row]);
	same('secret: a drag over the address copies it as the one line it is', await ws.copy(), ADDRESS);
	const reason = ws.find(REASON.slice(0, 30));
	await ws.click(reason.col + 6, reason.row, 3);
	same('secret: a triple click takes the whole of what the agent wrote, as one line', await ws.copy(), `${REASON}\n`);
	await ws.click(reason.col, reason.row, 2);
	same('secret: a double click takes a word', await ws.copy(), 'Press');
	const docs = ws.find('the docs');
	await ws.click(docs.col + 2, docs.row);
	same('conversation: a click on a link still opens it', await opens.next(), 'https://example.com/docs');
	await ws.drag([docs.col - 4, docs.row], [docs.col + 6, docs.row]);
	same('conversation: a drag still copies', await ws.copy(), 'See the doc');
	const old = ws.find('the old page');
	await ws.click(old.col + 2, old.row);
	const refused = await ws.said("no method available for opening 'https://example.com/refused'");
	check('a link that won’t open says why on the line above the prompt, in the program’s own last words', refused !== null && refused.under.includes('Sign-in for the tunnel') && !refused.row.includes('tried:'), JSON.stringify(refused));
	ws.stop();
}

// ---- 2. the other prompts are panes too ------------------------------------------

{
	const COMMAND = 'rm -rf build && make all';
	const approval: Approval = {kind: 'approval', threadId: 'T', from: null, requestId: 'r', requestKind: 'command', prompt: COMMAND, reason: '', options: (['accept', 'decline'] as const).map(decision => ({decision, label: null, warning: null})), feedback: true, live: true, whyAsked: null};
	const ws = await start(approval);
	const command = ws.find(COMMAND);
	await ws.drag([command.col, command.row], [command.col + COMMAND.length - 1, command.row]);
	same('approval: a drag over the command copies it', await ws.copy(), COMMAND);
	ws.stop();
}
{
	const plan: PlanReady = {kind: 'plan', threadId: 'T', from: null, planId: 'P', markdown: '# Plan\n\nRead [the notes](https://example.com/notes) first.'};
	const ws = await start(plan);
	const notes = ws.find('the notes');
	await ws.click(notes.col + 3, notes.row);
	same('plan: a click on a link in the plan opens it', await opens.next(), 'https://example.com/notes');
	ws.stop();
}

rmSync(dir, {recursive: true});
console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
