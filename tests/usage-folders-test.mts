// The split of a machine's use by folder, behind the Usage view's Projects
// tab. The helper that reads it (src/usage/folders.ts) runs here as it does on
// a source, through every shell on the way, over a made-up home folder: logs
// of Claude Code, Codex (one compressed) and Antigravity, real git repos, and
// a stand-in ccusage that adds up what those logs say. Then whole reads over
// that home (the folders agree with the totals, don't, and can't be read), and
// how folders become projects.
//   npx tsx tests/usage-folders-test.mts
import {execFileSync, spawn} from 'node:child_process';
import {chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {zstdCompressSync} from 'node:zlib';
import {LOG, logAsk} from '../src/pages/log.ts';
import type {Thread} from '../src/ui/model.ts';
import {collectUsage} from '../src/usage/collect.ts';
import {ccusageSourceCommand, folderMismatch, parseCcusageSource, type Cut, type FolderRead} from '../src/usage/folders.ts';
import {projectsOf} from '../src/usage/model.ts';
import {onReader, spawnOnReader} from '../src/usage/shell.ts';
import {dateIn} from '../src/usage/time.ts';
import type {Entity, FolderInfo, ModelSpend, UsageReport, WindowRef} from '../src/usage/types.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name: string, fn: () => unknown, says: string) => {
	try {
		fn();
		check(name, false, 'did not throw');
	} catch (e) {
		check(name, (e as Error).message.includes(says), `threw ${(e as Error).message}`);
	}
};

// ---- a made-up machine ---------------------------------------------------------

