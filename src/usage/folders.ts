// Reads a ccusage source (totals and per-folder spend for every requested cut)
// in one Node program over one SSH connection.
//
// Why one helper with a per-source cache (~/.cache/t3tui/ccusage-cache-v1.json):
// - Resolves the pinned ccusage@20.1.3 native binary directly from ~/.npm/_npx
//   (3 ms instead of ~800 ms per npx launch), falling back to npx only once on
//   a machine that has not installed that version yet.
// - Has ccusage take its prices from the live list, which it keeps for an hour: once
//   first when that is due, so that the many runs after it all find it there. Never
//   with --offline, which takes the prices ccusage was built with and so has none for
//   a model that is newer than it.
// - Caches unchanged folders' daily spend keyed by (version, tz, price cache,
//   codex config.toml, file sizes/mtimes) so refreshes only re-price the 0–3
//   folders that actually changed instead of re-scanning gigabytes of logs and
//   spawning 100+ ccusage processes.
// - Filters window cuts by file mtime (24 h margin) and caches per-cut results.
// - Caches git remote/checkout lookups for 10 minutes.
//
// The helper is the text of a Node program, since it has to travel inside the
// one file a release is bundled into and then run on machines that have
// nothing of t3tui's. It is sent base64-encoded in the command line, which
// must stay under 128 KB once quoted (Linux's limit for one argument).
import {LOG} from '../pages/log.ts';
import {CCUSAGE, CCUSAGE_ENV, type CcusageDays} from './ccusage.ts';
import {DATE, asObject, count, dollars, list, parseJson, text, type JsonObject} from './json.ts';
import {addSpend} from './spend.ts';
import {startOfDay} from './time.ts';
import {OWN, type FolderInfo, type FolderProblem, type ModelSpend} from './types.ts';

// One read of the source: what `agents` spent since `since` (YYYYMMDD), in
// days cut in `tz`.
export type Cut = {tz: string; since: string; agents: string[]};

const CCUSAGE_VER = CCUSAGE.slice(CCUSAGE.indexOf('@') + 1);

