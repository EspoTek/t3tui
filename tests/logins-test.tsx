// Logins (⌘L, /login) and the warning for a signed-out agent, end to end in
// the real Workspace against a fake backend. The sign-in states have the
// shape a real Claude sign-in on a linked machine sent through
// provider.auth.subscribe (an old flow's end first, then starting, then
// waiting on a browser step that takes a code pasted back), with made-up
// values. Each step waits for what it changed (acted.mts, until.mts).
//   npx tsx tests/logins-test.tsx
import {PassThrough} from 'node:stream';
import {chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Login, Machine, SignIn, Snapshot} from '../src/ui/model.ts';
import type {Release} from '../src/app/resume.ts';
import type {Updater} from '../src/update/updater.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

const dir = mkdtempSync('/tmp/t3tui-logins-');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
// What a click opens goes to a file here, not to a browser.
const opened = join(dir, 'opened');
writeFileSync(join(dir, 'open.sh'), `#!/bin/sh\nprintf "%s" "$1" > "${opened}.part" && mv "${opened}.part" "${opened}"\n`);
chmodSync(join(dir, 'open.sh'), 0o755);
process.env['T3TUI_OPEN'] = join(dir, 'open.sh');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {initialState} = await import('../src/update/policy.ts');
const {copy} = await import('../src/ui/copy.ts');
const {endingWarning, loginWarning} = await import('../src/ui/Logins.tsx');
const {mouseStdin} = await import('../src/ui/mouse.ts');
const {signInOf} = await import('../src/t3/backend.ts');
type ServerSignIn = import('../src/t3/backend.ts').ServerSignIn;

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const machine = (id: string, name: string, local: boolean, online: boolean): Machine => ({id, environmentId: `env-${id}`, name, local, online, connecting: false, listed: true});
const MINI = machine('local', 'Mini', true, true);
const PRO = machine('pro', 'Laptop', false, true);
const AIR = machine('air', 'Spare', false, false);
const login = (provider: Login['provider'], providerInstanceId: string, name: string, status: Login['status'], account: string | null): Login => ({
	provider,
	providerInstanceId,
	name,
	status,
	account,
	message: status === 'unauthenticated' ? 'Claude Code is not signed in.' : null,
	end: null,
	canSignIn: true,
	canSignOut: status === 'authenticated',
});
const signedIn = [login('claude', 'claudeAgent', 'Claude', 'authenticated', 'Claude Max Subscription'), login('codex', 'codex', 'Codex', 'authenticated', 'ChatGPT Plus Subscription')];
const proLogins = [login('claude', 'claudeAgent', 'Claude', 'unauthenticated', null), login('codex', 'codex', 'Codex', 'authenticated', 'ChatGPT Plus Subscription')];

