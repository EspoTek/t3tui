// The all-done page in the real Workspace against a fake backend: a message
// sent to a thread in Needs attention opens it in place of the thread at work,
// listing the other threads that need you, a new thread and closing the lid
// (with a warning while threads work on this machine). It covers picking from
// it, Esc back to the thread, the thread you sent to coming back, a message T3
// refuses, and a message to a thread that didn't need you, which opens no page.
// Each step waits for what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/all-done-test.tsx
import {PassThrough} from 'node:stream';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Snapshot, Thread, ThreadDetail} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-all-done-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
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

const base: Thread = {
	id: 'A',
	machineId: 'mac',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title: 'Fix the updater',
	provider: 'claude',
	model: 'Opus',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: 'run-1',
	status: 'attention',
	reason: 'finished',
	shelved: false,
	updatedAt: Date.now() - 5 * 60_000,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
};
// A and B need you, A here and B on the other machine; C works here.
const A = base;
const B: Thread = {...base, id: 'B', machineId: 'box', machineName: 'Box', projectId: 'q', projectName: 'shop', title: 'Answer the courier', reason: 'question'};
const C: Thread = {...base, id: 'C', title: 'Tidy the logs', status: 'working', reason: null, startedAt: Date.now()};
const said = (text: string): ThreadDetail => ({messages: [{kind: 'assistant', id: 'a', text}], requests: [], problem: null, queued: [], context: null});

let listener = () => {};
const model = {provider: 'claude' as const, providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false};
let snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [
		{id: 'mac', environmentId: 'env-mac', name: 'Mac', local: true, online: true, connecting: false, listed: true},
		{id: 'box', environmentId: 'env-box', name: 'Box', local: false, online: true, connecting: false, listed: true},
	],
	machinesListed: true,
	projects: [
		{id: 'p', machineId: 'mac', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 2, scratch: false},
		{id: 'q', machineId: 'box', machineName: 'Box', name: 'shop', path: '~/s', root: '/s', repo: null, lastUsedAt: 1, scratch: false},
	],
	threads: [A, B, C],
	details: {A: said('The updater is fixed.'), B: said('Which courier?'), C: said('Tidying.')},
	aside: null,
	usage: [],
	models: {mac: [model], box: [model]},
	modelless: {mac: [], box: []},
	logins: {},
	outputs: new Map(),
	repos: {mac: {state: 'done', repos: []}, box: {state: 'done', repos: []}},
};
const report = (patch: Partial<Thread> & {id: string}) =>
	acted(() => {
		snap = {...snap, threads: snap.threads.map(t => (t.id === patch.id ? {...t, ...patch} : t))};
		listener();
	});