const HELPER = String.raw`
import {spawn} from 'node:child_process';
import {copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {availableParallelism, homedir, hostname, tmpdir} from 'node:os';
import {basename, dirname, join, relative} from 'node:path';
import {pipeline} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {createZstdDecompress} from 'node:zlib';

const home = homedir();
const temp = mkdtempSync(join(tmpdir(), 't3tui-usage-'));
process.on('exit', () => rmSync(temp, {recursive: true, force: true}));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1));

const each = async (items, work) => {
	const queue = items.entries();
	const out = [];
	await Promise.all(Array.from({length: Math.min(items.length || 1, availableParallelism())}, async () => {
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

const baseEnv = {...process.env, CCUSAGE_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', npm_config_prefer_offline: 'true'};
const nativeSub = () => join('@ccusage', 'ccusage-' + process.platform + '-' + process.arch, 'bin', process.platform === 'win32' ? 'ccusage.exe' : 'ccusage');

const isNodeScript = file => {
	if (/\.[cm]?js$/i.test(file)) return true;
	try {
		const fd = readFileSync(file, {encoding: 'utf8', flag: 'r'}).slice(0, 80);
		return fd.startsWith('#!') && /node\b/.test(fd.split('\n')[0] ?? '');
	} catch { return false; }
};
const binOf = file => (isNodeScript(file) ? {cmd: process.execPath, prefix: [file]} : {cmd: file, prefix: []});

const resolveCcusage = async () => {
	const npxDir = join(home, '.npm', '_npx');
	if (existsSync(npxDir)) {
		for (const d of readdirSync(npxDir)) {
			const pkg = join(npxDir, d, 'node_modules', 'ccusage', 'package.json');
			if (!existsSync(pkg)) continue;
			try {
				if (JSON.parse(readFileSync(pkg, 'utf8')).version !== CCUSAGE_VER) continue;
			} catch { continue; }
			const nat = join(npxDir, d, 'node_modules', nativeSub());
			if (existsSync(nat)) return {cmd: nat, prefix: []};
			const bin = join(npxDir, d, 'node_modules', '.bin', 'ccusage');
			if (existsSync(bin)) return binOf(realpathSync(bin));
		}
	}
	const r = await run('npx', ['-y', '-p', CCUSAGE_PKG, '-c', 'command -v ccusage'], baseEnv);
	if (r.code !== 0) throw new Error('npx ' + CCUSAGE_PKG + ' failed (exit ' + r.code + '): ' + r.err.slice(-400));
	const found = r.out.trim().split('\n').filter(Boolean).pop();
	if (!found) throw new Error('npx put no ccusage on the PATH');
	const real = realpathSync(found);
	const nat = join(dirname(dirname(real)), '..', nativeSub());
	if (existsSync(nat)) return {cmd: nat, prefix: []};
	return binOf(real);
};

const filesUnder = dir => {
	if (!existsSync(dir)) return [];
	const out = [];
	const walk = d => {
		for (const e of readdirSync(d, {withFileTypes: true})) {
			const full = join(d, e.name);
			if (e.isDirectory()) walk(full);
			else if (e.isFile() || e.isSymbolicLink()) out.push(full);
		}
	};
	walk(dir);
	return out.sort();
};

const statInfo = file => {
	const st = statSync(file);
	return {file, size: st.size, mtimeMs: Math.round(st.mtimeMs)};
};

const fpOf = infos => infos.map(x => x.rel + ':' + x.size + ':' + x.mtimeMs).join('\n');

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
	try { return JSON.parse(line); } catch { return null; }
};

const addSpend = (into, s) => {
	const same = into.find(e => e.agent === s.agent && e.model === s.model);
	if (!same) { into.push({...s}); return; }
	same.tokens += s.tokens;
	same.usd = same.usd === null || s.usd === null ? null : same.usd + s.usd;
};

const mergeDaily = (into, daily) => {
	for (const [day, list] of Object.entries(daily)) {
		const dst = (into[day] ??= []);
		for (const s of list) addSpend(dst, s);
	}
};

const parseBreakdowns = (agent, list, unpriced) => {
	const out = [];
	for (const m of list) {
		const tokens = m.inputTokens + m.outputTokens + m.cacheCreationTokens + m.cacheReadTokens;
		addSpend(out, {agent, model: m.modelName, usd: unpriced.includes(m.modelName) ? null : m.cost, tokens});
	}
	return out;
};

const parseDailyReport = (raw, keepAgent) => {
	const unpriced = Array.isArray(raw.totals?.unpricedModels) ? raw.totals.unpricedModels : [];
	const days = {};
	const seenUnpriced = new Set();
	for (const d of raw.daily ?? []) {
		for (const a of d.agents ?? []) {
			if (keepAgent && !keepAgent(a.agent)) continue;
			const spend = parseBreakdowns(a.agent, a.modelBreakdowns ?? [], unpriced);
			if (!spend.length) continue;
			const dst = (days[d.period] ??= []);
			for (const s of spend) {
				addSpend(dst, s);
				if (s.usd === null) seenUnpriced.add(s.model);
			}
		}
	}
	return {days, unpriced: [...seenUnpriced]};
};

const filterDaysSince = (days, sinceDay) => {
	const out = {};
	for (const [d, list] of Object.entries(days)) if (d >= sinceDay) out[d] = list;
	return out;
};

const priceCacheInfo = () => {
	const dir = join(home, '.cache', 'ccusage', 'http-cache');
	if (!existsSync(dir)) return {newest: 0, key: 'none'};
	const files = readdirSync(dir).sort().map(name => {
		const st = statSync(join(dir, name));
		return {name, size: st.size, mtimeMs: Math.round(st.mtimeMs)};
	});
	const newest = files.reduce((m, f) => Math.max(m, f.mtimeMs), 0);
	return {newest, key: files.map(f => f.name + ':' + f.size + ':' + f.mtimeMs).join('|') || 'none'};
};

const fileKey = file => {
	if (!existsSync(file)) return 'none';
	const st = statSync(file);
	return st.size + ':' + Math.round(st.mtimeMs);
};

const cleanEnv = {PATH: process.env.PATH, CCUSAGE_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1'};
const emptyDir = join(temp, 'empty');
mkdirSync(join(emptyDir, 'projects'), {recursive: true});
mkdirSync(join(emptyDir, 'sessions'), {recursive: true});

const linkFile = (src, dst) => {
	mkdirSync(dirname(dst), {recursive: true});
	symlinkSync(src, dst);
};

const PRICES_DIR = join(home, '.cache', 'ccusage');
const linkPrices = at => {
	if (existsSync(PRICES_DIR)) linkFile(PRICES_DIR, join(at, '.cache', 'ccusage'));
};

const folders = new Map();
const folderOf = (path, logName) => {
	const key = JSON.stringify([path, path === null ? logName : null]);
	if (!folders.has(key)) folders.set(key, {index: folders.size, path, logName: path === null ? logName : null, remote: null, checkout: null, logged: null});
	return folders.get(key);
};

const ownerRepo = url => {
	const m = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i.exec(url) ?? /^[^/:]+:(?!\/)(.+)$/.exec(url);
	const path = m && !/^file:/i.test(url) ? m[1].replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '') : '';
	return path.includes('/') ? path.toLowerCase() : null;
};

try {
	const bin = await resolveCcusage();
	const runCcusage = async (args, cut, env) => {
		const all = [...args, '--json', '--no-offline', '-z', cut.tz, '--since', cut.since];
		const {code, out, err} = await run(bin.cmd, [...bin.prefix, ...all], env);
		if (code !== 0) throw new Error('ccusage ' + all.join(' ') + ' ended with ' + code + ': ' + err.slice(-400));
		try { return JSON.parse(out); }
		catch { throw new Error('ccusage printed no JSON: ' + (err.split('\n').slice(0, 5).join('\n') || out.slice(0, 200) || 'it printed nothing')); }
	};

	let priceInfo = priceCacheInfo();
	if (!priceInfo.newest || Date.now() - priceInfo.newest > 3_600_000) {
		await runCcusage(['daily', '--by-agent'], {tz: 'Etc/UTC', since: '29991231'}, {...baseEnv, CLAUDE_CONFIG_DIR: emptyDir, CODEX_HOME: emptyDir});
		priceInfo = priceCacheInfo();
	}

	const claudeDir = process.env.CLAUDE_CONFIG_DIR || join(home, '.claude');
	const codexDir = process.env.CODEX_HOME || join(home, '.codex');
	const agyDir = join(home, '.gemini', 'antigravity-cli');
	const codexConfig = join(codexDir, 'config.toml');
	const codexConfigKey = fileKey(codexConfig);

	const cacheFile = join(home, '.cache', 't3tui', 'ccusage-cache-' + hostname() + '-v1.json');
	let cache = null;
	if (existsSync(cacheFile)) {
		try {
			const c = JSON.parse(readFileSync(cacheFile, 'utf8'));
			if (c && c.version === 2 && c.ccusage === CCUSAGE_PKG && c.priceKey === priceInfo.key) cache = c;
		} catch {}
	}
	if (!cache) {
		cache = {
			version: 2, ccusage: CCUSAGE_PKG, tz: '', since: '', priceKey: priceInfo.key, codexConfigKey,
			claude: {}, codexFiles: {}, codexFolders: {}, agySummaryKey: '', agyWorkspaces: {}, agyFolders: {},
			windows: {}, git: {},
		};
	}
	if ((cache.tz !== CUTS[0].tz || !cache.since || cache.since > CUTS[0].since)) {
		cache.tz = CUTS[0].tz;
		cache.since = CUTS[0].since;
		cache.claude = {};
		cache.codexFolders = {};
		cache.agyFolders = {};
	}
	if (cache.codexConfigKey !== codexConfigKey) {
		cache.codexConfigKey = codexConfigKey;
		cache.codexFolders = {};
		for (const k of Object.keys(cache.windows)) if (k.startsWith('codex|')) delete cache.windows[k];
	}

	const totals = CUTS.map(() => ({daily: {}, unpriced: new Set()}));
	const addTotal = (cutIdx, days, unpriced) => {
		mergeDaily(totals[cutIdx].daily, days);
		for (const u of unpriced) totals[cutIdx].unpriced.add(u);
	};
	const spend = [];
	const folderProblems = [];
	const pushSpend = (folderIndex, cutIdx, days, unpriced) => {
		if (!Object.keys(days).length) return;
		spend.push({folder: folderIndex, cut: cutIdx, days, unpriced});
		addTotal(cutIdx, days, unpriced);
	};

	const cutsFor = agent => [...CUTS.entries()].filter(([, cut]) => cut.agents.includes(agent));
	const isHistory = cutIdx => cutIdx === 0;
	const sinceDayOf = since => since.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
	const MARGIN = 86_400_000;

	// ---- Claude Code
	const runClaude = async () => {
		const cuts = cutsFor('claude');
		if (!cuts.length) return;
		const logs = join(claudeDir, 'projects');
		if (!existsSync(logs)) { cache.claude = {}; return; }
		const projDirs = readdirSync(logs, {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name).sort();
		const dirInfos = new Map();
		for (const name of projDirs) {
			const dir = join(logs, name);
			const files = filesUnder(dir).filter(f => f.endsWith('.jsonl')).map(f => ({...statInfo(f), rel: relative(dir, f)}));
			if (files.length) dirInfos.set(name, files);
		}
		for (const k of Object.keys(cache.claude)) if (!dirInfos.has(k)) delete cache.claude[k];

		const nameFor = p => p.replace(/[^a-zA-Z0-9]/g, '-');
		const cwdOf = async (name, files) => {
			for (const {file} of files) {
				for await (const line of lines(file)) {
					const cwd = line.includes('"cwd"') ? parsed(line)?.cwd : undefined;
					if (typeof cwd === 'string' && nameFor(cwd) === name) return cwd;
				}
			}
			return null;
		};

		const parseClaudeInstances = raw => {
			const unpriced = Array.isArray(raw.totals?.unpricedModels) ? raw.totals.unpricedModels : [];
			const projects = Array.isArray(raw.daily) && !raw.daily.length ? {} : (raw.projects ?? {});
			const out = new Map();
			for (const [name, list] of Object.entries(projects)) {
				const days = {};
				const seen = new Set();
				for (const d of list) {
					const s = parseBreakdowns('claude', d.modelBreakdowns ?? [], unpriced);
					if (!s.length) continue;
					const dst = (days[d.date] ??= []);
					for (const x of s) { addSpend(dst, x); if (x.usd === null) seen.add(x.model); }
				}
				out.set(name, {days, unpriced: [...seen]});
			}
			return out;
		};

		const runSubset = async (tag, cut, subset, whole = false) => {
			if (!subset.size) return new Map();
			if (whole) {
				const raw = await runCcusage(['claude', 'daily', '--instances'], cut, {...baseEnv, CLAUDE_CONFIG_DIR: claudeDir});
				return parseClaudeInstances(raw);
			}
			const at = join(temp, 'claude-' + tag);
			mkdirSync(join(at, 'projects'), {recursive: true});
			for (const [name, files] of subset) {
				for (const {file, rel} of files) linkFile(file, join(at, 'projects', name, rel));
			}
			const raw = await runCcusage(['claude', 'daily', '--instances'], cut, {...baseEnv, CLAUDE_CONFIG_DIR: at});
			return parseClaudeInstances(raw);
		};

		// History cut (cut 0)
		if (cuts.some(([i]) => isHistory(i))) {
			const cut0 = CUTS[0];
			const dirty = new Map();
			for (const [name, files] of dirInfos) {
				const fp = fpOf(files);
				if (cache.claude[name]?.fp !== fp) dirty.set(name, files);
			}
			const fresh = await runSubset('hist', cut0, dirty, dirty.size === dirInfos.size);
			await each([...dirty.entries()], async ([name, files]) => {
				const prev = cache.claude[name];
				const cwd = prev?.cwd ?? await cwdOf(name, files);
				const res = fresh.get(name) ?? {days: {}, unpriced: []};
				cache.claude[name] = {fp: fpOf(files), cwd, days: res.days, unpriced: res.unpriced};
			});
			const sinceDay = sinceDayOf(cut0.since);
			for (const name of dirInfos.keys()) {
				const e = cache.claude[name];
				if (!e) continue;
				const days = filterDaysSince(e.days, sinceDay);
				if (Object.keys(days).length) pushSpend(folderOf(e.cwd, name).index, 0, days, e.unpriced);
			}
		}

		// Window cuts
		await Promise.all(cuts.filter(([i]) => !isHistory(i)).map(async ([cutIdx, cut]) => {
			const wKey = 'claude|' + cut.tz + '|' + cut.since;
			const wCache = (cache.windows[wKey] ??= {});
			const cutoff = cut.startMs - MARGIN;
			const recent = new Map();
			const dirty = new Map();
			for (const [name, files] of dirInfos) {
				const kept = files.filter(f => f.mtimeMs >= cutoff);
				if (!kept.length) continue;
				recent.set(name, kept);
				const fp = fpOf(kept);
				if (wCache[name]?.fp !== fp) dirty.set(name, kept);
			}
			const fresh = await runSubset('w' + cutIdx, cut, dirty);
			for (const [name, files] of dirty) {
				const res = fresh.get(name) ?? {days: {}, unpriced: []};
				wCache[name] = {fp: fpOf(files), days: res.days, unpriced: res.unpriced};
			}
			for (const name of recent.keys()) {
				const e = wCache[name];
				if (!e || !Object.keys(e.days).length) continue;
				const cwd = cache.claude[name]?.cwd ?? await cwdOf(name, dirInfos.get(name));
				pushSpend(folderOf(cwd, name).index, cutIdx, e.days, e.unpriced);
			}
		}));
	};

	// ---- Codex and Antigravity shared folder runner
	const runLinked = async (agent, items, shared, folderCache, relBase, subPrefix) => {
		const cuts = cutsFor(agent);
		if (!cuts.length) return;
		const byFolder = new Map();
		for (const item of items) {
			const key = JSON.stringify([item.folder.path, item.folder.logName]);
			let g = byFolder.get(key);
			if (!g) byFolder.set(key, (g = {key, folder: item.folder, files: []}));
			g.files.push(item);
		}
		for (const k of Object.keys(folderCache)) if (!byFolder.has(k)) delete folderCache[k];

		const runFolder = async (tag, cut, files) => {
			const at = join(temp, agent + '-' + tag);
			for (const {file} of files) {
				const to = join(at, subPrefix, relative(relBase, file));
				linkFile(file, to);
			}
			for (const s of shared) {
				if (existsSync(s.src)) linkFile(s.src, join(at, s.dst));
			}
			linkPrices(at);
			const raw = await runCcusage(['daily', '--by-agent'], cut, {...cleanEnv, HOME: at});
			return parseDailyReport(raw, a => a === agent);
		};

		if (cuts.some(([i]) => isHistory(i))) {
			const cut0 = CUTS[0];
			const dirty = [];
			for (const g of byFolder.values()) {
				const fp = fpOf(g.files);
				if (folderCache[g.key]?.fp !== fp) dirty.push({g, fp});
			}
			await each(dirty, async ({g, fp}, idx) => {
				const res = await runFolder('h' + idx, cut0, g.files);
				folderCache[g.key] = {fp, days: res.days, unpriced: res.unpriced};
			});
			const sinceDay = sinceDayOf(cut0.since);
			for (const g of byFolder.values()) {
				const e = folderCache[g.key];
				if (!e) continue;
				const days = filterDaysSince(e.days, sinceDay);
				if (Object.keys(days).length) pushSpend(g.folder.index, 0, days, e.unpriced);
			}
		}

		for (const [cutIdx, cut] of cuts.filter(([i]) => !isHistory(i))) {
			const wKey = agent + '|' + cut.tz + '|' + cut.since;
			const wCache = (cache.windows[wKey] ??= {});
			const cutoff = cut.startMs - MARGIN;
			const active = [];
			const dirty = [];
			for (const g of byFolder.values()) {
				const kept = g.files.filter(f => f.mtimeMs >= cutoff);
				if (!kept.length) continue;
				const fp = fpOf(kept);
				active.push(g);
				if (wCache[g.key]?.fp !== fp) dirty.push({g, kept, fp});
			}
			await each(dirty, async ({g, kept, fp}, idx) => {
				const res = await runFolder('w' + cutIdx + '-' + idx, cut, kept);
				wCache[g.key] = {fp, days: res.days, unpriced: res.unpriced};
			});
			for (const g of active) {
				const e = wCache[g.key];
				if (e && Object.keys(e.days).length) pushSpend(g.folder.index, cutIdx, e.days, e.unpriced);
			}
		}
	};

	const runCodex = async () => {
		if (!cutsFor('codex').length) return;
		const files = ['sessions', 'archived_sessions'].flatMap(d => filesUnder(join(codexDir, d))).filter(f => /\.jsonl(\.zst)?$/.test(f));
		const seen = new Set(files);
		for (const k of Object.keys(cache.codexFiles)) if (!seen.has(k)) delete cache.codexFiles[k];
		const items = await each(files, async file => {
			const info = statInfo(file);
			let meta = cache.codexFiles[file];
			if (!meta || meta.size !== info.size || meta.mtimeMs !== info.mtimeMs) {
				let head = null;
				for await (const line of lines(file)) { head = parsed(line)?.payload; break; }
				meta = {size: info.size, mtimeMs: info.mtimeMs, cwd: typeof head?.cwd === 'string' ? head.cwd : null, logged: head?.git?.repository_url ?? null};
				cache.codexFiles[file] = meta;
			}
			const folder = folderOf(meta.cwd, null);
			if (meta.logged) folder.logged = meta.logged;
			return {...info, rel: relative(codexDir, file), folder};
		});
		await runLinked('codex', items, [{src: codexConfig, dst: join('.codex', 'config.toml')}], cache.codexFolders, codexDir, '.codex');
	};

	let agyFailed = false;
	const runAgy = async () => {
		if (!cutsFor('antigravity').length) return;
		const convDir = join(agyDir, 'conversations');
		const files = filesUnder(convDir).filter(f => f.endsWith('.db'));
		if (!files.length) { cache.agyFolders = {}; return; }
		const sumDb = join(agyDir, 'conversation_summaries.db');
		const sumWal = join(agyDir, 'conversation_summaries.db-wal');
		const sumKey = fileKey(sumDb) + '|' + fileKey(sumWal);
		if (cache.agySummaryKey !== sumKey) {
			const {DatabaseSync} = await import('node:sqlite');
			const copyDir = join(temp, 'agy-sum');
			mkdirSync(copyDir, {recursive: true});
			for (const f of ['conversation_summaries.db-wal', 'conversation_summaries.db']) if (existsSync(join(agyDir, f))) copyFileSync(join(agyDir, f), join(copyDir, f));
			const db = new DatabaseSync(join(copyDir, 'conversation_summaries.db'));
			const ws = {};
			for (const r of db.prepare('SELECT conversation_id, workspace_uris FROM conversation_summaries').all()) {
				const uri = JSON.parse(r.workspace_uris)[0];
				ws[r.conversation_id] = uri?.startsWith('file://') ? fileURLToPath(uri) : null;
			}
			db.close();
			cache.agySummaryKey = sumKey;
			cache.agyWorkspaces = ws;
		}
		const items = files.map(file => {
			const info = statInfo(file);
			const path = cache.agyWorkspaces[basename(file, '.db')] ?? null;
			return {...info, rel: relative(agyDir, file), folder: folderOf(path, null)};
		});
		await runLinked('antigravity', items, [], cache.agyFolders, agyDir, join('.gemini', 'antigravity-cli'));
	};

	const runOtherAgents = async () => {
		const raw0 = await runCcusage(['daily', '--by-agent'], CUTS[0], {...baseEnv, CLAUDE_CONFIG_DIR: emptyDir, CODEX_HOME: emptyDir});
		const other0 = parseDailyReport(raw0, a => a !== 'claude' && a !== 'codex' && a !== 'antigravity');
		addTotal(0, other0.days, other0.unpriced);
		const hasOther = Object.keys(other0.days).length > 0;
		const agy0 = parseDailyReport(raw0, a => a === 'antigravity');
		return {hasOther, agy0};
	};

	const safe = async (agent, fn) => {
		try { await fn(); }
		catch (e) {
			folderProblems.push({agents: [agent], error: e.message});
			if (agent === 'antigravity') agyFailed = true;
			else {
				// Totals still stand if folder splitting failed for claude or codex.
				for (const [cutIdx, cut] of cutsFor(agent)) {
					const env = agent === 'claude' ? {...baseEnv, CODEX_HOME: emptyDir} : {...baseEnv, CLAUDE_CONFIG_DIR: emptyDir};
					const raw = await runCcusage(['daily', '--by-agent'], cut, env);
					const res = parseDailyReport(raw, a => a === agent);
					addTotal(cutIdx, res.days, res.unpriced);
				}
			}
		}
	};

	const [, , , otherInfo] = await Promise.all([
		safe('claude', runClaude),
		safe('codex', runCodex),
		safe('antigravity', runAgy),
		runOtherAgents(),
	]);

	// If Antigravity folder splitting failed, its totals from otherAgents (or direct reads) stand.
	if (agyFailed) {
		addTotal(0, otherInfo.agy0.days, otherInfo.agy0.unpriced);
		await Promise.all(cutsFor('antigravity').filter(([i]) => !isHistory(i)).map(async ([cutIdx, cut]) => {
			const raw = await runCcusage(['daily', '--by-agent'], cut, {...baseEnv, CLAUDE_CONFIG_DIR: emptyDir, CODEX_HOME: emptyDir});
			const res = parseDailyReport(raw, a => a === 'antigravity');
			addTotal(cutIdx, res.days, res.unpriced);
		}));
	}
	// Non-folder agents (e.g. Hermes) for window cuts, only when cut 0 actually had any.
	if (otherInfo.hasOther) {
		await Promise.all(CUTS.slice(1).map(async (cut, idx) => {
			if (!cut.agents.includes('claude') && !cut.agents.includes('codex')) return;
			const raw = await runCcusage(['daily', '--by-agent'], cut, {...baseEnv, CLAUDE_CONFIG_DIR: emptyDir, CODEX_HOME: emptyDir});
			const res = parseDailyReport(raw, a => a !== 'claude' && a !== 'codex' && a !== 'antigravity');
			addTotal(idx + 1, res.days, res.unpriced);
		}));
	}

	// ---- t3tui's own use, the pages it has Claude write (src/pages/log.ts). Claude Code
	// keeps no log of it, so ccusage can't know of it.
	const ownLog = join(home, OWN_LOG);
	if (existsSync(ownLog)) {
		const {DatabaseSync} = await import('node:sqlite');
		const db = new DatabaseSync(ownLog, {readOnly: true, timeout: 5000});
		const since = db.prepare('SELECT at, model, input + cache_write + cache_read + output AS tokens, usd FROM spend WHERE at >= ?');
		for (const [cutIdx, cut] of cutsFor('claude')) {
			const day = new Intl.DateTimeFormat('en-CA', {timeZone: cut.tz, year: 'numeric', month: '2-digit', day: '2-digit'});
			const days = {};
			const unpriced = new Set();
			for (const s of since.all(cut.startMs)) {
				addSpend((days[day.format(s.at)] ??= []), {agent: OWN, model: s.model, usd: s.usd, tokens: s.tokens});
				if (s.usd === null) unpriced.add(s.model);
			}
			addTotal(cutIdx, days, unpriced);
		}
		db.close();
	}

	// ---- git metadata (cached for 10 min per existing folder path)
	const spentFolders = new Set(spend.map(s => s.folder));
	const found = [...folders.values()].filter(f => spentFolders.has(f.index));
	const now = Date.now();
	const GIT_TTL = 600_000;
	try {
		await each(found, async folder => {
			if (folder.logged) folder.remote = ownerRepo(folder.logged);
			if (folder.path === null || !existsSync(folder.path)) return;
			const cachedGit = cache.git[folder.path];
			if (cachedGit && now - cachedGit.at < GIT_TTL) {
				folder.checkout = cachedGit.checkout;
				if (cachedGit.remote !== null) folder.remote = cachedGit.remote;
				return;
			}
			const top = await run('git', ['-C', folder.path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], {...process.env, LC_ALL: 'C'});
			if (top.code !== 0) {
				if (/not a git repository|not point to a valid repository/.test(top.err)) {
					cache.git[folder.path] = {at: now, remote: null, checkout: null};
					return;
				}
				throw new Error('git rev-parse in ' + folder.path + ' ended with ' + top.code + ': ' + top.err);
			}
			const [checkout, common] = top.out.trim().split('\n');
			folder.checkout = basename(basename(common) === '.git' ? dirname(common) : checkout);
			const origin = await run('git', ['-C', folder.path, 'config', '--get', 'remote.origin.url'], {...process.env, LC_ALL: 'C'});
			if (origin.code > 1) throw new Error('git config in ' + folder.path + ' ended with ' + origin.code + ': ' + origin.err);
			const remote = origin.code === 0 ? ownerRepo(origin.out.trim()) : null;
			if (remote !== null) folder.remote = remote;
			cache.git[folder.path] = {at: now, remote, checkout: folder.checkout};
		});
	} catch (e) {
		folderProblems.push({agents: ['claude', 'codex', 'antigravity'], error: e.message});
		spend.length = 0;
		found.length = 0;
	}

	// Prune expired window cuts (>14 days old) and save cache atomically.
	const staleSince = new Date(now - 14 * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
	for (const k of Object.keys(cache.windows)) {
		const since = k.split('|')[2] ?? '';
		if (since && since < staleSince) delete cache.windows[k];
	}
	try {
		mkdirSync(dirname(cacheFile), {recursive: true});
		const tmpCache = cacheFile + '.' + process.pid + '.tmp';
		writeFileSync(tmpCache, JSON.stringify(cache), {mode: 0o600});
		renameSync(tmpCache, cacheFile);
	} catch {}

	process.stdout.write(JSON.stringify({
		home,
		totals: totals.map(t => ({daily: t.daily, unpriced: [...t.unpriced]})),
		folders: found.map(({index, path, logName, remote, checkout}) => ({index, path, logName, remote, checkout})),
		spend,
		folderProblems,
	}));
} catch (e) {
	console.error(e.message);
	process.exit(1);
}
`;

