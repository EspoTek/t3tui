// Settling goes by the thread's page: one that is finished is settled there and then,
// with a random dot-matrix celebration, and any other is asked about, behind a modal
// panel. Every registered celebration's frames and timing, then the real Workspace driven
// by its keys against a fake backend that records what it is asked to do.
//   npx tsx tests/settle-guard-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {type Instance, type Key} from 'ink';
import {render} from '../src/ui/spinners.ts';
import stringWidth from 'string-width';
import xterm from '@xterm/headless';
import {CELEBRATIONS, CELEBRATION_ROWS, celebrationByName, pickCelebration, settledBanner} from '../src/ui/celebrations/index.ts';
import {Workspace} from '../src/ui/Workspace.tsx';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import type {Backend, FinishedCheck, Snapshot, Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-settle-'));
// What you have seen of these made-up threads isn't for your own t3tui's file.
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
process.env['T3TUI_LOG'] = join(dir, 'log.sqlite');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ---- 1. the celebrations ---------------------------------------------------------

check('celebrations: registry holds between 30 and 48 entries', CELEBRATIONS.length >= 30 && CELEBRATIONS.length <= 48, `got ${CELEBRATIONS.length}`);
check('celebrations: every animation has a unique name', new Set(CELEBRATIONS.map(c => c.name)).size === CELEBRATIONS.length);
check('celebrations: fireworks is included in the registry', celebrationByName('fireworks').name === 'fireworks');
check('celebrations: every animation uses a frame step between 50 and 80 ms', CELEBRATIONS.every(c => c.frameMs >= 50 && c.frameMs <= 80));

{
	const testWidths = [49, 80, 140, 220];
	const h = CELEBRATION_ROWS;
	let dimOk = true;
	let width1Ok = true;
	let lengthOk = true;
	let detOk = true;
	let endBannerOk = true;
	let holdOk = true;
	let visibleStartOk = true;
	let problem = '';
	// A glyph a font may only have as an emoji (✳, ❇, ⚡...) is drawn two cells
	// wide or as a coloured picture in Terminal.app's fallback fonts.
	let pictographicProblem = '';
	// The banner may sit still for the hold and about three frames more; any
	// longer and the animation is over before it ends.
	let stillProblem = '';
	// The same few glyphs fill every frame of every animation, so each is
	// measured once, where it is first drawn. (Measuring every cell took most of
	// this file's time.)
	const measured = new Set<string>();

	for (const w of testWidths) {
		const wantBanner = JSON.stringify(settledBanner(w, h));
		for (const anim of CELEBRATIONS) {
			const len = anim.length(w, h, 'thread-x');
			const durationMs = len * anim.frameMs;
			if (durationMs < 1500 || durationMs > 3500) {
				lengthOk = false;
				problem ||= `${anim.name}@${w}: duration ${durationMs}ms out of 1500..3500`;
			}
			const holdCount = Math.ceil(400 / anim.frameMs);
			let stillRun = 0;
			for (let f = 0; f < len; f++) {
				const grid = anim.frame(f, w, h, 'thread-x');
				if (grid.length !== h || grid.some(row => row.length !== w)) {
					dimOk = false;
					problem ||= `${anim.name}@${w} f=${f}: wrong grid dimensions`;
					break;
				}
				for (let y = 0; y < h; y++) {
					const row = grid[y]!;
					for (let x = 0; x < w; x++) {
						const cell = row[x];
						if (!cell || measured.has(cell.ch)) continue;
						measured.add(cell.ch);
						if (stringWidth(cell.ch) !== 1) {
							width1Ok = false;
							problem ||= `${anim.name}@${w} f=${f} (${x},${y}): glyph "${cell.ch}" has width ${stringWidth(cell.ch)}`;
						}
						if (/\p{Extended_Pictographic}/u.test(cell.ch)) {
							pictographicProblem ||= `${anim.name}@${w} f=${f} (${x},${y}): glyph "${cell.ch}" is an emoji codepoint`;
						}
					}
				}
				if (f === 0 && !grid.flat().some(Boolean)) {
					visibleStartOk = false;
					problem ||= `${anim.name}@${w}: frame 0 is empty`;
				}
				const isBanner = JSON.stringify(grid) === wantBanner;
				if (f >= len - holdCount && !isBanner) {
					holdOk = false;
					problem ||= `${anim.name}@${w} f=${f}: hold frame does not match settledBanner`;
				}
				stillRun = isBanner ? stillRun + 1 : 0;
			}
			if (stillRun * anim.frameMs > 700) {
				stillProblem ||= `${anim.name}@${w}: the finished banner sits still for the last ${stillRun} frames (${stillRun * anim.frameMs} ms)`;
			}
			if (JSON.stringify(anim.frame(len - 1, w, h, 'thread-x')) !== wantBanner) {
				endBannerOk = false;
				problem ||= `${anim.name}@${w}: last frame does not match settledBanner`;
			}
			const sampleFrame = Math.floor(len / 3);
			if (JSON.stringify(anim.frame(sampleFrame, w, h, 'thread-x')) !== JSON.stringify(anim.frame(sampleFrame, w, h, 'thread-x'))) {
				detOk = false;
				problem ||= `${anim.name}@${w}: non-deterministic frame ${sampleFrame}`;
			}
		}
	}

	check('celebrations: every animation length is between 1.5s and 3.5s at widths 49, 80, 140 and 220', lengthOk, problem);
	check('celebrations: every frame grid is exactly height x width', dimOk, problem);
	check('celebrations: every cell glyph has terminal width 1', width1Ok, problem);
	check('celebrations: the same seed always gives the same frames', detOk, problem);
	check('celebrations: every animation shows visible art immediately on frame 0', visibleStartOk, problem);
	check('celebrations: every animation ends on the shared banner exactly', endBannerOk, problem);
	check('celebrations: no cell is drawn with an emoji codepoint', !pictographicProblem, pictographicProblem);
	check('celebrations: the finished banner sits still for no more than 700 ms at the end', !stillProblem, stillProblem);
	check('celebrations: every animation holds the shared banner still for at least 400 ms', holdOk, problem);
}

{
	const fw = celebrationByName('fireworks');
	check('fireworks: another thread gets a different show', JSON.stringify(fw.frame(10, 90, CELEBRATION_ROWS, 'thread-y')) !== JSON.stringify(fw.frame(10, 90, CELEBRATION_ROWS, 'thread-x')));
}

{
	let prev: string | null = null;
	let repeated = false;
	for (let i = 0; i < 400; i++) {
		const picked = pickCelebration(prev);
		if (picked.name === prev) repeated = true;
		prev = picked.name;
	}
	// Even with a constant RNG that always picks index 0 or the final index,
	// consecutive picks must never repeat the same celebration.
	let forcedPrev: string | null = null;
	for (const constant of [0, 0.999999]) {
		for (let i = 0; i < 10; i++) {
			const picked = pickCelebration(forcedPrev, () => constant);
			if (picked.name === forcedPrev) repeated = true;
			forcedPrev = picked.name;
		}
	}
	check('celebrations: two settles in a row never pick the same animation', !repeated);
}

// ---- 2. the workspace, driven by its keys --------------------------------------

const OPEN = 'The change is not deployed yet. Putting the thread away would leave it uncommitted.';
const open = (why: string): FinishedCheck => ({finished: false, known: true, why});
const thread = (id: string, title: string, minutesAgo: number): Thread => ({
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
	modeNext: null,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	needs: 0, stands: null,
	shelved: false,
	updatedAt: Date.now() - minutesAgo * 60_000,
	lastWroteAt: Date.now() - minutesAgo * 60_000,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
// A backend whose threads' pages say `verdicts`. It records every check and every settle.
const fakeBackend = (threads: Thread[], verdicts: Record<string, FinishedCheck>) => {
	const settled: string[] = [];
	const checked: string[] = [];
	const kicks: string[] = [];
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
		machinesListed: true,
		projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads,
		details: Object.fromEntries(threads.map(t => [t.id, {messages: [{kind: 'assistant', id: 'a', text: 'Report.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY, noPage: null}])),
		aside: null,
		usage: [],
		models: {},
		modelless: {},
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
		checkFinished: id => {
			checked.push(id);
			return verdicts[id]!;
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
// "held opt+s" is the terminal repeating a held key and "let go of opt+s" it
// coming up, as the kitty keyboard protocol reports them in the t3tui app.
const keyOf: Record<string, [string, Key]> = {
	enter: ['', K({return: true})],
	esc: ['', K({escape: true})],
	down: ['', K({downArrow: true})],
	x: ['x', noKey],
	'opt+s': ['s', K({meta: true})],
	'held opt+s': ['s', K({meta: true, eventType: 'repeat'})],
	'let go of opt+s': ['s', K({meta: true, eventType: 'release'})],
	'opt+k': ['k', K({meta: true})],
	'opt+f': ['f', K({meta: true})],
	'opt+1': ['1', K({meta: true})],
};
const W = 110;
const H = 40;
// Renders the workspace and returns a way to press keys and read the screen.
// Each step waits for what it changed to be drawn (acted.mts).
const start = async (backend: Backend) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	// Ink redraws only what changed, so the screen is read from a terminal
	// given everything it writes.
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
	await app.waitUntilRenderFlush();
	const screen = async () => {
		await app.waitUntilRenderFlush();
		await new Promise<void>(done => term.write('', done));
		const lines: string[] = [];
		for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
		lastFrame = lines.slice(-H).join('\n');
		return lastFrame;
	};
	return {
		press: async (...keys: string[]) => {
			for (const k of keys) {
				const [input, key] = keyOf[k]!;
				await acted(() => dispatch(input, key, () => {}));
				await app.waitUntilRenderFlush();
			}
		},
		// Dispatches keys back-to-back before React commits between them.
		pressTogether: async (...keys: string[]) => {
			await acted(() => {
				for (const k of keys) {
					const [input, key] = keyOf[k]!;
					dispatch(input, key, () => {});
				}
			});
			await app.waitUntilRenderFlush();
		},
		// Text typed into the input, a character at a time.
		type: async (text: string) => {
			for (const ch of text) await acted(() => dispatch(ch, noKey, () => {}));
			await app.waitUntilRenderFlush();
		},
		screen,
		// The screen once `shows` holds of it, for what the app does in its own
		// time (a celebration ending), or as it is when the wait runs out; the
		// checks after it judge it.
		screenWhen: async (shows: (screen: string) => boolean) => {
			let last = '';
			await until(async () => shows((last = await screen())));
			return last;
		},
		stop: () => app.unmount(),
	};
};
const ASKED = "This thread isn't finished. Are you sure you want to settle it?";
const UNKNOWN = "t3tui couldn't tell whether this thread is finished. Are you sure you want to settle it?";
const bottom = (screen: string) => screen.split('\n').slice(-18).join('\n');
// Whether the celebration rows above the "✓ Settled" line hold anything.
const sparked = (screen: string) => {
	const lines = screen.split('\n');
	const at = lines.findIndex(l => l.includes('✓ Settled'));
	return at >= CELEBRATION_ROWS && lines.slice(at - CELEBRATION_ROWS, at).some(l => l.trim() !== '');
};
// Settled without the check: the panel is gone at once and the note says so,
// with no celebration.
const SETTLING = 'Settling this thread';
const quietly = (screen: string, title: string) =>
	screen.includes(`Settled "${title}"`) && !screen.includes('✓ Settled') && !sparked(screen) && ![ASKED, SETTLING].some(p => bottom(screen).includes(p));

{
	const {backend, settled, checked, kicks} = fakeBackend([thread('t1', 'Queue change', 1)], {t1: open(OPEN)});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	let screen = await ws.screen();
	check('open: it asks, with what is still open', screen.includes(ASKED) && screen.includes('The change is not deployed yet.') && screen.includes('would leave it uncommitted.') && screen.includes('Queue change'));
	await ws.press('opt+k', 'x');
	screen = await ws.screen();
	same('open: no other shortcut or key acts meanwhile', [checked, kicks, settled], [['t1'], [], []]);
	check('open: and it goes on asking', screen.includes(ASKED));
	await ws.press('enter');
	screen = await ws.screen();
	same('open: Enter on the first choice leaves it as it is', settled, []);
	check('open: and the panel is gone', !bottom(screen).includes(ASKED));
	await ws.press('opt+s', 'esc');
	same('open: Esc leaves it as it is', settled, []);
	await ws.press('opt+s', 'down', 'enter');
	screen = await ws.screen();
	same('open: "Yes, settle it" settles it', settled, ['t1']);
	check('open: and sets off a celebration over what was settled', sparked(screen) && bottom(screen).includes('Settled "Queue change"'));
	screen = await ws.screenWhen(s => !bottom(s).includes('Settled "Queue change"'));
	check('open: which ends by itself after a couple of seconds', !bottom(screen).includes('Settled "Queue change"'));
	ws.stop();
}
{
	// ⌘S, then ⌘S again on the question: settled there and then.
	const {backend, settled, checked} = fakeBackend([thread('t6', 'Impatient change', 1)], {t6: open(OPEN)});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	check('again: the question says opt+s settles it', (await ws.screen()).includes('opt+s to settle it'));
	await ws.press('opt+s');
	same('again: a second opt+s settles it', [settled, checked], [['t6'], ['t6']]);
	check('again: at once, with a note and no celebration', quietly(await ws.screen(), 'Impatient change'));
	ws.stop();
}
{
	// The second ⌘S can come before the question is on screen to take it.
	const {backend, settled, checked} = fakeBackend([thread('t6', 'Fast double press', 1)], {t6: open(OPEN)});
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.pressTogether('opt+s', 'opt+s');
	same('fast again: settles it once', [settled, checked], [['t6'], ['t6']]);
	check('fast again: at once, with a note and no celebration', quietly(await ws.screen(), 'Fast double press'));
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('t2', 'Fast and finished', 1)], {t2: {finished: true}});
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.pressTogether('opt+s', 'opt+s');
	same('fast again: one that is finished is settled once too', settled, ['t2']);
	ws.stop();
}
{
	// Holding ⌘S down is one press: its repeats don't settle the thread, and letting go
	// does nothing. Pressing it again settles.
	const {backend, settled, checked} = fakeBackend([thread('t9', 'Held change', 1)], {t9: open(OPEN)});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s', 'held opt+s', 'held opt+s', 'held opt+s', 'let go of opt+s');
	let screen = await ws.screen();
	same('held: holding opt+s down settles nothing', settled, []);
	check('held: and the question stays', screen.includes(ASKED) && checked.length === 1);
	await ws.press('opt+s', 'let go of opt+s');
	screen = await ws.screen();
	same('held: letting go and pressing it again settles it', settled, ['t9']);
	check('held: at once, with a note and no celebration', quietly(screen, 'Held change'));
	ws.stop();
}
{
	const {backend, settled, checked} = fakeBackend([thread('t8', 'Forced change', 1)], {});
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.type('/force-settle');
	await ws.press('enter');
	const screen = await ws.screen();
	same('force: /force-settle settles without a check', settled, ['t8']);
	same('force: and checks nothing', checked, []);
	check('force: at once, with a note and no celebration', quietly(screen, 'Forced change'));
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('t2', 'Finished change', 1)], {t2: {finished: true}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	const screen = await ws.screen();
	same('finished: a finished thread is settled without asking', settled, ['t2']);
	check('finished: with fireworks', !screen.includes(ASKED) && sparked(screen) && bottom(screen).includes('Settled "Finished change"'));
	await ws.press('x');
	check('finished: any key ends them sooner', !bottom(await ws.screen()).includes('Settled "Finished change"'));
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('t3', 'No page yet', 1)], {t3: {finished: false, known: false, why: 'The page for its last turn is still being written.'}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	const screen = await ws.screen();
	check('no page: it says that it can’t tell, and why', screen.includes(UNKNOWN) && screen.includes('The page for its last turn is still being written.'));
	same('no page: and settles nothing by itself', settled, []);
	await ws.press('down', 'enter');
	same('no page: "Yes, settle it" still settles it', settled, ['t3']);
	ws.stop();
}
{
	const {backend, settled} = fakeBackend([thread('a', 'First thread', 1), thread('b', 'Second thread', 2)], {a: open('First is open. It would be lost.'), b: {finished: true}});
	const ws = await start(backend);
	await ws.press('opt+f', 'opt+s');
	let screen = await ws.screen();
	check('search: settling from Search asks under the search screen', screen.includes(ASKED) && screen.includes('Type to search') && screen.includes('First is open.'));
	await ws.press('enter', 'down', 'opt+s');
	screen = await ws.screen();
	same('search: the next thread down settles on its own', settled, ['b']);
	check('search: with fireworks under the search screen', sparked(screen) && screen.includes('Settled "Second thread"') && screen.includes('Type to search'));
	await ws.press('x');
	check('search: and Search stays open afterwards', !bottom(await ws.screen()).includes('Settled "Second thread"') && (await ws.screen()).includes('Type to search'));
	ws.stop();
}
{
	const {backend, settled, checked} = fakeBackend([thread('a', 'First thread', 1), thread('b', 'Second thread', 2)], {a: open('First is open. It would be lost.')});
	const ws = await start(backend);
	await ws.press('opt+f', 'opt+s', 'opt+s');
	const screen = await ws.screen();
	same('search: a second opt+s settles the highlighted thread', [settled, checked], [['a'], ['a']]);
	// Search covers the line the note is drawn on.
	check('search: with no celebration, and Search stays open', !screen.includes('✓ Settled') && !sparked(screen) && !screen.includes(ASKED) && !screen.includes(SETTLING) && screen.includes('Type to search'));
	ws.stop();
}
rmSync(dir, {recursive: true});
if (failures) console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
