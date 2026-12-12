// Which folder each agent's spend on a ccusage source was in. ccusage alone
// can't say (only its Claude Code report splits by folder, under names that
// lose the real path), so a helper runs on the source: it reads which folder
// every session ran in, has ccusage price each folder's sessions apart, and
// asks git which repo each folder is of.
//
// The helper is the text of a Node program, since it has to travel inside the
// one file a release is bundled into and then run on machines that have
// nothing of t3tui's. It is sent base64-encoded in the command line, which
// must stay under 128 KB once quoted (Linux's limit for one argument).
import {CCUSAGE, CCUSAGE_ENV, ccusageDays} from './ccusage.ts';
import {asObject, count, list, parseJson, text, type JsonObject} from './json.ts';
import {addSpend} from './spend.ts';
import {dateIn, startOfDay} from './time.ts';
import type {FolderInfo, ModelSpend} from './types.ts';

// One read of the source: what `agents` spent since `since` (YYYYMMDD), in
// days cut in `tz`. Reading only the agents a window is about spares a machine
// with gigabytes of logs most of the work.
export type Cut = {tz: string; since: string; agents: string[]};

// What the helper does, in order:
// - Claude Code: `ccusage claude daily --instances`, whose project is the
//   log folder's name. That name is lossy ('/', '.' and '_' are all '-'), so
//   the real folder is the `cwd` in its logs that Claude Code would name so.
// - Codex and Antigravity: ccusage has no split by folder, so each folder's
//   sessions are linked into a made-up home folder of their own, and ccusage
//   reads that as if it were the whole machine. Codex's folder is in the
//   first line of each rollout; Antigravity's in its conversation summaries,
//   which are read from a copy, since opening them in place would leave
//   SQLite's side files beside them. Codex's config.toml is linked too:
//   ccusage prices by the service tier in it.
// - git: each folder's repo. Only owner/repo is printed, never the URL, which
//   can have a password in it.
// The made-up homes are removed when it ends, however it ends.
const HELPER = String.raw`
import {spawn} from 'node:child_process';
import {copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync} from 'node:fs';
import {availableParallelism, homedir, tmpdir} from 'node:os';
import {basename, delimiter, dirname, join} from 'node:path';
import {pipeline} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {createZstdDecompress} from 'node:zlib';

const home = homedir();
const temp = mkdtempSync(join(tmpdir(), 't3tui-folders-'));
process.on('exit', () => rmSync(temp, {recursive: true, force: true}));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1));

// Several at once, as many as the machine has cores.
const each = async (items, work) => {
	const queue = items.entries();
	const out = [];
	await Promise.all(Array.from({length: availableParallelism()}, async () => {
		for (const [i, item] of queue) out[i] = await work(item, i);
	}));
	return out;
};
const run = (program, args, env) => new Promise((resolve, reject) => {
	const child = spawn(program, args, {env, stdio: ['ignore', 'pipe', 'pipe']});
	let out = '';
	let err = '';
	child.stdout.setEncoding('utf8').on('data', d => (out += d));
	child.stderr.setEncoding('utf8').on('data', d => (err += d));
	child.on('error', reject);
	child.on('close', code => resolve({code, out, err: err.trim()}));
});
// ccusage, as npx put it on the PATH, run by this Node itself: a made-up home
// would stop a version manager's node from starting.
const onPath = process.env.PATH.split(delimiter).map(d => join(d, 'ccusage')).find(f => existsSync(f));
if (!onPath) throw new Error('npx put no ccusage on the PATH');
const CCUSAGE = realpathSync(onPath);
const ccusage = async (args, cut, env) => {
	const all = [...args, '--json', '--no-offline', '-z', cut.tz, '--since', cut.since];
	const {code, out, err} = await run(process.execPath, [CCUSAGE, ...all], env);
	if (code !== 0) throw new Error('ccusage ' + all.join(' ') + ' ended with ' + code + ': ' + err.slice(-400));
	return JSON.parse(out);
};
// Where ccusage keeps the price list it fetched: without it, every made-up
// home would fetch the list again.
const PRICES = [join(home, '.cache', 'ccusage')];
const filesUnder = dir => existsSync(dir) ? readdirSync(dir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).sort() : [];
// A log's lines, read only as far as they are asked for: some machines hold
// gigabytes of logs.
async function* lines(file) {
	const raw = createReadStream(file);
	const input = file.endsWith('.zst') ? pipeline(raw, createZstdDecompress(), () => {}) : raw;
	let rest = '';
	for await (const chunk of input.setEncoding('utf8')) {
		const whole = (rest + chunk).split('\n');
		rest = whole.pop();
		yield* whole;
	}
	if (rest) yield rest;
}
const parsed = line => {
	try {
		return JSON.parse(line);
	} catch {
		return null; // a line cut short: the session ended, or is being written
	}
};

// Every folder found, by its path, or by Claude Code's name for it when no log
// says its path, or neither: a session that names no folder.
const folders = new Map();
const folderOf = (path, logName) => {
	const key = JSON.stringify([path, path === null ? logName : null]);
	if (!folders.has(key)) folders.set(key, {index: folders.size, path, logName: path === null ? logName : null, remote: null, checkout: null, logged: null});
	return folders.get(key);
};
const spend = [];
const cutsFor = agent => [...CUTS.entries()].filter(([, cut]) => cut.agents.includes(agent));

// ---- Claude Code
const claude = async () => {
	const logs = join(home, '.claude', 'projects');
	const nameFor = path => path.replace(/[^a-zA-Z0-9]/g, '-');
	const cwdOf = async name => {
		for (const file of filesUnder(join(logs, name)).filter(f => f.endsWith('.jsonl')))
			for await (const line of lines(file)) {
				const cwd = line.includes('"cwd"') ? parsed(line)?.cwd : undefined;
				if (typeof cwd === 'string' && nameFor(cwd) === name) return cwd;
			}
		return null; // no log says it: shown as not known
	};
	const cuts = cutsFor('claude');
	const reports = await Promise.all(cuts.map(([, cut]) => ccusage(['claude', 'daily', '--instances'], cut, process.env)));
	// With no use at all ccusage prints an empty list of days and no projects.
	const projects = reports.map(r => (Array.isArray(r.daily) && !r.daily.length ? {} : r.projects));
	const names = [...new Set(projects.flatMap(p => Object.keys(p)))];
	const paths = new Map(await each(names, async name => [name, await cwdOf(name)]));
	projects.forEach((p, i) => {
		for (const [name, days] of Object.entries(p))
			spend.push({folder: folderOf(paths.get(name), name).index, cut: cuts[i][0], report: {totals: reports[i].totals, daily: days.map(d => ({period: d.date, agents: [{agent: 'claude', modelBreakdowns: d.modelBreakdowns}]}))}});
	});
};

// ---- Codex and Antigravity
// Each gives its session files as [file, the folder it ran in] pairs.
const codexFiles = async () => {
	const codex = join(home, '.codex');
	const files = ['sessions', 'archived_sessions'].flatMap(d => filesUnder(join(codex, d))).filter(f => /\.jsonl(\.zst)?$/.test(f));
	return each(files, async file => {
		let head = null;
		for await (const line of lines(file)) {
			head = parsed(line)?.payload;
			break;
		}
		const folder = folderOf(typeof head?.cwd === 'string' ? head.cwd : null, null);
		if (head?.git?.repository_url) folder.logged = head.git.repository_url;
		return [file, folder];
	});
};
const agyFiles = async () => {
	const agy = join(home, '.gemini', 'antigravity-cli');
	const files = filesUnder(join(agy, 'conversations')).filter(f => f.endsWith('.db'));
	if (!files.length) return [];
	const {DatabaseSync} = await import('node:sqlite');
	for (const f of ['conversation_summaries.db-wal', 'conversation_summaries.db']) if (existsSync(join(agy, f))) copyFileSync(join(agy, f), join(temp, f));
	const db = new DatabaseSync(join(temp, 'conversation_summaries.db'));
	const workspace = new Map(db.prepare('SELECT conversation_id, workspace_uris FROM conversation_summaries').all().map(r => [r.conversation_id, JSON.parse(r.workspace_uris)[0]]));
	db.close();
	return files.map(file => {
		const uri = workspace.get(basename(file, '.db'));
		return [file, folderOf(uri?.startsWith('file://') ? fileURLToPath(uri) : null, null)];
	});
};
const linked = async (agent, found, shared) => {
	const runs = [];
	for (const [folder, pairs] of Map.groupBy(await found, ([, folder]) => folder)) {
		const at = join(temp, agent + '-' + folder.index);
		for (const file of [...pairs.map(([file]) => file), ...shared.filter(f => existsSync(f))]) {
			const to = at + file.slice(home.length);
			mkdirSync(dirname(to), {recursive: true});
			symlinkSync(file, to);
		}
		runs.push({folder: folder.index, at});
	}
	// Nothing else of this machine's environment, which can name other places to read logs from.
	const env = {PATH: process.env.PATH, CCUSAGE_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1'};
	// Most folders haven't been used this week. Their history already
	// answers every later window, without starting ccusage again for each.
	const read = async ({folder, at}, i) => {
		const report = await ccusage(['daily', '--by-agent'], CUTS[i], {...env, HOME: at});
		if (report.daily.length) spend.push({folder, cut: i, report});
		return report.daily;
	};
	const days = await each(runs, r => read(r, 0));
	const windows = runs.flatMap((r, n) => cutsFor(agent)
		.filter(([i, cut]) => i > 0 && days[n].some(d => d.period >= cut.firstDay))
		.map(([i]) => ({r, i})));
	await each(windows, ({r, i}) => read(r, i));
};

// ---- git
// owner/repo of a remote in any form git takes: ssh://host/owner/repo,
// user@host:owner/repo, https://user:password@host/owner/repo.git. Null for
// one with no owner, such as a folder on this machine.
const ownerRepo = url => {
	const m = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i.exec(url) ?? /^[^/:]+:(?!\/)(.+)$/.exec(url);
	const path = m && !/^file:/i.test(url) ? m[1].replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '') : '';
	return path.includes('/') ? path.toLowerCase() : null;
};
const git = async folder => {
	if (folder.logged) folder.remote = ownerRepo(folder.logged);
	if (folder.path === null || !existsSync(folder.path)) return;
	const top = await run('git', ['-C', folder.path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], {...process.env, LC_ALL: 'C'});
	if (top.code !== 0) {
		// In no repo, or in what is left of a worktree whose repo has forgotten it.
		if (/not a git repository|not point to a valid repository/.test(top.err)) return;
		throw new Error('git rev-parse in ' + folder.path + ' ended with ' + top.code + ': ' + top.err);
	}
	// A worktree is named for the repo it is of, not for its own folder.
	const [checkout, common] = top.out.trim().split('\n');
	folder.checkout = basename(basename(common) === '.git' ? dirname(common) : checkout);
	const origin = await run('git', ['-C', folder.path, 'config', '--get', 'remote.origin.url'], {...process.env, LC_ALL: 'C'});
	if (origin.code > 1) throw new Error('git config in ' + folder.path + ' ended with ' + origin.code + ': ' + origin.err);
	if (origin.code === 0) folder.remote = ownerRepo(origin.out.trim());
};

try {
	await Promise.all([claude(), linked('codex', codexFiles(), [join(home, '.codex', 'config.toml'), ...PRICES]), linked('antigravity', agyFiles(), PRICES)]);
	const spent = new Set(spend.map(s => s.folder));
	const found = [...folders.values()].filter(f => spent.has(f.index));
	await each(found, git);
	process.stdout.write(JSON.stringify({home, folders: found.map(({index, path, logName, remote, checkout}) => ({index, path, logName, remote, checkout})), spend}));
} catch (e) {
	console.error(e.message);
	process.exit(1);
}
`;

