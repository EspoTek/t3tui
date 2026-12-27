// The all-done page in the real Workspace against a fake backend. When the
// open thread goes from Needs attention to work, however that happens (a
// message, an approval answered), the page opens in place of the thread at
// work, listing the threads that need you, closing the lid (with a warning
// while threads work on this machine) and a new thread, and Shifty's word in
// dot-matrix lights when nothing needs you. It covers picking from it, Esc
// back to the thread, the thread coming back, settling from it, and the
// cases that open no page: a thread that wasn't in Needs attention, and one
// that goes to work while the new-thread screen is open.
// Each step waits for what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/all-done-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Approval, Backend, FinishedCheck, Snapshot, Thread, ThreadDetail} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-all-done-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {DOUBLE_PRESS_MS, KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {ARM_MS} = await import('../src/ui/prompts.tsx');
const {LID_PERIOD, lidAngle, lidFrame} = await import('../src/ui/LidClosing.tsx');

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
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: 'run-1',
	status: 'attention',
	reason: 'finished',
	asking: 0, needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: Date.now() - 5 * 60_000,
	lastWroteAt: Date.now() - 5 * 60_000,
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
const said = (text: string): ThreadDetail => ({messages: [{kind: 'assistant', id: 'a', text}], requests: [], problem: null, queued: [], context: null, desk: EMPTY});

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
const change = (patch: Partial<Thread> & {id: string}) => {
	snap = {...snap, threads: snap.threads.map(t => (t.id === patch.id ? {...t, ...patch} : t))};
	listener();
};
const report = (patch: Partial<Thread> & {id: string}) => acted(() => change(patch));

