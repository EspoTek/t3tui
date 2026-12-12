// A made-up usage report and made-up live limits for the Usage view's tests
// (usage-view-test.tsx) and for looking at the view by hand. The machine and
// app names are invented. Everything is relative to `now`, so "today" and
// "resets in" read sensibly whenever it runs.
//
// What it holds, and what each part is there to show:
// - desktop: Claude Code, Codex, Antigravity and an Antigravity model with no
//   list price (tokens only); records from 20 days ago.
// - laptop: Claude Code and Codex, records from 200 days ago, so the oldest
//   months of the year are unknown for every machine.
// - mini: records from 2 days ago, so its 7 days are a lower bound, and it is
//   partway through every window whatever the time of day (a window counted
//   from the whole hour nearest its start can begin on the next day).
// - bot-1: Hermes, whose account isn't known, so it counts toward no limit.
// - shop and scraper: apps on one server through chad_llm, shop with billed
//   Anthropic API use (real money).
// - nas: read fine with no records; oldbox couldn't be read.
// - Claude has a 7-day window for Fable alone, whose split must count only
//   Fable; Codex has nothing used. T3 reports no Antigravity limit: agy
//   reads them (relayLimits), a 7-day one for Gemini, one for Claude and GPT
//   models, and two 5-hour ones nothing has used, which have no reset time.
// - Antigravity runs Gemini on desktop and mini, and a Claude model on
//   desktop and a GPT one on mini, for the Claude and GPT window.
import type {Usage} from '../src/ui/model.ts';
import type {Entity, ModelSpend, RelayLimit, SourceStatus, UsageReport, WindowRef, WindowSplit} from '../src/usage/types.ts';
import {dayIn, relayLimitsOf, windowRefs} from '../src/usage/model.ts';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const makeUsage = (now: number): Usage => [
	{
		provider: 'claude',
		label: 'Claude',
		windows: [
			{label: '5h', usedPct: 12, resetsAt: now + 2 * HOUR, model: null},
			{label: '7d', usedPct: 40, resetsAt: now + 3 * DAY, model: null},
			{label: 'Weekly · Fable', usedPct: 18, resetsAt: now + 3 * DAY, model: 'Fable'},
		],
	},
	{
		provider: 'codex',
		label: 'Codex',
		windows: [
			{label: '5h', usedPct: 0, resetsAt: null, model: null},
			{label: '7d', usedPct: 0, resetsAt: now + 6 * DAY, model: null},
		],
	},
];

export const makeRelayLimits = (now: number): RelayLimit[] => [
	{account: 'agy', label: '7d', model: 'Gemini', usedPct: 80.4, resetsAt: now + 17 * HOUR}, // agy's come with decimals
	{account: 'agy', label: '7d', model: 'Claude and GPT', usedPct: 30, resetsAt: now + 2 * DAY},
	{account: 'agy', label: '5h', model: 'Gemini', usedPct: 0, resetsAt: null},
	{account: 'agy', label: '5h', model: 'Claude and GPT', usedPct: 0, resetsAt: null},
];

const ms = (agent: string, model: string, usd: number | null, tokens = 1_000_000): ModelSpend => ({agent, model, usd, tokens});

// The same spend every day from `from` days ago to today.
const daily = (tz: string, now: number, from: number, spend: ModelSpend[]): Record<string, ModelSpend[]> => {
	const out: Record<string, ModelSpend[]> = {};
	for (let i = from; i >= 0; i--) out[dayIn(now - i * DAY, tz)] = spend;
	return out;
};