// The helper, inside one npx, which takes about a second to start: every
// ccusage run in it is then quick.
export const foldersCommand = (cuts: Cut[]): string => {
	// Compare dates in the history's zone. The day containing the cut
	// can overlap it even when the two calendars give it different dates.
	const dated = cuts.map(cut => {
		const day = cut.since.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
		return {...cut, firstDay: dateIn(startOfDay(day, cut.tz), cuts[0]!.tz)};
	});
	const program = Buffer.from(`const CUTS = ${JSON.stringify(dated)};${HELPER}`).toString('base64');
	return `${CCUSAGE_ENV} npx -y -p ${CCUSAGE} -c 'node --no-warnings --input-type=module -e "import \\"data:text/javascript;base64,${program}\\""'`;
};

// ---------------------------------------------------------------- its output

// One folder's spend on one source, by the cut it was read with (its index):
// day -> spend.
export type FolderRead = {folder: FolderInfo | null; cuts: Map<number, Record<string, ModelSpend[]>>};

const orNull = (o: JsonObject, key: string, what: string): string | null => {
	if (!(key in o)) throw new Error(`${what} has no "${key}"`);
	return o[key] === null ? null : text(o, key, what);
};

// What a path alone says: the scratch folder of a T3 thread, or a T3
// worktree, which names its repo even once it is deleted.
const T3_SCRATCH = /^~\/\.t3\/scratch\/([^/]+)/;
const T3_WORKTREE = /^~\/\.t3\/worktrees\/([^/]+)\/[^/]/;