// The Spare machine isn't connected, so it has no logins, even though its
// last config (not in the snapshot) may have said it was signed out.
let snap: Snapshot = {
	connection: {state: 'ready', detail: null},
	machines: [MINI, PRO, AIR],
	machinesListed: true,
	projects: [],
	threads: [],
	details: {},
	aside: null,
	usage: [],
	models: {local: [], pro: []},
	modelless: {local: [], pro: []},
	logins: {local: signedIn, pro: proLogins},
	outputs: new Map(),
	repos: {},
};
const listeners = new Set<() => void>();
const calls: string[] = [];
let emit: ((s: SignIn) => void) | null = null;
const known: Partial<Backend> = {
	snapshot: () => snap,
	subscribe: fn => (listeners.add(fn), () => void listeners.delete(fn)),
	openThread: () => {},
	readOutputs: () => {},
	findRepos: () => {},
	agentCommands: () => [],
	followSignIn: (machineId, instanceId, onState) => {
		calls.push(`follow ${machineId} ${instanceId}`);
		emit = onState;
		// T3 sends the agent's last sign-in first: here an older one's end.
		onState({phase: 'cancelled', flowId: 'old-flow', message: 'Sign-in cancelled.', step: null});
		return () => {
			calls.push('unfollow');
			emit = null;
		};
	},
	startSignIn: async (machineId, instanceId) => (calls.push(`start ${machineId} ${instanceId}`), 'flow-1'),
	finishSignIn: async (machineId, instanceId, flowId, code) => void calls.push(`finish ${machineId} ${instanceId} ${flowId} ${code}`),
	fillSignIn: async (machineId, instanceId, flowId, stepId, values) => void calls.push(`fill ${machineId} ${instanceId} ${flowId} ${stepId} ${JSON.stringify(values)}`),
	cancelSignIn: async (machineId, instanceId, flowId) => void calls.push(`cancel ${machineId} ${instanceId} ${flowId}`),
	checkLogin: async (machineId, instanceId) => {
		calls.push(`check ${machineId} ${instanceId}`);
		snap = {...snap, logins: {...snap.logins, pro: [login('claude', 'claudeAgent', 'Claude', 'authenticated', 'Claude Max Subscription'), proLogins[1]!]}};
		listeners.forEach(fn => fn());
	},
	signOut: async (machineId, instanceId) => void calls.push(`signOut ${machineId} ${instanceId}`),
};
const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
const updater: Updater = {subscribe: () => () => {}, snapshot: () => initialState, start: () => {}, stop: () => {}, update: () => Promise.reject(new Error('unexpected update'))};
const release: Release = {updater, restart: () => {}, onRestartAsked: () => () => {}, nightly: {offer: false, install: async () => {}, decline: async () => {}}};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
// Outside the t3tui app, t3tui's shortcuts are ⌥ keys (keys.tsx isChord).
const keyOf: Record<string, [string, Key]> = {enter: ['', K({return: true})], esc: ['', K({escape: true})], down: ['', K({downArrow: true})], up: ['', K({upArrow: true})], 'opt+l': ['l', K({meta: true})]};
const W = 110;
const H = 40;

const {bus, dispatch, paste} = createBus();
const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source, setEncoding: () => source});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const stdin = mouseStdin(source as unknown as NodeJS.ReadStream, out);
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
		{stdout: out as unknown as NodeJS.WriteStream, stdin, patchConsole: false, exitOnCtrlC: false},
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
const screenWhen = async (shows: (screen: string) => boolean) => {
	let last = '';
	await until(async () => shows((last = await screen())));
	return last;
};
const press = async (...keys: string[]) => {
	for (const k of keys) {
		const [input, key] = keyOf[k] ?? [k, noKey];
		await acted(() => dispatch(input, key, () => {}));
		await app.waitUntilRenderFlush();
	}
};
const send = async (s: SignIn) => {
	await acted(() => emit!(s));
	await app.waitUntilRenderFlush();
};

// The warning on the bottom line.
same('a signed-out agent on a connected machine is warned of', loginWarning(snap), copy.logins.warning('Claude', 'Laptop'));
same('a machine that isn’t connected is not', loginWarning({...snap, logins: {local: signedIn}}), '');
same('two signed out say how many', loginWarning({...snap, logins: {local: signedIn.map(l => ({...l, status: 'unauthenticated' as const})), pro: proLogins}}), copy.logins.warningMany(3));
{
	const s = await screenWhen(x => x.includes('Claude is signed out on Laptop'));
	check('the warning shows on the bottom line', s.split('\n').some(l => l.includes(copy.logins.warning('Claude', 'Laptop'))), s);
}