export const ccusageSourceCommand = (cuts: Cut[]): string => {
	const dated = cuts.map(cut => {
		const day = cut.since.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
		return {...cut, startMs: startOfDay(day, cut.tz)};
	});
	const header = `const CCUSAGE_PKG = ${JSON.stringify(CCUSAGE)};\nconst CCUSAGE_VER = ${JSON.stringify(CCUSAGE_VER)};\nconst OWN = ${JSON.stringify(OWN)};\nconst OWN_LOG = ${JSON.stringify(LOG)};\nconst CUTS = ${JSON.stringify(dated)};\n`;
	const program = Buffer.from(header + HELPER).toString('base64');
	return `${CCUSAGE_ENV} node --no-warnings --input-type=module -e 'import "data:text/javascript;base64,${program}"'`;
};

// ---------------------------------------------------------------- its output

export type FolderRead = {folder: FolderInfo | null; cuts: Map<number, Record<string, ModelSpend[]>>};
export type CcusageSourceRead = {totals: CcusageDays[]; folders: FolderRead[]; folderProblems: FolderProblem[]};

const orNull = (o: JsonObject, key: string, what: string): string | null => {
	if (!(key in o)) throw new Error(`${what} has no "${key}"`);
	return o[key] === null ? null : text(o, key, what);
};

