// /compact in the real Workspace against a fake backend: alone it only
// compacts, a message after it is sent behind the compaction, /continue after
// it has the agent carry on, and what T3 refuses goes back in the input.
//   npx tsx tests/compact-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {AgentCommand, Backend, Snapshot, Thread} from '../src/ui/model.ts';
import {copy} from '../src/ui/copy.ts';
import {CONTINUE_TEXT} from '../src/ui/model.ts';
import {keepImage} from '../src/ui/editor.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-compact-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {slashMatches} = await import('../src/ui/prompts.tsx');

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// ---- the menu's order -------------------------------------------------------
const command = (name: string): AgentCommand => ({name, description: name, hint: null});
const agent = [command('compact'), command('context')];
const names = (typed: string, offered = agent, hidden = new Set<string>()) => slashMatches(typed, offered, hidden).map(i => i.name);
same('/compact is listed once, as t3tui’s own', slashMatches('/compact', agent, new Set()), [{...copy.slash.commands.find(cmd => cmd.name === '/compact')!, agent: false}]);
same('/co: other commands keep their places', names('/co'), ['/compact', '/continue', '/context']);
same('hidden, the agent’s own doesn’t take its place', names('/compact', agent, new Set(['/compact'])), []);

// ---- in the workspace -------------------------------------------------------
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
	runId: 'run-1',
	status: 'attention',
	reason: null,
	asking: 0, needs: 0, clear: false, answered: false,
	shelved: false,
	updatedAt: 1,
	lastWroteAt: 1,
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
};
const snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}],
	machinesListed: true,
	projects: [{id: 'p', machineId: 'm', machineName: 'Mac', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: 1, scratch: false}],
	threads: [THREAD],
	details: {T: {messages: [{kind: 'assistant', id: 'a', text: 'Reading the updater now.'}], requests: [], problem: null, queued: [], context: null, desk: EMPTY}},
	aside: null,
	usage: [],
	models: {m: [{provider: 'claude', providerInstanceId: 'claudeAgent', id: 'opus', name: 'Opus', efforts: [], effortOption: null, aliases: [], legacy: false}]},
	modelless: {m: []},
	logins: {},
	outputs: new Map(),
	repos: {m: {state: 'done', repos: []}},
};
const calls: string[][] = [];
let refuse: 'send' | 'sendLast' | null = null;
const known: Partial<Backend> = {
	snapshot: () => snap,
	subscribe: () => () => {},
	openThread: () => {},
	readOutputs: () => {},
	findRepos: () => {},
	agentCommands: () => agent,
	refreshModelCatalog: async () => {},
	send: async (threadId, text) => {
		calls.push(['send', threadId, text]);
		if (refuse === 'send') throw new Error('T3 said no');
	},
	sendLast: async (threadId, text, images) => {
		calls.push(['sendLast', threadId, text, ...images.map(i => i.label)]);
		if (refuse === 'sendLast') throw new Error('T3 said no');
	},
};
const backend = new Proxy(known, {
	get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`))),
}) as Backend;

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const W = 110;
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
	return Array.from({length: H}, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)).join('\n');
};
const screenWhen = async (shows: (screen: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
await screenWhen(s => s.includes('Reading the updater now.'));

const enter = async (text: string) => {
	await type(text);
	await key('', {return: true});
	return calls.splice(0);
};
// What is in the input, from the row its prompt is on.
const inputWhen = async (text: string) => (await screenWhen(s => s.split('\n').some(l => l.includes(`❯ ${text}`)))).split('\n').some(l => l.trimEnd().endsWith(`❯ ${text}`));
const empty = () => key('u', {ctrl: true});

same('/compact and Enter only compacts', await enter('/compact'), [['send', 'T', '/compact']]);
same('a message after it goes behind the compaction', await enter('/compact go ahead and do it'), [
	['send', 'T', '/compact'],
	['sendLast', 'T', 'go ahead and do it'],
]);
same('/compact /continue has the agent carry on', await enter('/compact /continue'), [
	['send', 'T', '/compact'],
	['sendLast', 'T', CONTINUE_TEXT],
]);
same('one of the agent’s own commands can follow', await enter('/compact /context all'), [
	['send', 'T', '/compact'],
	['sendLast', 'T', '/context all'],
]);
same('a command that only starts with /compact is the agent’s', await enter('/compactor now'), [['send', 'T', '/compactor now']]);

const image = keepImage({mimeType: 'image/png', data: Buffer.from('png')});
same('an image goes with the message, not the /compact', await enter(`/compact look at ${image.label}`), [
	['send', 'T', '/compact'],
	['sendLast', 'T', `look at ${image.label}`, image.label],
]);

same('another of t3tui’s commands can’t follow', await enter('/compact /settle'), []);
same('and the screen says so', (await screenWhen(s => s.includes(copy.compact.cantFollow('/settle')))).includes(copy.compact.cantFollow('/settle')), true);
same('with what you typed kept', await inputWhen('/compact /settle'), true);
await empty();

refuse = 'send';
same('a refused /compact sends nothing after it', await enter('/compact go ahead'), [['send', 'T', '/compact']]);
same('and all of it goes back', await inputWhen('/compact go ahead'), true);
await empty();
refuse = 'sendLast';
await enter('/compact go ahead');
same('when only the message is refused, only it goes back', await inputWhen('go ahead'), true);
await empty();
refuse = null;

await key('n', {meta: true});
await screenWhen(s => s.includes(copy.newThread.placeholder));
same('a new thread has nothing to compact', await enter('/compact go ahead'), []);
same('and says so', (await screenWhen(s => s.includes(copy.compact.newThread))).includes(copy.compact.newThread), true);
same('with what you typed kept there', await inputWhen('/compact go ahead'), true);

await acted(() => app.unmount());
rmSync(dir, {recursive: true, force: true});
if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
console.log('all passed');
process.exit(0);