// Every message sent, and whether T3 takes the next one.
const sent: [string, string][] = [];
let refuseNext = false;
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
	// Settling's check, which answers only once it is cancelled.
	checkFinished: (_threadId, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')))),
	send: async (threadId, text) => {
		sent.push([threadId, text]);
		if (refuseNext) {
			refuseNext = false;
			throw new Error('the server went away');
		}
	},
};
const backend = new Proxy(known, {
	get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
}) as Backend;

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 130;
const H = 44;
const {bus, dispatch} = createBus();
const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
out.on('data', (d: Buffer) => term.write(d));
let app!: Instance;
const resume = {version: 1 as const, currentId: 'A', openDraftId: null, drafts: [], draftCount: 0, typed: []};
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
	const lines: string[] = [];
	for (let y = 0; y < H; y++) lines.push(term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true));
	lastFrame = lines.join('\n');
	return lastFrame;
};
const screenWhen = async (shows: (screen: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
const escape = async () => {
	const after = performance.now() + DOUBLE_PRESS_MS + 20;
	await until(() => performance.now() > after);
	await key('', {escape: true});
};
const onPage = (s: string) => s.includes(copy.done.heading);
// The page's list: the rows between what was sent and the lid, which the
// thread list and the statusline (both naming threads too) are outside of.
const listed = (s: string) => {
	const lines = s.split('\n').map(l => l.slice(l.indexOf('│') + 1).trim());
	const from = lines.findIndex(l => l.startsWith('“'));
	const to = lines.findIndex(l => l === copy.done.lidLater || l === copy.done.lidFree);
	return from === -1 || to === -1 ? [] : lines.slice(from + 1, to).filter(Boolean);
};
// The titles listed, the chosen one marked with ❯.
const titles = (s: string) => listed(s).filter(l => !l.startsWith('●') && l !== copy.done.newThread && l !== copy.sections.attention && !l.startsWith('opt+') && !l.startsWith('cmd+'));
const send = async (text: string) => {
	await type(text);
	await key('', {return: true});
};

await screenWhen(s => s.includes('The updater is fixed.'));

// ---- a message to a thread in Needs attention opens the page --------------------
await send('ship it');
same('the message goes to the thread', sent, [['A', 'ship it']]);
const first = await screenWhen(onPage);
check('the page says the thread has the message', first.includes(copy.done.sent('Fix the updater')), first);
check('in place of the thread at work', !first.includes('The updater is fixed.'), first);
same('it lists the other thread that needs you, and not the one sent to or one at work', titles(first), ['❯ Answer the courier']);
check('saying where it is and why it waits', listed(first).includes('● shop · Box · question 5m'), first);
check('then a new thread', listed(first).at(-2) === copy.done.newThread, first);
check('with the lid as a later thing, since something else waits', first.includes(copy.done.lidLater), first);
check('warning that the lid would pause the two threads at work on this machine', first.includes(copy.done.lidPauses(2, 'Mac')), first);
check('the mode line doesn’t offer Esc to interrupt', !first.includes(copy.interrupt), first);

// ---- the thread you sent to goes to work, then needs you again ---------------------
await report({id: 'A', status: 'working', reason: null, startedAt: Date.now(), updatedAt: Date.now()});
await report({id: 'A', status: 'attention', reason: 'finished', updatedAt: Date.now()});
const back = await screenWhen(s => titles(s).length === 2);
same('once back in Needs attention it is listed again, at the top as in the thread list', titles(back), ['❯ Fix the updater', 'Answer the courier']);
check('and it is announced, though it is the open thread', back.includes(copy.notify.toast('proj', 'Fix the updater', 'finished')), back);
check('now only the working thread would pause', back.includes(copy.done.lidPauses(1, 'Mac')), back);

// ---- ↓ and Enter open the thread chosen -------------------------------------------------
await key('', {downArrow: true});
await screenWhen(s => titles(s)[1] === '❯ Answer the courier');
await key('', {return: true});
const opened = await screenWhen(s => s.includes('Which courier?'));
check('Enter opens the thread chosen', !onPage(opened) && opened.includes('Which courier?'), opened);

// ---- a message T3 refuses: back to the thread, text and all --------------------------
refuseNext = true;
await send('use the cheap one');
const refused = await screenWhen(s => s.includes('the server went away'));
same('it was sent to the thread on screen', sent.at(-1), ['B', 'use the cheap one']);
check('a refused message goes back to the thread, not the page', !onPage(refused) && refused.includes('Which courier?'), refused);
check('with the text back in the input', refused.includes('❯ use the cheap one'), refused);

// ---- sent again: nothing else waits, so the lid is free -------------------------------
await report({id: 'A', status: 'working', reason: null});
await key('u', {ctrl: true});
await screenWhen(s => !s.includes('❯ use the cheap one'));
await send('the cheap one');
same('the second try is sent', sent.at(-1), ['B', 'the cheap one']);
const free = await screenWhen(onPage);
same('nothing else is listed, and the new thread is chosen', titles(free), ['❯ ' + copy.done.newThread]);
check('with nothing else in Needs attention, the lid is free', free.includes(copy.done.lidFree), free);
check('B is on another machine, so it doesn’t count towards the lid', free.includes(copy.done.lidPauses(2, 'Mac')), free);

// ---- settling from the page shows its panel under the page ---------------------------
await key('s', {meta: true});
const settling = await screenWhen(s => s.includes(copy.settleCheck.checkingTitle));
check('⌘S on the page shows the settle check under it', onPage(settling) && settling.includes(copy.settleCheck.checkingTitle), settling);
await escape();
const cancelled = await screenWhen(s => !s.includes(copy.settleCheck.checkingTitle));
check('and Esc cancels it, leaving the page', onPage(cancelled) && !cancelled.includes(copy.settleCheck.checkingTitle), cancelled);

// ---- Esc goes back to watching it ------------------------------------------------------
await escape();
const watching = await screenWhen(s => !onPage(s));
check('Esc goes back to the thread you sent to', !onPage(watching) && watching.includes('Which courier?'), watching);

// ---- a thread that didn't need you opens no page ---------------------------------------
await report({id: 'B', status: 'working', reason: null});
await send('also check the label');
same('the message is sent', sent.at(-1), ['B', 'also check the label']);
const stays = await screenWhen(s => s.includes('also check the label') === false && s.includes('Which courier?'));
check('a message to a thread at work leaves you watching it', !onPage(stays) && stays.includes('Which courier?'), stays);

// ---- Start a new thread ---------------------------------------------------------------
await report({id: 'B', status: 'attention', reason: 'finished'});
await send('one more');
await screenWhen(onPage);
// A is at work and B was sent to, so the new thread is the only entry.
await key('', {return: true});
const fresh = await screenWhen(s => s.includes(copy.newThread.heading));
check('Enter on Start a new thread opens the new-thread screen', !onPage(fresh) && fresh.includes(copy.newThread.heading), fresh);

app.unmount();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