// The warning for a sign-in that runs out within a week.
{
	const DAY = 24 * 60 * 60_000;
	const now = new Date(2027, 0, 10, 12).getTime();
	const claude = signedIn[0]!;
	const ending = (local: Login['end'], pro: Login['end']) => endingWarning({...snap, logins: {local: [{...claude, end: local}, signedIn[1]!], pro: [{...claude, end: pro}]}}, now);
	same('a sign-in with more than a week left isn’t warned of', ending({at: now + 8 * DAY}, null), '');
	same('one with less is, by its date', ending({at: now + 8 * DAY}, {at: now + 6 * DAY}), copy.logins.ending('Claude', 'Laptop', '16 Jan'));
	same('two say how many and the first date', ending({at: now + 6 * DAY}, {at: now + 2 * DAY}), copy.logins.endingMany(2, '12 Jan'));
	same('an end that couldn’t be read isn’t warned of', ending({error: 'no claude there'}, null), '');
	same('nor is one on a machine that isn’t connected', endingWarning({...snap, logins: {}}, now), '');
}
// On screen, beside the signed-out warning and in Logins.
{
	const before = snap;
	const at = Date.now() + 2 * 24 * 60 * 60_000;
	const day = new Date(at).toLocaleDateString('en-AU', {day: 'numeric', month: 'short'});
	await acted(() => {
		snap = {...snap, logins: {local: [{...signedIn[0]!, end: {at}}, signedIn[1]!], pro: [{...signedIn[0]!, end: {error: 'made-up reason'}}, {...proLogins[0]!, providerInstanceId: 'codex', name: 'Codex'}]}};
		listeners.forEach(fn => fn());
	});
	const warning = copy.logins.ending('Claude', 'Mini', day);
	const s = await screenWhen(x => x.includes(warning));
	check('both warnings share the bottom line', s.split('\n').some(l => l.includes(`${copy.logins.warning('Codex', 'Laptop')}  ${warning}`)), s);
	await press('opt+l');
	const l = await screenWhen(x => x.includes(copy.logins.subtitle));
	check('Logins gives the date', l.includes(`signed in · Claude Max Subscription · ${copy.logins.runsOut(day)}`), l);
	check('and why one couldn’t be read', l.includes(copy.logins.endUnread('made-up reason')), l);
	await press('esc');
	await screenWhen(x => !x.includes(copy.logins.subtitle));
	await acted(() => {
		snap = before;
		listeners.forEach(fn => fn());
	});
	await screenWhen(x => !x.includes(warning));
}

// ⌥L (⌘L in the app) opens Logins, on the first signed-out agent.
await press('opt+l');
{
	const s = await screenWhen(x => x.includes(copy.logins.subtitle));
	check('every machine is listed, this one first', s.indexOf('Mini · this machine') < s.indexOf('Laptop') && s.indexOf('Laptop') < s.indexOf('Spare'), s);
	check('a signed-in agent shows its account', /Claude\s+✔ signed in · Claude Max Subscription/.test(s), s);
	check('the signed-out agent is chosen', /❯ Claude\s+✗ signed out/.test(s), s);
	check('a machine that isn’t connected says so, and no more', s.includes(`Spare · ${copy.logins.notConnected}`), s);
}

// Enter signs it in.
await press('enter');
await until(() => calls.includes('start pro claudeAgent'));
{
	const s = await screenWhen(x => x.includes(copy.logins.flowTitle('Claude', 'Laptop')));
	check('the old sign-in’s end isn’t taken for this one', s.includes(copy.logins.starting) && !s.includes(copy.logins.cancelled), s);
}
// In either order: T3 sends the current state first to a new follower.
same('it follows the agent and starts a sign-in there', [...calls].sort(), ['follow pro claudeAgent', 'start pro claudeAgent']);
const URL = 'https://claude.example/oauth/authorize?code=true&client_id=made-up';
await send({phase: 'starting', flowId: 'flow-1', message: 'Starting sign-in.', step: null});
await send({phase: 'waiting', flowId: 'flow-1', message: 'Complete sign-in to continue.', step: {kind: 'browser', id: 'flow-1', url: URL, consent: false, pasteCode: true}});
{
	const s = await screenWhen(x => x.includes(copy.logins.openPage));
	check('the page’s address is shown in full', s.replace(/\s+/g, '').includes(URL), s);
	check('it asks for the code', s.includes(copy.logins.pasteCodeHint) && s.includes(copy.logins.flowFooter.paste), s);
}
await acted(() => paste('  made-up-code#state  '));
{
	const s = await screenWhen(x => !x.includes(copy.logins.pasteCodeHint));
	check('the pasted code is hidden as T3 hides it', s.includes('•'.repeat('made-up-code#state'.length)) && !s.includes('made-up-code'), s);
}
await press('enter');
await until(() => calls.some(x => x.startsWith('finish')));
same('Enter hands T3 the code, trimmed', calls.at(-1), 'finish pro claudeAgent flow-1 made-up-code#state');
await send({phase: 'verifying', flowId: 'flow-1', message: null, step: null});
await screenWhen(x => x.includes(copy.logins.verifying));
await send({phase: 'succeeded', flowId: 'flow-1', message: 'Signed in.', step: null});
await until(() => calls.includes('check pro claudeAgent'));
{
	const s = await screenWhen(x => x.includes(copy.logins.succeeded));
	check('once signed in it says so', s.includes(copy.logins.flowFooter.done), s);
}
await press('enter');
{
	const s = await screenWhen(x => x.includes(copy.logins.subtitle));
	check('back in the list, T3’s fresh check shows it signed in', !/Claude\s+✗ signed out/.test(s), s);
	check('and the warning has gone', !s.includes('signed out on Laptop'), s);
}
check('leaving the sign-in stops following it', calls.includes('unfollow'));