const parseSpendList = (raw: unknown, what: string): ModelSpend[] => {
	if (!Array.isArray(raw)) throw new Error(`${what} should be a JSON array`);
	return raw.map((item, i): ModelSpend => {
		const m = asObject(item, `${what} entry ${i + 1}`);
		if (!('usd' in m)) throw new Error(`${what} entry ${i + 1} has no "usd"`);
		const usd = m['usd'] === null ? null : dollars(m, 'usd', `${what} entry ${i + 1}`);
		return {agent: text(m, 'agent', `${what} entry ${i + 1}`), model: text(m, 'model', `${what} entry ${i + 1}`), usd, tokens: count(m, 'tokens', `${what} entry ${i + 1}`)};
	});
};

const parseDaysMap = (raw: unknown, what: string): Record<string, ModelSpend[]> => {
	const o = asObject(raw, what);
	const daily: Record<string, ModelSpend[]> = {};
	for (const [day, listRaw] of Object.entries(o)) {
		if (!DATE.test(day)) throw new Error(`${what} has key "${day}", not a date (YYYY-MM-DD)`);
		daily[day] = parseSpendList(listRaw, `${what} ${day}`);
	}
	return daily;
};

const parseUnpriced = (o: JsonObject, what: string): string[] => {
	const raw = list(o, 'unpriced', what);
	if (!raw.every(m => typeof m === 'string' && m)) throw new Error(`${what} unpriced should be model names`);
	return raw as string[];
};

