// What the Usage view (⌘U) shows, worked out from a UsageReport (types.ts)
// and the limits T3 reports live (Snapshot.usage). Pure functions only: the
// view draws what these return.
//
// Two rules hold everywhere here:
// - A day before an entity's historyFrom is unknown, never $0: a sum over
//   days says whether it is known at all (null), a lower bound (`partial`,
//   some of its days unknown) or the whole figure.
// - A limit's use is split by machine only when that split is right: only the
//   agents that draw on the window's account count (Hermes, whose account
//   isn't known, never does), a per-model window counts only that model, a
//   window with nothing used isn't split, and a window that can't be placed
//   in time isn't split at all.
import type {Provider, Usage, UsageWindow} from '../ui/model.ts';
import {agentInfo, type Entity, type ModelSpend, type RelayLimit, type SourceKind, type SourceStatus, type UsageReport, type WindowRef, type WindowSplit} from './types.ts';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------- limits

// The account each of T3's providers draws on. 'other' is none of the three.
const ACCOUNT_OF: Record<Provider, WindowRef['account'] | null> = {claude: 'claude', codex: 'codex', agy: 'agy', other: null};

// How long a window is, from what T3 says about it. src/t3/backend.ts labels
// the session window '5h' and the first weekly one '7d'; any further weekly
// window keeps T3's label ("Weekly · Fable") but has `model` set, which
// backend.ts does only for an id of seven_day_<model>, so it is 7 days too.
// Anything else has no known length.
const spanOf = (w: UsageWindow): '5h' | '7d' | null => (w.label === '5h' ? '5h' : w.label === '7d' || w.model !== null ? '7d' : null);
const SPAN_MS = {'5h': 5 * HOUR, '7d': 7 * DAY};

// A usage window, and where it sits in time when that is known. `ref` is
// null for a window that can't be placed: `unplaced` says why. `readAt` is
// null for T3's, which are live, and when the report was read for
// Antigravity's, which the relay reads with the report (RelayLimit).
export type Limit = {
	key: string;
	readAt: number | null;
	provider: Provider;
	accountLabel: string; // T3's name for the agent, e.g. Claude
	account: WindowRef['account'] | null;
	window: UsageWindow; // as T3 reports it now
	span: '5h' | '7d' | null;
	ref: WindowRef | null;
	unplaced: null | 'noAccount' | 'noReset' | 'noLength';
};

export const limitsOf = (usage: Usage): Limit[] =>
	usage.flatMap(u => {
		const account = ACCOUNT_OF[u.provider];
		const limits = u.windows.map((w): Limit => {
			const span = spanOf(w);
			const unplaced = account === null ? 'noAccount' : w.resetsAt === null ? 'noReset' : span === null ? 'noLength' : null;
			const ref: WindowRef | null =
				unplaced === null ? {account: account!, label: w.label, model: w.model, start: w.resetsAt! - SPAN_MS[span!], resetsAt: w.resetsAt!, usedPct: w.usedPct} : null;
			return {key: `${u.provider}|${u.label}|${w.label}|${w.model ?? ''}`, readAt: null, provider: u.provider, accountLabel: u.label, account, window: w, span, ref, unplaced};
		});
		// Each account's weekly windows first (the one for every model, then
		// those for one model), then its 5-hour one, then anything else.
		const rank = (l: Limit) => (l.span === '7d' ? (l.window.model === null ? 0 : 1) : l.span === '5h' ? 2 : 3);
		return limits.map((l, i) => ({l, i})).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map(x => x.l);
	});

// Antigravity's limits as the relay read them with the report. One with no
// reset time hasn't started: nothing has used it (agy gives none then).
export const relayLimitsOf = (limits: RelayLimit[], readAt: number): Limit[] =>
	limits
		.map((r): Limit => {
			const window: UsageWindow = {label: r.label, usedPct: r.usedPct, resetsAt: r.resetsAt, model: r.model};
			const ref: WindowRef | null = r.resetsAt === null ? null : {account: r.account, label: r.label, model: r.model, start: r.resetsAt - SPAN_MS[r.label], resetsAt: r.resetsAt, usedPct: r.usedPct};
			return {key: `relay|${r.account}|${r.label}|${r.model}`, readAt, provider: 'agy', accountLabel: 'Antigravity', account: r.account, window, span: r.label, ref, unplaced: ref ? null : 'noReset'};
		})
		.sort((a, b) => (a.span === b.span ? 0 : a.span === '7d' ? -1 : 1));

