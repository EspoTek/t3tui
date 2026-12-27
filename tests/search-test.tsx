// Search says how long ago you last wrote in each thread it lists, those found
// in their messages included, and puts the most recent first: the real search
// screen, typed into, against a fake backend.
//   npx tsx tests/search-test.tsx
import {PassThrough} from 'node:stream';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import {SearchScreen} from '../src/ui/Search.tsx';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import type {Backend, SearchHit, Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const now = Date.now();
// Every thread was changed by T3 a minute ago, so an age or an order taken
// from updatedAt shows up as wrong.
const thread = (id: string, title: string, wroteAgo: number | null, extra: Partial<Thread> = {}): Thread => ({
	id,
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title,
	provider: 'claude',
	model: 'Opus',
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'settled',
	reason: null,
	asking: 0, needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: now - 60_000,
	lastWroteAt: wroteAgo === null ? null : now - wroteAgo,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
	...extra,
});
const threads = [
	thread('never', 'Zebra never written in', null),
	thread('old', 'Kiwi first', 21 * DAY),
	thread('new', 'About the kiwi', 2 * HOUR),
	thread('loose', 'Knit it with icing', HOUR),
	thread('mid', 'Peel a kiwi', 3 * DAY, {status: 'attention', reason: 'finished'}),
	thread('m-old', 'Older chat', 14 * DAY),
	thread('m-new', 'Newer chat', 5 * HOUR),
	thread('m-never', 'Unwritten chat', null),
	thread('busy', 'Busy chat', 4 * HOUR, {status: 'working', startedAt: now - 125_000}),
];
const hit = (threadId: string): SearchHit => ({threadId, before: 'about ', match: 'kiwi', after: ' fruit'});
const hits = ['m-never', 'm-old', 'busy', 'm-new'].map(hit);
const backend = {search: async () => hits} as unknown as Backend;

const W = 110;
const H = 60;
const {bus, dispatch} = createBus();
const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
out.on('data', (d: Buffer) => term.write(d));
const picked: string[] = [];
let app!: Instance;
await acted(() => {
	app = render(
		<KeyBusContext.Provider value={bus}>
			<BackendContext.Provider value={backend}>
				<SearchScreen width={W} height={H - 1} threads={threads} currentId={null} onPick={id => picked.push(id)} onKick={() => {}} onSettle={() => {}} onClose={() => {}} onOther={() => {}} />
			</BackendContext.Provider>
		</KeyBusContext.Provider>,
		{stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false},
	);
});
const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const press = (input: string, key: Partial<Key> = {}) => acted(() => dispatch(input, {...noKey, ...key}, () => {}));
let lines: string[] = [];
const read = async () => {
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => term.write('', done));
	lines = Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true));
};
// The threads on screen, top to bottom, and the grey line under one of them.
const shown = () => lines.flatMap(l => threads.filter(t => l.includes(t.title)).map(t => t.id));
const under = (id: string) => lines[lines.findIndex(l => l.includes(threads.find(t => t.id === id)!.title)) + 1]!.trim();

await read();
same('nothing typed: the sections in order, each newest first, one never written in last', shown(), ['mid', 'busy', 'loose', 'new', 'm-new', 'm-old', 'old', 'm-never', 'never']);
same('nothing typed: the age is since you last wrote', under('old').endsWith('proj · Mac · 3w'), true);
same('nothing typed: no age where you never wrote', under('never').endsWith('proj · Mac'), true);

for (const ch of 'kiwi') await press(ch);
const found = await until(async () => {
	await read();
	return lines.some(l => l.includes('In messages'));
});
same('typed: the message matches arrive', found, true);
same('typed: newest first whatever the section or match, loose matches after, then messages newest first', shown(), ['new', 'mid', 'old', 'loose', 'busy', 'm-new', 'm-old', 'm-never']);
same('in messages: the age, then the words around the match', under('m-old'), 'proj · Mac · 2w · …about kiwi fruit');
same('in messages: how long one at work has been', /^proj · Mac · 2m \d+s · …about kiwi fruit$/.test(under('busy')), true);
same('in messages: no age where you never wrote', under('m-never'), 'proj · Mac · …about kiwi fruit');
for (let i = 0; i < 4; i++) await press('', {downArrow: true});
await press('', {return: true});
same('Enter opens the thread highlighted', picked, ['busy']);

app.unmount();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