// `windows` are T3's to split (the view asks for them); Antigravity's come
// with the report, as the collector reads them with agy. `failed` are the
// sources that couldn't be read, and `agy` says whether Antigravity's limits
// were read (with no agy-limits entry in the sources file they are 'not set up').
export const makeReport = (now: number, opts: {tz?: string; windows?: WindowRef[]; failed?: string[]; agy?: UsageReport['agyLimits']} = {}): UsageReport => {
	const agy = opts.agy ?? 'read';
	const tz = opts.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
	const days: string[] = [];
	for (let i = 364; i >= 0; i--) days.push(dayIn(now - i * DAY, tz));
	const from = (n: number) => dayIn(now - n * DAY, tz);
	const entities: Entity[] = [
		{
			id: 'desktop',
			label: 'desktop',
			group: 'Workstations',
			source: 'desktop',
			historyFrom: from(20),
			daily: daily(tz, now, 20, [ms('claude', 'claude-opus-5-5', 30), ms('claude', 'claude-fable-5-2', 10), ms('codex', 'gpt-6.2-sol', 4), ms('antigravity', 'gemini-4-neon', 2), ms('antigravity', 'gemini-hydro-preview', null, 5_000_000)]),
		},
		{id: 'laptop', label: 'laptop', group: 'Workstations', source: 'laptop', historyFrom: from(200), daily: daily(tz, now, 200, [ms('claude', 'claude-opus-5-5', 50), ms('claude', 'claude-fable-5-2', 5), ms('codex', 'gpt-6.2-sol', 8)])},
		{id: 'mini', label: 'mini', group: 'Workstations', source: 'mini', historyFrom: from(2), daily: daily(tz, now, 2, [ms('claude', 'claude-sonnet-5-5', 3), ms('antigravity', 'gemini-4-neon', 6)])},
		{id: 'bot-1', label: 'bot-1', group: 'Bots', source: 'bot-1', historyFrom: from(60), daily: daily(tz, now, 60, [ms('hermes', 'gpt-6.1-sol', 1.5)])},
		{id: 'appserver/shop', label: 'shop', group: 'Apps', source: 'appserver', historyFrom: from(30), daily: daily(tz, now, 30, [ms('claude-cli', 'claude-haiku-5-5', 2), ms('anthropic-api', 'claude-opus-5-5', 1.25)])},
		{id: 'appserver/scraper', label: 'scraper', group: 'Apps', source: 'appserver', historyFrom: from(30), daily: daily(tz, now, 30, [ms('codex', 'gpt-5.6-luna', 0.5)])},
		{id: 'nas', label: 'nas', group: 'Other', source: 'nas', historyFrom: null, daily: {}},
	];
	const read: Extract<SourceStatus, {ok: true}>[] = [
		{name: 'desktop', kind: 'ccusage', group: 'Workstations', ok: true, entities: ['desktop'], seconds: 2.1, note: null},
		{name: 'laptop', kind: 'ccusage', group: 'Workstations', ok: true, entities: ['laptop'], seconds: 3.4, note: null},
		{name: 'mini', kind: 'ccusage', group: 'Workstations', ok: true, entities: ['mini'], seconds: 1.2, note: null},
		{name: 'bot-1', kind: 'ccusage', group: 'Bots', ok: true, entities: ['bot-1'], seconds: 4.0, note: null},
		{name: 'appserver', kind: 'chad_llm', group: 'Apps', ok: true, entities: ['appserver/shop', 'appserver/scraper'], seconds: 1.8, note: null},
		{name: 'nas', kind: 'ccusage', group: 'Other', ok: true, entities: ['nas'], seconds: 0.9, note: null},
		{name: 'oldbox', kind: 'ccusage', group: 'Other', ok: true, entities: [], seconds: 0.5, note: null},
		{name: 'Antigravity limits', kind: 'agy-limits', group: 'Limits', ok: true, entities: [], seconds: 3.1, note: null},
	];
	const failed = [...(opts.failed ?? ['oldbox']), ...(agy === 'failed' ? ['Antigravity limits'] : [])];
	const sources = read.filter(s => agy !== 'not set up' || s.kind !== 'agy-limits').map((s): SourceStatus => (failed.includes(s.name) ? {name: s.name, kind: s.kind, group: s.group, ok: false, error: `ssh: connect to host ${s.name} port 22: Connection timed out`, seconds: 10} : s));
	// Each window's spend by entity, every agent and model in it, as the
	// collector gives it: the view keeps what draws on the window.
	const all: Record<string, ModelSpend[]> = {
		desktop: [ms('claude', 'claude-opus-5-5', 300), ms('claude', 'claude-fable-5-2', 100), ms('codex', 'gpt-6.2-sol', 40), ms('antigravity', 'gemini-4-neon', 20), ms('antigravity', 'Claude-Sonnet-4-6', 10), ms('antigravity', 'gemini-hydro-preview', null, 5_000_000)],
		laptop: [ms('claude', 'claude-opus-5-5', 500), ms('claude', 'claude-fable-5-2', 50), ms('codex', 'gpt-6.2-sol', 80)],
		mini: [ms('claude', 'claude-sonnet-5-5', 9), ms('antigravity', 'gemini-4-neon', 60), ms('antigravity', 'gpt-oss-120b', 5)],
		'bot-1': [ms('hermes', 'gpt-6.1-sol', 10)],
		'appserver/shop': [ms('claude-cli', 'claude-haiku-5-5', 20), ms('anthropic-api', 'claude-opus-5-5', 8)],
		'appserver/scraper': [ms('codex', 'gpt-5.6-luna', 5)],
	};
	const relayLimits = agy === 'read' ? makeRelayLimits(now) : [];
	const windows: WindowSplit[] = [...(opts.windows ?? []), ...windowRefs(relayLimitsOf(relayLimits, now))].map(w => {
		// ccusage sources from the whole hour nearest the start, chad_llm's from the minute.
		const hour = Math.round(w.start / HOUR) * HOUR;
		return {window: w, countedFrom: {desktop: hour, laptop: hour, mini: hour, 'bot-1': hour, nas: hour, appserver: w.start}, byEntity: all};
	});
	return {readAt: now, tz, days, entities, windows, sources, unpricedModels: ['gemini-hydro-preview'], relayLimits, agyLimits: agy};
};