// Esc during a sign-in cancels it on the machine.
calls.length = 0;
await press('enter');
await until(() => calls.includes('start local claudeAgent') || calls.some(x => x.startsWith('start')));
await screenWhen(x => x.includes(copy.logins.starting));
await send({phase: 'waiting', flowId: 'flow-1', message: null, step: {kind: 'browser', id: 'flow-1', url: URL, consent: false, pasteCode: true}});
await screenWhen(x => x.includes(copy.logins.openPage));
await press('esc');
await until(() => calls.some(x => x.startsWith('cancel')));
check('Esc cancels the sign-in under way', calls.some(x => /^cancel \S+ \S+ flow-1$/.test(x)), JSON.stringify(calls));
await screenWhen(x => x.includes(copy.logins.subtitle));

// x signs an agent out, after asking; any other key keeps it.
calls.length = 0;
await press('up', 'up', 'up', 'up');
await press('x');
{
	const s = await screenWhen(x => x.includes('Sign out of Claude on Mini?'));
	check('x asks first', s.includes('Sign out of Claude on Mini?'), s);
}
await press('n');
await screenWhen(x => !x.includes('Sign out of Claude on Mini?'));
same('any other key keeps it', calls, []);
await press('x', 'y');
await until(() => calls.length > 0);
same('y signs it out on its machine', calls, ['signOut local claudeAgent']);

// Esc closes Logins.
await press('esc');
await screenWhen(x => !x.includes(copy.logins.subtitle));

// A machine that reports while Logins is open adds rows above the one
// chosen, and the choice stays on the same agent: here this machine reports
// after Laptop, whose Claude is signed out again.
snap = {...snap, logins: {pro: proLogins}};
listeners.forEach(fn => fn());
await press('opt+l');
{
	const s = await screenWhen(x => x.includes(`Mini · this machine · ${copy.logins.waiting}`));
	check('a connected machine that hasn’t reported says so', /❯ Claude\s+✗ signed out/.test(s), s);
}
await acted(() => {
	snap = {...snap, logins: {local: signedIn, pro: proLogins}};
	listeners.forEach(fn => fn());
});
{
	const s = await screenWhen(x => !x.includes(copy.logins.waiting));
	const chosen = s.split('\n').find(l => l.includes('❯')) ?? '';
	check('the signed-out agent stays chosen as rows appear above it', /❯ Claude\s+✗ signed out/.test(chosen), s);
}
calls.length = 0;
await press('enter');
await until(() => calls.some(x => x.startsWith('start')));
check('and Enter signs in that one', calls.includes('start pro claudeAgent'), JSON.stringify(calls));
await press('esc');
await screenWhen(x => x.includes(copy.logins.subtitle));
await press('esc');
await screenWhen(x => !x.includes(copy.logins.subtitle));