// The windows to ask the collector to split.
export const windowRefs = (limits: Limit[]): WindowRef[] => limits.flatMap(l => (l.ref ? [l.ref] : []));

// How far through its window a limit is, in %, for the even-pace marker;
// null when the window can't be placed.
export const elapsedPct = (l: Limit, now: number): number | null => (l.ref ? Math.max(0, Math.min(100, ((now - l.ref.start) / (l.ref.resetsAt - l.ref.start)) * 100)) : null);

// The split in a report for a live window. A window's reset time is fixed for
// the window, but read again it can move by seconds; the next window of the
// same limit starts no earlier than this one's reset, so it resets at least 5
// hours later. A reset within an hour is the same window; null when the report
// has no split for it (read before this window began, or it can't be placed).
const SAME_WINDOW_MS = HOUR;
export const splitFor = (report: UsageReport, l: Limit): WindowSplit | null => {
	if (!l.ref) return null;
	const ref = l.ref;
	return report.windows.find(s => s.window.account === ref.account && s.window.label === ref.label && s.window.model === ref.model && Math.abs(s.window.resetsAt - ref.resetsAt) < SAME_WINDOW_MS) ?? null;
};

// The spend that draws on a window: agents on its account, and for a
// per-model window only the models it covers. A window's model is one name
// ('Fable') or a group ('Claude and GPT'), whose names are the words around
// " and "; a model is kept when its name contains any of them, in any case.
export const modelWords = (model: string) => model.toLowerCase().split(' and ').map(w => w.trim()).filter(Boolean);
export const keeps = (ref: WindowRef, s: ModelSpend) => {
	if (agentInfo(s.agent).account !== ref.account) return false;
	if (ref.model === null) return true;
	const name = s.model.toLowerCase();
	return modelWords(ref.model).some(w => name.includes(w));
};

// ---------------------------------------------------------------- days

