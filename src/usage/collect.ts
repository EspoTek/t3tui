// Reads a UsageReport through the reader (see types.ts): the reader's host
// name and sources file, then T3's limits and Antigravity's limits in parallel.
// Spend sources start as soon as T3's limits arrive (without waiting ~3.5 s for
// `agy usage`), each running one batched command over one connection. If
// Antigravity has used windows, only sources that actually recorded recent
// Antigravity spend run a tiny follow-up cut once `agy` finishes.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import type {Shell} from '../t3/move.ts';
import {AGY_USAGE, agyWindows, parseAgyUsage} from './agy.ts';
import {chadLlmBatchCommand, parseChadLlmBatch, rowSpend, type ChadLlmUsage} from './chadllm.ts';
import {ccusageSourceCommand, parseCcusageSource, type Cut} from './folders.ts';
import {fetchPrices, type PriceList} from './pricing.ts';
import {batchScript, onReader, parseBatch, spawnOnReader, type BatchRun} from './shell.ts';
import {SOURCES_FILE, parseSources} from './sources.ts';
import {addSpend, sumDays} from './spend.ts';
import {dateIn, isoWithOffset, reportDays, startOfDay, wholeHourCut} from './time.ts';
import {FOLDER_AGENTS, accountOf, agentInfo, type Entity, type FolderProblem, type FolderSpend, type ModelSpend, type RelayLimit, type SourceConfig, type SourceProgress, type SourceStatus, type UsageReport, type WindowRef, type WindowSplit} from './types.ts';

export type CollectOptions = {
	reader: Shell; // the machine the read goes through: this one (ssh null), or one reached over ssh
	getWindows: () => Promise<WindowRef[]>; // refresh T3 in parallel with agy
	tz: string; // IANA zone to cut days in (the machine t3tui runs on)
	days: number; // how many days of history, today included (365)
	onProgress: (p: SourceProgress[], partial?: UsageReport) => void; // called whenever a source's state changes
	signal: AbortSignal; // closing the view cancels the read (kills the ssh processes)
};

const lastLines = (s: string, n: number) =>
	s
		.split('\n')
		.map(l => l.trimEnd())
		.filter(Boolean)
		.slice(-n)
		.join('\n');

type Ran = {stdout: string; stderr: string};

// Has the reader run a command line; rejects with the last lines it (or ssh
// on the way) wrote to stderr. Aborting kills it.
const runOnReader = (reader: Shell, line: string, signal: AbortSignal): Promise<Ran> =>
	new Promise((resolve, reject) => {
		const {program, args} = spawnOnReader(reader, line);
		const child = spawn(program, args, {signal, stdio: ['ignore', 'pipe', 'pipe']});
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
		child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
		child.on('error', reject);
		child.on('close', (code, sig) => {
			if (code === 0) resolve({stdout, stderr});
			else reject(new Error(`${lastLines(stderr, 4) || 'no error output'} (exit ${code ?? sig})`));
		});
	});

// What one source gave: its status, its entities, and its part of each
// window's split (by the window's index in allWindows).
type SourceResult = {
	status: SourceStatus;
	entities: Entity[];
	splits: Map<number, {countedFrom: number; byEntity: Record<string, ModelSpend[]>}>;
	unpriced: string[];
	folders: FolderSpend[];
	firstMinute?: number | null; // chad_llm's firstMinute, for filling agy window countedFrom
	daily?: Record<string, ModelSpend[]>; // ccusage's cut 0 daily, to skip agy follow-up when unused
};

type Read = Omit<SourceResult, 'status'> & {note: string | null; folderProblems: FolderProblem[]};

// Commands run at once on a source over one connection (see batchScript):
// through its hop, or on the reader itself (hop null).
const runBatch = async (reader: Shell, hop: string[] | null, commands: string[], signal: AbortSignal): Promise<BatchRun[]> => {
	const nonce = randomBytes(8).toString('hex');
	let stdout: string;
	try {
		stdout = (await runOnReader(reader, onReader(hop, batchScript(commands, nonce)), signal)).stdout;
	} catch (e) {
		signal.throwIfAborted();
		throw new Error(hop ? `couldn't be reached from ${reader.label}: ${(e as Error).message}` : (e as Error).message);
	}
	return parseBatch(stdout, nonce, commands.length);
};

const succeeded = (r: BatchRun): Ran => {
	if (r.code !== 0) throw new Error(`${lastLines(r.stderr, 4) || 'no error output'} (exit ${r.code})`);
	return {stdout: r.stdout, stderr: r.stderr};
};

