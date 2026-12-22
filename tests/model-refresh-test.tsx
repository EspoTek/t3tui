// The model picker's refresh, against a fake backend: as it opens it asks T3
// to look at its list of models again (refreshModelCatalog), it lists an agent
// with no models yet with what T3 says about it, and `r` has every agent list
// its models again (refreshModels), saying so while it runs, when it is done
// and why it failed, and keeping the model you had chosen when the list grows
// above it. Each step waits for what it changed, never a sleep.
//   npx tsx tests/model-refresh-test.tsx
import {PassThrough} from 'node:stream';
import {useState} from 'react';
import {type Instance, type Key} from 'ink';
import {render} from '../src/ui/spinners.ts';
import xterm from '@xterm/headless';
import type {Backend, ModelChoice, ModellessAgent, ModelOffer} from '../src/ui/model.ts';
import {ModelDialog} from '../src/ui/dialogs.tsx';
import {BackendContext} from '../src/ui/backend.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import {g} from '../src/ui/theme.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};

const model = (provider: ModelOffer['provider'], providerInstanceId: string, id: string, name: string): ModelOffer => ({provider, providerInstanceId, id, name, efforts: [], effortOption: null, aliases: [], legacy: false});
const FABLE = model('claude', 'claudeAgent', 'claude-fable-5-2', 'Fable 5.2');
const OPUS = model('claude', 'claudeAgent', 'claude-opus-5-5', 'Opus 5.5');
const SONNET = model('claude', 'claudeAgent', 'claude-sonnet-5-5', 'Sonnet 5.5');
const NEON = model('agy', 'antigravity', 'gemini-4-neon', 'Gemini 4 Neon');
// What T3 0.1.15 reports for Antigravity before agy has been asked for its models.
const AGY_MESSAGE = 'Antigravity is installed. Google account access is not checked yet.';
const AGY: ModellessAgent = {provider: 'agy', providerInstanceId: 'antigravity', message: AGY_MESSAGE};

// The backend's two refresh calls, recorded, with each refreshModels settled by the test.
const catalogCalls: string[] = [];
const refreshCalls: string[] = [];
let settle: {resolve: () => void; reject: (e: Error) => void} | null = null;
const known: Partial<Backend> = {
	refreshModelCatalog: async machineId => void catalogCalls.push(machineId),
	refreshModels: machineId => {
		refreshCalls.push(machineId);
		return new Promise<void>((resolve, reject) => (settle = {resolve, reject}));
	},
};
const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;

// The dialog with the lists a test hands it, as Workspace passes it the snapshot's.
let setLists!: (lists: {models: ModelOffer[]; modelless: ModellessAgent[]}) => void;
const picked: ModelChoice[] = [];
const Picker = () => {
	const [lists, set] = useState({models: [FABLE, OPUS], modelless: [AGY]});
	setLists = set;
	return <ModelDialog size={{width: 100, height: 30}} machineId="m" models={lists.models} modelless={lists.modelless} usage={[]} currentModel={FABLE} currentEffort={null} onPick={m => void picked.push(m)} onClose={() => {}} />;
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const keyOf: Record<string, [string, Key]> = {enter: ['', {...noKey, return: true}], down: ['', {...noKey, downArrow: true}], r: ['r', noKey]};

const {bus, dispatch} = createBus();
const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
const out = Object.assign(new PassThrough(), {columns: 100, rows: 30, isTTY: true});
const term = new xterm.Terminal({cols: 100, rows: 30, allowProposedApi: true, convertEol: true});
out.on('data', (d: Buffer) => term.write(d));
let app!: Instance;
await acted(() => {
	app = render(
		<KeyBusContext.Provider value={bus}>
			<BackendContext.Provider value={backend}>
				<Picker />
			</BackendContext.Provider>
		</KeyBusContext.Provider>,
		{stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false},
	);
});
const screen = async () => {
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => term.write('', done));
	const lines: string[] = [];
	for (let y = 0; y < term.buffer.active.length; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
	lastFrame = lines.slice(-30).join('\n');
	return lastFrame;
};
const screenWhen = async (shows: (s: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
const press = async (...keys: string[]) => {
	for (const k of keys) {
		const [input, key] = keyOf[k]!;
		await acted(() => dispatch(input, key, () => {}));
		await app.waitUntilRenderFlush();
	}
};
// The line the ❯ marks.
const chosenLine = (s: string) => s.split('\n').find(l => l.includes(`${g.prompt} `)) ?? '';
// The screen's text with each run of spaces and line breaks as one space, for text the dialog wraps.
const flat = (s: string) => s.replace(/[\s│]+/g, ' ');

let s = await screen();
check('open: asks T3 to look at its list of models again, for the dialog’s machine', JSON.stringify(catalogCalls) === '["m"]', JSON.stringify(catalogCalls));
check('open: an agent with no models is listed with what T3 says about it', s.includes('Antigravity') && flat(s).includes(`${AGY_MESSAGE} Press r to load its models.`), s);
check('open: the footer offers the refresh', s.includes('r to refresh models'), s);

await press('down');
check('Opus is chosen', chosenLine(await screen()).includes('Opus 5.5'), chosenLine(lastFrame));
await press('r');
s = await screenWhen(x => x.includes('Asking each agent for its models again…'));
check('r: refreshes the dialog’s machine', JSON.stringify(refreshCalls) === '["m"]', JSON.stringify(refreshCalls));
check('r: says it is asking while it runs', s.includes('Asking each agent for its models again…'), s);
const asking = s.split('\n').find(l => l.includes('Asking each agent')) ?? '';
check('r: with the star spinner and the time so far, as the settle check has', g.star.some(star => asking.includes(`${star} Asking each agent for its models again… (`)) && /\(\d+s\)/.test(asking), asking);
await press('r');
check('r again while it runs: no second refresh', refreshCalls.length === 1, JSON.stringify(refreshCalls));

// T3 now lists Antigravity's models, and a new Claude model above the chosen one.
await acted(() => setLists({models: [SONNET, FABLE, OPUS, NEON], modelless: []}));
await acted(() => settle!.resolve());
s = await screenWhen(x => x.includes('Each agent has listed its models again'));
check('done: says so', s.includes('Each agent has listed its models again'), s);
check('done: Antigravity’s models are listed and its note is gone', s.includes('Gemini 4 Neon') && !flat(s).includes(AGY_MESSAGE), s);
check('done: the chosen model is still Opus, though a model was added above it', chosenLine(s).includes('Opus 5.5'), chosenLine(s));
await press('enter');
check('Enter picks the model still chosen', picked.length === 1 && picked[0]!.id === OPUS.id, JSON.stringify(picked.map(m => m.id)));

await press('r');
await until(() => refreshCalls.length === 2);
await acted(() => settle!.reject(new Error('Some agents couldn’t list their models again (Antigravity: Sign in to Antigravity in provider settings before refreshing models.)')));
s = await screenWhen(x => x.includes('Sign in to Antigravity'));
check('failed: says which agent failed and T3’s reason', flat(s).includes('Some agents couldn’t list their models again (Antigravity: Sign in to Antigravity in provider settings before refreshing models.)'), s);
await press('r');
check('failed: r refreshes again', refreshCalls.length === 3, JSON.stringify(refreshCalls));

app.unmount();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