// YYYY-MM-DD of a moment in a time zone.
export const dayIn = (ms: number, tz: string) => new Intl.DateTimeFormat('en-CA', {timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'}).format(ms);
export const known = (e: Entity, day: string) => e.historyFrom !== null && day >= e.historyFrom;

// An API-equivalent sum: null when none of the entities kept records for any
// of the days, `partial` when some kept none for part of them, so the real
// figure is higher.
export type Amount = {usd: number; partial: boolean} | null;
// What counts in an API-equivalent $: priced, and not billed (real money is apart).
export const isEquivalent = (s: ModelSpend) => s.usd !== null && !agentInfo(s.agent).billed;
export const isBilled = (s: ModelSpend) => s.usd !== null && agentInfo(s.agent).billed;
// An entity with no record at all (a machine read fine where no agent has
// run) is unknown on its own, but doesn't make a sum over several a lower
// bound: Sources lists it as read with no agent use on it.
export const sumOf = (es: Entity[], days: string[], keep: (s: ModelSpend) => boolean = isEquivalent): Amount => {
	const recorded = es.filter(e => e.historyFrom !== null);
	if (!recorded.some(e => days.some(d => known(e, d)))) return null;
	let usd = 0;
	for (const e of recorded) for (const d of days) for (const s of e.daily[d] ?? []) if (keep(s)) usd += s.usd!;
	return {usd, partial: recorded.some(e => days.some(d => !known(e, d)))};
};
export const lastDays = (report: UsageReport, n: number) => report.days.slice(-n);

// Days in consecutive blocks of `size`, the newest ending today, oldest first.
export const blocks = (days: string[], size: number): string[][] => {
	const out: string[][] = [];
	for (let i = days.length; i > 0; i -= size) out.unshift(days.slice(Math.max(0, i - size), i));
	return out;
};
// Calendar months, oldest first, the last one so far.
export const months = (days: string[]): {month: string; days: string[]}[] => {
	const out: {month: string; days: string[]}[] = [];
	for (const d of days) {
		const m = d.slice(0, 7);
		if (out.at(-1)?.month !== m) out.push({month: m, days: []});
		out.at(-1)!.days.push(d);
	}
	return out;
};

// ---------------------------------------------------------------- groups

// Groups in the order the sources file lists them, each with its entities in
// that order too.
export const groupsOf = (report: UsageReport): {group: string; entities: Entity[]}[] => {
	const order = new Map<string, number>();
	report.sources.forEach((s, i) => order.set(s.name, i));
	const rank = (e: Entity) => {
		const i = order.get(e.source);
		if (i === undefined) throw new Error(`usage report: entity ${e.id} comes from source ${e.source}, which the report doesn't list`);
		return i;
	};
	const sorted = report.entities.map((e, i) => ({e, i})).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map(x => x.e);
	const groups: {group: string; entities: Entity[]}[] = [];
	for (const s of report.sources) if (!groups.some(g => g.group === s.group)) groups.push({group: s.group, entities: []});
	for (const e of sorted) {
		const g = groups.find(x => x.group === e.group);
		if (!g) throw new Error(`usage report: entity ${e.id} is in group ${e.group}, which no source has`);
		g.entities.push(e);
	}
	return groups.filter(g => g.entities.length);
};
export const orderedEntities = (report: UsageReport) => groupsOf(report).flatMap(g => g.entities);

// ---------------------------------------------------------------- splits

// One entity's part of one limit, or why it has none.
export type Cell =
	| {kind: 'unused'} // nothing of the limit is used, so there is nothing to split
	| {kind: 'unsplit'} // the limit can't be split (see Split.why)
	| {kind: 'nologs'} // no records for any of the window
	| {kind: 'none'} // records for all of the window, and none of it drew on the limit
	// Its points, and how far they can be trusted: `lower` when its records
	// start partway through the window (its part is at least this), `upper`
	// while a source couldn't be read (what that source used of the same
	// account would make every other share smaller, so its part is at most this).
	| {kind: 'pts'; points: number; usd: number; bound: 'exact' | 'lower' | 'upper'}
	// Both at once: its part could be bigger or smaller, so it isn't known.
	| {kind: 'unknown'; usd: number};

export type Split =
	| {state: 'unused'}
	| {state: 'unsplit'; why: 'unplaced' | 'notRead'}
	| {
			state: 'split';
			split: WindowSplit;
			usedPct: number; // as it was when the report was read; the points add up to it
			total: number; // the kept API-equivalent $ of the window
			cells: Map<string, Cell>; // by entity id
			unpriced: {entity: Entity; model: string; tokens: number}[]; // kept use with no list price, left out of the split
			missing: string[]; // sources of spend that couldn't be read, which make every share an upper bound
	  };

// A limit split by entity, by each one's share of the kept API-equivalent $
// since countedFrom, times how much of the limit was used.
export const splitOf = (report: UsageReport, l: Limit): Split => {
	if (l.window.usedPct === 0) return {state: 'unused'};
	if (!l.ref) return {state: 'unsplit', why: 'unplaced'};
	const split = splitFor(report, l);
	if (!split) return {state: 'unsplit', why: 'notRead'};
	if (split.window.usedPct === 0) return {state: 'unused'};
	const usd = new Map<string, number>();
	const unpriced: {entity: Entity; model: string; tokens: number}[] = [];
	for (const e of report.entities) {
		let sum = 0;
		for (const s of (split.byEntity[e.id] ?? []).filter(s => keeps(split.window, s))) {
			if (s.usd === null) unpriced.push({entity: e, model: s.model, tokens: s.tokens});
			else sum += s.usd;
		}
		usd.set(e.id, sum);
	}
	const total = [...usd.values()].reduce((a, b) => a + b, 0);
	const missing = missingSpend(report);
	const cells = new Map<string, Cell>();
	for (const e of report.entities) {
		const from = split.countedFrom[e.source];
		if (from === undefined) throw new Error(`usage report: the split of ${split.window.account} ${split.window.label} has no countedFrom for source ${e.source}`);
		const first = dayIn(from, report.tz);
		const v = usd.get(e.id)!;
		const partial = e.historyFrom !== null && e.historyFrom > first;
		if (e.historyFrom === null || e.historyFrom > dayIn(report.readAt, report.tz)) cells.set(e.id, {kind: 'nologs'});
		else if (v >= 0.005 && total > 0 && partial && missing.length) cells.set(e.id, {kind: 'unknown', usd: v});
		else if (v >= 0.005 && total > 0) cells.set(e.id, {kind: 'pts', points: (v / total) * split.window.usedPct, usd: v, bound: partial ? 'lower' : missing.length ? 'upper' : 'exact'});
		// Nothing priced on the limit, but part of the window unknown: not known.
		else cells.set(e.id, partial ? {kind: 'nologs'} : {kind: 'none'});
	}
	return {state: 'split', split, usedPct: split.window.usedPct, total, cells, unpriced, missing};
};

// ---------------------------------------------------------------- models

export type ModelRow = {agent: string; model: string; usd: number | null; tokens: number; where: Map<string, number | null>};
// Models over `days`, biggest API-equivalent $ first and the unpriced ones
// last, each with what it cost on each entity. `keep` narrows the spend.
export const modelRows = (es: Entity[], days: string[], keep: (s: ModelSpend) => boolean = () => true): ModelRow[] => {
	const rows = new Map<string, ModelRow>();
	const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
	for (const e of es)
		for (const d of days)
			for (const s of e.daily[d] ?? []) {
				if (!keep(s)) continue;
				const key = `${s.agent}|${s.model}`;
				const r = rows.get(key) ?? {agent: s.agent, model: s.model, usd: 0, tokens: 0, where: new Map()};
				r.usd = add(r.usd, s.usd);
				r.tokens += s.tokens;
				r.where.set(e.id, add(r.where.has(e.id) ? r.where.get(e.id)! : 0, s.usd));
				rows.set(key, r);
			}
	return [...rows.values()].sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || b.tokens - a.tokens);
};

// Models with tokens and no list price in `days`, and where they ran.
export const unpricedIn = (es: Entity[], days: string[]) => modelRows(es, days, s => s.usd === null);

// ---------------------------------------------------------------- sources

// The kinds of source that read spend (machines and apps); the other,
// 'agy-limits', reads Antigravity's limits. One of those that couldn't be
// read leaves its limits out, but takes no spend away from a split.
export const SPEND_KINDS: SourceKind[] = ['ccusage', 'chad_llm'];

export const entityOf = (report: UsageReport, id: string): Entity => {
	const e = report.entities.find(x => x.id === id);
	if (!e) throw new Error(`usage report: a source lists entity ${id}, which the report doesn't have`);
	return e;
};
// Sources of spend read fine whose entities have no record at all.
export const quietSources = (report: UsageReport) =>
	report.sources.filter((s): s is Extract<SourceStatus, {ok: true}> => s.ok && SPEND_KINDS.includes(s.kind) && s.entities.every(id => entityOf(report, id).historyFrom === null));
export const failedSources = (report: UsageReport) => report.sources.filter((s): s is Extract<SourceStatus, {ok: false}> => !s.ok);
// Sources of spend that couldn't be read.
export const missingSpend = (report: UsageReport) => failedSources(report).filter(s => SPEND_KINDS.includes(s.kind)).map(s => s.name);
// The first day any of a source's entities has a record; null for none.
export const historyOfSource = (report: UsageReport, source: string): string | null => {
	const days = report.entities.filter(e => e.source === source && e.historyFrom !== null).map(e => e.historyFrom!);
	return days.length ? days.sort()[0]! : null;
};
// Agents with use in the report that draw on none of the three accounts
// (Hermes, OpenCode, ...), not counting billed ones: their use is in no limit.
export const unaccountedAgents = (report: UsageReport): string[] => {
	const seen = new Set<string>();
	for (const e of report.entities) for (const day of Object.values(e.daily)) for (const s of day) if (agentInfo(s.agent).account === null && !agentInfo(s.agent).billed) seen.add(s.agent);
	return [...seen];
};