type Context = {
	opts: CollectOptions;
	hopOf: (s: SourceConfig) => string[] | null; // null for the reader's own entry
	days: string[];
	used: [number, WindowRef][]; // T3's used windows, by index
	prices: () => Promise<PriceList>;
	progress: (detail: string) => void;
};

const readCcusage = async (source: SourceConfig, ctx: Context): Promise<Read> => {
	const cuts = ctx.used.map(([i, w]) => ({i, w, cut: wholeHourCut(w.start)}));
	const history: Cut = {tz: ctx.opts.tz, since: ctx.days[0]!.replaceAll('-', ''), agents: FOLDER_AGENTS};
	const reads: Cut[] = [history];
	const readOf = cuts.map(({w, cut}) => {
		const agents = FOLDER_AGENTS.filter(a => agentInfo(a).account === w.account);
		let at = reads.findIndex(r => r.tz === cut.zone && r.since === cut.since);
		if (at < 0) at = reads.push({tz: cut.zone, since: cut.since, agents: []}) - 1;
		reads[at]!.agents = [...new Set([...reads[at]!.agents, ...agents])];
		return at;
	});
	ctx.progress('ccusage');
	const ran = await runBatch(ctx.opts.reader, ctx.hopOf(source), [ccusageSourceCommand(reads, 'full')], ctx.opts.signal);
	const parsed = parseCcusageSource(succeeded(ran[0]!).stdout, reads.length);
	const daily = parsed.totals[0]!.daily;
	const entity: Entity = {id: source.name, label: source.name, group: source.group, source: source.name, historyFrom: Object.keys(daily).sort()[0] ?? null, daily};
	const windows = cuts.map(({i, w, cut}, k) => ({i, w, at: cut.at, cut: readOf[k]!, total: sumDays(parsed.totals[readOf[k]!]!.daily)}));
	const splits = new Map(windows.map(({i, at, total}) => [i, {countedFrom: at, byEntity: {[entity.id]: total}}]));
	const folderProblems = [...parsed.folderProblems];
	const adds = (s: ModelSpend) => !folderProblems.some(p => p.agents.includes(s.agent));
	const folders: FolderSpend[] = parsed.folders.map(({folder, cuts: read}) => ({
		entity: entity.id,
		folder,
		daily: Object.fromEntries(Object.entries(read.get(0) ?? {}).map(([day, spend]) => [day, spend.filter(adds)])),
		windows: Object.fromEntries(windows.map(({i, w, cut}) => [i, sumDays(read.get(cut) ?? {}).filter(s => adds(s) && accountOf(s) === w.account)])),
	}));
	return {entities: [entity], splits, unpriced: [...new Set(parsed.totals.flatMap(r => r.unpriced))], folders, folderProblems, note: null, daily};
};

// Reads Antigravity window cuts on a ccusage source that actually has recent
// Antigravity spend, merging the splits and folder windows into `result`.
const readCcusageAgyCuts = async (result: SourceResult, agyUsed: [number, WindowRef][], opts: CollectOptions, hop: string[] | null): Promise<void> => {
	const entity = result.entities[0];
	if (!entity || !result.status.ok) return;
	const cuts = agyUsed.map(([i, w]) => ({i, w, cut: wholeHourCut(w.start)}));
	const earliest = dateIn(Math.min(...cuts.map(c => c.cut.at)) - 86_400_000, opts.tz);
	const hasAgy = Object.entries(result.daily ?? {}).some(([day, list]) => day >= earliest && list.some(s => s.agent === 'antigravity'));
	if (!hasAgy) {
		for (const {i, cut} of cuts) result.splits.set(i, {countedFrom: cut.at, byEntity: {[entity.id]: []}});
		return;
	}
	const reads: Cut[] = [];
	const readOf = cuts.map(({cut}) => {
		let at = reads.findIndex(r => r.tz === cut.zone && r.since === cut.since);
		if (at < 0) at = reads.push({tz: cut.zone, since: cut.since, agents: ['antigravity']}) - 1;
		return at;
	});
	const started = performance.now();
	const ran = await runBatch(opts.reader, hop, [ccusageSourceCommand(reads, 'agy-cuts')], opts.signal);
	const parsed = parseCcusageSource(succeeded(ran[0]!).stdout, reads.length);
	result.status.seconds = Math.round((result.status.seconds + (performance.now() - started) / 1000) * 10) / 10;
	for (const u of parsed.totals.flatMap(r => r.unpriced)) if (!result.unpriced.includes(u)) result.unpriced.push(u);
	const windows = cuts.map(({i, w, cut}, k) => ({i, w, at: cut.at, cut: readOf[k]!, total: sumDays(parsed.totals[readOf[k]!]!.daily)}));
	for (const {i, at, total} of windows) result.splits.set(i, {countedFrom: at, byEntity: {[entity.id]: total}});

	for (const p of parsed.folderProblems) {
		if (!result.status.folderProblems.some(x => x.error === p.error)) result.status.folderProblems.push(p);
	}
	const badAgy = result.status.folderProblems.some(p => p.agents.includes('antigravity'));
	if (badAgy) {
		for (const f of result.folders) {
			for (const [day, list] of Object.entries(f.daily)) f.daily[day] = list.filter(s => s.agent !== 'antigravity');
			for (const [k, list] of Object.entries(f.windows)) f.windows[Number(k)] = list.filter(s => s.agent !== 'antigravity');
		}
		return;
	}
	const byKey = new Map(result.folders.map(f => [JSON.stringify(f.folder), f]));
	for (const {folder, cuts: read} of parsed.folders) {
		const key = JSON.stringify(folder);
		let dst = byKey.get(key);
		if (!dst) {
			dst = {entity: entity.id, folder, daily: {}, windows: {}};
			result.folders.push(dst);
			byKey.set(key, dst);
		}
		for (const {i, w, cut} of windows) {
			const agySpend = sumDays(read.get(cut) ?? {}).filter(s => accountOf(s) === w.account);
			if (agySpend.length) dst.windows[i] = agySpend;
		}
	}
};

