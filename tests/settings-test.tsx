// The default machine, project and model, end to end in the real Workspace
// against a fake backend: the new-thread screen t3tui opens on with each
// setting (the default machine connected, still connecting, never connecting,
// no settings file; the default model offered or not), and /settings driven
// by its keys, read from what it writes. Each step
// waits for what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/settings-test.tsx
import {PassThrough} from 'node:stream';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Machine, ModelOffer, NewThread, Project, Snapshot} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

// The settings file is found when settings.ts loads, so the scratch one is
// named first and the modules are loaded after.
// In /tmp rather than the system's temporary folder: the checks read the
// file's path off the screen, and macOS's long /var/folders/… path wraps in
// the panel and runs off the end of a note.
const dir = mkdtempSync('/tmp/t3tui-settings-ui-');
const FILE = join(dir, 'settings.json');
process.env['T3TUI_SETTINGS'] = FILE;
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
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const saved = () => (existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as unknown) : null);
// The file once it holds `want` (it is written after the key, in its own time), or as it is when the wait runs out.
const savedWhen = async (want: unknown) => {
	await until(() => JSON.stringify(saved()) === JSON.stringify(want));
	return saved();
};
const setFile = (o: object | null) => (o ? writeFileSync(FILE, JSON.stringify(o)) : rmSync(FILE, {force: true}));

// This machine is "mini"; omarchy is linked to it.
const machine = (id: string, name: string, state: Partial<Machine> = {}): Machine => ({id, environmentId: `env-${name}`, name, local: false, online: true, connecting: false, listed: true, ...state});
const project = (id: string, machineId: string, machineName: string, lastUsedAt: number, scratch = false): Project => ({id, machineId, machineName, name: scratch ? 'No project' : id, path: `~/git/${id}`, root: `/git/${id}`, repo: null, lastUsedAt, scratch});
const MINI = machine('local', 'mini', {local: true});
const PROJECTS = [project('t3tui', 'local', 'mini', 300), project('notes', 'env-omarchy', 'omarchy', 200), project('scratch-o', 'env-omarchy', 'omarchy', 50, true)];
const MODEL: ModelOffer = {provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false};
const OPUS55: ModelOffer = {provider: 'claude', providerInstanceId: 'claudeAgent', id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'max'], effortOption: 'effort', aliases: [], legacy: false};
// The models of each machine whose config has arrived, which a listed machine's has.
const modelsOf = (omarchy: Partial<Machine>, remote = [MODEL, OPUS55]) => ({local: [MODEL, OPUS55], ...(omarchy.listed === false ? {} : {'env-omarchy': remote})});
const modellessOf = (omarchy: Partial<Machine>) => ({local: [], ...(omarchy.listed === false ? {} : {'env-omarchy': []})});

// A backend whose snapshot a test can change, as T3's connections would.
const fakeBackend = (omarchy: Partial<Machine>, remote?: ModelOffer[]) => {
	let listener = () => {};
	const sent: NewThread[] = [];
	let snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [MINI, machine('env-omarchy', 'omarchy', omarchy)],
		machinesListed: true,
		projects: PROJECTS.filter(p => p.machineId === 'local' || omarchy.listed !== false),
		threads: [],
		details: {},
		aside: null,
		usage: [],
		models: modelsOf(omarchy, remote),
		modelless: modellessOf(omarchy),
		logins: {},
		outputs: new Map(),
		repos: {},
	};
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: fn => ((listener = fn), () => {}),
		openThread: () => {},
		readOutputs: () => {},
		findRepos: () => {},
		agentCommands: () => [],
		refreshModelCatalog: async () => {},
		createThread: async t => {
			sent.push(t);
			return 'created';
		},
	};
	const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
	// omarchy's connection moving on: connected with its projects, or failed.
	const omarchyNow = (state: Partial<Machine>, models?: ModelOffer[]) =>
		acted(() => {
			snap = {...snap, machines: [MINI, machine('env-omarchy', 'omarchy', state)], models: modelsOf(state, models), modelless: modellessOf(state), projects: PROJECTS.filter(p => p.machineId === 'local' || state.listed !== false)};
			listener();
		});
	return {backend, omarchyNow, sent};
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
const keyOf: Record<string, [string, Key]> = {enter: ['', K({return: true})], esc: ['', K({escape: true})], down: ['', K({downArrow: true})], up: ['', K({upArrow: true})], right: ['', K({rightArrow: true})], left: ['', K({leftArrow: true})]};
const W = 110;
const H = 40;
// Renders the workspace and returns a way to press keys and read the screen.
const start = async (backend: Backend) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	// Ink redraws only what changed, so the screen is read from a terminal given everything it writes.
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
		// A named key, or text typed a character at a time.
		press: async (...keys: string[]) => {
			for (const k of keys)
				for (const [input, key] of keyOf[k] ? [keyOf[k]] : [...k].map(ch => [ch, noKey] as [string, Key])) {
					await acted(() => dispatch(input, key, () => {}));
					await app.waitUntilRenderFlush();
				}
		},
		screen,
		// The screen once `shows` holds of it, for what the app does in its own
		// time (the panel after the file is written), or as it is when the wait runs out.
		screenWhen: async (shows: (screen: string) => boolean) => {
			let last = '';
			await until(async () => shows((last = await screen())));
			return last;
		},
		stop: () => app.unmount(),
	};
};
const ON_OMARCHY = 'No project (scratch folder) on omarchy';
const OURS = {defaultMachine: 'env-omarchy', defaultProject: 'none'};
const HAIKU = {instanceId: 'claudeAgent', model: 'haiku', effort: null};
const OPUS_HIGH = {instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'high'};

