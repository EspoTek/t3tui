// The Usage view (⌘U) with a made-up report and made-up live limits
// (usage-view-data.mts): how each limit is split by machine, what is shown
// when something isn't known, the states while the report is read, and the
// keys. Each step waits for what it changed (acted.mts, until.mts).
//   npx tsx tests/usage-view-test.tsx
import {PassThrough} from 'node:stream';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {useState} from 'react';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import type {Backend, Machine, Snapshot, Usage} from '../src/ui/model.ts';
import type {CollectOptions} from '../src/usage/collect.ts';
import type {UsageReport, WindowRef} from '../src/usage/types.ts';
import {accountOf} from '../src/usage/types.ts';
import type {KeptUsage} from '../src/ui/UsageView.tsx';
import {acted} from './acted.mts';
import {until} from './until.mts';
import {makeReport, makeThreads, makeUsage} from './usage-view-data.mts';

const dir = mkdtempSync('/tmp/t3tui-usage-view-');
const settings = join(dir, 'settings.json');
process.env['T3TUI_SETTINGS'] = settings;
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
const {UsageView} = await import('../src/ui/UsageView.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {copy} = await import('../src/ui/copy.ts');
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const U = await import('../src/usage/model.ts');
const {readerOf} = await import('../src/t3/backend.ts');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const now = Date.now();
const DAY = 24 * 3600_000;
const usage: Usage = makeUsage(now);
const limits = U.limitsOf(usage);
const report = makeReport(now, {windows: U.windowRefs(limits)});
const THREADS = makeThreads();
const limit = (provider: string, label: string) => {
	const l = limits.find(x => x.provider === provider && x.window.label === label);
	if (!l) throw new Error(`no limit ${provider} ${label}`);
	return l;
};

// ---------------------------------------------------------------- the figures
{
	const fable = U.splitOf(report, limit('claude', 'Weekly · Fable'));
	if (fable.state !== 'split') throw new Error(`Fable window not split: ${fable.state}`);
	const pts = (id: string) => {
		const k = fable.cells.get(id);
		return k?.kind === 'pts' ? Number(k.points.toFixed(2)) : k?.kind;
	};
	// desktop $100 and laptop $50 of Fable; Opus, Codex and the rest don't count.
	same('the Fable window counts only Fable: desktop has 2/3 of the 18%', pts('desktop'), 12);
	same('and laptop 1/3', pts('laptop'), 6);
	same('the Fable window is a 7-day window though T3 labels it "Weekly · Fable"', limit('claude', 'Weekly · Fable').span, '7d');
	same('mini, with no Fable use and records from partway through the window, is not known rather than none', pts('mini'), 'nologs');

	const week = U.splitOf(report, limit('claude', '7d'));
	if (week.state !== 'split') throw new Error('Claude 7-day not split');
	const usdOf = (id: string) => {
		const k = week.cells.get(id);
		return k?.kind === 'pts' ? k.usd : k?.kind;
	};
	same('Claude’s 7-day window counts chad_llm’s Claude use on the same account', usdOf('appserver/shop'), 20);
	same('and leaves out billed Anthropic API use, which is on no subscription', week.total, 300 + 100 + 500 + 50 + 9 + 20 + 21);
	same('Hermes’s Claude use counts there, and not its GPT use or OpenCode’s', usdOf('bot-1'), 21);
	same('each model counts toward its account', ([['hermes', 'gpt-6.1-sol'], ['hermes', 'opus'], ['hermes', 'claude-opus-5-5'], ['hermes', 'kimi-k3'], ['codex', 'gpt-6.2-sol'], ['opencode', 'gpt-6.2-sol']] as const).map(([agent, model]) => accountOf({agent, model})), ['codex', 'claude', 'claude', null, 'codex', null]);

	same('a window with nothing used isn’t split', U.splitOf(report, limit('codex', '7d')).state, 'unused');

	// Antigravity's limits come from the relay with the report.
	const relay = U.relayLimitsOf(report.relayLimits, report.readAt);
	same('Antigravity’s limits are the relay’s, weekly first', relay.map(l => `${l.span} ${l.window.model}`), ['7d Gemini', '7d Claude and GPT', '5h Gemini', '5h Claude and GPT']);
	check('marked as read with the report, not live', relay.every(l => l.readAt === report.readAt));
	const notStarted = relay.find(l => l.span === '5h')!;
	same('one with no reset time hasn’t started, and isn’t split', [notStarted.unplaced, U.splitOf(report, notStarted).state], ['noReset', 'unused']);
	check('T3’s windows sent to be split leave Antigravity’s to the relay', !U.windowRefs(limits).some(r => r.account === 'agy'));
	const gemini = U.splitOf(report, relay[0]!);
	const cg = U.splitOf(report, relay[1]!);
	if (gemini.state !== 'split' || cg.state !== 'split') throw new Error('Antigravity windows not split');
	same('the Gemini window counts only Gemini models', gemini.total, 20 + 60);
	same('the Claude and GPT window counts Claude and GPT models, in any case', cg.total, 10 + 5);
	const cgDesktop = cg.cells.get('desktop');
	same('desktop has 2/3 of Claude and GPT’s 30%', cgDesktop?.kind === 'pts' ? Number(cgDesktop.points.toFixed(2)) : cgDesktop?.kind, 20);

	// Model groups.
	const ref = (model: string | null): WindowRef => ({account: 'agy', label: '7d', model, start: 0, resetsAt: 1, usedPct: 1});
	const kept = (model: string | null, names: string[]) => names.filter(n => U.keeps(ref(model), {agent: 'antigravity', model: n, usd: 1, tokens: 1}));
	const names = ['gemini-4-neon', 'Gemini-3-Pro', 'claude-sonnet-4-6', 'gpt-oss-120b', 'kimi-k3'];
	same('a group keeps models with any of its names', kept('Claude and GPT', names), ['claude-sonnet-4-6', 'gpt-oss-120b']);
	same('Gemini keeps Gemini models in any case', kept('Gemini', names), ['gemini-4-neon', 'Gemini-3-Pro']);
	same('no model keeps them all', kept(null, names), names);
	same('Fable keeps Fable alone', [...['claude-fable-5-2', 'claude-opus-5-5']].filter(n => U.keeps({...ref('Fable'), account: 'claude'}, {agent: 'claude', model: n, usd: 1, tokens: 1})), ['claude-fable-5-2']);
	check('and only for agents on the window’s account', !U.keeps(ref('Gemini'), {agent: 'claude', model: 'gemini-4-neon', usd: 1, tokens: 1}));

	// While a source of spend couldn't be read, shares are upper bounds.
	const boundOf = (r: UsageReport, id: string) => {
		const s0 = U.splitOf(r, limit('claude', '7d'));
		if (s0.state !== 'split') throw new Error('not split');
		const k = s0.cells.get(id);
		return k?.kind === 'pts' ? k.bound : k?.kind;
	};
	same('with oldbox missing, laptop’s share is at most what is shown', boundOf(report, 'laptop'), 'upper');
	same('and mini’s, whose records also start partway, isn’t known either way', boundOf(report, 'mini'), 'unknown');
	const allRead = makeReport(now, {windows: U.windowRefs(limits), failed: []});
	same('with every source read, laptop’s share is exact', boundOf(allRead, 'laptop'), 'exact');
	same('and mini’s a lower bound', boundOf(allRead, 'mini'), 'lower');
	same('a source of Antigravity’s limits that fails doesn’t change the shares', boundOf(makeReport(now, {windows: U.windowRefs(limits), failed: ['Antigravity limits']}), 'laptop'), 'exact');
	const w0 = U.splitOf(report, limit('claude', '7d'));
	const w1 = U.splitOf(allRead, limit('claude', '7d'));
	if (w0.state !== 'split' || w1.state !== 'split') throw new Error('not split');
	same('the $ are the same either way', w0.cells.get('laptop'), {...(w1.cells.get('laptop') as object), bound: 'upper'});
	const busy = U.limitsOf([{provider: 'agy', label: 'Antigravity', windows: [{label: '5h', usedPct: 5, resetsAt: null, model: null}]}])[0]!;
	same('one with some use and no reset time isn’t split from figures that can’t be placed', U.splitOf(report, busy), {state: 'unsplit', why: 'unplaced'});
	const odd = U.limitsOf([{provider: 'codex', label: 'Codex', windows: [{label: 'Monthly', usedPct: 5, resetsAt: now + DAY, model: null}]}])[0]!;
	same('nor one whose length T3 doesn’t give', [odd.unplaced, U.splitOf(report, odd).state], ['noLength', 'unsplit']);

	const mini = report.entities.find(e => e.id === 'mini')!;
	const laptop = report.entities.find(e => e.id === 'laptop')!;
	same('days before a machine’s records start are unknown, not $0', U.sumOf([mini], report.days.slice(0, 300)), null);
	check('a stretch that runs from before its records is a lower bound', U.sumOf([mini], U.lastDays(report, 7))?.partial === true);
	same('a year ago nothing is known for any machine', U.sumOf(report.entities, report.days.slice(0, 30)), null);
	check('a machine with records for all of a stretch is the whole figure', U.sumOf([laptop], U.lastDays(report, 7))?.partial === false);
	// Projects: the same split, cut the other way.
	const ps = U.projectsOf(report, THREADS);
	const named = (p: (typeof ps.list)[number]) => p.name || p.kind;
	same('the projects, biggest 7 days first', ps.list.map(named), ['Orchard', 'scratch', 'acme/widget', 'unknown', '~/notes', 'temp', 'shop', 'other/widget', 'none', 'scraper']);
	const project = (name: string) => {
		const p = ps.list.find(q => named(q) === name);
		if (!p) throw new Error(`no project ${name}`);
		return p;
	};
	for (const days of [1, 7, 30, 365]) {
		const total = U.sumOf(report.entities, U.lastDays(report, days))!.usd;
		const rows = ps.list.reduce((n, p) => n + (U.projectSum(report, ps, p, U.lastDays(report, days))?.usd ?? 0), 0);
		check(`the projects’ $ over ${days} days add up to the machines’`, Math.abs(total - rows) < 1e-6, `${rows} of ${total}`);
	}
	for (const l of [...limits, ...relay].filter(q => q.window.usedPct > 0)) {
		const s0 = U.splitOf(allRead, l);
		if (s0.state !== 'split') throw new Error('not split');
		const points = ps.list.map(p => U.projectCell(allRead, U.projectsOf(allRead, []), p, s0)).reduce((n, k) => n + (k.kind === 'pts' ? k.points : 0), 0);
		check(`the projects’ points of ${l.accountLabel} ${l.window.label} ${l.window.model ?? ''} add up to what is used`, Math.abs(points - l.window.usedPct) < 1e-6, `${points} of ${l.window.usedPct}`);
	}
	const cell = (r: UsageReport, name: string, l: (typeof limits)[number]) => {
		const of = U.projectsOf(r, THREADS);
		return U.projectCell(r, of, of.list.find(q => named(q) === name)!, U.splitOf(r, l));
	};
	const orchard = cell(report, 'Orchard', limit('claude', 'Weekly · Fable'));
	same('a per-model window counts only that model for a project too: half of desktop’s $100 and of laptop’s $50', orchard.kind === 'pts' && [orchard.usd, Number(orchard.points.toFixed(2)), orchard.bound], [75, 9, 'either']);
	const thread = project('scratch').members[0]!;
	same('a missing source leaves a project’s $ a lower bound, and its share could go either way; a thread lives on one machine, so its $ stand and its share is at most what is shown', [U.projectSum(report, ps, project('Orchard'), U.lastDays(report, 1))?.partial, U.projectSum(report, ps, thread, U.lastDays(report, 1))?.partial, (k => k.kind === 'pts' && k.bound)(U.projectCell(report, ps, thread, U.splitOf(report, limit('claude', '7d'))))], [true, false, 'upper']);
	same('an unused window isn’t split by project', cell(report, 'Orchard', limit('codex', '7d')).kind, 'unused');
	same('one whose records start partway is a lower bound with every source read', (k => k.kind === 'pts' && k.bound)(cell(allRead, 'other/widget', limit('claude', '7d'))), 'lower');
	same('and could be bigger or smaller while one is missing', (k => k.kind === 'pts' && k.bound)(cell(report, 'other/widget', limit('claude', '7d'))), 'either');
	same('use with no folder has its part of a limit too: Hermes’s $21 of Claude', (k => k.kind === 'pts' && k.usd)(cell(report, 'none', limit('claude', '7d'))), 21);
	check('an app joins the repo of its name, with its server as the machine', project('shop').remote === 'acme/shop' && project('shop').parts.map(p => p.label).sort().join() === 'appserver,mini', JSON.stringify(project('shop').parts.map(p => p.label)));
	same('billed use is in no project’s $', U.projectSum(report, ps, project('shop'), U.lastDays(report, 1), U.isBilled)?.usd, 1.25);
	same('a scratch thread is named by its T3 title when t3tui has it, otherwise by its folder’s words', project('scratch').members.map(m => m.name), ['Garden beds for spring', 'sort the seed tins']);

	// laptop's folders couldn't be read at all, and desktop's Codex doesn't add up.
	const part = makeReport(now, {windows: U.windowRefs(limits), failed: [], unfoldered: {laptop: [{agents: ['claude', 'codex', 'antigravity'], error: 'no git'}], desktop: [{agents: ['codex'], error: 'off'}]}});
	const pp = U.projectsOf(part, []);
	same('use that couldn’t be split by folder is a row of its own', pp.unread?.parts.map(p => [p.label, U.sumOf([p], U.lastDays(part, 1))?.usd]), [['desktop', 4], ['laptop', 63]]);
	const sum7 = pp.list.reduce((n, p) => n + (U.projectSum(part, pp, p, U.lastDays(part, 7))?.usd ?? 0), 0);
	check('so the rows still add up', Math.abs(sum7 - U.sumOf(part.entities, U.lastDays(part, 7))!.usd) < 1e-6, String(sum7));
	const bounds = (name: string) => (k => k.kind === 'pts' && k.bound)(cell(part, name, limit('claude', '7d')));
	same('every project may have more than it shows, and that row is exact', [bounds('Orchard'), bounds('unread')], ['lower', 'exact']);
	same('in $ as well', [U.projectSum(part, pp, pp.list.find(p => p.name === 'Orchard')!, U.lastDays(part, 7))?.partial, U.projectSum(part, pp, pp.unread!, U.lastDays(part, 7))?.partial], [true, false]);

	same('groups are sorted by usage highest first', U.groupsOf(report).map(g => g.group), ['Workstations', 'Apps', 'Bots', 'Other']);
	same('entities within each group are sorted by usage highest first', U.groupsOf(report)[0]!.entities.map(e => e.id), ['laptop', 'desktop', 'mini']);
}

// ---------------------------------------------------------------- the machine usage is read on
{
	type E = {id: string; local: boolean; state: {state: string}};
	const env = (id: string, local: boolean, state: string): E => ({id, local, state: {state}});
	const shell = (e: E): Reader => ({label: e.id, ssh: e.local ? null : `${e.id}.example`});
	const pick = (envs: E[]) => readerOf(envs, shell);
	same('this machine when its T3 is up', pick([env('here', true, 'ready'), env('first', false, 'ready')]), {label: 'here', ssh: null});
	same('otherwise the first linked machine that is up, in the order of the links', pick([env('here', true, 'error'), env('first', false, 'connecting'), env('second', false, 'ready'), env('third', false, 'ready')]), {label: 'second', ssh: 'second.example'});
	same('this machine first wherever it is listed', pick([env('first', false, 'ready'), env('here', true, 'ready')]).label, 'here');
	let thrown = '';
	try {
		pick([env('here', true, 'connecting'), env('first', false, 'error')]);
	} catch (e) {
		thrown = (e as Error).message;
	}
	same('with none up it says so', thrown, copy.usage.noReader);
}

// ---------------------------------------------------------------- the view
const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
const keyOf: Record<string, [string, Key]> = {
	'meta+u': ['u', K({meta: true})],
	enter: ['', K({return: true})],
	esc: ['', K({escape: true})],
	tab: ['', K({tab: true})],
	up: ['', K({upArrow: true})],
	down: ['', K({downArrow: true})],
	left: ['', K({leftArrow: true})],
	right: ['', K({rightArrow: true})],
};

type Read = (o: CollectOptions) => Promise<UsageReport>;
type Reader = CollectOptions['reader'];
// The machine reads run on, unless a check says otherwise: this one.
const STUDIO: Reader = {label: 'studio', ssh: null};
// The view alone, or (with no `read`) the whole workspace, which opens it with
// ⌘U and /usage, with no machine up to read on.
const start = async (read: Read | null, kept: UsageReport | null = null, pickReader: () => Reader = () => STUDIO, W = 140, H = 40, refreshUsage: (fresh: boolean) => Promise<Usage> = async () => usage) => {
	const {bus, dispatch} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	out.on('data', (d: Buffer) => term.write(d));
	let closed = 0;
	// Keeps the last report as the workspace does.
	const Host = () => {
		const [last, setLast] = useState<KeptUsage | null>(kept && {report: kept, reader: STUDIO.label});
		return <UsageView width={W} height={H} usage={usage} threads={THREADS} kept={last} onRead={setLast} read={read!} pickReader={pickReader} refreshUsage={refreshUsage} onClose={() => closed++} />;
	};
	const MINI: Machine = {id: 'local', environmentId: 'env-mini', name: 'mini', local: true, online: true, connecting: false, listed: true};
	const snap: Snapshot = {connection: {state: 'ready', detail: null}, machines: [MINI], machinesListed: true, projects: [], threads: [], details: {}, aside: null, usage, models: {local: []}, modelless: {local: []}, logins: {}, outputs: new Map(), repos: {}};
	const known: Partial<Backend> = {snapshot: () => snap, subscribe: () => () => {}, openThread: () => {}, readOutputs: () => {}, findRepos: () => {}, agentCommands: () => [], usageReader: () => {
		throw new Error(copy.usage.noReader);
	}};
	const backend = new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
	let app!: Instance;
	await acted(() => {
		app = render(
			<KeyBusContext.Provider value={bus}>
				{read ? (
					<Host />
				) : (
					<BackendContext.Provider value={backend}>
						<Workspace width={W} height={H} session={{resume: null, release: null, leftover: null}} />
					</BackendContext.Provider>
				)}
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
		type: async (text: string) => {
			for (const ch of text) await acted(() => dispatch(ch, noKey, () => {}));
			await app.waitUntilRenderFlush();
		},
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
		closed: () => closed,
		stop: () => app.unmount(),
	};
};
const lineWith = (s: string, ...parts: string[]) => s.split('\n').find(l => parts.every(p => l.includes(p))) ?? '';
const summaryShown = (s: string) => s.includes(copy.usage.summary.title);

{
	// No T3 machine is up to read on: it says so, reads nothing, and r asks
	// again, reading once one is up.
	let reads = 0;
	let up = false;
	let asked = 0;
	const ui = await start(
		async () => (reads++, report),
		null,
		() => {
			asked++;
			if (!up) throw new Error(copy.usage.noReader);
			return STUDIO;
		},
	);
	const s = await ui.screenWhen(x => x.includes(copy.usage.noReaderTitle));
	check('with no machine up to read on it says so', s.includes(copy.usage.noReaderTitle) && s.includes(copy.usage.noReader.slice(0, 40)), s);
	same('and reads nothing', reads, 0);
	up = true;
	await ui.press('r');
	const later = await ui.screenWhen(summaryShown);
	check('r asks for a machine again, and reads on it once one is up', summaryShown(later) && asked === 2 && reads === 1, later);
	await ui.press('esc');
	same('esc closes it', ui.closed(), 1);
	ui.stop();
}
{
	// In the workspace: ⌘U (⌥U outside the app) opens the view over the whole
	// window and closes it again, and so does /usage. No machine is up, so
	// nothing is read over ssh.
	const ui = await start(null);
	const open = (s: string) => s.includes(copy.usage.noReaderTitle);
	check('the view isn’t open to start with', !open(await ui.screen()));
	await ui.press('meta+u');
	const s = await ui.screenWhen(open);
	check('⌘U opens the Usage view', open(s), s);
	check('over the whole window, from its first row', s.split('\n')[0]!.startsWith(` ${copy.usage.title}`), s.split('\n')[0]);
	await ui.press('meta+u');
	const closed = await ui.screenWhen(x => !open(x));
	check('⌘U again closes it', !open(closed), closed);
	await ui.type('/usage');
	await ui.press('enter');
	const again = await ui.screenWhen(open);
	check('/usage opens it too', open(again), again);
	await ui.press('esc');
	const gone = await ui.screenWhen(x => !open(x));
	check('and esc closes it', !open(gone), gone);
	ui.stop();
}
{
	// While it is read: the live limits at once, and each source's progress.
	let finish!: (r: UsageReport) => void;
	let asked: CollectOptions | null = null;
	const ui = await start(o => {
		asked = o;
		return new Promise(done => (finish = done));
	});
	const first = await ui.screenWhen(x => x.includes(copy.usage.reading.limits));
	check('the live limits show while the report is read', lineWith(first, 'Claude 7-day', '40%') !== '' && lineWith(first, 'Codex 7-day', '0%') !== '', first);
	check('saying Antigravity’s come with the report', first.includes(copy.usage.reading.relayLater), first);
	check('before the sources file is read it says on which machine', first.includes(copy.usage.reading.asking('studio')), first);
	check('and the line under the tabs names it too', first.includes('Reading on studio'), first);
	const o = asked as CollectOptions | null;
	if (!o) throw new Error('read was never called');
	same('it reads on the machine the backend picked', o.reader, STUDIO);
	same('for a year of days', o.days, 365);
	same('splitting every window T3 gives a reset for', (await o.getWindows()).map(w => `${w.account} ${w.label}`), ['claude 7d', 'claude Weekly · Fable', 'claude 5h', 'codex 7d']);
	await acted(() =>
		o.onProgress([
			{name: 'desktop', state: 'done', detail: null},
			{name: 'laptop', state: 'reading', detail: null},
			{name: 'oldbox', state: 'failed', detail: 'ssh timed out'},
		]),
	);
	const mid = await ui.screenWhen(x => x.includes('oldbox'));
	check('each source’s progress shows as it changes', lineWith(mid, 'desktop', copy.usage.reading.state.done) !== '' && lineWith(mid, 'oldbox', 'ssh timed out') !== '', mid);
	check('with how many are read', mid.includes(copy.usage.reading.count(2, 3).trim()) && mid.includes('Reading on studio, 2 of 3 sources checked'), mid);
	await acted(() => finish(report));
	const s = await ui.screenWhen(summaryShown);
	check('then the summary', summaryShown(s), s);
	check('saying when and on which machine it was read', s.includes(copy.usage.readOn('studio', '')), s);
	ui.stop();
}
{
	// A read that fails shows why, and r tries again.
	let n = 0;
	const ui = await start(async () => {
		n++;
		if (n === 1) throw new Error('studio: the sources file ~/.config/t3tui/usage-sources.json is missing');
		return report;
	});
	const s = await ui.screenWhen(x => x.includes(copy.usage.failedTitle('studio')));
	check('a read that fails says so, with the error', s.includes('usage-sources.json is missing'), s);
	await ui.press('r');
	const again = await ui.screenWhen(summaryShown);
	check('r reads again', summaryShown(again) && n === 2, again);
	ui.stop();
}
{
	// A kept report shows at once, with no read, and r reads again.
	let reads = 0;
	const ui = await start(async () => (reads++, report), report);
	const s = await ui.screenWhen(summaryShown);
	same('a report kept from before shows at once, without reading', reads, 0);

	check('the summary has a row per machine with its points of each limit, as upper bounds while oldbox is missing', lineWith(s, 'desktop', '≤16.0', '≤12.0') !== '', lineWith(s, 'desktop'));
	check('saying why on one line, naming it', s.includes(copy.usage.failedLine(['oldbox']).slice(0, 80)), s);
	check('a share that could go either way is marked ?', lineWith(s, 'mini', '?') !== '', lineWith(s, 'mini'));
	check('a used row with each limit’s %, Antigravity’s from the relay included', lineWith(s, copy.usage.summary.used, '40%', '18%', '80%', '30%') !== '', s);
	check('with columns for Antigravity’s limits', lineWith(s, 'Claude', 'Antigravity') !== '' && lineWith(s, '7d Fable', '7d Gemini', '7d C+GPT') !== '', s);
	check('noted as read with the report, not live', s.includes(copy.usage.summary.relayLimits('TIME').split('TIME')[0]!), s);
	check('and the $ as they were, with no bound', lineWith(s, 'laptop', '$441') !== '' && !lineWith(s, 'laptop').includes('≤$'), lineWith(s, 'laptop'));
	check('failed sources are flagged on the summary', lineWith(s, '≤', 'oldbox', 'missing') !== '', s);
	check('and on the line under the tabs', s.includes(copy.usage.failedCount(1)), s);
	check('an unpriced model is tokens only', s.includes('gemini-hydro-preview') && s.includes('Tokens only'), s);
	check('billed use is apart, as real money', s.includes(copy.usage.billedLong), s);
	check('there are no sparklines anywhere', !/[▂▃▄▅▆▇]/.test(s), s);

	const rowIndex = (name: string) => s.split('\n').findIndex(l => new RegExp(`(?:^|[▌ ])${name}\\b`).test(l));
	check('machines and groups on the summary are sorted highest usage first', rowIndex('laptop') > 0 && rowIndex('laptop') < rowIndex('desktop') && rowIndex('desktop') < rowIndex('mini') && rowIndex('Apps') < rowIndex('Bots'), s);
	// ↓ and enter open the second row (desktop, after highest-usage laptop) on Machines.
	await ui.press('down', 'enter');
	const d = await ui.screenWhen(x => x.includes(copy.usage.machine.shareTitle));
	check('↓ and enter open the chosen machine on Machines', d.includes('desktop · Workstations'), d.split('\n').slice(4, 6).join('\n'));
	check('an unused window shows “nothing used yet”', lineWith(d, 'Codex 7-day', copy.usage.nothingUsedYet) !== '', d);
	check('and its Fable share counts only its $100 of Fable', lineWith(d, 'Claude 7-day Fable', '≤12.0 of 18%', '$100') !== '', lineWith(d, 'Claude 7-day Fable'));
	check('and its Claude and GPT share in Antigravity', lineWith(d, 'Antigravity 7-day Claude and GPT', '≤20.0 of 30%', '$10') !== '', lineWith(d, 'Antigravity 7-day Claude'));
	await ui.press('up');
	const m = await ui.screenWhen(x => x.includes('laptop · Workstations'));
	check('↑ shows the highest-usage machine before it', m.includes('laptop · Workstations'));
	check('the per-model window counts only that model’s use for laptop', lineWith(m, 'Claude 7-day Fable', '≤6.0 of 18%', '$50') !== '', lineWith(m, 'Claude 7-day Fable'));
	await ui.press('down', 'down');
	const mini = await ui.screenWhen(x => x.includes('mini · Workstations'));
	check('a machine whose records start this week has its 30 days as a lower bound', /30 days ≥\$/.test(mini), lineWith(mini, 'Spend'));
	await ui.press('esc');
	const back = await ui.screenWhen(summaryShown);
	check('esc on Machines goes back to the summary', summaryShown(back));
	same('rather than closing the view', ui.closed(), 0);

	// Projects.
	await ui.press('3');
	const projects = await ui.screenWhen(x => x.includes(copy.usage.projects.title));
	check('3 opens Projects, a row per project with its points and its $ for 7 days', lineWith(projects, 'Orchard', '~9.0', '≥$382') !== '', lineWith(projects, 'Orchard') || projects);
	check('with the same Used row as the summary', lineWith(projects, copy.usage.summary.used, '40%', '18%', '80%', '30%') !== '', projects);
	check('and a gauge for each limit', lineWith(projects, copy.usage.summary.pace, '█', '░') !== '', projects);
	check('two repos of one name show their owners', projects.includes('acme/widget') && projects.includes('other/widget'), projects);
	check('it says whose use is in no project', projects.includes(copy.usage.projects.noneLine(copy.usage.projects.about.none(['Hermes', 'OpenCode']))), projects);
	check('and that a missing source’s use is left out', projects.includes(copy.usage.projects.failedLine(['oldbox']).slice(0, 80)), projects);
	await ui.press('enter');
	const first = await ui.screenWhen(x => x.includes(copy.usage.machine.shareTitle));
	check('enter opens the project', lineWith(first, 'Orchard', 'acme/orchard', '1 of 9') !== '', first);
	check('with its share of each limit', lineWith(first, 'Claude 7-day Fable', '~9.0 of 18%', '$75') !== '', lineWith(first, 'Claude 7-day Fable'));
	check('and never says it used none of a limit while a source is missing', !first.includes('none of the'), first);
	check('its machines, biggest first', first.indexOf(copy.usage.projects.machinesTitle) > 0 && first.indexOf('laptop', first.indexOf(copy.usage.projects.machinesTitle)) < first.indexOf('desktop', first.indexOf(copy.usage.projects.machinesTitle)), first);
	check('its models, with the unpriced one as tokens only', lineWith(first, 'claude-opus-5-5', 'Claude Code') !== '' && lineWith(first, 'gemini-hydro-preview', 'tokens only') !== '', first);
	check('and its spend by day', first.includes(copy.usage.machine.byDay(30)), first);
	await ui.press('tab');
	check('tab there shows weeks', (await ui.screenWhen(x => x.includes('Spend by week'))).includes('Spend by week'));
	await ui.press('down');
	const second = await ui.screenWhen(x => x.includes('2 of 9'));
	check('↓ goes to the next project, passing over Scratch threads, which opens as a list', lineWith(second, 'acme/widget', '2 of 9') !== '', second);
	await ui.press('esc');
	await ui.screenWhen(x => x.includes(copy.usage.projects.title));
	same('esc goes back to the projects rather than closing the view', ui.closed(), 0);
	await ui.press('up', 'enter');
	const scratch = await ui.screenWhen(x => x.includes(copy.usage.projects.threadsSubtitle));
	check('Scratch threads open as a row per thread, biggest first', scratch.indexOf('Garden beds for spring') > 0 && scratch.indexOf('Garden beds for spring') < scratch.indexOf('sort the seed tins'), scratch);
	check('each with its points and $', lineWith(scratch, 'Garden beds for spring', '≤3.0', '$81') !== '', lineWith(scratch, 'Garden beds for spring'));
	await ui.press('esc');
	await ui.screenWhen(x => x.includes(copy.usage.projects.title));

	// Tabs: numbers and ←/→.
	await ui.press('4');
	const spend = await ui.screenWhen(x => x.includes(copy.usage.spend.title('days', 31)) || x.includes('By day, last'));
	check('4 opens Spend', spend.includes('By day, last'), spend);
	await ui.press('tab', 'tab');
	const monthsShown = await ui.screenWhen(x => x.includes('By month'));
	// Ten months ago no machine kept records.
	const old = new Date(now - 300 * DAY).toLocaleDateString('en-AU', {month: 'short', year: 'numeric'});
	const row = lineWith(monthsShown, old);
	check('a month before any records is not known, never $0', row.includes('—') && !row.includes('$'), row || monthsShown);
	await ui.press('right');
	const models = await ui.screenWhen(x => x.includes('Models, last'));
	check('→ moves to Models, 30 days to start with', models.includes(copy.usage.models.title(30)), models);
	await ui.press('tab');
	const ninety = await ui.screenWhen(x => x.includes(copy.usage.models.title(90)));
	check('tab there moves to 90 days', ninety.includes(copy.usage.models.title(90)));
	check('billed models are apart on Models too', ninety.includes(copy.usage.models.billed));
	await ui.press('right');
	const sources = await ui.screenWhen(x => x.includes(copy.usage.sources.readWith));
	check('failed sources are listed on Sources with their error in full', lineWith(sources, 'oldbox', copy.usage.sources.failed) !== '' && sources.includes('oldbox: ssh: connect to host oldbox port 22: Connection timed out'), sources);
	check('Sources says OpenCode counts toward no limit', sources.includes(copy.usage.sources.noLimit(['OpenCode'])), sources);
	check('and Hermes, which counts, isn’t named there', !sources.includes('Which account Hermes'), sources);
	check('Antigravity’s limits are listed there as read with the report', lineWith(sources, 'Antigravity 7-day Gemini', '80%', 'read at') !== '' && lineWith(sources, 'Antigravity 7-day Claude and GPT', '30%') !== '', sources);
	check('one nothing has used reads as not started', lineWith(sources, 'Antigravity 5-hour Gemini', copy.usage.notStarted) !== '', sources);
	check('T3’s are live', lineWith(sources, 'Claude 7-day', copy.usage.sources.live) !== '', sources);
	check('and names a source read with no records', sources.includes(copy.usage.sources.quiet(['nas'])), sources);
	check('the agy-limits entry is listed as a source that reads the limits, not a machine with history', lineWith(sources, 'Antigravity limits', copy.usage.sources.agyNote) !== '' && !lineWith(sources, 'Antigravity limits').includes(copy.usage.sources.noRecords), lineWith(sources, 'Antigravity limits'));
	await ui.press('left', 'left', 'left', 'left', 'left');
	const wrapped = await ui.screenWhen(summaryShown);
	check('← steps back to the summary', summaryShown(wrapped));

	await ui.press('r');
	await until(() => reads === 1);
	same('r reads the report again', reads, 1);
	await ui.screenWhen(x => x.includes(copy.usage.readOn('studio', '')));
	await ui.press('esc');
	same('esc on the summary closes the view', ui.closed(), 1);
	ui.stop();
}
{
	// agy couldn't read Antigravity's limits: said with its error, and the
	// machines' shares stay exact, since no spend is missing.
	const r = makeReport(now, {windows: U.windowRefs(limits), failed: [], agy: 'failed'});
	const ui = await start(async () => r, r);
	const s = await ui.screenWhen(summaryShown);
	check('a failed read of Antigravity’s limits is said, with its error', s.includes(copy.usage.agyFailed('Antigravity limits', 'ssh: connect').slice(0, 60)), s);
	check('and leaves the shares exact', lineWith(s, 'laptop', '22.0') !== '' && !lineWith(s, 'laptop').includes('≤') && !s.includes(copy.usage.failedLine(['Antigravity limits']).slice(0, 20)), lineWith(s, 'laptop'));
	check('with no Antigravity columns', !lineWith(s, copy.usage.summary.title).includes('Antigravity'), lineWith(s, copy.usage.summary.title));
	await ui.press('6');
	const src = await ui.screenWhen(x => x.includes(copy.usage.sources.readWith));
	check('Sources lists it as failed, with its error', lineWith(src, 'Antigravity limits', copy.usage.sources.failed) !== '' && src.includes('Antigravity limits: ssh: connect to host'), src);
	ui.stop();
}
{
	// A machine whose folders couldn't be read, with its totals fine.
	const r = makeReport(now, {windows: U.windowRefs(limits), failed: [], unfoldered: {laptop: [{agents: ['claude', 'codex', 'antigravity'], error: 'git rev-parse in /x ended with 128'}]}});
	const ui = await start(async () => r, r);
	const s = await ui.screenWhen(summaryShown);
	check('a failed split by folder leaves the summary as it was', lineWith(s, 'laptop', '22.0', '$441') !== '', lineWith(s, 'laptop'));
	await ui.press('3');
	const p = await ui.screenWhen(x => x.includes(copy.usage.projects.title));
	check('Projects says whose use isn’t split, and why', p.includes('The use on laptop couldn’t be split by project'), p);
	check('and gives that use its own row, with the others as lower bounds', lineWith(p, copy.usage.projects.kinds.unread, '22.0', '$441') !== '' && lineWith(p, 'Orchard', '≥').includes('≥$'), p);
	await ui.press('6');
	const src = await ui.screenWhen(x => x.includes(copy.usage.sources.readWith));
	check('Sources marks it on the machine, with the whole error', lineWith(src, 'laptop', copy.usage.sources.foldersFailed) !== '' && src.replace(/\s+/g, ' ').includes('git rev-parse in /x ended with 128'), src);
	ui.stop();
}
{
	// No agy-limits entry in the sources file.
	const r = makeReport(now, {windows: U.windowRefs(limits), agy: 'not set up'});
	const ui = await start(async () => r, r);
	const s = await ui.screenWhen(summaryShown);
	check('with no agy-limits entry the summary says how to set it up', s.includes(copy.usage.agyNotSetUp), s);
	await ui.press('6');
	const src = await ui.screenWhen(x => x.includes(copy.usage.sources.readWith));
	check('and so does Sources', src.includes(copy.usage.agyNotSetUp), src);
	ui.stop();
}
{
	// A window that is used while no machine read logged any of it says so,
	// rather than showing everyone at none of it.
	const quiet = structuredClone(report);
	const gem = quiet.windows.find(w => w.window.account === 'agy' && w.window.model === 'Gemini')!;
	gem.byEntity = {};
	const ui = await start(async () => quiet, quiet);
	const s = await ui.screenWhen(summaryShown);
	check('a used window no machine logged any use of says so', s.includes(copy.usage.summary.unlogged(['Antigravity 7-day Gemini'])), s);
	ui.stop();
}
{
	// A window read before this one began isn't split from the old figures.
	const old = makeReport(now, {windows: U.windowRefs(U.limitsOf(makeUsage(now - 7 * DAY)))});
	const fable = U.splitOf(old, limit('claude', 'Weekly · Fable'));
	same('a report read in an earlier window isn’t used to split this one', fable.state === 'unsplit' ? fable.why : fable.state, 'notRead');
}

{
	// On a cold read, the same snapshot can be explored while slower
	// machines are pending. A pending machine hasn't failed.
	let opts!: CollectOptions;
	let finish!: (r: UsageReport) => void;
	const ui = await start(o => {
		opts = o;
		return new Promise(done => (finish = done));
	});
	const partial = makeReport(now, {windows: U.windowRefs(limits), failed: []});
	partial.pending = ['another'];
	await acted(() => opts.onProgress([{name: 'another', state: 'reading', detail: null}], partial));
	const s = await ui.screenWhen(summaryShown);
	check('results are usable before the slowest source, with bounded shares', s.includes(copy.usage.reading.partial) && s.includes('Still reading another') && lineWith(s, 'desktop', '≤16.0') !== '', s);
	await ui.press('3');
	const p = await ui.screenWhen(x => x.includes(copy.usage.projects.title));
	check('pending project spend is a lower bound', lineWith(p, 'Orchard', '≥$382') !== '', p);
	await acted(() => finish(report));
	const final = await ui.screenWhen(x => x.includes(copy.usage.readOn('studio', '')));
	check('the completed read replaces partial figures on the same tab', final.includes(copy.usage.projects.title) && !final.includes(copy.usage.reading.partial), final);
	ui.stop();
}
{
	let reads = 0;
	let finish!: (r: UsageReport) => void;
	const mode: boolean[] = [];
	const ui = await start(o => {
		reads++;
		void o.getWindows();
		return new Promise(done => (finish = done));
	}, {...report, readAt: now - 61_000}, () => STUDIO, 80, 20, async fresh => (mode.push(fresh), usage));
	const s = await ui.screenWhen(x => summaryShown(x) && x.includes('Refreshing…'));
	check('an old report stays readable while refreshed, even at 80×20', s.includes('desktop') && s.includes('laptop') && s.includes('mini') && s.includes('esc close'), s);
	same('an old report refreshes automatically', mode, [false]);
	await ui.press('r', 'r');
	same('keypresses during a refresh cannot start another one', reads, 1);
	await acted(() => finish(report));
	await ui.screenWhen(x => summaryShown(x) && !x.includes('Refreshing…'));
	await ui.press('r');
	same('a manual refresh asks T3 to bypass its cache', mode, [false, true]);
	ui.stop();
}
{
	const old = structuredClone(report);
	old.windows.find(w => w.window.model === 'Fable')!.window.usedPct = 9;
	let signal!: AbortSignal;
	const ui = await start(o => {
		signal = o.signal;
		return new Promise(() => {});
	}, old);
	const s = await ui.screenWhen(x => x.includes('Refreshing…'));
	check('a changed live limit refreshes immediately and hides just its old split', lineWith(s, 'Used', '18%') !== '' && lineWith(s, 'desktop', '≤16.0') !== '' && !lineWith(s, 'desktop').includes('≤6.0'), s);
	ui.stop();
	await until(() => signal.aborted);
	check('unmount cancels the refresh', signal.aborted);
}
{
	const yesterday = makeReport(now - DAY, {windows: U.windowRefs(limits)});
	const ui = await start(() => new Promise(() => {}), yesterday);
	const s = await ui.screenWhen(x => x.includes('Reading on studio'));
	check('the previous day is never presented as today', !summaryShown(s) && s.includes(copy.usage.reading.limits), s);
	ui.stop();
}
{
	// A single machine timing out is different from losing the reader.
	// Once the other machines finish, the old figures must leave every total.
	const awake = makeReport(now, {windows: U.windowRefs(limits), failed: []});
	const asleep = makeReport(now, {windows: U.windowRefs(limits), failed: ['laptop']});
	asleep.entities = asleep.entities.filter(e => e.source !== 'laptop');
	asleep.folders = asleep.folders.filter(f => f.entity !== 'laptop');
	for (const split of asleep.windows) {
		delete split.byEntity.laptop;
		delete split.countedFrom.laptop;
	}
	let next = asleep;
	const ui = await start(async () => next, awake);
	const before = await ui.screenWhen(summaryShown);
	check('an awake machine contributes its spend', lineWith(before, 'laptop', '$441') !== '', before);
	await ui.press('r');
	const during = await ui.screenWhen(s => s.includes(copy.usage.failedLine(['laptop'])));
	check('a timed-out machine leaves the report and bounds the remaining shares', !during.includes('$441') && lineWith(during, 'desktop', '≤') !== '', during);
	next = awake;
	await ui.press('r');
	const after = await ui.screenWhen(s => lineWith(s, 'laptop', '$441') !== '');
	check('the next successful read restores the machine and its shares', !lineWith(after, 'desktop').includes('≤') && !after.includes(copy.usage.failedCount(1)), after);
	ui.stop();
}
{
	const ui = await start(async () => {throw new Error('source file missing')}, {...report, readAt: now - 61_000});
	const s = await ui.screenWhen(x => x.includes('source file missing'));
	check('a failed refresh keeps the old timestamp and reports the failure', s.includes(copy.usage.readOn('studio', '')) && summaryShown(s), s);
	ui.stop();
}
{
	// Disk cache round-trips completed reports and ignores partial ones.
	const {loadUsageCache, saveUsageCache} = await import('../src/usage/cache.ts');
	same('disk cache starts empty', loadUsageCache(), null);
	await saveUsageCache({reader: 'studio', report});
	same('disk cache reloads a completed report immediately', loadUsageCache()?.report.readAt, report.readAt);
	await saveUsageCache({reader: 'studio', report: {...report, pending: ['laptop']}});
	same('disk cache ignores a partial report', loadUsageCache(), null);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
