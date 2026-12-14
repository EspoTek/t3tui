// What the Usage view (⌘U) shows, worked out from a UsageReport (types.ts)
// and the limits T3 reports live (Snapshot.usage). Pure functions only: the
// view draws what these return.
//
// Two rules hold everywhere here:
// - A day before an entity's historyFrom is unknown, never $0: a sum over
//   days says whether it is known at all (null), a lower bound (`partial`,
//   some of its days unknown) or the whole figure.
// - A limit's use is split by machine only when that split is right: only the
//   use that draws on the window's account counts (Hermes's goes by the model
//   it ran), a per-model window counts only that model, a
//   window with nothing used isn't split, and a window that can't be placed
//   in time isn't split at all. The same split is cut by project.
import type {Provider, Thread, Usage, UsageWindow} from '../ui/model.ts';
import {dateIn as dayIn} from './time.ts';
import {addSpend} from './spend.ts';
import {FOLDER_AGENTS, accountOf, agentInfo, type Entity, type FolderInfo, type ModelSpend, type RelayLimit, type SourceKind, type SourceStatus, type UsageReport, type WindowRef, type WindowSplit} from './types.ts';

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
// has no split for it (use has changed, a new window has begun or it cannot be placed).
const SAME_WINDOW_MS = HOUR;
export const splitFor = (report: UsageReport, l: Limit): WindowSplit | null => {
	if (!l.ref) return null;
	const ref = l.ref;
	return report.windows.find(s => s.window.account === ref.account && s.window.label === ref.label && s.window.model === ref.model && s.window.usedPct === ref.usedPct && Math.abs(s.window.resetsAt - ref.resetsAt) < SAME_WINDOW_MS) ?? null;
};

// The spend that draws on a window: use of its account, and for a
// per-model window only the models it covers. A window's model is one name
// ('Fable') or a group ('Claude and GPT'), whose names are the words around
// " and "; a model is kept when its name contains any of them, in any case.
export const modelWords = (model: string) => model.toLowerCase().split(' and ').map(w => w.trim()).filter(Boolean);
export const keeps = (ref: WindowRef, s: ModelSpend) => {
	if (accountOf(s) !== ref.account) return false;
	if (ref.model === null) return true;
	const name = s.model.toLowerCase();
	return modelWords(ref.model).some(w => name.includes(w));
};

// ---------------------------------------------------------------- days

// YYYY-MM-DD of a moment in a time zone.
export {dayIn};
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

// Usage rank for sorting entities, groups and projects highest-usage-first:
// 7-day API-equivalent $, then 365-day API-equivalent $, then 7-day billed $,
// then 365-day billed $.
const spendKey = (report: UsageReport, es: Entity[], week: string[]) => ({
	week: sumOf(es, week)?.usd ?? 0,
	year: sumOf(es, report.days)?.usd ?? 0,
	billedWeek: sumOf(es, week, isBilled)?.usd ?? 0,
	billedYear: sumOf(es, report.days, isBilled)?.usd ?? 0,
});
const compareSpend = (a: ReturnType<typeof spendKey>, b: ReturnType<typeof spendKey>) =>
	b.week - a.week || b.year - a.year || b.billedWeek - a.billedWeek || b.billedYear - a.billedYear;