// Antigravity's Google sign-in: T3 sends a page to open and a one-field
// form for the code the page ends with. This is the shape T3 0.1.17 sent
// through provider.auth.subscribe for it (Dec 2026), with made-up values.
const AGY_URL = 'https://accounts.example/o/oauth2/auth?client_id=made-up&redirect_uri=https%3A%2F%2Fagy.example%2Foauth-callback';
const agyWaiting: ServerSignIn = {
	phase: 'waiting',
	flowId: 'flow-1',
	message: 'Open the Google sign-in link, then paste the code from the Antigravity page here.',
	authorizationUrl: AGY_URL,
	interaction: {type: 'credentials', id: 'flow-1', fields: [{name: 'code', label: 'Code from the Antigravity page', secret: false}]},
};
same('T3’s form for the code is a form beside the page', signInOf(agyWaiting).step, {kind: 'form', id: 'flow-1', url: AGY_URL, fields: [{name: 'code', label: 'Code from the Antigravity page', secret: false}]});
same('a terminal is still left to T3’s own window', signInOf({...agyWaiting, interaction: {type: 'terminal', id: 'flow-1'}}).step, {kind: 'elsewhere', id: 'flow-1'});
snap = {...snap, logins: {local: signedIn, pro: [signedIn[0]!, {...login('agy', 'antigravity', 'Antigravity', 'unauthenticated', null), message: 'Sign in with Google to use Antigravity.'}]}};
listeners.forEach(fn => fn());
calls.length = 0;
await press('opt+l');
{
	const s = await screenWhen(x => x.includes(copy.logins.subtitle));
	check('the signed-out Antigravity is chosen', /❯ Antigravity\s+✗ signed out/.test(s), s);
}
await press('enter');
await until(() => calls.includes('start pro antigravity'));
await send(signInOf(agyWaiting));
{
	const s = await screenWhen(x => x.includes('Code from the Antigravity page'));
	check('the Google page is shown in full', s.includes(copy.logins.openPage) && s.replace(/\s+/g, '').includes(AGY_URL), s);
	check('Tab and ctrl+y work on it, and Enter finishes', s.includes(copy.logins.flowFooter.form(true, false)), s);
	check('it isn’t sent to T3’s own window', !s.includes(copy.logins.elsewhere('Laptop').slice(0, 30)), s);
}
// The address wraps onto several rows; a click on any of them opens all of it.
{
	const lines = (await screen()).split('\n');
	const first = lines.findIndex(l => l.includes('https://accounts.example'));
	const row = first + 1;
	check('the address wraps', first !== -1 && !lines[first]!.includes('oauth-callback'), lastFrame);
	const col = lines[row]!.search(/\S/);
	await acted(async () => {
		source.write(`\x1b[<0;${col + 2};${row + 1}M\x1b[<0;${col + 2};${row + 1}m`);
		await new Promise(done => setImmediate(done));
	});
	await until(() => existsSync(opened));
	same('a click on its second row opens the whole address', readFileSync(opened, 'utf8'), AGY_URL);
}
await acted(() => paste('  4/0made-up-code  '));
{
	const s = await screenWhen(x => x.includes('4/0made-up-code'));
	check('a field T3 doesn’t call secret shows what was pasted', s.includes('Code from the Antigravity page 4/0made-up-code'), s);
}
await press('enter');
await until(() => calls.some(x => x.startsWith('fill')));
same('Enter hands T3 the form, trimmed, for this step', calls.at(-1), 'fill pro antigravity flow-1 flow-1 {"code":"4/0made-up-code"}');
await send({phase: 'succeeded', flowId: 'flow-1', message: 'Signed in.', step: null});
await screenWhen(x => x.includes(copy.logins.succeeded));

// A form of more than one field, with no page (made up: T3's schema allows
// one, as its own window does, though no agent here sends one yet): each
// field is asked for in turn, a secret one hidden, and all go together.
await press('enter');
await screenWhen(x => x.includes(copy.logins.subtitle));
calls.length = 0;
await press('enter');
await until(() => calls.some(x => x.startsWith('start')));
await send({phase: 'waiting', flowId: 'flow-1', message: null, step: {kind: 'form', id: 'step-2', url: null, fields: [{name: 'key', label: 'API key', secret: true}, {name: 'region', label: 'Region', secret: false}]}});
{
	const s = await screenWhen(x => x.includes('API key'));
	check('with no page there is nothing to open', !s.includes(copy.logins.openPage) && s.includes(copy.logins.flowFooter.form(false, true)), s);
}
await acted(() => paste('made-up-key'));
{
	const s = await screenWhen(x => x.includes('•'.repeat('made-up-key'.length)));
	check('a secret field is hidden', !s.includes('made-up-key'), s);
}
await press('enter');
{
	const s = await screenWhen(x => x.includes('Region'));
	check('Enter goes on to the next field without sending', !calls.some(x => x.startsWith('fill')) && s.includes(copy.logins.flowFooter.form(false, false)), s);
}
await acted(() => paste('made-up-region'));
await screenWhen(x => x.includes('made-up-region'));
await press('enter');
await until(() => calls.some(x => x.startsWith('fill')));
check('the last field sends them all', /^fill \S+ \S+ flow-1 step-2 /.test(calls.at(-1) ?? '') && calls.at(-1)!.endsWith(' {"key":"made-up-key","region":"made-up-region"}'), JSON.stringify(calls));
await press('esc');
app.unmount();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