const root = mkdtempSync(join(tmpdir(), 't3tui-folders-test-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
const temp = join(root, 'tmp'); // where the helper makes its temporary folders
for (const d of [home, bin, temp, join(home, '.config', 't3tui')]) mkdirSync(d, {recursive: true});
const script = (name: string, text: string) => {
	writeFileSync(join(bin, name), text);
	chmodSync(join(bin, name), 0o755);
};
script('login-shell', `#!/usr/bin/env bash\n[ "$1" = -lc ] || exit 2\nexec bash -c "$2"\n`);
script('hostname', '#!/usr/bin/env bash\necho this-box\n');
// npx: \`npx -y ccusage@… <args>\` and \`npx -y -p ccusage@… -c <command>\`.
script('npx', `#!/usr/bin/env bash\nif [ "$2" = -p ]; then exec sh -c "$5"; fi\nshift 2\nexec ccusage "$@"\n`);
// ccusage, with the same flags and output: it adds up the {day, model, usd}
// in each log under HOME. It refuses to run with its telemetry on, or with the prices it
// was built with, which has none for a model newer than itself. A
// ~/extra-codex file adds dollars to the Codex total that no folder has.
script(
	'ccusage',
	`#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
if (process.env.CCUSAGE_TELEMETRY_DISABLED !== '1' || process.env.DO_NOT_TRACK !== '1') { console.error('telemetry is on'); process.exit(9); }
if (!process.argv.includes('--no-offline') || process.argv.includes('--offline')) { console.error('not the live prices'); process.exit(8); }
const args = process.argv.slice(2), since = args[args.indexOf('--since') + 1], H = process.env.HOME;
const under = d => fs.existsSync(d) ? fs.readdirSync(d, {recursive: true}).map(f => path.join(d, f)).filter(f => fs.statSync(f).isFile()) : [];
const uses = f => (f.endsWith('.zst') ? zlib.zstdDecompressSync(fs.readFileSync(f)) : fs.readFileSync(f)).toString().split('\\n').filter(Boolean).map(l => JSON.parse(l).use).filter(u => u && u.day.replaceAll('-', '') >= since);
const breakdown = us => us.map(u => ({modelName: u.model, inputTokens: u.tokens, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: u.usd ?? 0}));
const days = us => [...new Set(us.map(u => u.day))].sort();
const projects = path.join(H, '.claude', 'projects');
const all = us => ({totalCost: 0, ...(us.some(u => u.usd === null) ? {unpricedModels: [...new Set(us.filter(u => u.usd === null).map(u => u.model))]} : {})});
if (args[0] === 'claude') {
	const by = {};
	for (const f of under(projects)) { const name = path.relative(projects, f).split(path.sep)[0]; (by[name] ??= []).push(...uses(f)); }
	const used = Object.entries(by).filter(([, us]) => us.length);
	console.log(JSON.stringify(used.length ? {projects: Object.fromEntries(used.map(([n, us]) => [n, days(us).map(d => ({date: d, modelBreakdowns: breakdown(us.filter(u => u.day === d))}))])), totals: all(used.flatMap(x => x[1]))} : {daily: [], totals: all([])}));
} else {
	const agents = {
		claude: under(projects).flatMap(uses),
		codex: [...under(path.join(H, '.codex', 'sessions')), ...under(path.join(H, '.codex', 'archived_sessions'))].flatMap(uses),
		antigravity: under(path.join(H, '.gemini', 'antigravity-cli', 'conversations')).filter(f => f.endsWith('.db')).flatMap(uses),
		hermes: under(path.join(H, '.hermes')).flatMap(uses),
	};
	if (fs.existsSync(path.join(H, 'extra-codex'))) agents.codex.push({day: fs.readFileSync(path.join(H, 'extra-codex'), 'utf8'), model: 'gpt-x', usd: 20, tokens: 1});
	const us = Object.values(agents).flat();
	console.log(JSON.stringify({daily: days(us).map(d => ({period: d, agents: Object.entries(agents).map(([agent, l]) => ({agent, modelBreakdowns: breakdown(l.filter(u => u.day === d))})).filter(a => a.modelBreakdowns.length)})), totals: all(us)}));
}
`,
);
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
process.env['HOME'] = home;
process.env['SHELL'] = join(bin, 'login-shell');
process.env['TMPDIR'] = temp;

const put = (path: string, content: string | Uint8Array) => {
	mkdirSync(dirname(join(home, path)), {recursive: true});
	writeFileSync(join(home, path), content);
};
// Two days in a row, long over but within the year a read covers.
const D4 = dateIn(Date.now() - 40 * 86_400_000, 'Etc/UTC');
const D5 = dateIn(Date.parse(`${D4}T12:00Z`) + 86_400_000, 'Etc/UTC');
const use = (day: string, model: string, usd: number | null, tokens = 100) => JSON.stringify({use: {day, model, usd, tokens}});
const at = (path: string) => join(home, path);
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=master', ...args], {stdio: 'pipe'});

// Repos: one over https with a password in its URL and a worktree T3 made;
// the same repo cloned under another name over ssh; one with no remote.
git('init', at('git/orchard'));
git('-C', at('git/orchard'), 'commit', '--allow-empty', '-m', 'x');
git('-C', at('git/orchard'), 'remote', 'add', 'origin', 'https://me:hunter2@github.com/Acme/Orchard.git');
git('-C', at('git/orchard'), 'worktree', 'add', at('.t3/worktrees/orchard/t3-live'));
git('init', at('code/orchard-two'));
git('-C', at('code/orchard-two'), 'remote', 'add', 'origin', 'git@github.com:acme/orchard.git');
git('init', at('git/no_remote'));
mkdirSync(at('git/no_remote/deep.er/down'), {recursive: true});
git('-C', at('git/orchard'), 'worktree', 'add', at('git/orchard-side'));
mkdirSync(at('notes'));

// Claude Code's logs, in the folder it names after each working folder.
const claudeLog = (cwd: string, file: string, ...lines: string[]) => put(`.claude/projects/${cwd.replace(/[^a-zA-Z0-9]/g, '-')}/${file}`, lines.join('\n') + '\n');
const said = (cwd: string) => JSON.stringify({type: 'user', cwd});
claudeLog(at('git/orchard'), 'a.jsonl', JSON.stringify({type: 'summary', text: 'no "cwd" here'}), use(D4, 'claude-a', 1)); // names no folder
claudeLog(at('git/orchard'), 'b.jsonl', said('/somewhere/else'), said(at('git/orchard')), use(D5, 'claude-a', 2));
claudeLog(at('git/orchard'), 'b/subagents/agent-1.jsonl', use(D5, 'claude-b', 4));
claudeLog(at('.t3/worktrees/orchard/t3-live'), 'c.jsonl', said(at('.t3/worktrees/orchard/t3-live')), use(D5, 'claude-a', 8));
claudeLog(at('.t3/worktrees/orchard/t3-gone'), 'd.jsonl', said(at('.t3/worktrees/orchard/t3-gone')), use(D5, 'claude-a', 16));
claudeLog(at('git/no_remote/deep.er/down'), 'e.jsonl', said(at('git/no_remote/deep.er/down')), use(D5, 'claude-a', 32), use(D5, 'claude-new', null, 7));
claudeLog(at('.t3/scratch/2026-01-05-sort-the-seed-tins-99887766'), 'f.jsonl', said(at('.t3/scratch/2026-01-05-sort-the-seed-tins-99887766')), use(D5, 'claude-a', 64));
claudeLog('/lost/old_thing', 'g.jsonl', said('/some/other/folder'), use(D5, 'claude-a', 128)); // no log says where it was
// Codex's: the folder in the first line, one of them compressed, one archived,
// one in a folder that has gone whose log says its remote.
const rollout = (cwd: string, url: string | null, ...uses: string[]) => [JSON.stringify({type: 'session_meta', payload: {cwd, git: url ? {repository_url: url} : {}}}), ...uses].join('\n') + '\n';
put('.codex/config.toml', 'service_tier = "fast"\n');
put('.codex/sessions/2026/01/04/rollout-1.jsonl', rollout(at('code/orchard-two'), null, use(D4, 'gpt-x', 1), use(D5, 'gpt-x', 2)));
put('.codex/sessions/2026/01/05/rollout-2.jsonl.zst', zstdCompressSync(Buffer.from(rollout(at('git/gone'), 'ssh://git@github.com/Acme/Widget.git', use(D5, 'gpt-x', 4)))));
put('.codex/archived_sessions/rollout-3.jsonl', rollout('/private/tmp/try', null, use(D5, 'gpt-x', 8)));
put('.codex/archived_sessions/rollout-4.jsonl', 'not json\n'.replace('not json', JSON.stringify({type: 'other'})) + use(D5, 'gpt-x', 16) + '\n'); // names no folder
// Antigravity's: the folder in its summaries. The stand-in reads a
// conversation's database as lines, which the helper never opens.
put('.gemini/antigravity-cli/conversations/aaa.db', use(D5, 'gemini-y', 1));
put('.gemini/antigravity-cli/conversations/bbb.db', use(D5, 'gemini-y', 2));
put('.gemini/antigravity-cli/conversations/bbb.db-wal', 'x');
{
	const {DatabaseSync} = await import('node:sqlite');
	const db = new DatabaseSync(at('.gemini/antigravity-cli/conversation_summaries.db'));
	db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT)');
	db.prepare('INSERT INTO conversation_summaries VALUES (?, ?)').run('aaa', JSON.stringify([`file://${at('notes')}`, `file://${at('git/orchard')}`]));
	db.close();
}
put('.hermes/log', use(D5, 'gpt-h', 3));
// t3tui's own: the log of the pages it had written (src/pages/log.ts), as it writes it.
{
	process.env['T3TUI_LOG'] = at(LOG);
	const wrote = (when: string, usd: number | null) => logAsk({at: Date.parse(when), ms: 9000, thread: 't', run: 'r', title: 'T', input: 'The thread.', output: '{}', wrong: null, spend: [{model: 'claude-a', input: 1, cacheWrite: 2, cacheRead: 3, output: 4, usd}]});
	wrote(`${D4}T23:59:00Z`, 256);
	wrote(`${D5}T00:01:00Z`, 512);
	wrote(`${D5}T12:00:00Z`, 1024);
}

// ---- the helper ------------------------------------------------------------------

const run = (c: {program: string; args: string[]}) =>
	new Promise<{code: number | null; out: string; err: string}>(resolve => {
		const child = spawn(c.program, c.args, {stdio: ['ignore', 'pipe', 'pipe']});
		let out = '';
		let err = '';
		child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
		child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
		child.on('close', code => resolve({code, out, err}));
	});
const listing = () =>
	['.claude', '.codex', '.gemini', 'git', 'code'].flatMap(d => readdirSync(at(d), {recursive: true}).map(f => join(d, String(f)))).sort().map(f => `${f} ${statSync(at(f)).size} ${statSync(at(f)).mtimeMs}`);
const LOCAL = {label: 'this machine', ssh: null};
const cuts: Cut[] = [
	{tz: 'Etc/GMT', since: D4.replaceAll('-', ''), agents: ['claude', 'codex', 'antigravity']},
	{tz: 'Etc/GMT-2', since: D5.replaceAll('-', ''), agents: ['codex']},
];
const before = listing();
const ran = await run(spawnOnReader(LOCAL, onReader(null, ccusageSourceCommand(cuts))));
same('helper: it runs, through the login shell, npx and node', [ran.code, ran.err], [0, '']);
same('helper: it leaves no temporary folder', readdirSync(temp), []);
same('helper: it changes nothing in the logs or the repos', listing(), before);
check('helper: no password of a remote’s URL is printed', !ran.out.includes('hunter2'));
const far = onReader(['-J', 'jump', 'me@box'], ccusageSourceCommand(Array.from({length: 10}, () => cuts[0]!)));
check('helper: its command, quoted for a source behind a reader, is well under Linux’s 128 KB for one argument', far.length < 64_000, `${far.length}`);

const parsed = parseCcusageSource(ran.out, cuts.length);
const reads = parsed.folders;
const usdOf = (r: FolderRead, cut: number) => Object.values(r.cuts.get(cut) ?? {}).flat().reduce((n, s) => n + (s.usd ?? 0), 0);
const found = (path: string | null) => {
	const r = reads.find(x => (x.folder ? x.folder.path : 'none') === path);
	if (!r) throw new Error(`the helper found no folder ${path}`);
	return r;
};
const facts = (path: string | null) => (({folder: f}) => [f?.remote, f?.repo, f?.scratch])(found(path));
same('helper: every folder with use', reads.map(r => (r.folder ? r.folder.path : 'none')).sort(), ['/private/tmp/try', 'none', null, '~/.t3/scratch/2026-01-05-sort-the-seed-tins-99887766', '~/.t3/worktrees/orchard/t3-gone', '~/.t3/worktrees/orchard/t3-live', '~/code/orchard-two', '~/git/gone', '~/git/no_remote/deep.er/down', '~/git/orchard', '~/notes'].sort());
same('helper: an https remote as owner/repo', facts('~/git/orchard'), ['acme/orchard', 'orchard', null]);
same('helper: an ssh remote the same way, in a clone under another name', facts('~/code/orchard-two'), ['acme/orchard', 'orchard-two', null]);
same('helper: a worktree is of its repo', facts('~/.t3/worktrees/orchard/t3-live'), ['acme/orchard', 'orchard', null]);
same('helper: a deleted one still names it', facts('~/.t3/worktrees/orchard/t3-gone'), [null, 'orchard', null]);
same('helper: a folder deep in a repo with no remote, its real name not guessed from Claude Code’s', facts('~/git/no_remote/deep.er/down'), [null, 'no_remote', null]);
same('helper: a folder that is gone has the remote its Codex log gives', facts('~/git/gone'), ['acme/widget', null, null]);
same('helper: a scratch folder', facts('~/.t3/scratch/2026-01-05-sort-the-seed-tins-99887766'), [null, null, '2026-01-05-sort-the-seed-tins-99887766']);
same('helper: a folder in no repo', facts('~/notes'), [null, null, null]);
same('helper: a folder no log names is not known, under Claude Code’s name for it', found(null).folder, {path: null, logName: '-lost-old-thing', remote: null, repo: null, scratch: null});
same('helper: $ by folder: Claude Code with its subagents, and a log that comes first without a folder', usdOf(found('~/git/orchard'), 0), 7);
same('helper: Codex’s, plain, compressed and archived', [usdOf(found('~/code/orchard-two'), 0), usdOf(found('~/git/gone'), 0), usdOf(found('/private/tmp/try'), 0)], [3, 4, 8]);
same('helper: Antigravity’s, in its first workspace', usdOf(found('~/notes'), 0), 1);
same('helper: sessions that name no folder, of Codex and Antigravity', usdOf(found('none'), 0), 18);
same('helper: an unpriced model keeps its tokens, its $ unknown', found('~/git/no_remote/deep.er/down').cuts.get(0)![D5]!.find(s => s.model === 'claude-new'), {agent: 'claude', model: 'claude-new', usd: null, tokens: 7});
same('helper: a later cut has only its days, and only its agents', [usdOf(found('~/code/orchard-two'), 1), found('~/git/orchard').cuts.has(1)], [2, false]);
same('helper: t3tui’s own use, by the day in the zone of the cut', Object.fromEntries([D4, D5].map(day => [day, parsed.totals[0]!.daily[day]!.filter(s => s.agent === 't3tui')])), {[D4]: [{agent: 't3tui', model: 'claude-a', usd: 256, tokens: 10}], [D5]: [{agent: 't3tui', model: 'claude-a', usd: 1536, tokens: 20}]});
same('helper: and only in cuts for the account it draws on', Object.values(parsed.totals[1]!.daily).flat().filter(s => s.agent === 't3tui'), []);
throws('helper: output without its folders', () => parseCcusageSource('{"home": "/h", "totals": [], "spend": [], "folderProblems": []}', 0), 'has no "folders"');
throws('helper: spend for a folder it doesn’t list', () => parseCcusageSource('{"home": "/h", "totals": [], "folders": [], "spend": [{"folder": 3, "cut": 0, "days": {}, "unpriced": []}], "folderProblems": []}', 0), "a folder it doesn't list");
throws('helper: a folder without its remote', () => parseCcusageSource('{"home": "/h", "totals": [], "folders": [{"index": 0, "path": "/h/x", "logName": null, "checkout": null}], "spend": [], "folderProblems": []}', 0), 'has no "remote"');

// ---- the check against the totals ------------------------------------------------

const ms = (usd: number, agent = 'codex'): ModelSpend => ({agent, model: 'm', usd, tokens: 1});
const read = (past: number, today: number, window: number): FolderRead => ({folder: null, cuts: new Map<number, Record<string, ModelSpend[]>>([[0, {'2026-01-04': [ms(past)], '2026-01-05': [ms(today)]}], [1, {'2026-01-05': [ms(window)]}]])});
const total = {'2026-01-04': [ms(10), ms(99, 'claude')], '2026-01-05': [ms(20)]};
const windows = [{name: 'the 7d window', cut: 1, total: [ms(20)]}];
const mismatch = (reads: FolderRead[]) => folderMismatch('codex', '2026-01-05', total, windows, reads);
same('check: folders that add up', mismatch([read(4, 8, 8), read(6, 12, 12)]), null);
same('check: today and a window may have grown while they were read', mismatch([read(10, 21.5, 18)]), null);
same('check: a day that is over may not', mismatch([read(9, 20, 20)]), "its folders add up to $9.00 for 2026-01-04, where its total is $10.00");
same('check: nor anything by much, the worst first', mismatch([read(9, 20, 0)]), "its folders add up to $0.00 for the 7d window, where its total is $20.00 (and 1 more don't agree)");

// ---- whole reads --------------------------------------------------------------------

writeFileSync(at('.config/t3tui/usage-sources.json'), JSON.stringify({sources: [{name: 'desk', host: 'this-box', group: 'Workstations', kind: 'ccusage', ssh: ['desk']}]}));
const HOUR = 3_600_000;
const window = (account: WindowRef['account'], start: number): WindowRef => ({account, label: '7d', model: null, start, resetsAt: start + 168 * HOUR, usedPct: 50});
const start = Date.parse(`${D5}T00:00Z`);
const readAll = () => collectUsage({reader: LOCAL, getWindows: async () => [window('claude', start), window('codex', start)], tz: 'Etc/UTC', days: 365, onProgress: () => {}, signal: new AbortController().signal});
const statusOf = (r: UsageReport) => {
	const s = r.sources[0]!;
	if (!s.ok) throw new Error(s.error);
	return s;
};
const spent = (p: {parts: Entity[]}) => p.parts.flatMap(e => Object.values(e.daily).flat()).reduce((n, s) => n + (s.usd ?? 0), 0);
const rows = (r: UsageReport) => Object.fromEntries(projectsOf(r, []).list.map(p => [p.name || p.kind, spent(p)]));
const ok = await readAll();
same('read: folders that agree with the totals leave no problem', statusOf(ok).folderProblems, []);
same('read: each window’s spend by folder is of its account’s agent', ok.folders.filter(f => f.folder?.path === '~/code/orchard-two').map(f => [f.windows[0], f.windows[1]?.map(s => s.usd)]), [[[], [2]]]);
const all = {orchard: 34, no_remote: 32, scratch: 64, temp: 8, widget: 4, '~/notes': 1, unknown: 128, none: 18 + 3, own: 256 + 512 + 1024};
const sorted = (o: object) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));
same('read: and become projects that add up to the machine’s total', sorted(rows(ok)), sorted(all));
same('read: which is right', Object.values(all).reduce((a, b) => a + b, 0), spent({parts: ok.entities}));