// ---- the screen t3tui opens on ---------------------------------------------------

{
	setFile(OURS);
	const ws = await start(fakeBackend({}).backend);
	check('start: omarchy connected, so No project on omarchy', (await ws.screen()).includes(ON_OMARCHY));
	ws.stop();
}
{
	setFile(OURS);
	const {backend, omarchyNow} = fakeBackend({online: false, connecting: true, listed: false});
	const ws = await start(backend);
	let screen = await ws.screen();
	check('start: while omarchy connects, it is waited for and says so', screen.includes('Waiting for omarchy, your default machine, to connect…') && !screen.includes('t3tui on mini'));
	await omarchyNow({});
	screen = await ws.screen();
	check('start: once it has connected, No project on omarchy', screen.includes(ON_OMARCHY) && !screen.includes('Waiting for omarchy'));
	ws.stop();
}
{
	setFile(OURS);
	const {backend, omarchyNow} = fakeBackend({online: false, connecting: true, listed: false});
	const ws = await start(backend);
	await omarchyNow({online: false, connecting: false, listed: false});
	const screen = await ws.screen();
	check('start: omarchy failing to connect is still waited for, not swapped for where you worked last', screen.includes('Waiting for omarchy, your default machine, to connect…') && !screen.includes('t3tui on mini'));
	ws.stop();
}
{
	setFile({...OURS, defaultModels: [OPUS_HIGH], settleModels: [HAIKU]});
	const ws = await start(fakeBackend({}).backend);
	const screen = await ws.screen();
	check('start: with Opus 5.5 high as the default, the thread starts with it', screen.includes(ON_OMARCHY) && /Opus 5\.5 · high effort/.test(screen));
	ws.stop();
}
{
	setFile({...OURS, defaultModel: {...OPUS_HIGH, model: 'claude-opus-9'}});
	const ws = await start(fakeBackend({}).backend);
	const screen = await ws.screen();
	check('start: a default model T3 doesn’t offer starts with T3’s first model', screen.includes(ON_OMARCHY) && !screen.includes('Opus 5.5'));
	check('start: and says why', screen.includes('T3 on omarchy doesn’t offer your default model (claude-opus-9 high)'));
	ws.stop();
}
{
	const backup = {instanceId: 'codex', model: 'gpt-6.3-astra', effort: 'high'};
	setFile({...OURS, defaultModels: [OPUS_HIGH, backup]});
	const astra: ModelOffer = {provider: 'codex', providerInstanceId: 'codex', id: backup.model, name: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high', 'xhigh'], effortOption: 'reasoningEffort', aliases: [], legacy: false};
	const ws = await start(fakeBackend({}, [MODEL, {...OPUS55, blocked: 'quota'}, astra]).backend);
	const screen = await ws.screen();
	check('start: the quota on the destination machine skips Opus and takes the saved backup ahead of the first model', screen.includes(ON_OMARCHY) && screen.includes('GPT-6.3-Astra · high effort'));
	check('start: names the exhausted model and its replacement', screen.includes('Opus 5.5 high is out of quota on omarchy, so this thread uses GPT-6.3-Astra'));
	ws.stop();
	const {backend, omarchyNow, sent} = fakeBackend({}, [OPUS55, astra]);
	const writing = await start(backend);
	await writing.press('hello');
	await omarchyNow({}, [{...OPUS55, blocked: 'quota'}, astra]);
	await writing.press('enter');
	same('quota reached while typing: send once with the backup', sent.map(t => [t.model.id, t.effort, t.text]), [[backup.model, backup.effort, 'hello']]);
	writing.stop();
}
{
	setFile(null);
	const ws = await start(fakeBackend({}).backend);
	check('start: with no settings file, where you worked last, as before', (await ws.screen()).includes('t3tui on mini'));
	same('start: and no file is made', saved(), null);
	ws.stop();
}

// ---- /settings ---------------------------------------------------------------------

{
	setFile(OURS);
	const ws = await start(fakeBackend({}).backend);
	await ws.press('/settings', 'enter');
	let screen = await ws.screen();
	check('panel: shows both settings as the file has them', /Default machine\s+omarchy/.test(screen) && /Default project\s+No project/.test(screen) && screen.includes(`saved in ${FILE}`));
	await ws.press('enter');
	screen = await ws.screen();
	check('machines: the last used one, then each machine, this one first', /Last used machine[\s\S]*mini[\s\S]*omarchy/.test(screen));
	await ws.press('up', 'up', 'enter');
	same('machines: "Last used machine" is saved, keeping No project', await savedWhen({defaultMachine: 'last', defaultProject: 'none', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'last', defaultProject: 'none', defaultModels: ['last'], settleModels: [HAIKU]});
	screen = await ws.screenWhen(s => /Default machine\s+Last used machine/.test(s));
	check('panel: back on it, showing the change', /Default machine\s+Last used machine/.test(screen));
	await ws.press('down', 'enter');
	screen = await ws.screen();
	check('projects: with no default machine, only the two that need none', screen.includes('Last opened project') && screen.includes('Choose a default machine to make one of its projects the default') && !screen.includes('notes'));
	await ws.press('up', 'enter');
	same('projects: "Last opened project" is saved', await savedWhen({defaultMachine: 'last', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'last', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]});
	await ws.screenWhen(s => /Default project\s+Last opened project/.test(s));
	await ws.press('up', 'enter', 'down', 'down', 'enter');
	same('machines: omarchy is saved by its T3 id', await savedWhen({defaultMachine: 'env-omarchy', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'env-omarchy', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]});
	await ws.screenWhen(s => /Default machine\s+omarchy/.test(s));
	await ws.press('down', 'enter');
	screen = await ws.screen();
	// The list alone, from its title to its footer (t3tui's own name is in the header above).
	const list = screen.slice(screen.indexOf('Choose the project new threads start in on omarchy.'), screen.indexOf('Type to filter'));
	check('projects: omarchy’s own projects are listed, and no other machine’s', list.includes('notes') && !list.includes('t3tui'), list);
	await ws.press('notes', 'enter');
	same('projects: a project is saved by its T3 id', await savedWhen({defaultMachine: 'env-omarchy', defaultProject: 'notes', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'env-omarchy', defaultProject: 'notes', defaultModels: ['last'], settleModels: [HAIKU]});
	await ws.screenWhen(s => /Default project\s+notes/.test(s));
	await ws.press('up', 'enter', 'up', 'enter');
	same('machines: another machine drops the project, which was omarchy’s', await savedWhen({defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]});
	screen = await ws.screenWhen(s => /Default machine\s+mini/.test(s));
	check('panel: the default mode and model are the last used ones to begin with', /Default mode\s+Last used mode/.test(screen) && /Default model\s+Last used model/.test(screen));
	await ws.press('down', 'down', 'enter');
	screen = await ws.screen();
	check('modes: the last used one first, then auto', /Last used mode[\s\S]*Auto[\s\S]*auto mode on/.test(screen) && screen.includes('Choose the permission mode new threads start in.'), screen);
	await ws.press('down', 'down', 'down', 'down', 'down');
	screen = await ws.screen();
	check('modes: down to bypassing permissions, as the mode line shows it', /❯ Bypass permissions\s+.*bypass permissions on/.test(screen), screen);
	await ws.press('up', 'up', 'up', 'up', 'enter');
	const inAuto = {defaultMachine: 'env-mini', defaultProject: 'last', defaultMode: 'auto', defaultModels: ['last'], settleModels: [HAIKU]};
	same('modes: auto is saved by T3’s name', await savedWhen(inAuto), inAuto);
	await ws.screenWhen(s => /Default mode\s+Auto/.test(s));
	await ws.press('enter', 'up', 'enter');
	const inLast = {defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]};
	same('modes: back to the last used one, which the file leaves out', await savedWhen(inLast), inLast);
	await ws.screenWhen(s => /Default mode\s+Last used mode/.test(s));
	await ws.press('down', 'enter');
	screen = await ws.screen();
	check('models: the last used one, then T3’s models', /Last used model ✔?\s+the model and effort of the thread you were in[\s\S]*Opus[\s\S]*Opus 5\.5/.test(screen) && screen.includes('Choose the model and effort new threads start with.'));
	await ws.press('down', 'down', 'right', 'right');
	check('models: ←/→ sets the effort', (await ws.screen()).includes('High effort'));
	await ws.press('enter');
	same('models: Opus 5.5 at high effort is saved by its T3 instance and slug', await savedWhen({defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: [OPUS_HIGH], settleModels: [HAIKU]}), {defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: [OPUS_HIGH], settleModels: [HAIKU]});
	screen = await ws.screenWhen(s => /Default model\s+Opus 5\.5 · high effort/.test(s));
	check('panel: back on it, showing the model and effort', /Default model\s+Opus 5\.5 · high effort/.test(screen));
	const priority = (defaultModels: unknown[]) => ({defaultMachine: 'env-mini', defaultProject: 'last', defaultModels, settleModels: [HAIKU]});
	await ws.press('down', 'enter', 'down', 'enter');
	const second = {instanceId: 'claudeAgent', model: 'opus', effort: null};
	same('models: append a fallback without losing the first effort', await savedWhen(priority([OPUS_HIGH, second])), priority([OPUS_HIGH, second]));
	screen = await ws.screenWhen(s => /Fallback 1\s+Opus/.test(s));
	check('models: priority controls on the selected fallback', screen.includes('reorder') && screen.includes('remove'));
	await ws.press('left');
	same('models: promote the second model', await savedWhen(priority([second, OPUS_HIGH])), priority([second, OPUS_HIGH]));
	await ws.screenWhen(s => /Fallback 1\s+Opus 5\.5/.test(s));
	await ws.press('d');
	same('models: remove the promoted model', await savedWhen(priority([OPUS_HIGH])), priority([OPUS_HIGH]));
	await ws.screenWhen(s => !s.includes('Fallback 1'));
	await ws.press('enter');
	check('models: the default is ticked, with its effort', /Opus 5\.5 ✔/.test(await ws.screen()) && lastFrame.includes('High effort'));
	await ws.press('up', 'up', 'enter');
	same('models: "Last used model" is saved', await savedWhen({defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]}), {defaultMachine: 'env-mini', defaultProject: 'last', defaultModels: ['last'], settleModels: [HAIKU]});
	await ws.screenWhen(s => /Default model\s+Last used model/.test(s));
	await ws.press('down', 'down', 'down', 'enter');
	screen = await ws.screen();
	check('settle: has its own picker of local models', screen.includes('Choose a local model') && !screen.includes('Last used model'));
	await ws.press('down', 'right', 'right', 'enter');
	const classifiers = {...priority(['last']), settleModels: [HAIKU, OPUS_HIGH]};
	same('settle: its fallback and effort do not change the new-thread defaults', await savedWhen(classifiers), classifiers);
	await ws.screenWhen(s => /Settle fallback 1\s+Opus 5\.5/.test(s));
	await ws.press('left');
	const promoted = {...classifiers, settleModels: [OPUS_HIGH, HAIKU]};
	same('settle: its own order', await savedWhen(promoted), promoted);
	await ws.screenWhen(s => /Settle check\s+Opus 5\.5/.test(s));
	await ws.press('esc');
	screen = await ws.screen();
	check('panel: Esc closes it', !screen.includes('Default machine'));
	ws.stop();
}
{
	writeFileSync(FILE, '{"defaultMachine": "last"}');
	const ws = await start(fakeBackend({}).backend);
	const screen = await ws.screen();
	check('a broken file: said, naming the file', screen.includes(FILE) && screen.includes('needs defaultProject'));
	await ws.press('/settings', 'enter');
	check('a broken file: /settings says so too and opens nothing', !(await ws.screen()).includes('Default machine'));
	ws.stop();
}

rmSync(dir, {recursive: true});
process.exit(failures ? 1 : 0);
