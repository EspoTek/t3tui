// `/model <name>` and `/effort <level>`: which model a name picks from the
// models T3 offers, and the real Workspace switching a thread (or a draft)
// when one is typed, against a fake backend that records what it is asked.
// The models are the ones T3 offered on 2026-12-09, in its order, with their
// effort levels as effortsOf reads them, and some of the older Claude models
// T3 0.1.16's manifest marks legacy, with its aliases for them, after the
// current ones as modelsOf puts them.
//   npx tsx tests/model-args-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import {findEffort, findModel, findModelAndEffort} from '../src/ui/modelArgs.ts';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import type {Backend, ModelOffer, Provider, Snapshot, Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-model-args-'));
const settings = join(dir, 'settings.json');
process.env['T3TUI_SETTINGS'] = settings;
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (fn: () => unknown) => {
	try {
		fn();
		return null;
	} catch (e) {
		return (e as Error).message;
	}
};

const CODEX = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
const m = (provider: Provider, providerInstanceId: string, id: string, name: string, efforts: string[], effortOption: string | null, aliases: string[], legacy = false): ModelOffer => ({provider, providerInstanceId, id, name, efforts, effortOption, aliases, legacy});
// Codex sends no aliases; T3 gives Claude's models theirs from its manifest.
const codex = (id: string, name: string, efforts = CODEX) => m('codex', 'codex', id, name, efforts, 'reasoningEffort', []);
const claude = (id: string, name: string, aliases: string[]) => m('claude', 'claudeAgent', id, name, CLAUDE, 'effort', aliases);
const claudeLegacy = (id: string, name: string, aliases: string[]) => m('claude', 'claudeAgent', id, name, CLAUDE, 'effort', aliases, true);
const agy = (id: string, name: string, efforts: string[] = [], aliases: string[] = []) => m('agy', 'antigravity', id, name, efforts, efforts.length ? 'thought_level' : null, aliases);
const MODELS: ModelOffer[] = [
	codex('gpt-6.2-sol', 'GPT-6.2-Sol'),
	codex('gpt-6.2-astra', 'GPT-6.2-Astra'),
	codex('gpt-6.1-terra', 'GPT-6.1 Terra'),
	codex('gpt-6.1-sol', 'GPT-6.1-Sol'),
	codex('gpt-6-astra', 'GPT-6-Astra'),
	codex('gpt-6-luna', 'GPT-6-Luna', CLAUDE),
	claude('claude-opus-5-5', 'Claude Opus 5.5', ['opus', 'opus-5.5', 'claude-opus-5.5']),
	claude('claude-sonnet-5-5', 'Claude Sonnet 5.5', ['sonnet', 'sonnet-5.5', 'claude-sonnet-5.5']),
	claude('claude-fable-5-2', 'Claude Fable 5.2', ['fable', 'fable-5.2', 'claude-fable-5.2']),
	claude('claude-haiku-5-5', 'Claude Haiku 5.5', ['haiku', 'haiku-5.5', 'claude-haiku-5.5']),
	claudeLegacy('claude-fable-5-1', 'Claude Fable 5.1', ['fable-5.1', 'claude-fable-5.1']),
	claudeLegacy('claude-opus-5', 'Claude Opus 5', ['opus-5', 'claude-opus-5.0', 'claude-opus-5-0']),
	claudeLegacy('claude-opus-4-8', 'Claude Opus 4.8', ['opus-4.8', 'claude-opus-4.8']),
	claudeLegacy('claude-opus-4-7', 'Claude Opus 4.7', ['opus-4.7', 'claude-opus-4.7']),
	agy('gemini-4-neon', 'Gemini 4 Neon', ['low', 'medium', 'high', 'xhigh'], ['antigravity-default']),
	agy('gemini-4-carbon', 'Gemini 4 Carbon'),
	agy('gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
	agy('gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'),
	agy('gemini-pro-orchestrator', 'Orchestrator (Carbon)'),
	agy('claude-opus-5-5', 'Claude Opus 5.5'),
	agy('claude-sonnet-5-5', 'Claude Sonnet 5.5'),
];
const pick = (q: string) => {
	const x = findModel(MODELS, q);
	return `${x.providerInstanceId}/${x.id}`;
};

// ---- 1. which model a name picks ------------------------------------------------

same('opus is Claude Code’s Opus, not Antigravity’s copy', pick('opus'), 'claudeAgent/claude-opus-5-5');
same('sonnet, haiku and fable are Claude’s too', [pick('sonnet'), pick('haiku'), pick('fable')], ['claudeAgent/claude-sonnet-5-5', 'claudeAgent/claude-haiku-5-5', 'claudeAgent/claude-fable-5-2']);
same('sol is the newest Sol Codex offers', pick('sol'), 'codex/gpt-6.2-sol');
same('astra, terra and luna are Codex’s', [pick('astra'), pick('terra'), pick('luna')], ['codex/gpt-6.2-astra', 'codex/gpt-6.1-terra', 'codex/gpt-6-luna']);
same('neon is Gemini 4 Neon on Antigravity, not the orchestrator', pick('neon'), 'antigravity/gemini-4-neon');
same('carbon and hydrogen are Antigravity’s', [pick('carbon'), pick('hydrogen')], ['antigravity/gemini-4-carbon', 'antigravity/gemini-4-hydrogen']);
same('a version narrows it down', [pick('sol 6.1'), pick('6.1-sol'), pick('fable 5.2')], ['codex/gpt-6.1-sol', 'codex/gpt-6.1-sol', 'claudeAgent/claude-fable-5-2']);
same('a full slug or name names one model', [pick('gpt-6-astra'), pick('Claude Opus 5.5'), pick('gemini-pro-orchestrator-neon')], ['codex/gpt-6-astra', 'claudeAgent/claude-opus-5-5', 'antigravity/gemini-pro-orchestrator-neon']);
same('in any case', pick('OPUS'), 'claudeAgent/claude-opus-5-5');
same('orchestrator neon is the Neon orchestrator', pick('orchestrator neon'), 'antigravity/gemini-pro-orchestrator-neon');
check('a word in no model is an error that says so', throws(() => findModel(MODELS, 'gpt-7'))?.includes('No model T3 offers matches “gpt-7”') ?? false);
check('a version T3 no longer lists is one too', throws(() => findModel(MODELS, 'opus 4.6')) !== null);
same('an older model T3 marks legacy is reached by its version or its alias', [pick('opus 4.8'), pick('opus-4.8'), pick('Claude Opus 4.8'), pick('fable 5.1')], ['claudeAgent/claude-opus-4-8', 'claudeAgent/claude-opus-4-8', 'claudeAgent/claude-opus-4-8', 'claudeAgent/claude-fable-5-1']);
same('but a current model fitting as well wins over it', [pick('opus'), pick('opus 5'), pick('fable'), pick('claude')], ['claudeAgent/claude-opus-5-5', 'claudeAgent/claude-opus-5-5', 'claudeAgent/claude-fable-5-2', 'claudeAgent/claude-opus-5-5']);
same('and its own alias still reaches it', pick('opus-5'), 'claudeAgent/claude-opus-5');
check('so is a word that is only part of a name', throws(() => findModel(MODELS, 'op')) !== null);

same('T3’s own alias names a model too', [pick('antigravity-default'), pick('opus-5.5')], ['antigravity/gemini-4-neon', 'claudeAgent/claude-opus-5-5']);
// A newer Opus T3 lists first but hasn't made `opus` yet: T3's alias decides.
same('opus is the Opus T3 calls opus, wherever it is in the list', findModel([claude('claude-opus-6', 'Claude Opus 6', ['opus-6']), ...MODELS], 'opus').id, 'claude-opus-5-5');
same('and moves when T3 moves it', findModel([claude('claude-opus-6', 'Claude Opus 6', ['opus', 'opus-6']), ...MODELS.map(x => ({...x, aliases: x.aliases.filter(a => a !== 'opus')}))], 'opus').id, 'claude-opus-6');

const both = (q: string) => {
	const r = findModelAndEffort(MODELS, q);
	return `${r.model.providerInstanceId}/${r.model.id} ${r.effort}`;
};
same('sol high: Sol at high effort', both('sol high'), 'codex/gpt-6.2-sol high');
same('a version and an effort', [both('sol 6.1 max'), both('fable xhigh'), both('neon low')], ['codex/gpt-6.1-sol max', 'claudeAgent/claude-fable-5-2 xhigh', 'antigravity/gemini-4-neon low']);
same('with no effort named, none is set', both('sol'), 'codex/gpt-6.2-sol null');
same('nor when the only word is a level, which is then a model name', throws(() => findModelAndEffort(MODELS, 'high'))?.startsWith('No model T3 offers matches “high”'), true);
same('a level the model hasn’t got is an error', throws(() => findModelAndEffort(MODELS, 'neon ultra')), 'Gemini 4 Neon has no “ultra” effort; its levels are low, medium, high, xhigh');
same('so is a level for a model with none', throws(() => findModelAndEffort(MODELS, 'carbon high')), 'T3 offers no effort levels for Gemini 4 Carbon');

same('an effort level by name', findEffort(MODELS[0]!, 'Ultra'), 'ultra');
check('a level the model hasn’t got is an error naming its levels', throws(() => findEffort(MODELS[6]!, 'ultra')) === 'Claude Opus 5.5 has no “ultra” effort; its levels are low, medium, high, xhigh, max');

// ---- 2. the workspace, typed into ---------------------------------------------

const thread: Thread = {
	id: 't1',
	machineId: 'm',
	machineName: 'Mac',
	projectId: 'p',
	projectName: 'proj',
	title: 'Queue change',
	provider: 'claude',
	model: 'Claude Opus 5.5',
	modelId: 'claude-opus-5-5',
	effort: 'max',
	mode: 'full-access',
	modeWaits: false,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	asking: 0, needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: Date.now() - 60_000,
	lastWroteAt: Date.now() - 60_000,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
};
const fakeBackend = (threads: Thread[], more: Partial<Snapshot> = {}) => {
	const switched: string[] = [];
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
		machinesListed: true,
		projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads,
		details: Object.fromEntries(threads.map(t => [t.id, {messages: [{kind: 'assistant', id: 'a', text: 'Report.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY}])),
		aside: null,
		usage: [],
		models: {m: MODELS},
		modelless: {m: []},
		logins: {},
		outputs: new Map(),
		repos: {m: {state: 'done', repos: []}},
		...more,
	};
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: () => () => {},
		openThread: () => {},
		readOutputs: () => {},
		findRepos: () => {},
		agentCommands: () => [],
		refreshModelCatalog: async () => {},
		setModel: async (id, model, effort) => {
			switched.push(`${id} ${model.providerInstanceId}/${model.id} ${effort}`);
		},
	};
	const backend = new Proxy(known, {
		get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
	}) as Backend;
	return {backend, switched};
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const keyOf: Record<string, [string, Key]> = {
	enter: ['', {...noKey, return: true}],
	esc: ['', {...noKey, escape: true}],
	down: ['', {...noKey, downArrow: true}],
	'opt+1': ['1', {...noKey, meta: true}],
	'opt+e': ['e', {...noKey, meta: true}],
	'opt+m': ['m', {...noKey, meta: true}],
};
const W = 110;
const H = 40;
const start = async (backend: Backend) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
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
	return {
		press: async (...keys: string[]) => {
			for (const k of keys) {
				const [input, key] = keyOf[k]!;
				await acted(() => dispatch(input, key, () => {}));
				await app.waitUntilRenderFlush();
			}
		},
		// Typed a character at a time, then sent with Enter.
		enter: async (text: string) => {
			for (const ch of text) await acted(() => dispatch(ch, noKey, () => {}));
			await acted(() => dispatch('', keyOf['enter']![1], () => {}));
			await app.waitUntilRenderFlush();
		},
		screen: async () => {
			await app.waitUntilRenderFlush();
			await new Promise<void>(done => term.write('', done));
			const lines: string[] = [];
			for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
			lastFrame = lines.slice(-H).join('\n');
			return lastFrame;
		},
		stop: () => app.unmount(),
	};
};

{
	const {backend, switched} = fakeBackend([thread]);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.enter('/model sol');
	same('thread: /model sol switches it to Codex’s Sol, keeping max effort', switched, ['t1 codex/gpt-6.2-sol max']);
	check('thread: and says so', (await ws.screen()).includes('This thread now uses GPT-6.2-Sol'));
	await ws.enter('/model neon');
	same('thread: /model neon takes Neon’s top level, which is below max', switched.at(-1), 't1 antigravity/gemini-4-neon xhigh');
	await ws.enter('/model carbon');
	same('thread: a model with no levels gets no effort', switched.at(-1), 't1 antigravity/gemini-4-carbon null');
	await ws.enter('/model sol high');
	same('thread: /model sol high sets both', switched.at(-1), 't1 codex/gpt-6.2-sol high');
	await ws.enter('/effort high');
	same('thread: /effort high sets the effort on its model', switched.at(-1), 't1 claudeAgent/claude-opus-5-5 high');
	const before = switched.length;
	await ws.enter('/model gpt-7');
	const screen = await ws.screen();
	same('thread: a name no model has switches nothing', switched.length, before);
	check('thread: says so', screen.includes('No model T3 offers matches “gpt-7”'));
	check('thread: and leaves what you typed to fix', screen.includes('> /model gpt-7') || screen.includes('/model gpt-7'));
	ws.stop();
}
{
	// Dropping to an older model: by name, and from the dialog, where Claude
	// Code's older models wait behind one row until Enter shows them.
	const {backend, switched} = fakeBackend([thread]);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.enter('/model opus 4.8');
	same('older: /model opus 4.8 switches it to Opus 4.8, keeping max effort', switched, ['t1 claudeAgent/claude-opus-4-8 max']);
	await ws.press('opt+m');
	let screen = await ws.screen();
	check('older: the dialog folds them behind one row under Claude', screen.includes('4 older models, press Enter to show them') && !screen.includes('Claude Opus 4.7'));
	// Opus 5.5 is chosen; Sonnet, Fable and Haiku, then the folded row.
	await ws.press('down', 'down', 'down', 'down', 'enter');
	screen = await ws.screen();
	check('older: Enter on that row shows them', screen.includes('Claude Fable 5.1') && screen.includes('Claude Opus 4.7') && !screen.includes('older models'));
	same('older: and showing them switches nothing', switched.length, 1);
	// Fable 5.1 takes the folded row's place, then Opus 5 and Opus 4.7.
	await ws.press('down', 'down', 'down', 'enter');
	same('older: Enter on one of them switches to it', switched.at(-1), 't1 claudeAgent/claude-opus-4-7 max');
	ws.stop();
}
{
	// A thread already on an older model: the dialog opens with them shown and
	// the thread's model ticked, and /effort works on it.
	const {backend, switched} = fakeBackend([{...thread, model: 'Claude Opus 4.8'}]);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.press('opt+m');
	const screen = await ws.screen();
	check('on older: the dialog shows the older models', screen.includes('Claude Opus 4.8 ✔') || screen.includes('Claude Opus 4.8 ✓'), screen.split('\n').find(l => l.includes('Opus 4.8')) ?? '');
	await ws.press('esc');
	await ws.enter('/effort high');
	same('on older: /effort high sets the effort on Opus 4.8', switched, ['t1 claudeAgent/claude-opus-4-8 high']);
	ws.stop();
}
{
	const {backend, switched} = fakeBackend([thread]);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.enter('/effort ultra');
	const screen = await ws.screen();
	same('thread: a level its model hasn’t got sets nothing', switched, []);
	check('thread: and the message names the levels it has', screen.includes('has no “ultra” effort; its levels are low, medium, high, xhigh, max'));
	ws.stop();
}
{
	// No threads: the new-thread screen opens with a draft.
	const {backend, switched} = fakeBackend([]);
	const ws = await start(backend);
	// The line under the new-thread heading that names where, which model and
	// what effort. (The statusline under the input runs a script of its own and
	// catches up in its own time.)
	const target = async () => (await ws.screen()).split('\n').find(l => l.includes('proj on Mac')) ?? '';
	check('draft: starts on the first model T3 lists', (await target()).includes('GPT-6.2-Sol'));
	await ws.enter('/model fable');
	same('draft: /model fable changes the draft, with nothing sent to T3', switched, []);
	check('draft: which now shows Fable', (await target()).includes('Claude Fable 5.2 · low effort'));
	await ws.enter('/effort xhigh');
	check('draft: and /effort xhigh sets its effort', (await target()).includes('Claude Fable 5.2 · xhigh effort'));
	ws.stop();
}

// ---- 3. a thread on another machine: the models T3 offers there -------------------

// The Studio has Codex and Claude Code but no Antigravity, which this machine
// has; the Air is connected but hasn't sent its config yet.
const STUDIO_MODELS = MODELS.filter(x => x.provider !== 'agy');
const elsewhere: Partial<Snapshot> = {
	machines: [
		{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true},
		{id: 's', environmentId: 'env-s', name: 'Studio', local: false, online: true, connecting: false, listed: true},
		{id: 'a', environmentId: 'env-a', name: 'Air', local: false, online: true, connecting: false, listed: false},
	],
	projects: [
		{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false},
		{id: 'ps', machineId: 's', machineName: 'Studio', name: 'studio-proj', path: '~/s', root: '/s', repo: null, lastUsedAt: Date.now() - 1000, scratch: false},
		{id: 'pa', machineId: 'a', machineName: 'Air', name: 'air-proj', path: '~/a', root: '/a', repo: null, lastUsedAt: Date.now() - 2000, scratch: false},
	],
	models: {m: MODELS, s: STUDIO_MODELS},
	modelless: {m: [], s: []},
	repos: {m: {state: 'done', repos: []}, s: {state: 'done', repos: []}, a: {state: 'done', repos: []}},
};
const onStudio: Thread = {...thread, id: 't2', machineId: 's', machineName: 'Studio', projectId: 'ps', projectName: 'studio-proj'};
const onAir: Thread = {...thread, id: 't3', machineId: 'a', machineName: 'Air', projectId: 'pa', projectName: 'air-proj'};
{
	const {backend, switched} = fakeBackend([onStudio], elsewhere);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.press('opt+m');
	let screen = await ws.screen();
	check('studio: the model dialog lists the Studio’s models', screen.includes('GPT-6.2-Sol') && screen.includes('Claude Fable 5.2'));
	check('studio: and not this machine’s Antigravity ones', !screen.includes('Gemini 4 Neon') && !screen.includes('Gemini 4 Carbon'));
	await ws.press('esc');
	await ws.enter('/model sol');
	same('studio: /model sol switches it to the Studio’s Sol', switched, ['t2 codex/gpt-6.2-sol max']);
	await ws.enter('/model neon');
	screen = await ws.screen();
	same('studio: /model neon, which only this machine has, switches nothing', switched.length, 1);
	check('studio: and says no model matches', screen.includes('No model T3 offers matches “neon”'));
	ws.stop();
}
{
	const {backend, switched} = fakeBackend([onAir], elsewhere);
	const ws = await start(backend);
	await ws.press('opt+1');
	await ws.press('opt+m');
	let screen = await ws.screen();
	check('air: with no models from the Air yet, the dialog doesn’t open and says why', !screen.includes('GPT-6.2-Sol') && screen.includes('Air hasn’t said which models it offers yet'));
	await ws.enter('/model sol');
	screen = await ws.screen();
	same('air: /model sol switches nothing', switched, []);
	check('air: and says why', screen.includes('Air hasn’t said which models it offers yet'));
	ws.stop();
}
{
	// A draft on this machine with Gemini 4 Neon, moved to the Studio.
	const {backend} = fakeBackend([], elsewhere);
	const ws = await start(backend);
	await ws.enter('/model neon');
	const line = async (where: string) => (await ws.screen()).split('\n').find(l => l.includes(where)) ?? '';
	check('move draft: starts on this machine with Neon', (await line('proj on Mac')).includes('Gemini 4 Neon'));
	await ws.press('opt+e', 'down', 'enter');
	// No project, New project…, Import from GitHub…, then studio-proj.
	await ws.press('down', 'down', 'down', 'enter');
	const screen = await ws.screen();
	check('move draft: on the Studio, which has no Neon, it takes the Studio’s first model', (await line('studio-proj on Studio')).includes('GPT-6.2-Sol'));
	check('move draft: and says why', screen.includes('T3 on Studio doesn’t offer Gemini 4 Neon, so this thread uses GPT-6.2-Sol'));
	ws.stop();
}

{
	const defaults = [{instanceId: 'antigravity', model: 'gemini-4-neon', effort: 'medium'}, {instanceId: 'claudeAgent', model: 'claude-fable-5-2', effort: 'high'}];
	writeFileSync(settings, JSON.stringify({defaultMachine: 'last', defaultProject: 'last', defaultModels: defaults}));
	const ws = await start(fakeBackend([], elsewhere).backend);
	check('move default: starts with the primary', (await ws.screen()).includes('Gemini 4 Neon · medium effort'));
	await ws.press('opt+e', 'down', 'enter', 'down', 'down', 'down', 'enter');
	check('move default: Studio uses the configured second model and effort', (await ws.screen()).includes('Claude Fable 5.2 · high effort'));
	ws.stop();
}
rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