// A warm second read reuses the per-folder cache and gives the exact same projects and totals.
const warm = await readAll();
same('read: a warm cached read agrees completely with the cold read', sorted(rows(warm)), sorted(all));

const db = at('.gemini/antigravity-cli/conversation_summaries.db');
copyFileSync(db, `${db}.kept`);
writeFileSync(db, 'this is no database, though it is as long as it needs to be to look like one');
const broken = await readAll();
check('read: a helper that fails for antigravity reports its error, and the totals stand', statusOf(broken).folderProblems[0]?.agents.join() === 'antigravity' && statusOf(broken).folderProblems[0]?.error.includes('file is not a database') === true && spent({parts: broken.entities}) === 292 + 1792, JSON.stringify(statusOf(broken)));
same('read: only antigravity goes under Folders not read, while claude and codex stay split', [rows(broken)['unread'], rows(broken)['orchard'], rows(broken)['~/notes']], [3, 34, undefined]);
same('read: and no temporary folder left', readdirSync(temp), []);
renameSync(`${db}.kept`, db);
check('read: the summaries are read from a copy, with nothing left beside them', !existsSync(`${db}-shm`) && !existsSync(`${db}-wal`));

// ---- folders into projects --------------------------------------------------------------

{
	const folder = (path: string | null, o: Partial<FolderInfo> = {}): FolderInfo => ({path, logName: null, remote: null, repo: null, scratch: null, ...o});
	const day = '2026-01-05';
	const entity = (id: string, source = id, daily: Entity['daily'] = {[day]: [ms(1000)]}): Entity => ({id, label: id, group: 'G', source, historyFrom: day, daily});
	const names = (folders: [string, FolderInfo | null][], apps: string[] = [], threads: Thread[] = []) => {
		const report: UsageReport = {
			readAt: Date.parse(`${day}T12:00Z`),
			tz: 'Etc/UTC',
			days: [day],
			entities: [entity('a'), entity('b'), ...apps.map(x => entity(`server/${x}`, 'server')).map(e => ({...e, label: e.id.slice(7)}))],
			windows: [],
			pending: [],
			sources: ['a', 'b', 'server'].map(name => ({name, kind: name === 'server' ? 'chad_llm' : 'ccusage', group: 'G', ok: true, entities: [], seconds: 1, note: null, folderProblems: []})),
			unpricedModels: [],
			folders: folders.map(([e, f], i) => ({entity: e, folder: f, daily: {[day]: [ms(100 - i)]}, windows: {}})),
		};
		return projectsOf(report, threads).list.map(p => `${p.kind} ${p.name}${p.parts.length > 1 ? ` on ${p.parts.map(x => x.label).join('+')}` : ''}`.replace(/ +/g, ' ').trim()).sort();
	};
	same('projects: one remote is one project, whatever the machine or the folder', names([['a', folder('~/git/pear', {remote: 'acme/pear', repo: 'pear'})], ['b', folder('~/x/pear-2', {remote: 'acme/pear', repo: 'pear-2'})]]), ['repo pear on a+b']);
	same('projects: it is named as its checkout writes it', names([['a', folder('~/git/Pear', {remote: 'acme/pear', repo: 'Pear'})], ['b', folder('~/git/pear', {remote: 'acme/pear', repo: 'pear'})]]), ['repo Pear on a+b']);
	same('projects: a deleted worktree joins the one remote of its repo’s name, on any machine', names([['a', folder('~/.t3/worktrees/pear/x', {repo: 'pear'})], ['b', folder('~/git/pear', {remote: 'acme/pear', repo: 'pear'})]]), ['repo pear on a+b']);
	same('projects: or of a clone’s name', names([['a', folder('~/.t3/worktrees/pear-2/x', {repo: 'pear-2'})], ['b', folder('~/git/pear-2', {remote: 'acme/pear', repo: 'pear-2'})]]), ['repo pear on a+b']);
	same('projects: with two remotes of that name it is a project of its own, and they show their owners', names([['a', folder('~/.t3/worktrees/pear/x', {repo: 'pear'})], ['b', folder('~/git/pear', {remote: 'acme/pear', repo: 'pear'})], ['b', folder('~/o/pear', {remote: 'other/pear', repo: 'pear'})]]), ['repo acme/pear', 'repo other/pear', 'repo pear']);
	same('projects: with none it is one by that name', names([['a', folder('~/.t3/worktrees/pear/x', {repo: 'pear'})], ['b', folder('~/git/Pear', {repo: 'Pear'})]]), ['repo pear on a+b']);
	same('projects: an app joins the repo of its name, or stands alone', names([['a', folder('~/git/pear', {remote: 'acme/pear', repo: 'pear'})]], ['pear', 'plum']), ['repo pear on a+server', 'repo plum']);
	same('projects: temporary folders are one row', names([['a', folder('/tmp/x')], ['a', folder('/private/tmp/claude-1/y')], ['b', folder('/var/folders/z')], ['b', folder('/var/tmp/w', {repo: 'w'})]]), ['temp on a+b']);
	same('projects: but a clone in one is its repo, and /tmpfiles is no temporary folder', names([['a', folder('/tmp/pear', {remote: 'acme/pear', repo: 'pear'})], ['a', folder('/tmpfiles')]]), ['folder /tmpfiles', 'repo pear']);
	same('projects: a scratch folder is a thread even with a repo in it', names([['a', folder('~/.t3/scratch/s/pear', {remote: 'acme/pear', repo: 'pear', scratch: 's'})]]), ['scratch']);
	same('projects: a folder in no repo is its path, across machines', names([['a', folder('~/notes')], ['b', folder('~/notes')], ['b', folder('~')]]), ['folder ~', 'folder ~/notes on a+b']);
	same('projects: folders not known and none recorded are kept apart', names([['a', folder(null, {logName: '-x'})], ['a', null]]), ['none', 'unknown']);
}

rmSync(root, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