const readChadLlm = async (source: SourceConfig, ctx: Context): Promise<Read> => {
	// A weekly limit and its model-specific limits often start at the same second.
	const starts = [startOfDay(ctx.days[0]!, ctx.opts.tz), ...ctx.used.map(([, w]) => w.start)].map(isoWithOffset);
	const unique = [...new Set(starts)];
	ctx.progress('chad_llm');
	const ran = await runBatch(ctx.opts.reader, ctx.hopOf(source), [chadLlmBatchCommand(unique, ctx.opts.tz)], ctx.opts.signal);
	const reports = parseChadLlmBatch(succeeded(ran[0]!).stdout, unique.length);
	const [history, ...windows]: ChadLlmUsage[] = starts.map(s => reports[unique.indexOf(s)]!);
	const first = history!.firstMinute;
	if (first === null) return {entities: [], splits: new Map(), unpriced: [], folders: [], folderProblems: [], note: 'nothing recorded yet', firstMinute: null};
	const all = [history!, ...windows].flatMap(u => u.rows);
	const prices = all.some(r => r.billedUsd === null) ? await ctx.prices() : null;
	const unpriced = new Set<string>();
	const spendOf = (row: (typeof all)[number]) => {
		const s = rowSpend(row, prices);
		if (s.usd === null) unpriced.add(s.model);
		return s;
	};
	const idOf = (app: string) => `${source.name}/${app}`;
	const byApp = new Map<string, Entity>();
	for (const row of history!.rows) {
		let e = byApp.get(row.app);
		if (!e) byApp.set(row.app, (e = {id: idOf(row.app), label: row.app, group: source.group, source: source.name, historyFrom: dateIn(first, ctx.opts.tz), daily: {}}));
		addSpend((e.daily[row.period] ??= []), spendOf(row));
	}
	const splits = new Map(
		ctx.used.map(([i, w], k) => {
			const byEntity: Record<string, ModelSpend[]> = Object.fromEntries([...byApp.values()].map(e => [e.id, []]));
			for (const row of windows[k]!.rows) addSpend((byEntity[idOf(row.app)] ??= []), spendOf(row));
			return [i, {countedFrom: Math.max(w.start, first), byEntity}];
		}),
	);
	return {entities: [...byApp.values()], splits, unpriced: [...unpriced], folders: [], folderProblems: [], note: null, firstMinute: first};
};

// A promise started now and awaited further down. When the read stops
// before that await (an abort, which also makes this one reject), nothing
// would hear it reject, and Node counts that as a crash: Esc while Usage was
// loading took t3tui down. Marking it heard leaves the rejection for the
// await below; only an error after the one already thrown goes unseen.
const awaitedLater = <T>(p: Promise<T>): Promise<T> => {
	p.catch(() => {});
	return p;
};

