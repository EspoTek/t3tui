// Finding text in the thread (⌥⇧F here, ⌘⇧F in the app) in the real Workspace
// against a fake backend: the bar takes the input's place, counts the matches,
// starts on the one nearest the view, steps round them scrolling each into
// view and marking it, and Esc gives the input back as it was. Each step waits
// for what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/find-bar-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Msg, Snapshot, Thread} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {c} from '../src/ui/theme.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-find-');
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

// Sixty replies, far more than the view holds, with "tapir" in three of them.
const TAPIRS = [5, 30, 55];
const messages: Msg[] = Array.from({length: 60}, (_, i) => ({kind: 'assistant', id: `a${i}`, text: TAPIRS.includes(i) ? `Reply ${i} mentions the Tapir by name.` : `Reply ${i} is about something else.`}));
const snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
	machinesListed: true,
	projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 1, scratch: false}],
	threads: [THREAD],
	details: {T: {messages, requests: [], problem: null, queued: [], context: null, desk: EMPTY}},
	aside: null,
	usage: [],
	models: {m: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
	modelless: {m: []},
	logins: {},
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
	refreshModelCatalog: async () => {},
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
// The background colour drawn behind the first cell of `text` on screen, as #rrggbb.
const bgOf = (text: string) => {
	const buf = term.buffer.active;
	for (let y = 0; y < H; y++) {
		const line = buf.getLine(buf.baseY + y)!;
		const x = line.translateToString(true).indexOf(text);
		if (x === -1) continue;
		const cell = line.getCell(x)!;
		return cell.isBgRGB() ? '#' + cell.getBgColor().toString(16).padStart(6, '0') : `palette ${cell.getBgColor()}`;
	}
	return null;
};
const counted = (s: string, at: number) => s.includes(copy.find.count(at, TAPIRS.length));

const first = await screenWhen(s => s.includes('Reply 59 is about something else.'));
check('the thread opens at its newest replies', !first.includes('Reply 5 mentions'), first);

// ---- opening it with text in the input ------------------------------------------
await type('half a message');
await key('f', {meta: true});
const stillEditing = await screen();
check('⌥F with text in the input is still a word move, not Search', !stillEditing.includes(copy.search.placeholder) && !stillEditing.includes(copy.find.title), stillEditing);
await key('F', {meta: true, shift: true});
const open = await screenWhen(s => s.includes(copy.find.title));
check('⌥⇧F opens the find bar in place of the input, even with text in it', open.includes(copy.find.placeholder) && !open.includes('half a message'), open);

// ---- typing: every match counted, the nearest one shown -------------------------
await type('tapir');
const typed = await screenWhen(s => counted(s, 3));
check('case is ignored, and it starts on the match nearest the view (the newest here)', typed.includes('Reply 55 mentions the Tapir by name.'), typed);
check('the match you are on is in the full amber', bgOf('Tapir by name') === c.foundHere, String(bgOf('Tapir by name')));

// ---- stepping round them --------------------------------------------------------
await key('', {upArrow: true});
const up = await screenWhen(s => counted(s, 2));
check('↑ goes to the match above and scrolls it into view', up.includes('Reply 30 mentions the Tapir by name.') && !up.includes('Reply 59'), up);
await key('', {return: true});
const enter = await screenWhen(s => counted(s, 1));
check('Enter goes up too', enter.includes('Reply 5 mentions the Tapir by name.'), enter);
await key('', {upArrow: true});
const round = await screenWhen(s => counted(s, 3));
check('up from the first goes round to the last', round.includes('Reply 55 mentions the Tapir by name.'), round);
await key('', {downArrow: true});
const down = await screenWhen(s => counted(s, 1));
check('down from the last goes round to the first', down.includes('Reply 5 mentions the Tapir by name.'), down);

// ---- no match -----------------------------------------------------------------
await type('zzz');
const none = await screenWhen(s => s.includes(copy.find.noneFolded));
check('no match says so, and that folded tool output isn’t searched', none.includes(copy.find.noneFolded), none);

// ---- Esc gives the input back ---------------------------------------------------
await key('', {escape: true});
const closed = await screenWhen(s => !s.includes(copy.find.title));
check('Esc closes the bar and the input comes back as it was', closed.includes('half a message'), closed);
check('and the marks go', bgOf('Tapir by name') !== c.foundHere && bgOf('Tapir by name') !== c.found, String(bgOf('Tapir by name')));

// ---- it opens empty again ---------------------------------------------------------
await key('F', {meta: true, shift: true});
const again = await screenWhen(s => s.includes(copy.find.title));
check('opened again, it starts empty', again.includes(copy.find.placeholder), again);
await key('F', {meta: true, shift: true});
const shut = await screenWhen(s => !s.includes(copy.find.title));
check('⌥⇧F again closes it', !shut.includes(copy.find.title) && shut.includes('half a message'), shut);

await acted(() => app.unmount());
if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
console.log('all passed');
process.exit(0);