export const parseFolders = (stdout: string): FolderRead[] => {
	const output = "the folder helper's output";
	const root = asObject(parseJson(stdout, output), output);
	const home = text(root, 'home', output);
	const reads = new Map<number, FolderRead>();
	for (const [i, f] of list(root, 'folders', output).entries()) {
		const what = `the folder helper's folder ${i + 1}`;
		const o = asObject(f, what);
		const full = orNull(o, 'path', what);
		const path = full === home ? '~' : full?.startsWith(`${home}/`) ? `~${full.slice(home.length)}` : full;
		const logName = orNull(o, 'logName', what);
		const named = (pattern: RegExp) => (path === null ? null : (pattern.exec(path)?.[1] ?? null));
		const folder: FolderInfo = {path, logName, remote: orNull(o, 'remote', what), repo: named(T3_WORKTREE) ?? orNull(o, 'checkout', what), scratch: named(T3_SCRATCH)};
		reads.set(count(o, 'index', what), {folder: path === null && logName === null ? null : folder, cuts: new Map()});
	}
	for (const [i, s] of list(root, 'spend', output).entries()) {
		const what = `the folder helper's spend ${i + 1}`;
		const o = asObject(s, what);
		const read = reads.get(count(o, 'folder', what));
		if (!read) throw new Error(`${what} is for a folder it doesn't list`);
		const cut = count(o, 'cut', what);
		const days = read.cuts.get(cut) ?? {};
		for (const [day, spend] of Object.entries(ccusageDays(o['report']).daily)) for (const m of spend) addSpend((days[day] ??= []), m);
		read.cuts.set(cut, days);
	}
	return [...reads.values()];
};