export const collectUsage = async (opts: CollectOptions): Promise<UsageReport> => {
	const {reader, signal, tz} = opts;
	signal.throwIfAborted();
	const where = `${reader.label}:${SOURCES_FILE}`;
	let out: string;
	try {
		out = (await runOnReader(reader, onReader(null, `hostname -s && cat ${SOURCES_FILE}`), signal)).stdout;
	} catch (e) {
		signal.throwIfAborted();
		throw new Error(`Couldn't read ${where}: ${(e as Error).message}`);
	}
	const newline = out.indexOf('\n');
	const readerHost = out.slice(0, newline).trim();
	if (newline < 0 || !readerHost) throw new Error(`${reader.label} printed no host name before ${SOURCES_FILE}`);
	const all = parseSources(out.slice(newline + 1), where);
	// A machine often can't ssh to itself, so the reader's own entry runs there directly.
	const hopOf = (s: SourceConfig) => (s.host.toLowerCase() === readerHost.toLowerCase() ? null : s.ssh);
	const sources = all.filter((s): s is SourceConfig & {kind: 'ccusage' | 'chad_llm'} => s.kind !== 'agy-limits');
	const agyEntry = all.find(s => s.kind === 'agy-limits') ?? null;

	const progress = new Map<string, SourceProgress>(all.map(s => [s.name, {name: s.name, state: s === agyEntry ? 'reading' : 'waiting', detail: null}]));
	const reportProgress = (p: SourceProgress, partial?: UsageReport) => {
		progress.set(p.name, p);
		opts.onProgress([...progress.values()], partial);
	};
	opts.onProgress([...progress.values()]);

	let relayLimits: RelayLimit[] = [];
	let agyStatus: SourceStatus | null = null;
	const readAgy = async (): Promise<SourceStatus | null> => {
		if (!agyEntry) return null;
		const started = performance.now();
		const base = {name: agyEntry.name, kind: agyEntry.kind, group: agyEntry.group};
		try {
			relayLimits = parseAgyUsage(succeeded((await runBatch(reader, hopOf(agyEntry), [AGY_USAGE], signal))[0]!).stdout);
			agyStatus = {...base, ok: true, entities: [], seconds: Math.round((performance.now() - started) / 100) / 10, note: null, folderProblems: []};
			reportProgress({name: agyEntry.name, state: 'done', detail: null, relayLimits});
			return agyStatus;
		} catch (e) {
			signal.throwIfAborted();
			const error = (e as Error).message;
			agyStatus = {...base, ok: false, error, seconds: Math.round((performance.now() - started) / 100) / 10};
			reportProgress({name: agyEntry.name, state: 'failed', detail: error});
			return agyStatus;
		}
	};

	// Start T3 windows and Antigravity limits in parallel, but don't block spend
	// sources on `agy usage` (~3.5 s).
	const agyPromise = awaitedLater(readAgy());
	const t3 = await opts.getWindows();
	signal.throwIfAborted();
	const readAt = Date.now();
	const days = reportDays(readAt, tz, opts.days);
	let allWindows: WindowRef[] = [...t3];
	const t3Used = t3.flatMap((w, i): [number, WindowRef][] => (w.usedPct > 0 ? [[i, w]] : []));

	// LiteLLM's prices, fetched once, and only if a source has tokens to price.
	let prices: Promise<PriceList> | null = null;
	const getPrices = () =>
		(prices ??= fetchPrices(signal).catch((e: unknown) => {
			throw new Error(`Couldn't read LiteLLM's prices: ${(e as Error).message}`);
		}));

	const readSource = async (source: (typeof sources)[number]): Promise<SourceResult> => {
		const started = performance.now();
		const seconds = () => Math.round((performance.now() - started) / 100) / 10;
		const base = {name: source.name, kind: source.kind, group: source.group};
		const ctx: Context = {opts, hopOf, days, used: t3Used, prices: getPrices, progress: detail => reportProgress({name: source.name, state: 'reading', detail})};
		try {
			const read = source.kind === 'ccusage' ? await readCcusage(source, ctx) : await readChadLlm(source, ctx);
			return {
				status: {...base, ok: true, entities: read.entities.map(e => e.id), seconds: seconds(), note: read.note, folderProblems: read.folderProblems},
				entities: read.entities,
				splits: read.splits,
				unpriced: read.unpriced,
				folders: read.folders,
				firstMinute: read.firstMinute,
				daily: read.daily,
			};
		} catch (e) {
			signal.throwIfAborted();
			const error = (e as Error).message;
			return {status: {...base, ok: false, error, seconds: seconds()}, entities: [], splits: new Map(), unpriced: [], folders: []};
		}
	};

	const finished = new Map<string, SourceResult>();
	const agyStarted = new Set<string>();
	const agyDoneFor = new Set<string>();
	let agyReady = false;
	let agyUsed: [number, WindowRef][] = [];

	const snapshot = (final: boolean): UsageReport => {
		const results = sources.flatMap(s => (finished.has(s.name) ? [finished.get(s.name)!] : []));
		const showAgy = final || (agyReady && results.every(r => !r.status.ok || agyDoneFor.has(r.status.name)));
		const windows: WindowSplit[] = (showAgy ? allWindows : t3).map((window, i) => {
			const split: WindowSplit = {window, countedFrom: {}, byEntity: {}};
			for (const r of results) {
				const part = r.splits.get(i);
				if (!part) continue;
				split.countedFrom[r.status.name] = part.countedFrom;
				Object.assign(split.byEntity, part.byEntity);
			}
			return split;
		});
		return {
			readAt,
			tz,
			days,
			windows,
			relayLimits: showAgy ? relayLimits : [],
			entities: results.flatMap(r => r.entities),
			sources: all.flatMap(s => {
				if (s === agyEntry) return agyStatus ? [agyStatus] : [];
				const result = finished.get(s.name);
				return result ? [result.status] : [];
			}),
			pending: final ? [] : sources.filter(s => !finished.has(s.name)).map(s => s.name),
			unpricedModels: [...new Set(results.flatMap(r => r.unpriced))].sort(),
			folders: results.flatMap(r => r.folders),
			agyLimits: !agyEntry ? 'not set up' : agyStatus === null ? 'read' : agyStatus.ok ? 'read' : 'failed',
		};
	};

	const emitPartial = () => {
		const waitingMore = finished.size < sources.length || (agyEntry !== null && !agyReady);
		const partial = waitingMore && [...finished.values()].some(r => r.entities.length);
		opts.onProgress([...progress.values()], partial ? snapshot(false) : undefined);
	};

	const attachAgy = async (source: (typeof sources)[number], result: SourceResult): Promise<void> => {
		if (agyStarted.has(source.name)) return;
		agyStarted.add(source.name);
		if (!result.status.ok || !agyUsed.length) {
			agyDoneFor.add(source.name);
			return;
		}
		if (source.kind === 'chad_llm') {
			const first = result.firstMinute;
			if (first !== null && first !== undefined) {
				for (const [i, w] of agyUsed) {
					result.splits.set(i, {countedFrom: Math.max(w.start, first), byEntity: Object.fromEntries(result.entities.map(e => [e.id, []]))});
				}
			}
			agyDoneFor.add(source.name);
			return;
		}
		try {
			await readCcusageAgyCuts(result, agyUsed, opts, hopOf(source));
		} catch (e) {
			signal.throwIfAborted();
			const error = (e as Error).message;
			result.status = {name: source.name, kind: source.kind, group: source.group, ok: false, error, seconds: result.status.seconds};
			result.entities = [];
			result.splits = new Map();
			result.unpriced = [];
			result.folders = [];
			progress.set(source.name, {name: source.name, state: 'failed', detail: error});
		}
		agyDoneFor.add(source.name);
	};

	const agySettled = awaitedLater(agyPromise.then(async () => {
		signal.throwIfAborted();
		const agyWins = agyWindows(relayLimits);
		allWindows = [...t3, ...agyWins];
		agyUsed = agyWins.flatMap((w, k): [number, WindowRef][] => (w.usedPct > 0 ? [[t3.length + k, w]] : []));
		agyReady = true;
		// Attach Antigravity splits to sources that already finished Phase 2 so
		// Antigravity columns appear even while a sleeping host is timing out.
		await Promise.all(
			sources.map(async source => {
				const result = finished.get(source.name);
				if (result && !agyDoneFor.has(source.name)) await attachAgy(source, result);
			}),
		);
		signal.throwIfAborted();
		if (finished.size < sources.length) emitPartial();
	}));

	// Phase 2: read every spend source immediately with T3's windows.
	await Promise.all(
		sources.map(async source => {
			const result = await readSource(source);
			signal.throwIfAborted();
			const {status} = result;
			finished.set(source.name, result);
			progress.set(source.name, {name: source.name, state: status.ok ? 'done' : 'failed', detail: status.ok ? status.note : status.error});
			if (agyReady && !agyDoneFor.has(source.name)) await attachAgy(source, result);
			emitPartial();
		}),
	);

	await agySettled;
	// Ensure any source that finished Phase 2 concurrently with agySettled gets attached.
	await Promise.all(
		sources.map(async source => {
			const result = finished.get(source.name);
			if (result && !agyDoneFor.has(source.name)) await attachAgy(source, result);
		}),
	);
	signal.throwIfAborted();
	return snapshot(true);
};