// Every message sent, and every approval answered.
const sent: [string, string][] = [];
const approved: [string, string][] = [];
let verdict: FinishedCheck | null = null;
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
	// Settling's check: the verdict once one is given, and until then an
	// answer only once it is cancelled.
	checkFinished: (_threadId, signal) => (verdict ? Promise.resolve(verdict) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled'))))),
	// As T3 does: a kicked thread is tagged, and a settled one is settled. These
	// are called inside a key's act, so they change the snapshot directly.
	setShelved: async (threadId, shelved) => change({id: threadId, shelved}),
	settle: async threadId => change({id: threadId, status: 'settled', reason: null}),
	send: async (threadId, text) => {
		sent.push([threadId, text]);
	},
	// As T3 does: the request goes and the agent carries on.
	answerApproval: async (request, decision) => {
		approved.push([request.threadId, decision]);
		snap = {...snap, details: {...snap.details, [request.threadId]: {...snap.details[request.threadId]!, requests: []}}};
		change({id: request.threadId, status: 'working', reason: null});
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
// The page's list: the rows between the line under its heading and the keys, which the
// thread list and the statusline (both naming threads too) are outside of.
const listed = (s: string) => {
	const lines = s.split('\n').map(l => l.slice(l.indexOf('│') + 1).trim());
	const from = lines.findIndex(l => l.startsWith('“'));
	const to = lines.findIndex(l => l.startsWith('↑↓'));
	return from === -1 || to === -1 ? [] : lines.slice(from + 1, to).filter(Boolean);
};
// The choices listed, the chosen one marked with ❯: the label rows, which
// the detail rows are indented further than (the headings, as far as the
// labels, are left out by name).
const choices = (s: string) => {
	const lines = s.split('\n').map(l => l.slice(l.indexOf('│') + 1));
	const from = lines.findIndex(l => l.trim().startsWith('“'));
	const to = lines.findIndex(l => l.trim().startsWith('↑↓'));
	return from === -1 || to === -1 ? [] : lines.slice(from + 1, to).filter(l => /^  (❯ | {2})\S/.test(l)).map(l => l.trim()).filter(l => l !== copy.sections.attention && l !== copy.done.otherwise);
};
const titles = (s: string) => choices(s).filter(l => !l.endsWith(copy.done.lid) && !l.endsWith(copy.done.newThread));
// Whether the box saying nothing else needs you is there.
const box = (s: string) => s.includes(copy.done.lidFree);
// The box's words as one line: the page's column, less the box's sides and
// the laptop's pixels, so a line the box wrapped reads whole.
const boxText = (s: string) =>
	s
		.split('\n')
		.map(l => l.slice(l.indexOf('│') + 1).replace(/[│█▀▄]/g, ' '))
		.join(' ')
		.replace(/\s+/g, ' ');
// The laptop, shut or open: its base, the width of the lid.
const laptop = (s: string) => s.includes('│    ▀▀▀▀▀▀▀▀▀▀▀▀▀▀ ');
const lights = (s: string) => s.includes('▄▀▀▀▄ █▀▀▀▄ █▀▀▀▄ █   █ ▀▀█▀▀ █▄  █ █   █');
const send = async (text: string) => {
	await type(text);
	await key('', {return: true});
};

await screenWhen(s => s.includes('The updater is fixed.'));

// ---- a message to a thread in Needs attention: the page once it is at work ------
await send('ship it');
same('the message goes to the thread', sent, [['A', 'ship it']]);
check('no page while T3 still has it needing you', !onPage(await screen()), lastFrame);
await report({id: 'A', status: 'working', reason: null, startedAt: Date.now(), updatedAt: Date.now()});
const first = await screenWhen(onPage);
check('once it is at work, the page says so', first.includes(copy.done.now.working('Fix the updater')), first);
check('in place of the thread at work', !first.includes('The updater is fixed.'), first);
same('it lists the thread that needs you, then closing the lid and a new thread', choices(first), ['❯ Answer the courier', copy.done.lid, copy.done.newThread]);
check('saying where it is and why it waits', listed(first).includes('● shop · Box · question 5m'), first);
check('the last two under a heading of their own', listed(first).includes(copy.done.otherwise), first);
check('no box and no lights, since something still needs you', !box(first) && !lights(first), first);
check('closing the lid makes no claim about sleep or paused threads', !/sleep|pause/i.test(listed(first).join('\n')), first);
check('the mode line doesn’t offer Esc to interrupt', !first.includes(copy.interrupt), first);

// ---- the thread needs you again ----------------------------------------------------------
await report({id: 'A', status: 'attention', reason: 'finished', updatedAt: Date.now()});
const back = await screenWhen(s => titles(s).length === 2);
same('it is listed again, at the top as in the thread list', titles(back), ['❯ Fix the updater', 'Answer the courier']);
check('and it is announced, though it is the open thread', back.includes(copy.notify.toast('proj', 'Fix the updater', 'finished')), back);

// ---- choosing the lid does nothing but stay -----------------------------------------
await key('', {downArrow: true});
await key('', {downArrow: true});
await screenWhen(s => choices(s)[2] === `❯ ${copy.done.lid}`);
await key('', {return: true});
const lid = await screenWhen(s => choices(s)[2] === `❯ ${copy.done.lid}`);
check('Enter on closing the lid leaves the page as it is', onPage(lid) && choices(lid)[2] === `❯ ${copy.done.lid}`, lid);

// ---- ↑ and Enter open the thread chosen -------------------------------------------------
await key('', {upArrow: true});
await screenWhen(s => titles(s)[1] === '❯ Answer the courier');
await key('', {return: true});
const opened = await screenWhen(s => s.includes('Which courier?'));
check('Enter opens the thread chosen', !onPage(opened) && opened.includes('Which courier?'), opened);

// ---- an approval answered: the page too, now with nothing else waiting -----------------
await report({id: 'A', status: 'working', reason: null});
const approval: Approval = {kind: 'approval', threadId: 'B', from: null, requestId: 'r1', requestKind: 'command', prompt: 'sudo systemctl restart courier', reason: '', options: (['accept', 'decline'] as const).map(decision => ({decision, label: null, warning: null})), feedback: false, live: true, whyAsked: null};
await acted(() => {
	snap = {...snap, threads: snap.threads.map(t => (t.id === 'B' ? {...t, reason: 'approval'} : t)), details: {...snap.details, B: {...snap.details['B']!, requests: [approval]}}};
	listener();
});
await screenWhen(s => s.includes('sudo systemctl restart courier'));
// A prompt takes keys only once it has had the keyboard for ARM_MS.
const armed = performance.now() + ARM_MS + 50;
await until(() => performance.now() > armed);
await key('', {return: true});
same('Enter answers the approval', approved, [['B', 'accept']]);
const free = await screenWhen(onPage);
check('answering it opens the page as the thread goes to work', free.includes(copy.done.now.working('Answer the courier')), free);
same('nothing else is listed, and the new thread is chosen', choices(free), ['❯ ' + copy.done.newThread]);
check('the box says it is time to close the lid', box(free), free);
check('beside a laptop closing its lid', laptop(free), free);
check('and Shifty’s word is up in lights', lights(free), free);
check('no heading over the new thread when it is alone', !listed(free).includes(copy.done.otherwise), free);
check('the box makes no claim about sleep or paused threads', !/sleep|pause/i.test(boxText(free)), free);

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
check('Esc goes back to the thread', !onPage(watching) && watching.includes('Which courier?'), watching);

// ---- a thread that didn't need you opens no page ---------------------------------------
await send('also check the label');
same('a message to it is sent', sent.at(-1), ['B', 'also check the label']);
await report({id: 'B', updatedAt: Date.now()});
const stays = await screenWhen(s => s.includes('Which courier?'));
check('a thread already at work leaves you watching it', !onPage(stays) && stays.includes('Which courier?'), stays);

// ---- kicking a thread that needs you: the page, saying so ------------------------------
await report({id: 'B', status: 'attention', reason: 'finished'});
await screenWhen(s => !onPage(s) && s.includes('Which courier?'));
await key('k', {meta: true});
const kicked = await screenWhen(onPage);
check('kicking it opens the page, saying it is kicked', kicked.includes(copy.done.now.shelved('Answer the courier')), kicked);
await escape();
await screenWhen(s => !onPage(s));

// ---- settling one: the page once the celebration is over ---------------------------------
await report({id: 'B', shelved: false});
verdict = {finished: true, why: ''};
await key('s', {meta: true});
const celebrating = await screenWhen(s => s.includes(copy.toasts.settled('Answer the courier')));
check('settling it plays the celebration first, without the page over it', !onPage(celebrating), celebrating);
await key('x');
const settled = await screenWhen(onPage);
check('then the page, saying it is settled', settled.includes(copy.done.now.settled('Answer the courier')) && !settled.includes(copy.toasts.settled('Answer the courier')), settled);
await escape();
await screenWhen(s => !onPage(s));

// ---- Start a new thread, and no page over the new-thread screen ------------------------
await report({id: 'B', status: 'attention', reason: 'finished'});
await report({id: 'B', status: 'working', reason: null});
await screenWhen(onPage);
// A and B are at work, so the new thread is the only entry.
await key('', {return: true});
const fresh = await screenWhen(s => s.includes(copy.newThread.heading));
check('Enter on Start a new thread opens the new-thread screen', !onPage(fresh) && fresh.includes(copy.newThread.heading), fresh);
await report({id: 'B', status: 'attention', reason: 'finished'});
await report({id: 'B', status: 'working', reason: null});
const still = await screenWhen(s => s.includes(copy.newThread.heading));
check('a thread going to work doesn’t take the new-thread screen’s place', !onPage(still) && still.includes(copy.newThread.heading), still);

// ---- the laptop's loop -----------------------------------------------------------------
const text = (f: number) => lidFrame(f).map(row => row.map(cell => cell?.ch ?? ' ').join(''));
check('the lid starts open', lidAngle(0) === 100);
const closing = Array.from({length: LID_PERIOD}, (_, f) => lidAngle(f));
const shutAt = closing.indexOf(0);
check('swings down without jumping back up, until it is shut', shutAt > 0 && closing.slice(0, shutAt + 1).every((a, i, all) => i === 0 || a <= all[i - 1]!));
check('shut, it lies flat along the base, with nothing above it', text(shutAt).slice(0, 6).every(row => row.trim() === ''));
const asleep = Array.from({length: LID_PERIOD}, (_, f) => f).filter(f => lidAngle(f) === 0);
check('while it sleeps, z’s float up from it', asleep.some(f => text(f).join('').includes('Z')));
check('then it opens again', lidAngle(LID_PERIOD - 1) > 90);
check('and the loop starts over', lidAngle(LID_PERIOD) === lidAngle(0) && text(LID_PERIOD).join('') === text(0).join(''));

app.unmount();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