// ---------------------------------------------------------------- the check

// Both figures are ccusage's, of the same logs, so they agree to the cent,
// except that logs grow while they are read: today's spend, and a window's,
// can have moved by what the machine's agents spent in those seconds.
const SAME = 0.05;
const GROWTH = 5;

// Compares an agent's folders with its total on the source, day by day and
// for each window: null when they agree, or what is wrong. `reads` are the
// source's folders, whose cut 0 is the days of `daily`.
export type WindowTotal = {name: string; cut: number; total: ModelSpend[]};
export const folderMismatch = (agent: string, today: string, daily: Record<string, ModelSpend[]>, windows: WindowTotal[], reads: FolderRead[]): string | null => {
	const usd = (spend: ModelSpend[]) => spend.reduce((n, s) => n + (s.agent === agent && s.usd !== null ? s.usd : 0), 0);
	const ofCut = (cut: number) => {
		const days = new Map<string, number>();
		for (const r of reads) for (const [day, spend] of Object.entries(r.cuts.get(cut) ?? {})) days.set(day, (days.get(day) ?? 0) + usd(spend));
		return days;
	};
	const byDay = ofCut(0);
	const pairs = [
		...[...new Set([...Object.keys(daily), ...byDay.keys()])].map(day => ({name: day, total: usd(daily[day] ?? []), folders: byDay.get(day) ?? 0, allowed: day < today ? SAME : GROWTH})),
		...windows.map(w => ({name: w.name, total: usd(w.total), folders: [...ofCut(w.cut).values()].reduce((a, b) => a + b, 0), allowed: GROWTH})),
	];
	const gap = (p: (typeof pairs)[number]) => Math.abs(p.total - p.folders);
	const off = pairs.filter(p => gap(p) > p.allowed).sort((a, b) => gap(b) - gap(a));
	const worst = off[0];
	if (!worst) return null;
	return `its folders add up to $${worst.folders.toFixed(2)} for ${worst.name}, where its total is $${worst.total.toFixed(2)}${off.length > 1 ? ` (and ${off.length - 1} more don't agree)` : ''}`;
};