// Groups and their entities sorted by usage highest first (7-day spend, then
// 365-day spend, then billed spend), with the sources file's order breaking ties.
export const groupsOf = (report: UsageReport): {group: string; entities: Entity[]}[] => {
	const order = new Map<string, number>();
	report.sources.forEach((s, i) => order.set(s.name, i));
	const rank = (e: Entity) => {
		const i = order.get(e.source);
		if (i === undefined) throw new Error(`usage report: entity ${e.id} comes from source ${e.source}, which the report doesn't list`);
		return i;
	};
	const week = lastDays(report, 7);
	const ranked = report.entities.map((e, i) => ({e, i, r: rank(e), k: spendKey(report, [e], week)}));
	const groups: {group: string; order: number; items: typeof ranked}[] = [];
	for (const s of report.sources) if (!groups.some(g => g.group === s.group)) groups.push({group: s.group, order: groups.length, items: []});
	for (const item of ranked) {
		const g = groups.find(x => x.group === item.e.group);
		if (!g) throw new Error(`usage report: entity ${item.e.id} is in group ${item.e.group}, which no source has`);
		g.items.push(item);
	}
	return groups
		.filter(g => g.items.length)
		.map(g => {
			g.items.sort((a, b) => compareSpend(a.k, b.k) || a.r - b.r || a.i - b.i);
			const entities = g.items.map(x => x.e);
			return {group: g.group, entities, order: g.order, k: spendKey(report, entities, week)};
		})
		.sort((a, b) => compareSpend(a.k, b.k) || a.order - b.order)
		.map(({group, entities}) => ({group, entities}));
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
	// `either` for a project while a source couldn't be read: the project may
	// have been worked on there too, so its part could be bigger or smaller.
	| {kind: 'pts'; points: number; usd: number; bound: 'exact' | 'lower' | 'upper' | 'either'}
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

// The part of a split that `usd` of the kept $ is, spent on `es`: a machine or
// app, or a project on every one it was worked on. `short` when more of it
// may be in what couldn't be told apart (see Projects.unread); `anywhere` when
// more of it may be on a source that couldn't be read.
const shareOf = (report: UsageReport, s: Pick<Extract<Split, {state: 'split'}>, 'split' | 'total' | 'missing'>, es: Entity[], usd: number, short: boolean, anywhere: boolean): Cell => {
	const readOn = dayIn(report.readAt, report.tz);
	const recorded = es.filter(e => e.historyFrom !== null && e.historyFrom <= readOn);
	if (!recorded.length) return {kind: 'nologs'};
	const partial =
		short ||
		recorded.some(e => {
			const from = s.split.countedFrom[e.source];
			if (from === undefined) throw new Error(`usage report: the split of ${s.split.window.account} ${s.split.window.label} has no countedFrom for source ${e.source}`);
			return e.historyFrom! > dayIn(from, report.tz);
		});
	// Nothing priced on the limit, but part of the window unknown: not known.
	if (usd < 0.005 || s.total <= 0) return {kind: partial ? 'nologs' : 'none'};
	const points = (usd / s.total) * s.split.window.usedPct;
	if (anywhere && s.missing.length) return {kind: 'pts', points, usd, bound: 'either'};
	if (partial && s.missing.length) return {kind: 'unknown', usd};
	return {kind: 'pts', points, usd, bound: partial ? 'lower' : s.missing.length ? 'upper' : 'exact'};
};

// A limit split by entity, by each one's share of the kept API-equivalent $
// since countedFrom, times how much of the limit was used.
export const splitOf = (report: UsageReport, l: Limit): Split => {
	if (l.window.usedPct === 0) return {state: 'unused'};
	if (!l.ref) return {state: 'unsplit', why: 'unplaced'};
	const split = splitFor(report, l);
	if (!split) return {state: 'unsplit', why: 'notRead'};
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
	const cells = new Map(report.entities.map(e => [e.id, shareOf(report, {split, total, missing}, [e], usd.get(e.id)!, false, false)]));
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
// Missing spend, whether still pending or unreadable.
export const missingSpend = (report: UsageReport) => [...report.pending, ...failedSources(report).filter(s => SPEND_KINDS.includes(s.kind)).map(s => s.name)];
// The first day any of a source's entities has a record; null for none.
export const historyOfSource = (report: UsageReport, source: string): string | null => {
	const days = report.entities.filter(e => e.source === source && e.historyFrom !== null).map(e => e.historyFrom!);
	return days.length ? days.sort()[0]! : null;
};
// Agents with use in the report that draws on none of the three accounts
// (OpenCode, ...), not counting billed ones: their use is in no limit.
export const unaccountedAgents = (report: UsageReport): string[] => {
	const seen = new Set<string>();
	for (const e of report.entities) for (const day of Object.values(e.daily)) for (const s of day) if (accountOf(s) === null && !agentInfo(s.agent).billed) seen.add(s.agent);
	return [...seen];
};

// ---------------------------------------------------------------- projects

// A project's spend on one machine (or, for an app, on its server): an Entity
// cut down to that project, so that everything above works on it, with its
// part of each window (by the window's index in UsageReport.windows).
export type ProjectPart = Entity & {windows: Map<number, ModelSpend[]>};
export type Project = {
	key: string;
	// repo: a git repo, whatever its folders are called and wherever they are.
	// folder: one folder that is in no repo.
	// scratch: every T3 thread with no project, each one a member.
	// thread: one of those.
	// temp: temporary folders, such as Claude Code's scratchpads.
	// unknown: Claude Code's use in folders that no log names.
	// none: use with no folder recorded (Hermes, OpenCode, ...).
	// unread: use on machines whose folders couldn't be read (FolderProblem).
	kind: 'repo' | 'folder' | 'scratch' | 'thread' | 'temp' | 'unknown' | 'none' | 'unread';
	name: string; // a repo's name, a folder's ~ path or a thread's title; '' for the other kinds
	remote: string | null; // a repo's owner/repo
	parts: ProjectPart[];
	members: Project[]; // the threads of 'scratch'
};
export type Projects = {
	list: Project[]; // by the last 7 days' $, biggest first
	// What every project may be missing: the 'unread' one, null when every
	// machine's folders were read.
	unread: Project | null;
};

const TEMP = /^(\/private)?\/(tmp|var\/tmp|var\/folders)(\/|$)/;
const last = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// A scratch folder's thread: its title when t3tui has a thread that works in
// it, otherwise the words T3 named the folder with.
const threadName = (scratch: string, threads: Thread[]): string => {
	const titles = threads.filter(t => t.worktree?.endsWith(`/.t3/scratch/${scratch}`)).map(t => t.title);
	if (titles.length) return [...new Set(titles)].join(' / ');
	return (/^\d{4}-\d{2}-\d{2}-(.+)-[0-9a-f]+$/.exec(scratch)?.[1] ?? scratch).replaceAll('-', ' ');
};

// Every project with any use in the report. Folders are one project when
// their remote is the same; one with a repo's name but no remote (a deleted
// worktree, mostly) and an app (named after its repo's folder) join the remote
// that has a checkout of that name, if exactly one does.
export const projectsOf = (report: UsageReport, threads: Thread[]): Projects => {
	// Each remote's names: the repo's own and its checkouts', which can differ.
	const names = new Map<string, Set<string>>();
	for (const {folder} of report.folders)
		if (folder?.remote && !folder.scratch) {
			const of = names.get(folder.remote) ?? new Set([last(folder.remote)]);
			if (folder.repo) of.add(folder.repo);
			names.set(folder.remote, of);
		}
	const lower = (s: string) => s.toLowerCase();
	type Of = Pick<Project, 'key' | 'kind' | 'name' | 'remote'>;
	const ofRemote = (remote: string): Of => {
		// GitHub's names keep their case, which the remote here doesn't.
		const name = [...names.get(remote)!].sort().find(n => lower(n) === last(remote))!;
		const shared = [...names.keys()].some(r => r !== remote && last(r) === last(remote));
		return {key: `remote ${remote}`, kind: 'repo', name: shared ? remote : name, remote};
	};
	const ofName = (name: string): Of => {
		const remotes = [...names].filter(([, of]) => [...of].some(n => lower(n) === lower(name)));
		return remotes.length === 1 ? ofRemote(remotes[0]![0]) : {key: `repo ${lower(name)}`, kind: 'repo', name, remote: null};
	};
	const alone = (kind: Project['kind']): Of => ({key: kind, kind, name: '', remote: null});
	const ofFolder = (f: FolderInfo | null): Of => {
		if (f === null) return alone('none');
		if (f.path === null) return alone('unknown');
		if (f.scratch) return alone('scratch');
		if (f.remote) return ofRemote(f.remote);
		if (TEMP.test(f.path)) return alone('temp');
		return f.repo ? ofName(f.repo) : {key: `folder ${f.path}`, kind: 'folder', name: f.path, remote: null};
	};

	const projects = new Map<string, Project>();
	const add = (into: Map<string, Project>, of: Of, e: Entity, daily: Entity['daily'], windows: [number, ModelSpend[]][]): Project => {
		const p = into.get(of.key) ?? {...of, parts: [], members: []};
		into.set(of.key, p);
		// One part per source, named for it: an app's is its server.
		let part = p.parts.find(x => x.id === e.source);
		if (!part) p.parts.push((part = {...e, id: e.source, label: e.source, daily: {}, windows: new Map()}));
		for (const [day, spend] of Object.entries(daily)) for (const s of spend) addSpend((part.daily[day] ??= []), s);
		for (const [i, spend] of windows) {
			const sum = part.windows.get(i) ?? [];
			for (const s of spend) addSpend(sum, s);
			part.windows.set(i, sum);
		}
		return p;
	};
	const used = (daily: Entity['daily']) => Object.values(daily).some(spend => spend.length);

	const members = new Map<string, Project>();
	for (const f of report.folders) {
		if (!used(f.daily)) continue;
		const e = entityOf(report, f.entity);
		const windows = Object.entries(f.windows).map(([i, s]): [number, ModelSpend[]] => [Number(i), s]);
		add(projects, ofFolder(f.folder), e, f.daily, windows);
		const scratch = f.folder?.scratch;
		if (scratch) add(members, {key: `thread ${scratch}`, kind: 'thread', name: threadName(scratch, threads), remote: null}, e, f.daily, windows);
	}
	// What no FolderSpend holds: an app's use, agents that record no folder,
	// and agents whose folders couldn't be read.
	for (const e of report.entities) {
		const source = report.sources.find(s => s.name === e.source);
		if (!source?.ok) throw new Error(`usage report: entity ${e.id} comes from source ${e.source}, which wasn't read`);
		const unread = source.folderProblems.flatMap(p => p.agents);
		const rest = (of: Of, keep: (s: ModelSpend) => boolean) => {
			const daily = Object.fromEntries(Object.entries(e.daily).map(([day, spend]) => [day, spend.filter(keep)]));
			if (used(daily)) add(projects, of, e, daily, report.windows.map((w, i) => [i, (w.byEntity[e.id] ?? []).filter(keep)]));
		};
		if (source.kind === 'chad_llm') rest(ofName(e.label), () => true);
		else {
			rest(alone('none'), s => !FOLDER_AGENTS.includes(s.agent));
			rest(alone('unread'), s => unread.includes(s.agent));
		}
	}

	const week = lastDays(report, 7);
	const bySpend = (ps: Iterable<Project>) => {
		const sums = [...ps].map(p => ({p, k: spendKey(report, p.parts, week)}));
		return sums.sort((a, b) => compareSpend(a.k, b.k) || a.p.name.localeCompare(b.p.name)).map(x => x.p);
	};
	const scratch = projects.get('scratch');
	if (scratch) scratch.members = bySpend(members.values());
	return {list: bySpend(projects.values()), unread: projects.get('unread') ?? null};
};

// Whether a project may have been worked on at a machine that couldn't be
// read. A scratch thread has one folder, on the machine it was found on.
const anywhere = (p: Project) => p.kind !== 'thread';

// A project's $ over `days`: a lower bound, too, when a source couldn't be
// read, or a machine whose folders couldn't be read spent anything then, since
// some of that may be its.
export const projectSum = (report: UsageReport, ps: Projects, p: Project, days: string[], keep: (s: ModelSpend) => boolean = isEquivalent): Amount => {
	const sum = sumOf(p.parts, days, keep);
	const short = p !== ps.unread && ps.unread !== null && (sumOf(ps.unread.parts, days, keep)?.usd ?? 0) >= 0.005;
	return sum && {usd: sum.usd, partial: sum.partial || short || (anywhere(p) && missingSpend(report).length > 0)};
};

// A project's part of a limit's split, in the same points as the machines'.
export const projectCell = (report: UsageReport, ps: Projects, p: Project, s: Split): Cell => {
	if (s.state !== 'split') return {kind: s.state};
	const at = report.windows.indexOf(s.split);
	const kept = (x: Project) => x.parts.reduce((n, part) => n + (part.windows.get(at) ?? []).reduce((m, v) => m + (v.usd !== null && keeps(s.split.window, v) ? v.usd : 0), 0), 0);
	const short = p !== ps.unread && ps.unread !== null && kept(ps.unread) >= 0.005;
	return shareOf(report, s, p.parts, kept(p), short, anywhere(p));
};