// What a path alone says: the scratch folder of a T3 thread, or a T3
// worktree, which names its repo even once it is deleted.
const T3_SCRATCH = /^~\/\.t3\/scratch\/([^/]+)/;
const T3_WORKTREE = /^~\/\.t3\/worktrees\/([^/]+)\/[^/]/;

export const parseCcusageSource = (stdout: string, expectedCuts: number): CcusageSourceRead => {
	const output = "the ccusage helper's output";
	const root = asObject(parseJson(stdout, output), output);
	const home = text(root, 'home', output);
	const rawTotals = list(root, 'totals', output);
	if (rawTotals.length !== expectedCuts) throw new Error(`${output} returned ${rawTotals.length} cuts, expected ${expectedCuts}`);
	const totals: CcusageDays[] = rawTotals.map((t, i) => {
		const what = `${output} cut ${i}`;
		const o = asObject(t, what);
		return {daily: parseDaysMap(o['daily'], `${what} daily`), unpriced: parseUnpriced(o, what)};
	});
	const reads = new Map<number, FolderRead>();
	for (const [i, f] of list(root, 'folders', output).entries()) {
		const what = `${output} folder ${i + 1}`;
		const o = asObject(f, what);
		const full = orNull(o, 'path', what);
		const path = full === home ? '~' : full?.startsWith(`${home}/`) ? `~${full.slice(home.length)}` : full;
		const logName = orNull(o, 'logName', what);
		const named = (pattern: RegExp) => (path === null ? null : (pattern.exec(path)?.[1] ?? null));
		const folder: FolderInfo = {path, logName, remote: orNull(o, 'remote', what), repo: named(T3_WORKTREE) ?? orNull(o, 'checkout', what), scratch: named(T3_SCRATCH)};
		reads.set(count(o, 'index', what), {folder: path === null && logName === null ? null : folder, cuts: new Map()});
	}
	for (const [i, s] of list(root, 'spend', output).entries()) {
		const what = `${output} spend ${i + 1}`;
		const o = asObject(s, what);
		const read = reads.get(count(o, 'folder', what));
		if (!read) throw new Error(`${what} is for a folder it doesn't list`);
		const cut = count(o, 'cut', what);
		const days = read.cuts.get(cut) ?? {};
		for (const [day, spendList] of Object.entries(parseDaysMap(o['days'], `${what} days`))) {
			for (const m of spendList) addSpend((days[day] ??= []), m);
		}
		read.cuts.set(cut, days);
	}
	const folderProblems: FolderProblem[] = list(root, 'folderProblems', output).map((p, i) => {
		const what = `${output} folderProblem ${i + 1}`;
		const o = asObject(p, what);
		const agents = list(o, 'agents', what);
		if (!agents.every(a => typeof a === 'string' && a)) throw new Error(`${what} agents should be strings`);
		return {agents: agents as string[], error: text(o, 'error', what)};
	});
	return {totals, folders: [...reads.values()], folderProblems};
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
