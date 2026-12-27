// Settling checks first whether the thread's work is finished, behind a modal
// panel, asks when it isn't, and plays a random dot-matrix celebration once it
// is settled: the end of the conversation Claude is shown, how `claude` is run
// (against a stand-in `claude` on PATH that records what it was given), every
// registered celebration's frames and timing, then the real Workspace driven by
// its keys against a fake backend that records what it is asked to do.
//   npx tsx tests/settle-guard-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {createHash} from 'node:crypto';
import {PassThrough} from 'node:stream';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {type Instance, type Key} from 'ink';
import {render} from '../src/ui/spinners.ts';
import stringWidth from 'string-width';
import xterm from '@xterm/headless';
import {UNSET} from '../src/app/settings.ts';
import {askIfFinished, conversationTail, type Said} from '../src/t3/finished.ts';
import {CELEBRATIONS, CELEBRATION_ROWS, celebrationByName, pickCelebration, settledBanner} from '../src/ui/celebrations/index.ts';
import {Workspace} from '../src/ui/Workspace.tsx';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import type {Backend, FinishedCheck, ModelOffer, Snapshot, Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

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
// What you have seen of these made-up threads isn't for your own t3tui's file.
process.env['T3TUI_DESK'] = join(bin, 'desk.json');
const haiku: ModelOffer = {provider: 'claude', providerInstanceId: 'claudeAgent', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effortOption: 'effort', aliases: ['haiku'], legacy: false};
const askClaude = (text: string) => askIfFinished(text, UNSET.settleModels, [haiku], new AbortController().signal);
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
same('claude: the verdict comes back', await withPath(`${bin}:/usr/bin:/bin`, () => askClaude('### The agent\n\nSay "deploy x".')), {finished: false, why: 'The change is not deployed. Putting it away would lose it.'});
const args = readFileSync(join(bin, 'args'), 'utf8').split('\n');
check('claude: run headless on Haiku', args.includes('-p') && args[args.indexOf('--model') + 1] === haiku.id);
check('claude: with no tools, MCP servers, settings or saved session', args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config') && args[args.indexOf('--setting-sources') + 1] === '' && args.includes('--no-session-persistence') && args.includes('--disable-slash-commands'));
check('claude: our instructions as the whole system prompt, the answer as JSON', args[args.indexOf('--system-prompt') + 1]!.startsWith('You read the end of a thread') && args.includes('--json-schema') && args[args.indexOf('--output-format') + 1] === 'json');
check('claude: the conversation goes in on stdin', readFileSync(join(bin, 'stdin'), 'utf8') === 'The end of the thread, oldest first:\n\n### The agent\n\nSay "deploy x".');
const rejection = async (path: string) => withPath(path, () => askClaude('x').then(() => 'resolved', (e: Error) => e.message));
fakeClaude(`echo 'Not logged in · Please run /login' >&2; exit 1`);
check('claude: a failed run rejects with what it said', (await rejection(`${bin}:/usr/bin:/bin`)).includes('Not logged in'));
fakeClaude(`echo '{"type":"result","is_error":true,"result":"Credit balance is too low"}'`);
check('claude: an error answer rejects with it', (await rejection(`${bin}:/usr/bin:/bin`)).includes('Credit balance is too low'));
fakeClaude(`echo '{"type":"result","is_error":false,"result":"I think it is done"}'`);
check('claude: an answer without the verdict rejects', (await rejection(`${bin}:/usr/bin:/bin`)).includes('without the verdict'));
// An empty folder as the whole PATH: on Linux /usr/bin can hold claude itself.
const nowhere = mkdtempSync(join(tmpdir(), 't3tui-no-claude-'));
check('claude: no claude on PATH rejects', (await rejection(nowhere)).includes("Couldn't run claude"));
rmSync(nowhere, {recursive: true});

// The structured replies returned by codex exec and agy stream-json on
// 17 Dec 2026 for a synthetic answered question, omitting usage and ids.
const codex: ModelOffer = {provider: 'codex', providerInstanceId: 'codex', id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effortOption: 'reasoningEffort', aliases: [], legacy: false};
const neon: ModelOffer = {provider: 'agy', providerInstanceId: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'], effortOption: 'thought_level', aliases: ['antigravity-default'], legacy: false};
const prefs = [...UNSET.settleModels, ...[codex, neon].map(m => ({kind: 'model' as const, instanceId: m.providerInstanceId, model: m.id, effort: 'low'}))];
const ask = (models: ModelOffer[]) => withPath(`${bin}:/usr/bin:/bin`, () => askIfFinished('A test conversation', prefs, models, new AbortController().signal));
const fake = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/sh
printf '%s\\n' "$@" > "${bin}/${name}-args"
cat > "${bin}/${name}-stdin"
${body}
`, {mode: 0o755});
fake('codex', `echo '{"finished":true,"why":""}'`);
fake('agy', `echo '{"event":"result","result":{"status":"SUCCESS","structured_output":{"finished":true,"why":""}}}'`);
fakeClaude(`echo '{"is_error":false,"structured_output":{"finished":false,"why":"Waiting for approval."}}'`);
same('an unfinished verdict never retries', await ask([haiku, codex]), {finished: false, why: 'Waiting for approval.'});
check('no backup was invoked', !existsSync(join(bin, 'codex-args')));
same('exhausted Haiku uses the Codex backup', await ask([{...haiku, blocked: 'quota'}, codex]), {finished: true, why: ''});
const codexArgs = readFileSync(join(bin, 'codex-args'), 'utf8');
check('Codex uses the saved model and effort with a schema and ephemeral session', codexArgs.includes(codex.id) && codexArgs.includes('model_reasoning_effort="low"') && codexArgs.includes('--ephemeral') && codexArgs.includes('--output-schema'));
fakeClaude(`echo 'Not logged in · Please run /login' >&2; exit 1`);
same('sign-in failure after selection also retries', await ask([haiku, codex]), {finished: true, why: ''});
fake('codex', `echo '{"finished":"false","why":""}'`);
// Never read real credentials in a CLI fixture, even when running under T3.
const realHome = process.env['HOME'];
const realT3Home = process.env['T3CODE_HOME'];
const realSsh = process.env['SSH_CONNECTION'];
process.env['HOME'] = bin;
delete process.env['T3CODE_HOME'];
delete process.env['SSH_CONNECTION'];
try {
	fake('agy', `if [ "$1" = "login" ]; then echo "Error: not signed in; run 'agy login' to sign in" >&2; exit 1; fi
echo "print-mode-ran" > "${bin}/agy-ran"`);
	const missingAuth = await ask([codex, neon]).then(() => 'resolved', (e: Error) => e.message);
	check('Antigravity when login --status fails never starts print mode', missingAuth.includes('Antigravity is not signed in') && !existsSync(join(bin, 'agy-ran')));
	const t3TokenDir = join(bin, '.t3', 'userdata', 'providers', 'antigravity', createHash('sha256').update('antigravity').digest('hex'), 'antigravity-acp');
	mkdirSync(t3TokenDir, {recursive: true});
	const t3Token = join(t3TokenDir, 'antigravity-oauth-token');
	writeFileSync(t3Token, '{}');
	if (process.platform === 'darwin') mkdirSync(join(bin, 'Library', 'Keychains'), {recursive: true});
	fake('agy', `if [ "$1" = "login" ]; then echo 'Signed in as test@example.com'; exit 0; fi
printf '%s\\n%s\\n%s\\n%s\\n' "\${SSH_CONNECTION:-none}" "$(readlink "$HOME/.gemini/antigravity-cli/antigravity-oauth-token")" "$(command -v open)" "$(readlink "$HOME/Library/Keychains" 2>/dev/null || echo none)" > "${bin}/agy-env"
echo '{"event":"result","result":{"status":"SUCCESS","structured_output":{"finished":true,"why":""}}}'`);
	same('missing primary and malformed verdict advance to Antigravity', await ask([codex, neon]), {finished: true, why: ''});
	check('Antigravity gets only the requested model and effort, with the conversation on stdin', readFileSync(join(bin, 'agy-args'), 'utf8').includes('--model\ngemini-4-neon\n--effort\nlow') && readFileSync(join(bin, 'agy-stdin'), 'utf8').includes('A test conversation'));
	const [agySsh, agyTokenTarget, agyOpener, agyKeychains] = readFileSync(join(bin, 'agy-env'), 'utf8').trim().split('\n');
	check('Antigravity links T3’s token, keeps keyring enabled, and shadows browser openers', agySsh === 'none' && agyTokenTarget === t3Token && agyOpener!.includes('no-open') && (process.platform !== 'darwin' || agyKeychains === join(bin, 'Library', 'Keychains')));
	// A rejected token makes agy print an OAuth prompt and wait 60s; abort it at once.
	fake('agy', `if [ "$1" = "login" ]; then echo 'Signed in as test@example.com'; exit 0; fi
echo 'Authentication required. Please visit the URL to log in:' >&2; exec sleep 30`);
	const started = Date.now();
	const rejected = await ask([codex, neon]).then(() => 'resolved', (e: Error) => e.message);
	check('Antigravity auth prompt aborts immediately instead of waiting for login', rejected.includes('Antigravity is not signed in') && Date.now() - started < 5000);
} finally {
	process.env['HOME'] = realHome;
	if (realT3Home === undefined) delete process.env['T3CODE_HOME'];
	else process.env['T3CODE_HOME'] = realT3Home;
	if (realSsh === undefined) delete process.env['SSH_CONNECTION'];
	else process.env['SSH_CONNECTION'] = realSsh;
}
const failed = await ask([haiku, codex]).then(() => 'resolved', (e: Error) => e.message);
check('all failed: rejects with the reasons for confirmation', failed.includes('Not logged in') && failed.includes('without the verdict') && failed.includes('gemini-4-neon: unavailable'));
rmSync(bin, {recursive: true});

// ---- 3. the celebrations ---------------------------------------------------------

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

// ---- 4. the workspace, driven by its keys --------------------------------------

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
	updatedAt: Date.now() - minutesAgo * 60_000,
	lastWroteAt: Date.now() - minutesAgo * 60_000,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
// A backend whose threads' checks come back with `verdicts` (an Error makes
// the check fail) when the test answers them, so what shows while one is out
// and what happens once it is back are each read at a known point. It records
// every check and every settle.
const fakeBackend = (threads: Thread[], verdicts: Record<string, FinishedCheck | Error>) => {
	const settled: string[] = [];
	const checked: string[] = [];
	const signals: AbortSignal[] = [];
	const kicks: string[] = [];
	const waiting: (() => void)[] = [];
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
		machinesListed: true,
		projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads,
		details: Object.fromEntries(threads.map(t => [t.id, {messages: [{kind: 'assistant', id: 'a', text: 'Report.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY}])),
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
		checkFinished: async (id, signal) => {
			signals.push(signal);
			checked.push(id);
			await new Promise<void>(done => waiting.push(done));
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
	// Brings back the oldest check still out.
	const answer = async () => {
		if (!(await until(() => waiting.length > 0))) throw new Error('no check came to answer');
		await acted(() => waiting.shift()!());
	};
	return {backend, settled, checked, kicks, answer, signals};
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
const CHECKING = 'Checking whether this thread is finished before settling it';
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
	screen.includes(`Settled "${title}"`) && !screen.includes('✓ Settled') && !sparked(screen) && ![CHECKING, ASKED, SETTLING].some(p => bottom(screen).includes(p));

{
	const {backend, settled, checked, kicks, answer} = fakeBackend([thread('t1', 'Queue change', 1)], {t1: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	let screen = await ws.screen();
	check('open: while it checks, a modal panel says so', screen.includes(CHECKING) && screen.includes('Reading the end of the conversation') && screen.includes('Esc to cancel'));
	check('open: and says a second opt+s settles without waiting', screen.includes('opt+s to settle it without waiting'));
	await ws.press('opt+k', 'x');
	screen = await ws.screen();
	same('open: no other shortcut starts another check', checked, ['t1']);
	check('open: nor does any other shortcut or key act', screen.includes(CHECKING) && kicks.length === 0 && settled.length === 0);
	await answer();
	screen = await ws.screen();
	check('open: it asks, with the two sentences on why', screen.includes(ASKED) && screen.includes('The change is not deployed yet.') && screen.includes('would leave it uncommitted.') && screen.includes('Queue change'));
	same('open: nothing is settled while it asks', settled, []);
	await ws.press('enter');
	screen = await ws.screen();
	same('open: Enter on the first choice leaves it as it is', settled, []);
	check('open: and the panel is gone', !bottom(screen).includes(ASKED) && !bottom(screen).includes(CHECKING));
	await ws.press('opt+s');
	await answer();
	await ws.press('esc');
	same('open: Esc leaves it as it is', settled, []);
	await ws.press('opt+s');
	await answer();
	await ws.press('down', 'enter');
	screen = await ws.screen();
	same('open: "Yes, settle it" settles it', settled, ['t1']);
	check('open: and sets off a celebration over what was settled', sparked(screen) && bottom(screen).includes('Settled "Queue change"'));
	screen = await ws.screenWhen(s => !bottom(s).includes('Settled "Queue change"'));
	check('open: which ends by itself after a couple of seconds', !bottom(screen).includes('Settled "Queue change"'));
	ws.stop();
}
{
	// ⌘S, then ⌘S again before the check is back: aborts the check and settles there and then.
	const {backend, settled, checked, signals, answer} = fakeBackend([thread('t6', 'Impatient change', 1)], {t6: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s', 'opt+s');
	let screen = await ws.screen();
	same('again: a second opt+s while it checks settles without waiting', settled, ['t6']);
	same('again: and starts no second check', checked, ['t6']);
	check('again: and aborts the in-flight check', signals[0]!.aborted);
	check('again: at once, with a note and no celebration', quietly(screen, 'Impatient change'));
	await answer();
	screen = await ws.screen();
	check('again: the check coming back afterwards asks nothing', !screen.includes(ASKED) && !screen.includes(CHECKING));
	same('again: and settles nothing more', settled, ['t6']);
	ws.stop();
}
{
	// Two ⌘S presses arriving before SettleCheckPanel mounts: still aborts the
	// in-flight check and settles once instead of starting a second check.
	const {backend, settled, checked, signals, answer} = fakeBackend([thread('t6', 'Fast double press', 1)], {t6: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.pressTogether('opt+s', 'opt+s');
	let screen = await ws.screen();
	same('fast again: settles without waiting', settled, ['t6']);
	same('fast again: starts no second check', checked, ['t6']);
	check('fast again: aborts the in-flight check', signals[0]!.aborted);
	check('fast again: at once, with a note and no celebration', quietly(screen, 'Fast double press'));
	await answer();
	screen = await ws.screen();
	check('fast again: the check coming back afterwards asks nothing', !screen.includes(ASKED) && !screen.includes(CHECKING));
	same('fast again: and settles nothing more', settled, ['t6']);
	ws.stop();
}
{
	// Holding ⌘S down is one press: its repeats neither settle the thread nor
	// end the check, and letting go does nothing. Pressing it again settles.
	const {backend, settled, checked} = fakeBackend([thread('t9', 'Held change', 1)], {t9: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s', 'held opt+s', 'held opt+s', 'held opt+s', 'let go of opt+s');
	let screen = await ws.screen();
	same('held: holding opt+s down settles nothing', settled, []);
	check('held: and the check carries on', screen.includes(CHECKING) && checked.length === 1);
	await ws.press('opt+s', 'let go of opt+s');
	screen = await ws.screen();
	same('held: letting go and pressing it again settles it', settled, ['t9']);
	check('held: at once, with a note and no celebration', quietly(screen, 'Held change'));
	ws.stop();
}
{
	// A check can come back before the second press: ⌘S on the question settles too.
	const {backend, settled, answer} = fakeBackend([thread('t7', 'Asked change', 1)], {t7: {finished: false, why: OPEN}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	await answer();
	let screen = await ws.screen();
	check('asked: the question says opt+s settles it', screen.includes(ASKED) && screen.includes('opt+s to settle it'));
	await ws.press('opt+s');
	screen = await ws.screen();
	same('asked: opt+s on the question settles it', settled, ['t7']);
	check('asked: at once, with a note and no celebration', quietly(screen, 'Asked change'));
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
	const {backend, settled, answer} = fakeBackend([thread('t2', 'Finished change', 1)], {t2: {finished: true, why: ''}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	await answer();
	const screen = await ws.screen();
	same('finished: a finished thread is settled without asking', settled, ['t2']);
	check('finished: with fireworks', !screen.includes(ASKED) && sparked(screen) && bottom(screen).includes('Settled "Finished change"'));
	await ws.press('x');
	check('finished: any key ends them sooner', !bottom(await ws.screen()).includes('Settled "Finished change"'));
	ws.stop();
}
{
	const {backend, settled, answer, signals} = fakeBackend([thread('t5', 'Slow check', 1)], {t5: {finished: true, why: ''}});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s', 'esc');
	check('cancel: aborts the classifier before it can try the next model', signals[0]!.aborted);
	await answer();
	const screen = await ws.screen();
	same('cancel: Esc while it checks leaves the thread as it is', settled, []);
	check('cancel: and nothing opens when the check comes back', !bottom(screen).includes(CHECKING) && !sparked(screen));
	ws.stop();
}
{
	const {backend, settled, answer} = fakeBackend([thread('t3', 'Offline thread', 1)], {t3: new Error('MacBook Pro is not connected')});
	const ws = await start(backend);
	await ws.press('opt+1', 'opt+s');
	await answer();
	const screen = await ws.screen();
	check('failed: a check that fails asks, saying what went wrong', screen.includes(UNKNOWN) && screen.includes('The check failed: MacBook Pro is not connected'));
	same('failed: and settles nothing by itself', settled, []);
	await ws.press('down', 'enter');
	same('failed: "Yes, settle it" still settles it', settled, ['t3']);
	ws.stop();
}
{
	const {backend, settled, answer} = fakeBackend([thread('a', 'First thread', 1), thread('b', 'Second thread', 2)], {a: {finished: false, why: 'First is open. It would be lost.'}, b: {finished: true, why: ''}});
	const ws = await start(backend);
	await ws.press('opt+f', 'opt+s');
	await answer();
	let screen = await ws.screen();
	check('search: settling from Search asks under the search screen', screen.includes(ASKED) && screen.includes('Type to search') && screen.includes('First is open.'));
	await ws.press('enter', 'down', 'opt+s');
	await answer();
	screen = await ws.screen();
	same('search: the next thread down settles on its own', settled, ['b']);
	check('search: with fireworks under the search screen', sparked(screen) && screen.includes('Settled "Second thread"') && screen.includes('Type to search'));
	await ws.press('x');
	check('search: and Search stays open afterwards', !bottom(await ws.screen()).includes('Settled "Second thread"') && (await ws.screen()).includes('Type to search'));
	ws.stop();
}
{
	const {backend, settled, checked, signals} = fakeBackend([thread('a', 'First thread', 1), thread('b', 'Second thread', 2)], {a: {finished: false, why: 'First is open. It would be lost.'}});
	const ws = await start(backend);
	await ws.press('opt+f', 'opt+s', 'opt+s');
	const screen = await ws.screen();
	same('search: a second opt+s settles the highlighted thread without waiting', settled, ['a']);
	same('search: after one check', checked, ['a']);
	check('search: and aborts the in-flight check', signals[0]!.aborted);
	// Search covers the line the note is drawn on.
	check('search: with no celebration, and Search stays open', !screen.includes('✓ Settled') && !sparked(screen) && !screen.includes(CHECKING) && !screen.includes(SETTLING) && screen.includes('Type to search'));
	ws.stop();
}
{
	// A settled thread is in Settled whatever its Kicked tag says, so kicking
	// one would change nothing on screen; it says what to do instead.
	const {backend, kicks} = fakeBackend([{...thread('t4', 'Done thread', 1), status: 'settled', reason: null}], {});
	const ws = await start(backend);
	// Search covers the line toasts are drawn on, so it is closed to read it.
	await ws.press('opt+f', 'opt+k', 'esc');
	same('kick: a settled thread is not kicked', kicks, []);
	check('kick: and it says to unsettle it first', (await ws.screen()).includes('"Done thread" is settled, so unsettle it before kicking it'));
	ws.stop();
}

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
