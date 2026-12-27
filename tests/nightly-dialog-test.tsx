// The offer of the nightly update, end to end in the real Workspace against a
// fake backend and a release whose nightly job is a stub: asked as t3tui
// starts while the job is neither installed nor declined, never otherwise;
// "Yes" installs it, "No" declines it, Esc does neither. Each step waits for
// what it changed (acted.mts, until.mts), never a sleep.
//   npx tsx tests/nightly-dialog-test.tsx
import {PassThrough} from 'node:stream';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Machine, ModelOffer, Project, Snapshot} from '../src/ui/model.ts';
import type {Release} from '../src/app/resume.ts';
import type {Updater} from '../src/update/updater.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-nightly-ui-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {initialState} = await import('../src/update/policy.ts');
const {copy} = await import('../src/ui/copy.ts');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const MINI: Machine = {id: 'local', environmentId: 'env-mini', name: 'mini', local: true, online: true, connecting: false, listed: true};
const PROJECT: Project = {id: 't3tui', machineId: 'local', machineName: 'mini', name: 't3tui', path: '~/git/t3tui', root: '/git/t3tui', repo: null, lastUsedAt: 1, scratch: false};
const MODEL: ModelOffer = {provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false};
const snap: Snapshot = {connection: {state: 'ready', detail: null}, machines: [MINI], machinesListed: true, projects: [PROJECT], threads: [], details: {}, aside: null, usage: [], models: {local: [MODEL]}, modelless: {local: []}, logins: {}, outputs: new Map(), repos: {}};
const known: Partial<Backend> = {snapshot: () => snap, subscribe: () => () => {}, openThread: () => {}, readOutputs: () => {}, findRepos: () => {}, agentCommands: () => []};
const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;

// A release that never updates, with a nightly job that records what was done to it.
const releaseWith = (offer: boolean) => {
	const calls: string[] = [];
	const updater: Updater = {subscribe: () => () => {}, snapshot: () => initialState, start: () => {}, stop: () => {}, update: () => Promise.reject(new Error('unexpected update'))};
	const release: Release = {
		updater,
		restart: () => calls.push('restart'),
		onRestartAsked: () => () => {},
		nightly: {offer, install: async () => void calls.push('install'), decline: async () => void calls.push('decline')},
	};
	return {release, calls};
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
const keyOf: Record<string, [string, Key]> = {enter: ['', K({return: true})], esc: ['', K({escape: true})], down: ['', K({downArrow: true})]};
const W = 110;
const H = 40;
const start = async (release: Release) => {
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
					<Workspace width={W} height={H} session={{resume: null, release, leftover: null}} />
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
		lastFrame = lines.slice(-H).join('\n');
		return lastFrame;
	};
	return {
		press: async (...keys: string[]) => {
			for (const k of keys) {
				const [input, key] = keyOf[k] ?? [k, noKey];
				await acted(() => dispatch(input, key, () => {}));
				await app.waitUntilRenderFlush();
			}
		},
		screen,
		screenWhen: async (shows: (screen: string) => boolean) => {
			let last = '';
			await until(async () => shows((last = await screen())));
			return last;
		},
		stop: () => app.unmount(),
	};
};

const asked = (s: string) => s.includes(copy.nightly.title);

{
	const {release, calls} = releaseWith(true);
	const ui = await start(release);
	const s = await ui.screenWhen(asked);
	check('asked as t3tui starts while the job is neither installed nor declined', asked(s));
	check('both answers are shown, with "Yes" chosen', s.includes(`❯ 1.  ${copy.nightly.install}`) && s.includes(`2.  ${copy.nightly.decline}`), s);
	await ui.press('enter');
	const after = await ui.screenWhen(x => x.includes(copy.nightly.installed));
	same('Enter on "Yes" installs the job, and nothing else', calls, ['install']);
	check('it says the job is installed, and the question has gone', after.includes(copy.nightly.installed) && !asked(after), after);
	ui.stop();
}
{
	const {release, calls} = releaseWith(true);
	const ui = await start(release);
	await ui.screenWhen(asked);
	await ui.press('down', 'enter');
	const after = await ui.screenWhen(x => x.includes(copy.nightly.declined.slice(0, 40)));
	same('"No" declines it, and installs nothing', calls, ['decline']);
	check('it says how to install it later', after.includes('t3tui update --install-schedule'), after);
	ui.stop();
}
{
	const {release, calls} = releaseWith(true);
	const ui = await start(release);
	await ui.screenWhen(asked);
	await ui.press('2');
	await until(() => calls.length > 0);
	same('2 declines it straight away', calls, ['decline']);
	ui.stop();
}
{
	const {release, calls} = releaseWith(true);
	const ui = await start(release);
	await ui.screenWhen(asked);
	await ui.press('esc');
	const after = await ui.screenWhen(x => !asked(x));
	check('Esc closes the question', !asked(after), after);
	same('Esc neither installs nor declines, so the next start asks again', calls, []);
	ui.stop();
}
{
	const {release, calls} = releaseWith(false);
	const ui = await start(release);
	const s = await ui.screen();
	check('not asked once the job is installed or declined', !asked(s), s);
	same('and nothing is done to it', calls, []);
	ui.stop();
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
