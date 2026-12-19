// Reads a UsageReport through the reader (see types.ts): the reader's host
// name and sources file, then T3's limits. Spend sources start as soon as
// T3's limits arrive, each running one batched command over one connection.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import type {Shell} from '../t3/move.ts';
import {chadLlmBatchCommand, parseChadLlmBatch, rowSpend, type ChadLlmUsage} from './chadllm.ts';
import {ccusageSourceCommand, parseCcusageSource, type Cut} from './folders.ts';
import {fetchPrices, type PriceList} from './pricing.ts';
import {batchScript, onReader, parseBatch, spawnOnReader, type BatchRun} from './shell.ts';
import {SOURCES_FILE, parseSources} from './sources.ts';
import {addSpend, sumDays} from './spend.ts';
import {dateIn, isoWithOffset, reportDays, startOfDay, wholeHourCut} from './time.ts';
import {FOLDER_AGENTS, accountOf, agentInfo, type Entity, type FolderProblem, type FolderSpend, type ModelSpend, type SourceConfig, type SourceProgress, type SourceStatus, type UsageReport, type WindowRef, type WindowSplit} from './types.ts';

export type CollectOptions = {
	reader: Shell; // the machine the read goes through: this one (ssh null), or one reached over ssh
	getWindows: () => Promise<WindowRef[]>; // T3's limits, refreshed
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
	const ran = await runBatch(ctx.opts.reader, ctx.hopOf(source), [ccusageSourceCommand(reads)], ctx.opts.signal);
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
	return {entities: [entity], splits, unpriced: [...new Set(parsed.totals.flatMap(r => r.unpriced))], folders, folderProblems, note: null};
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
	if (first === null) return {entities: [], splits: new Map(), unpriced: [], folders: [], folderProblems: [], note: 'nothing recorded yet'};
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
	return {entities: [...byApp.values()], splits, unpriced: [...unpriced], folders: [], folderProblems: [], note: null};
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
	const sources = all;

	const progress = new Map<string, SourceProgress>(sources.map(s => [s.name, {name: s.name, state: 'waiting', detail: null}]));
	const reportProgress = (p: SourceProgress, partial?: UsageReport) => {
		progress.set(p.name, p);
		opts.onProgress([...progress.values()], partial);
	};
	opts.onProgress([...progress.values()]);

	const t3 = await opts.getWindows();
	signal.throwIfAborted();
	const readAt = Date.now();
	const days = reportDays(readAt, tz, opts.days);
	const t3Used = t3.flatMap((w, i): [number, WindowRef][] => (w.usedPct > 0 ? [[i, w]] : []));

	// LiteLLM's prices, fetched once, and only if a source has tokens to price.
	let prices: Promise<PriceList> | null = null;
	const getPrices = () =>
		(prices ??= fetchPrices(signal).catch((e: unknown) => {
			throw new Error(`Couldn't read LiteLLM's prices: ${(e as Error).message}`);
		}));

	const readSource = async (source: SourceConfig): Promise<SourceResult> => {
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
			};
		} catch (e) {
			signal.throwIfAborted();
			const error = (e as Error).message;
			return {status: {...base, ok: false, error, seconds: seconds()}, entities: [], splits: new Map(), unpriced: [], folders: []};
		}
	};

	const finished = new Map<string, SourceResult>();
	const snapshot = (final: boolean): UsageReport => {
		const results = sources.flatMap(s => (finished.has(s.name) ? [finished.get(s.name)!] : []));
		const windows: WindowSplit[] = t3.map((window, i) => {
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
			entities: results.flatMap(r => r.entities),
			sources: results.map(r => r.status),
			pending: final ? [] : sources.filter(s => !finished.has(s.name)).map(s => s.name),
			unpricedModels: [...new Set(results.flatMap(r => r.unpriced))].sort(),
			folders: results.flatMap(r => r.folders),
		};
	};

	// Every spend source is read at once, and the report so far is shown as
	// each one finishes.
	await Promise.all(
		sources.map(async source => {
			const result = await readSource(source);
			signal.throwIfAborted();
			const {status} = result;
			finished.set(source.name, result);
			const partial = finished.size < sources.length && [...finished.values()].some(r => r.entities.length);
			reportProgress({name: source.name, state: status.ok ? 'done' : 'failed', detail: status.ok ? status.note : status.error}, partial ? snapshot(false) : undefined);
		}),
	);
	return snapshot(true);
};
