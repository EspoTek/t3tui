import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g as gl} from './theme.ts';
import {copy} from './copy.ts';
import type {Thread, Usage} from './model.ts';
import {POPUP, useKeys, useTick} from './keys.tsx';
import {wrapText} from './ui.tsx';
import type {CollectOptions} from '../usage/collect.ts';
import {FOLDER_AGENTS, agentInfo, type Entity, type ModelSpend, type SourceProgress, type UsageReport} from '../usage/types.ts';
import * as U from '../usage/model.ts';

// The Usage view (⌘U, /usage): what every machine's coding agents used,
// against the accounts' limits, over the whole window. Six tabs:
//   Summary  a row per machine or app (grouped), a column per limit, each
//            cell that machine's points of the whole limit. ↑/↓
//            and enter open a machine on Machines
//   Machines one machine: its share of each limit, its models, its spend by
//            day or week
//   Projects a row per project, added up across the machines, against the same
//            limits; enter opens one as Machines does, with its machines, or
//            Scratch threads as a row per thread
//   Spend    spend by day, week or month, split by group
//   Models   models by API-equivalent $ over 7, 30, 90 or 365 days
//   Sources  what was read from where, and what couldn't be
// Show T3's figures during the initial check and open the tabs on the
// first results. Only the completed report is kept across opens. It stays
// visible during an automatic refresh or a manual one (r).

// ================================================================== drawing
// The body is painted on a grid of cells exactly W × H, so nothing ever wraps:
// each row is one <Text> of coloured runs.
type Seg = [text: string, fg?: string, bold?: boolean, bg?: string];
type Cell = {ch: string; fg?: string; bg?: string; b?: boolean};
class Grid {
	rows: Cell[][];
	constructor(
		readonly w: number,
		readonly h: number,
	) {
		this.rows = Array.from({length: Math.max(0, h)}, () => Array.from({length: Math.max(0, w)}, () => ({ch: ' '})));
	}
	set(x: number, y: number, ch: string, fg?: string, b?: boolean, bg?: string) {
		if (y < 0 || y >= this.h || x < 0 || x >= this.w) return;
		const k = this.rows[y]![x]!;
		k.ch = ch;
		k.fg = fg;
		k.b = b;
		if (bg !== undefined) k.bg = bg;
	}
	// Writes the segments from (x, y), cut with … before maxX. Returns the next x.
	// A line break or tab in the text (an error from ssh has them) is a space.
	put(x: number, y: number, segs: Seg[], maxX = this.w): number {
		const chars = segs.flatMap(s => [...s[0].replace(/\s*[\r\n]+\s*|\t/g, ' ')].map(ch => [ch, s] as const));
		const room = Math.min(maxX, this.w) - x;
		if (room <= 0) return x;
		const cut = chars.length > room;
		const shown = cut ? chars.slice(0, room - 1) : chars;
		shown.forEach(([ch, s], i) => this.set(x + i, y, ch, s[1], s[2], s[3]));
		if (cut) this.set(x + room - 1, y, '…', c.muted);
		return x + shown.length + (cut ? 1 : 0);
	}
	// Right-aligned so the text ends just before xEnd.
	right(xEnd: number, y: number, segs: Seg[]) {
		this.put(Math.max(0, xEnd - segLen(segs)), y, segs, xEnd);
	}
	shade(x: number, y: number, w: number, bg: string) {
		for (let i = x; i < x + w; i++) if (y >= 0 && y < this.h && i >= 0 && i < this.w) this.rows[y]![i]!.bg = bg;
	}
	view() {
		return (
			<Box flexDirection="column">
				{this.rows.map((r, y) => {
					const runs: {s: string; fg?: string; bg?: string; b?: boolean}[] = [];
					for (const k of r) {
						const last = runs.at(-1);
						if (last && last.fg === k.fg && last.bg === k.bg && last.b === k.b) last.s += k.ch;
						else runs.push({s: k.ch, fg: k.fg, bg: k.bg, b: k.b});
					}
					return (
						<Text key={y} wrap="truncate-end">
							{runs.map((u, i) => (
								<Text key={i} color={u.fg} backgroundColor={u.bg} bold={u.b}>
									{u.s}
								</Text>
							))}
						</Text>
					);
				})}
			</Box>
		);
	}
}
const paint = (W: number, H: number, f: (g: Grid) => void) => {
	const g = new Grid(W, H);
	f(g);
	return g.view();
};
const segLen = (segs: Seg[]) => segs.reduce((s, x) => s + [...x[0]].length, 0);
// The lines of notes that have something to say.
const present = (...lines: Seg[][]) => lines.filter(l => l.length);

const FRAME = '#3a3a3a';
const SEL_BG = '#252b3b';
const DIM = '#4a4a4a';
const WHITE = '#ffffff';
const EIGHTHS = ' ▏▎▍▌▋▊▉█';
// A bar of `v` out of `max` in `w` cells, in eighths of a cell; never less than
// an eighth for anything above zero, so a sliver still shows.
const bar = (v: number, max: number, w: number) => {
	if (v <= 0 || max <= 0 || w <= 0) return '';
	const e = Math.min(w * 8, Math.max(1, Math.round((v / max) * w * 8)));
	return '█'.repeat(Math.floor(e / 8)) + (e % 8 ? EIGHTHS[e % 8] : '');
};
// A bar stacked from several parts, scaled so `max` fills `w` cells. Where two
// parts meet inside a cell, the left one is an eighth-block over the right one's colour.
const stackBar = (parts: {v: number; color: string}[], max: number, w: number): Seg[] => {
	if (max <= 0 || w <= 0) return [];
	let acc = 0;
	const spans = parts.filter(p => p.v > 0).map(p => ({lo: Math.round((acc / max) * w * 8), hi: Math.round(((acc += p.v) / max) * w * 8), color: p.color}));
	const end = Math.min(w * 8, spans.length ? Math.max(1, spans.at(-1)!.hi) : 0);
	const out: Seg[] = [];
	for (let i = 0; i * 8 < end; i++) {
		const lo = i * 8;
		const hi = Math.min(lo + 8, end);
		const bits = spans.map(s => ({color: s.color, n: Math.max(0, Math.min(hi, s.hi) - Math.max(lo, s.lo))})).filter(b => b.n > 0);
		if (!bits.length) bits.push({color: spans.at(-1)!.color, n: hi - lo});
		const filled = hi - lo;
		const major = [...bits].sort((a, b) => b.n - a.n)[0]!;
		if (filled < 8) out.push([EIGHTHS[filled]!, major.color]);
		else if (bits.length === 1) out.push(['█', bits[0]!.color]);
		else {
			const rest = [...bits.slice(1)].sort((a, b) => b.n - a.n)[0]!;
			out.push([EIGHTHS[bits[0]!.n]!, bits[0]!.color, false, rest.color]);
		}
	}
	return out;
};
const framed = (segs: Seg[], w: number): Seg[] => [['▕', FRAME], ...segs, [' '.repeat(Math.max(0, w - segLen(segs)))], ['▏', FRAME]];
// A used-% bar over the whole limit with ┃ where an even pace through the
// window would be by now (none for a window that can't be placed).
const gauge = (pct: number, pace: number | null, w: number, color: string): Seg[] => {
	const filled = pct <= 0 ? 0 : Math.max(1, Math.round((pct / 100) * w));
	const at = pace === null ? -1 : Math.min(w - 1, Math.max(0, Math.round((pace / 100) * w)));
	return Array.from({length: w}, (_, i): Seg => (i === at ? ['┃', WHITE, true] : i < filled ? ['█', color] : ['░', c.subtle]));
};

// ---------------------------------------------------------------- colours
const ACCOUNT_COLOR: Record<string, string> = {claude: '#d77757', codex: '#5fd7af', agy: '#87afff'};
const AGENT_COLOR: Record<string, string> = {'claude-cli': '#e8a07f', hermes: '#af87ff', 'anthropic-api': '#ffd75f', openrouter: '#ffaf5f'};
const OTHER = '#8a8a8a';
const agentColor = (agent: string) => {
	const own = AGENT_COLOR[agent];
	if (own) return own;
	const account = agentInfo(agent).account;
	return account ? ACCOUNT_COLOR[account]! : OTHER;
};
const accountColor = (l: U.Limit) => (l.account ? ACCOUNT_COLOR[l.account]! : OTHER);
// A distinct colour per machine or app, and per group, by where it is listed.
const ENTITY_COLORS = ['#d77757', '#87afff', '#5fd7af', '#5fafd7', '#af87ff', '#ff87af', '#87d7d7', '#afd75f', '#d787d7', '#8787af', '#ffaf87', '#d7af5f', '#af5f87', '#87af87'];
const GROUP_COLORS = ['#5f87ff', '#a060ff', '#5fd7af', '#d7af5f', '#ff87af', '#8a8a8a'];
const pctCol = (p: number) => (p >= 90 ? c.err : p >= 70 ? c.warn : c.ok);

// ---------------------------------------------------------------- figures
const money = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : v >= 10 ? `$${Math.round(v)}` : v >= 0.005 ? `$${v.toFixed(2)}` : '$0');
const pts = (p: number) => (p < 0.05 ? '<0.1' : p.toFixed(1));
// A used %, whole: agy's come with decimals. Some use never reads as 0%.
const pctText = (p: number) => (p > 0 && p < 1 ? '<1%' : p > 99 && p < 100 ? '>99%' : `${Math.round(p)}%`);
// '—' not known, '·' nothing, '≥' a lower bound (records start partway). A
// lower bound under half a cent says nothing, so it reads as not known.
const amt = (a: U.Amount) => (a === null ? '—' : a.usd < 0.005 ? (a.partial ? '—' : gl.dot) : (a.partial ? '≥' : '') + money(a.usd));
const tokens = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`);
const fit = (s: string, w: number) => (w <= 0 ? '' : s.length > w ? s.slice(0, Math.max(0, w - 1)) + '…' : s.padEnd(w));
const fitStart = (s: string, w: number) => (w <= 0 ? '' : s.length > w ? s.slice(0, Math.max(0, w - 1)) + '…' : s.padStart(w));
const duration = (ms: number) => {
	const m = Math.max(0, Math.floor(ms / 6e4));
	return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
// A YYYY-MM-DD day as words; noon keeps it on that day in any zone.
const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions = {day: 'numeric', month: 'short'}) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', opts);
const longDay = (d: string) => dayLabel(d, {day: 'numeric', month: 'short', year: 'numeric'});
// A time of day, with the day too when it isn't the same day as `near`.
const clock = (ms: number, near: number, seconds = false) => {
	const d = new Date(ms);
	const time = d.toLocaleTimeString('en-AU', {hour: '2-digit', minute: '2-digit', second: seconds ? '2-digit' : undefined, hour12: false});
	if (d.toDateString() === new Date(near).toDateString()) return time;
	const day = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-AU', o);
	return `${day({weekday: 'short'})} ${day({day: 'numeric'})} ${day({month: 'short'})} ${time}`;
};
// When a split's figures run from, against the window's reset (start):
// ccusage's from the whole hour nearest it. Null when every source starts at
// the reset itself.
const countedFrom = (s: Extract<U.Split, {state: 'split'}>, now: number) => {
	const start = s.split.window.start;
	const froms = [...new Set(Object.values(s.split.countedFrom))].filter(f => f !== start).sort((a, b) => a - b);
	return froms.length ? {from: froms.map(f => clock(f, start)), start: clock(start, now)} : null;
};

// A limit's name: the account's on its first column, then the window.
const limitName = (l: U.Limit, wide: boolean, withAccount: boolean, withModel = true) => {
	const span = l.span === '7d' ? (wide ? '7-day' : '7d') : l.span === '5h' ? (wide ? '5-hour' : '5h') : null;
	const what = span === null ? l.window.label : `${span}${withModel && l.window.model ? ` ${l.window.model}` : ''}`;
	return withAccount ? `${l.accountLabel} ${what}` : what;
};
// What a limit with nothing used says: Antigravity's give no reset time until
// something uses them, so theirs haven't started.
const unusedText = (l: U.Limit) => (l.readAt !== null && l.window.resetsAt === null ? copy.usage.notStarted : copy.usage.nothingUsedYet);
// Points with how far they can be trusted: ≥ a lower bound, ≤ an upper bound,
// ~ could be bigger or smaller.
const ptsText = (k: Extract<U.Cell, {kind: 'pts'}>) =>
	k.points < 0.05 ? {lower: '≥0.0', either: '~0.0', upper: '<0.1', exact: '<0.1'}[k.bound] : {lower: '≥', either: '~', upper: '≤', exact: ''}[k.bound] + pts(k.points);
const fullName = (l: U.Limit) => limitName(l, true, true);

// ================================================================== the report, worked out once
type Ctx = {
	report: UsageReport;
	now: number;
	limits: U.Limit[]; // the columns: every live limit on one of the three accounts
	splits: Map<string, U.Split>; // by limit key
	groups: {group: string; entities: Entity[]; color: string}[];
	all: Entity[]; // in group order
	color: (e: Entity) => string;
	groupColor: (group: string) => string;
	projects: U.Projects | null;
};
const ctxOf = (report: UsageReport, projects: U.Projects | null, live: U.Limit[], now: number): Ctx => {
	// T3's limits on the three accounts, then Antigravity's from the report.
	const limits = [...live.filter(l => l.account !== null), ...U.relayLimitsOf(report.relayLimits, report.readAt).filter(l => current(l, now))];
	const groups = U.groupsOf(report).map((gr, i) => ({...gr, color: GROUP_COLORS[i % GROUP_COLORS.length]!}));
	const all = groups.flatMap(gr => gr.entities);
	return {
		report,
		now,
		limits,
		splits: new Map(limits.map(l => [l.key, U.splitOf(report, l)])),
		groups,
		all,
		color: e => ENTITY_COLORS[Math.max(0, all.indexOf(e)) % ENTITY_COLORS.length]!,
		groupColor: group => groups.find(gr => gr.group === group)?.color ?? OTHER,
		projects,
	};
};
const cellOf = (x: Ctx, l: U.Limit, e: Entity): U.Cell => {
	const s = x.splits.get(l.key)!;
	if (s.state === 'unused') return {kind: 'unused'};
	if (s.state === 'unsplit') return {kind: 'unsplit'};
	const k = s.cells.get(e.id);
	if (!k) throw new Error(`usage: no cell for ${e.id} in ${fullName(l)}`);
	return k;
};
const split = (x: Ctx, l: U.Limit) => x.splits.get(l.key)!;

// Whose use a row of a table or a page in detail shows: a machine or app's,
// or a project's. `es` is where its spend is, a machine or app each.
type Who = {
	key: string;
	label: string;
	color: string;
	es: Entity[];
	cell: (l: U.Limit) => U.Cell;
	sum: (days: string[], keep?: (s: ModelSpend) => boolean) => U.Amount;
};
const whoOf = (x: Ctx, e: Entity): Who => ({key: e.id, label: e.label, color: x.color(e), es: [e], cell: l => cellOf(x, l, e), sum: (days, keep) => U.sumOf([e], days, keep)});
// A folder's path is told apart by its end, so that is what is kept of it.
const projectLabel = (p: U.Project, w: number) =>
	p.kind === 'repo' || p.kind === 'thread' ? p.name : p.kind === 'folder' ? (p.name === '~' ? copy.usage.projects.homeFolder : p.name.length > w ? '…' + p.name.slice(1 - w) : p.name) : copy.usage.projects.kinds[p.kind];
const whoIs = (x: Ctx, among: U.Project[], p: U.Project, w: number): Who => ({
	key: p.key,
	label: projectLabel(p, w),
	color: ENTITY_COLORS[Math.max(0, among.indexOf(p)) % ENTITY_COLORS.length]!,
	es: p.parts,
	cell: l => U.projectCell(x.report, x.projects!, p, split(x, l)),
	sum: (days, keep) => U.projectSum(x.report, x.projects!, p, days, keep),
});
// The rows a table shows: those that used a limit or spent anything in 7 days.
const active = (x: Ctx, who: Who) => x.limits.some(l => who.cell(l).kind === 'pts') || (who.sum(U.lastDays(x.report, 7))?.usd ?? 0) >= 0.005;

// ---------------------------------------------------------------- notes several tabs carry
const billedSegs = (x: Ctx, W: number): Seg[] => {
	const all = x.all;
	const d30 = U.lastDays(x.report, 30);
	const b30 = U.sumOf(all, d30, U.isBilled);
	if (!b30 || b30.usd < 0.005) return [];
	const who = all.filter(e => (U.sumOf([e], d30, U.isBilled)?.usd ?? 0) >= 0.005).map(e => e.label);
	return [
		[W >= 120 ? copy.usage.billedLong : copy.usage.billedShort, c.muted],
		[amt(U.sumOf(all, U.lastDays(x.report, 7), U.isBilled)), AGENT_COLOR['anthropic-api'], true],
		[copy.usage.in7, c.muted],
		[amt(b30), AGENT_COLOR['anthropic-api'], true],
		[copy.usage.in30, c.muted],
		...(W >= 100 ? ([[` (${who.join(', ')})`, c.muted]] as Seg[]) : []),
	];
};
// Sources of spend that couldn't be read, and Antigravity's limits when agy
// couldn't read them or isn't set up to: a line each.
// `line` words the first, which isn't the same for projects as for machines.
const failedLines = (x: Ctx, line: (names: string[]) => string): Seg[][] => {
	const failed = U.failedSources(x.report);
	const spend = failed.filter(s => U.SPEND_KINDS.includes(s.kind));
	const agy = failed.filter(s => s.kind === 'agy-limits');
	return [
		// Every one that couldn't be read on one line: Sources has each one's error.
		spend.length ? [[line(spend.map(s => s.name)), c.err]] : [],
		...agy.map((s): Seg[] => [[copy.usage.agyFailed(s.name, s.error), c.err]]),
		x.report.agyLimits === 'not set up' ? [[copy.usage.agyNotSetUp, c.warn]] : [],
	];
};
// Models with tokens and no list price, and which of `on` (machines, or
// projects) used them: in no $ and no split.
const unpricedSegs = (on: {label: string; es: Entity[]}[], days: string[], extra: {entity: Entity; model: string}[] = []): Seg[] => {
	const where = new Map<string, Set<string>>();
	for (const {label, es} of on) for (const r of U.unpricedIn(es, days)) where.set(r.model, (where.get(r.model) ?? new Set()).add(label));
	for (const u of extra) where.set(u.model, (where.get(u.model) ?? new Set()).add(u.entity.label));
	return where.size ? [[copy.usage.unpriced([...where].map(([model, on]) => ({model, on: [...on]}))), c.muted]] : [];
};

// Limits that are used, but that no machine read logged any use of: it came from somewhere unread.
const unloggedSegs = (x: Ctx): Seg[] => {
	if (x.report.pending.length) return [];
	const unlogged = x.limits.filter(l => {
		const s = split(x, l);
		return s.state === 'split' && s.total < 0.005;
	});
	return unlogged.length ? [[copy.usage.summary.unlogged(unlogged.map(fullName)), c.warn]] : [];
};
// ================================================================== the table of Summary and Projects
// A row for each of `groups`' rows, under its group's name when it has one,
// and a column per limit. `notes` go at the foot.
type Group = {name: string | null; color: string; rows: Who[]};
const table = (g: Grid, W: number, H: number, x: Ctx, t: {title: string; subtitle: string; total: U.Amount; labelW: number; groups: Group[]; selected: Who | null; empty: string; notes: Seg[][]}) => {
	const week = U.lastDays(x.report, 7);
	const lw = Math.min(t.labelW, W < 95 ? 18 : 26);
	const avail = W - lw - 9;
	// Keep the labels and figures on the same right edge. Give unused
	// windows up first when a terminal is too narrow to distinguish them.
	let cols = x.limits;
	while (cols.length * 9 > avail) {
		const drop = cols.findLast(l => l.window.usedPct === 0 && l.span === '5h') ?? cols.findLast(l => l.window.usedPct === 0);
		if (!drop) break;
		cols = cols.filter(l => l !== drop);
	}
	const hidden = x.limits.filter(l => !cols.includes(l));
	const edge = (i: number) => lw + Math.floor((avail * i) / cols.length);
	const compact = H < 19;
	const top = compact ? 5 : 6;
	const resetY = top - 2;
	g.put(0, 0, [[t.title, c.accent, true]], lw);
	g.put(0, 1, [[copy.usage.summary.window, c.muted]]);
	g.put(0, 2, [[copy.usage.summary.used, undefined, true]]);
	if (!compact) g.put(0, 3, [[copy.usage.summary.pace, c.muted]]);
	g.put(0, resetY, [[copy.usage.summary.reset, c.muted]]);
	g.right(W, 0, [[copy.usage.machine.spend, c.accent, true]]);
	g.right(W, 1, [[copy.usage.summary.dollarColumn, c.muted]]);
	g.right(W, 2, [[amt(t.total), undefined, true]]);
	if (!cols.length) g.put(lw, 0, [[copy.usage.noLimits, c.muted]], W - 10);
	cols.forEach((l, i) => {
		const color = accountColor(l);
		const right = edge(i + 1) - 1;
		const w = right - edge(i);
		// Each account spans its own group of columns.
		const same = (other: U.Limit | undefined) => other?.provider === l.provider && other.accountLabel === l.accountLabel;
		if (!same(cols[i - 1])) {
			let end = i + 1;
			while (same(cols[end])) end++;
			const space = edge(end) - edge(i) - 1;
			const name = fit(l.accountLabel, space).trimEnd();
			const left = Math.floor((space - name.length) / 2);
			const rule = (n: number) => '─'.repeat(Math.max(0, n - 1));
			g.put(edge(i), 0, [[rule(left), color]]);
			g.put(edge(i) + left, 0, [[name, color, true], [' ' + rule(space - name.length - left), color]], edge(end));
		}
		const model = l.window.model === 'Claude and GPT' ? 'C+GPT' : l.window.model === 'Gemini' && w < 9 ? 'Gem' : l.window.model;
		const label = l.span && model ? `${l.span} ${model}` : limitName(l, false, false);
		g.right(right, 1, [[fit(label, w).trimEnd(), color]]);
		g.right(right, 2, [[pctText(l.window.usedPct), pctCol(l.window.usedPct), true]]);
		if (!compact) g.put(edge(i), 3, gauge(l.window.usedPct, U.elapsedPct(l, x.now), w, color));
		const reset = l.window.resetsAt === null ? (l.readAt === null ? '—' : copy.usage.unused) : duration(l.window.resetsAt - x.now);
		g.right(right, resetY, [[fit(reset.length > w ? reset.replace(' ', '') : reset, w).trimEnd(), c.muted]]);
	});
	g.put(0, top - 1, [['─'.repeat(W), FRAME]]);
	if (!compact) g.put(0, top - 1, [[t.subtitle + ' ', c.muted]], W - 18);

	// A small bar is useful only if there's room for it beside the points.
	const cellSegs = (cw: number, k: U.Cell, color: string): Seg[] => {
		if (k.kind !== 'pts') return k.kind === 'unsplit' ? [] : [[(k.kind === 'nologs' ? '—' : k.kind === 'unknown' ? '?' : gl.dot).padStart(cw - 1), c.muted]];
		const bw = cw - 8;
		const num = ptsText(k);
		return bw >= 5 ? [[bar(k.points, 100, bw).padEnd(bw), color], [num.padStart(7), undefined, true]] : [[num.padStart(cw - 1), color, true]];
	};
	type Line = {who?: Who; paint: (y: number) => void};
	const lines: Line[] = [];
	for (const gr of t.groups) {
		if (!gr.rows.length) continue;
		const name = gr.name;
		if (name !== null)
			lines.push({
				paint: y => {
					g.put(0, y, [[name, gr.color, true]], lw);
					cols.forEach((l, i) => {
						const ks = gr.rows.map(who => who.cell(l));
						const p = ks.reduce((s, k) => s + (k.kind === 'pts' ? k.points : 0), 0);
						// A bound when any of its machines' is; nothing when one of them isn't known.
						const mark = ks.some(k => k.kind === 'pts' && k.bound === 'upper') ? '≤' : ks.some(k => k.kind === 'pts' && k.bound === 'lower') ? '≥' : '';
						if (p > 0 && !ks.some(k => k.kind === 'unknown')) g.right(edge(i + 1) - 1, y, [[p < 0.05 ? (mark === '≥' ? '≥0.0' : '<0.1') : mark + pts(p), c.muted]]);
					});
					g.right(W, y, [[amt(U.sumOf(gr.rows.flatMap(who => who.es), week)), c.muted]]);
				},
			});
		const indent = name === null ? 1 : 2;
		for (const who of gr.rows)
			lines.push({
				who,
				paint: y => {
					const on = t.selected === who;
					if (on) g.shade(0, y, W, SEL_BG), g.put(0, y, [['▌', c.accent, true, SEL_BG]]);
					g.put(indent, y, [[fit(who.label, lw - indent - 1).trimEnd(), on ? WHITE : undefined, on]], lw);
					cols.forEach((l, i) => g.put(edge(i), y, cellSegs(edge(i + 1) - edge(i), who.cell(l), accountColor(l)), edge(i + 1)));
					g.right(W, y, [[amt(who.sum(week))]]);
					if (on) g.shade(0, y, W, SEL_BG);
				},
			});
	}
	// Keep the selected row visible even at the minimum 80 × 20. Full
	// source errors and exact window boundaries live on Sources.
	const notes = present(x.report.pending.length ? [[copy.usage.reading.waiting(x.report.pending), c.accent]] : [], ...t.notes, hidden.length ? [[copy.usage.summary.hidden(hidden.length), c.muted]] : []);
	const budget = Math.max(1, H - top - Math.min(lines.length, 8));
	const shown = notes.slice(0, budget);
	const room = Math.max(1, H - top - shown.length - (compact ? 0 : 1));
	const selLine = lines.findIndex(l => l.who !== undefined && l.who === t.selected);
	const first = lines.length <= room ? 0 : Math.max(0, Math.min(selLine - Math.floor(room / 2), lines.length - room));
	if (lines.length > room) g.right(W, top - 1, [[copy.usage.summary.rows(first + 1, first + room, lines.length), c.accent]]);
	lines.slice(first, first + room).forEach((l, i) => l.paint(top + i));
	if (!lines.length) g.put(2, top, [[t.empty, c.muted]], W);
	const start = Math.min(H - shown.length, top + Math.max(1, lines.length) + 1);
	shown.forEach((n, i) => g.put(0, start + i, n, W));
};

// ================================================================== tab 1: Summary, a row per machine
const summary = (g: Grid, W: number, H: number, x: Ctx, rows: Who[], selected: number) => {
	const wide = W >= 120;
	const week = U.lastDays(x.report, 7);
	const quiet = x.all.filter(e => !rows.some(r => r.key === e.id));
	const none = quiet.filter(e => {
		const a = U.sumOf([e], week);
		return a !== null && !a.partial;
	});
	const unknown = quiet.filter(e => !none.includes(e));
	const unsplit = x.limits.filter(l => split(x, l).state === 'unsplit').map(fullName);
	const unknownCells = x.limits.some(l => x.all.some(e => cellOf(x, l, e).kind === 'unknown'));
	const relayAt = x.limits.find(l => l.readAt !== null)?.readAt ?? null;
	const splitUnpriced = x.limits.flatMap(l => {
		const s = split(x, l);
		return s.state === 'split' ? s.unpriced : [];
	});
	const notes = present(
		billedSegs(x, W),
		...failedLines(x, copy.usage.failedLine),
		unknownCells ? [[copy.usage.summary.unknownShare, c.muted]] : [],
		relayAt !== null ? [[copy.usage.summary.relayLimits(clock(relayAt, x.now)), c.muted]] : [],
		unloggedSegs(x),
		none.length || unknown.length ? [[copy.usage.summary.quiet(none.map(e => e.label), unknown.map(e => e.label)), c.muted]] : [],
		unsplit.length ? [[copy.usage.summary.unsplit(unsplit), c.muted]] : [],
		unpricedSegs(x.all.map(e => whoOf(x, e)), week, splitUnpriced),
	);
	table(g, W, H, x, {
		title: copy.usage.summary.title,
		total: U.sumOf(x.report.entities, week),
		subtitle: wide ? copy.usage.summary.subtitle : copy.usage.summary.subtitleShort,
		labelW: W >= 100 ? 23 : 20,
		groups: x.groups.map(gr => ({name: gr.group, color: gr.color, rows: rows.filter(r => gr.entities.some(e => e.id === r.key))})),
		selected: rows[selected] ?? null,
		empty: copy.usage.summary.noRows,
		notes,
	});
};

// ================================================================== tab 2: Machines, and a project opened on tab 3
type ColState = 'none' | 'partial' | 'full';
type Col = {state: ColState; segs: {v: number; color: string}[]};
const colState = (a: U.Amount): ColState => (a === null ? 'none' : a.partial ? 'partial' : 'full');
const V8 = '▁▂▃▄▅▆▇█';
// Columns stacked from coloured parts, a column per bucket of days. A bucket
// with no records is blank, axis and all; one with records for only part of
// it has a dashed axis (the real figure is higher).
const vChart = (g: Grid, x: number, y: number, w: number, h: number, cols: Col[], labels: string[]) => {
	const axisW = 8;
	const colW = Math.max(1, Math.min(4, Math.floor((w - axisW) / Math.max(1, cols.length))));
	const barW = colW >= 2 ? colW - 1 : 1;
	const tot = cols.map(k => k.segs.reduce((s, p) => s + p.v, 0));
	const max = Math.max(0, ...tot);
	const ch = h - 2;
	g.right(x + axisW - 2, y, [[max <= 0 ? '' : money(max), c.muted]]);
	g.right(x + axisW - 2, y + ch - 1, [['$0', c.muted]]);
	for (let r = 0; r < ch; r++) g.set(x + axisW - 1, y + r, '│', c.subtle);
	cols.forEach((k, i) => {
		const cx = x + axisW + i * colW;
		const t = tot[i]!;
		if (k.state !== 'none' && t <= 0) g.set(cx, y + ch - 1, gl.dot, c.muted);
		if (k.state !== 'none' && t > 0) {
			const top = (t / max) * ch * 8;
			let acc = 0;
			const bounds = k.segs.filter(p => p.v > 0).map(p => ({lo: acc, hi: (acc += (p.v / max) * ch * 8), color: p.color}));
			for (let r = 0; r < ch; r++) {
				let e = Math.min(8, top - r * 8);
				if (r === 0 && e < 1) e = 1;
				const n = Math.round(e);
				if (n < 1) break;
				const lo = r * 8;
				const hi = Math.min(top, lo + 8);
				const seg = [...bounds].sort((p, q) => Math.min(hi, q.hi) - Math.max(lo, q.lo) - (Math.min(hi, p.hi) - Math.max(lo, p.lo)))[0]!;
				for (let j = 0; j < barW; j++) g.set(cx + j, y + ch - 1 - r, n >= 8 ? '█' : V8[n - 1]!, seg.color);
			}
		}
		const axis = k.state === 'none' ? ' ' : k.state === 'partial' ? '┄' : '─';
		for (let j = 0; j < colW; j++) g.set(cx + j, y + ch, axis, c.muted);
	});
	// Labels under the first column, the middle one and the last.
	const end = x + axisW + cols.length * colW;
	g.put(x + axisW, y + ch + 1, [[labels[0]!, c.muted]]);
	const mid = Math.floor(cols.length / 2);
	const mx = x + axisW + mid * colW;
	if (mx > x + axisW + labels[0]!.length + 2 && mx + labels[mid]!.length + 1 < end - labels.at(-1)!.length - 2) g.put(mx, y + ch + 1, [['┘' + labels[mid]!, c.muted]]);
	g.right(end, y + ch + 1, [[labels.at(-1)!, c.muted]]);
};

const SPEND_COLS: [string, number][] = [
	[copy.usage.today, 1],
	[copy.usage.days(7), 7],
	[copy.usage.days(30), 30],
	[copy.usage.days(90), 90],
	[copy.usage.days(365), 365],
];

// One machine, app or project: its share of each limit, its spend, its
// models and, for a project, the machines it was worked on. `about` says what
// it is, after its name.
type Page = {who: Who; about: string; at: number; of: number; machines: boolean};
const detail = (g: Grid, W: number, H: number, x: Ctx, {who, about, at, of, machines}: Page, by: 'days' | 'weeks') => {
	const wide = W >= 118;
	const es = who.es;
	const position = copy.usage.machine.position(at + 1, of);
	g.put(0, 0, [[who.label, who.color, true], [` ${gl.dot} ${about}`, c.muted]], W - position.length - 2);
	g.right(W, 0, [[position, c.muted]]);

	// Its share of each limit: its part in its own colour, the rest in grey.
	const leftW = wide ? Math.floor(W * 0.6) - 2 : W;
	// As wide as the longest limit's name, within reason.
	const lab = Math.min(36, Math.max(20, ...x.limits.map(l => fullName(l).length + 1)));
	const rw = 22;
	const bw = Math.max(8, leftW - lab - 2 - rw - 1);
	const shown = x.limits.filter(l => wide || l.span !== '5h' || l.window.usedPct > 0);
	const unshown = x.limits.filter(l => !shown.includes(l));
	// What its figures may be missing, at the foot: for a project, what machines
	// that couldn't be read may hold of it.
	const failed = U.missingSpend(x.report);
	const missing = machines ? [...failedLines(x, copy.usage.projects.failedLine), ...folderLines(x)] : [];
	const notes: Seg[][] = missing.length ? missing : [[[copy.usage.unknownDays, c.muted]]];
	// On a short screen the blank lines go when the chart wouldn't fit with them.
	const CHART = 6; // its title, 4 rows and its legend
	const gap = wide || 4 + shown.length + (unshown.length ? 1 : 0) + (machines ? 1 : 0) + 3 + CHART + notes.length <= H ? 1 : 0;
	let y = 1 + gap;
	g.put(0, y++, [[copy.usage.machine.shareTitle, undefined, true], [wide ? copy.usage.machine.shareSubtitle : copy.usage.machine.shareSubtitleShort, c.muted]], leftW);
	for (const l of shown) {
		const k = who.cell(l);
		const s = split(x, l);
		const usedThen = s.state === 'split' ? s.usedPct : l.window.usedPct;
		g.put(0, y, [[fullName(l), accountColor(l), l.span !== '5h']], lab);
		const mine = k.kind === 'pts' ? k.points : 0;
		g.put(lab + 1, y, framed(stackBar([{v: mine, color: who.color}, {v: usedThen - mine, color: DIM}], 100, bw), bw));
		const right: Seg[] =
			k.kind === 'pts'
				? [[ptsText(k), undefined, true], [copy.usage.machine.ofUsed(pctText(usedThen)), c.muted], [`  ${money(k.usd)}`, c.muted]]
				: k.kind === 'unknown'
					? [[copy.usage.machine.unknownShare(pctText(usedThen)), c.muted], [`  ${money(k.usd)}`, c.muted]]
				: k.kind === 'unused'
					? [[unusedText(l), c.muted]]
					: k.kind === 'nologs'
						? [[copy.usage.machine.noRecordsForWindow, c.muted]]
						: k.kind === 'none'
							? [[machines && failed.length ? copy.usage.machine.noneRead : copy.usage.machine.noneOf(pctText(usedThen)), c.muted]]
							: [[s.state === 'unsplit' && s.why === 'notRead' ? copy.usage.machine.notRead : copy.usage.cantSplit, c.muted]];
		g.put(lab + bw + 4, y++, right, leftW);
	}
	if (unshown.length) g.put(0, y++, [[copy.usage.machine.unusedFive(unshown.map(fullName)), c.muted]], leftW);
	y += gap;
	g.put(0, y++, [
		[copy.usage.machine.spend, undefined, true],
		...SPEND_COLS.flatMap(([label, n]): Seg[] => [[`  ${label} `, c.muted], [amt(who.sum(U.lastDays(x.report, n))), undefined, true]]),
	], leftW);

	// The machines a project was worked on over the last 30 days, each a bar of its part of the $.
	const d30 = U.lastDays(x.report, 30);
	const on = machines ? es.map(e => ({label: e.label, usd: U.sumOf([e], d30)?.usd ?? 0})).filter(m => m.usd >= 0.005).sort((a, b) => b.usd - a.usd) : [];
	const onAll = on.reduce((s, m) => s + m.usd, 0);
	const part = (m: (typeof on)[number], w: number): Seg => [bar(m.usd, onAll, w).padEnd(w), who.color];
	if (machines && wide) {
		const MOST = 5;
		const some = on.length > MOST ? on.slice(0, MOST - 1) : on;
		y++;
		g.put(0, y++, [[copy.usage.projects.machinesTitle, undefined, true], [copy.usage.projects.machinesSubtitle, c.muted]], leftW);
		for (const m of some) g.put(0, y++, [[fit(m.label, lab)], [' '], ...framed([part(m, bw)], bw), ['  '], [money(m.usd), undefined, true]], leftW);
		if (some.length < on.length) g.put(0, y++, [[copy.usage.machine.moreModels(on.length - some.length, money(on.slice(some.length).reduce((s, m) => s + m.usd, 0))), c.muted]], leftW);
		if (!on.length) g.put(0, y++, [[copy.usage.projects.noMachines, c.muted]], leftW);
	}

	// Its models over the last 30 days.
	const ms = U.modelRows(es, d30).filter(m => m.usd === null || m.usd >= 0.005);
	const priced = ms.filter(m => m.usd !== null);
	const unpriced = ms.filter(m => m.usd === null);
	const top = Math.max(0, ...priced.map(m => m.usd!));
	const modelRow = (mx: number, my: number, w: number, m: U.ModelRow) => {
		const info = agentInfo(m.agent);
		const nw = Math.min(26, w - 32);
		let xx = g.put(mx, my, [['■ ', agentColor(m.agent)], [fit(m.model, nw)], [fit(' ' + info.label, 12), agentColor(m.agent)], [money(m.usd!).padStart(7), undefined, true], [' ']], mx + w);
		xx = g.put(xx, my, [[bar(m.usd!, top, 8).padEnd(8), agentColor(m.agent)]], mx + w);
		if (info.billed) g.put(xx, my, [[copy.usage.billedTag, AGENT_COLOR['anthropic-api']]], mx + w);
	};
	let chartTop: number;
	if (wide) {
		const mx = leftW + 4;
		const mw = W - mx;
		let my = 2;
		g.put(mx, my++, [[copy.usage.machine.modelsTitle, undefined, true], [copy.usage.machine.modelsSubtitle, c.muted]], W);
		const n = Math.max(1, y - 3 - (unpriced.length ? 1 : 0));
		priced.slice(0, n).forEach(m => modelRow(mx, my++, mw, m));
		if (priced.length > n) g.put(mx + 2, my++, [[copy.usage.machine.moreModels(priced.length - n, money(priced.slice(n).reduce((s, m) => s + m.usd!, 0))), c.muted]], W);
		if (!priced.length) g.put(mx, my++, [[copy.usage.machine.noModels, c.muted]], W);
		if (unpriced.length) g.put(mx, my++, [[copy.usage.machine.tokensOnly(unpriced.map(m => `${m.model} ${tokens(m.tokens)}`)), c.muted]], W);
		chartTop = Math.max(y, my) + 1;
	} else {
		g.put(0, y++, [
			[copy.usage.machine.models, undefined, true],
			...priced.slice(0, 3).flatMap((m, i): Seg[] => [[(i ? ` ${gl.dot} ` : '') + '■ ', agentColor(m.agent)], [`${m.model} `], [money(m.usd!), undefined, true], ...(agentInfo(m.agent).billed ? ([[copy.usage.billedTag, AGENT_COLOR['anthropic-api']]] as Seg[]) : [])]),
			...(priced.length > 3 ? ([[` ${gl.dot} ${copy.usage.machine.more(priced.length - 3)}`, c.muted]] as Seg[]) : []),
			...(unpriced.length ? ([[` ${gl.dot} ${copy.usage.machine.tokensOnly(unpriced.map(m => m.model))}`, c.muted]] as Seg[]) : []),
			...(!ms.length ? ([[copy.usage.machine.noModels, c.muted]] as Seg[]) : []),
		], W);
		if (machines)
			g.put(0, y++, [
				[copy.usage.projects.machines, undefined, true],
				...on.slice(0, 3).flatMap((m, i): Seg[] => [[(i ? ` ${gl.dot} ` : '') + `${m.label} `], ...framed([part(m, 8)], 8), [` ${money(m.usd)}`, undefined, true]]),
				...(on.length > 3 ? ([[` ${gl.dot} ${copy.usage.machine.more(on.length - 3)}`, c.muted]] as Seg[]) : []),
				...(!on.length ? ([[copy.usage.projects.noMachines, c.muted]] as Seg[]) : []),
			], W);
		chartTop = y + gap;
	}

	// Spend as columns, stacked by agent; blank before its records start.
	const n = Math.min(by === 'days' ? 30 : 26, Math.max(1, Math.floor((W - 8) / 2)));
	const bks = by === 'days' ? U.lastDays(x.report, n).map(d => [d]) : U.blocks(U.lastDays(x.report, n * 7), 7);
	const flat = bks.flat();
	const agentUsd = (ds: string[], agent: string) => U.sumOf(es, ds, s => U.isEquivalent(s) && s.agent === agent)?.usd ?? 0;
	const agents = [...new Set(flat.flatMap(d => es.flatMap(e => e.daily[d] ?? []).filter(U.isEquivalent).map(s => s.agent)))].sort((p, q) => agentUsd(flat, q) - agentUsd(flat, p));
	const cols = bks.map((ds): Col => ({state: colState(who.sum(ds)), segs: agents.map(a => ({v: agentUsd(ds, a), color: agentColor(a)}))}));
	const ch = H - chartTop - 2 - notes.length;
	g.put(0, chartTop, [
		[by === 'days' ? copy.usage.machine.byDay(bks.length) : copy.usage.machine.byWeek(bks.length), undefined, true],
		[wide ? (by === 'days' ? copy.usage.machine.chartSubtitle : copy.usage.machine.chartSubtitleWeeks) : copy.usage.machine.chartSubtitleShort, c.muted],
	], W);
	if (ch >= 4) {
		vChart(g, 0, chartTop + 1, W, ch, cols, bks.map((ds, i) => (i === bks.length - 1 ? copy.usage.today : dayLabel(ds[0]!))));
		const billed = who.sum(flat, U.isBilled);
		g.put(0, chartTop + 1 + ch, agents.length
			? agents.flatMap((a, i): Seg[] => [[(i ? '   ' : '') + '■ ', agentColor(a)], [agentInfo(a).label, c.muted]])
			: [[billed && billed.usd >= 0.005 ? copy.usage.machine.onlyBilled(money(billed.usd)) : copy.usage.machine.nothing, c.muted]], W);
	}
	notes.forEach((n, i) => g.put(0, H - notes.length + i, n, W));
};

// ================================================================== tab 3: Projects
// The most room a project's name gets, which is more than a machine's, for
// paths and threads' titles; the table takes only what its longest name needs.
const projectW = (W: number) => (W >= 120 ? 32 : 22);
const labelW = (W: number, rows: Who[]) => Math.min(projectW(W), Math.max(20, ...rows.map(r => [...r.label].length + 3)));
// What each row that isn't a project holds, and what its page says it is.
const projectAbout = (p: U.Project): string => {
	const t = copy.usage.projects;
	const agents = [...new Set(p.parts.flatMap(part => Object.values(part.daily).flat().map(s => s.agent)))].map(a => agentInfo(a).label);
	if (p.kind === 'repo') return p.remote ?? t.about.noRemote;
	if (p.kind === 'none') return t.about.none(agents);
	if (p.kind === 'unread') return t.about.unread(agents, p.parts.map(part => part.label));
	return t.about[p.kind];
};
// Machines whose folders couldn't be read, with why: a line each.
const folderLines = (x: Ctx): Seg[][] =>
	x.report.sources.flatMap(s => (s.ok ? s.folderProblems.map((p): Seg[] => [[copy.usage.projects.unreadLine(s.name, p.agents.length === FOLDER_AGENTS.length ? null : p.agents.map(a => agentInfo(a).label), p.error), c.err]]) : []));
// `failed` says what a missing source makes of these rows' figures: a thread
// lives on one machine, so for threads it is what the summary says of machines.
const projectNotes = (x: Ctx, rows: Who[], failed: (names: string[]) => string): Seg[][] => [
	...failedLines(x, failed),
	...folderLines(x),
	x.limits.some(l => rows.some(r => r.cell(l).kind === 'unknown')) ? [[copy.usage.projects.unknownShare, c.muted]] : [],
	unloggedSegs(x),

	unpricedSegs(rows, U.lastDays(x.report, 7)),
];
const projectsTab = (g: Grid, W: number, H: number, x: Ctx, rows: Who[], selected: number) => {
	const t = copy.usage.projects;
	const week = U.lastDays(x.report, 7);
	const quiet = x.projects!.list.length - rows.length;
	const none = x.projects!.list.find(p => p.kind === 'none');
	table(g, W, H, x, {
		title: t.title,
		total: U.sumOf(x.report.entities, week),
		subtitle: W >= 120 ? t.subtitle : t.subtitleShort,
		labelW: labelW(W, rows),
		groups: [{name: null, color: OTHER, rows}],
		selected: rows[selected] ?? null,
		empty: copy.usage.summary.noRows,
		notes: [
			billedSegs(x, W),
			...projectNotes(x, rows, t.failedLine),
			quiet ? [[t.quiet(quiet), c.muted]] : [],
			none && rows.some(r => r.key === none.key) ? [[t.noneLine(projectAbout(none)), c.muted]] : [],
		],
	});
};
// Scratch threads, opened: a row per thread.
const threadsTab = (g: Grid, W: number, H: number, x: Ctx, p: U.Project, rows: Who[], selected: number) => {
	const t = copy.usage.projects;
	const quiet = p.members.length - rows.length;
	table(g, W, H, x, {
		title: t.kinds.scratch,
		total: U.projectSum(x.report, x.projects!, p, U.lastDays(x.report, 7)),
		subtitle: W >= 120 ? t.threadsSubtitle : t.threadsSubtitleShort,
		labelW: labelW(W, rows),
		groups: [{name: null, color: OTHER, rows}],
		selected: rows[selected] ?? null,
		empty: t.noThreads,
		notes: [
			[[copy.usage.machine.spend, undefined, true], ...SPEND_COLS.flatMap(([label, n]): Seg[] => [[`  ${label} `, c.muted], [amt(U.projectSum(x.report, x.projects!, p, U.lastDays(x.report, n))), undefined, true]])],
			quiet ? [[t.quietThreads(quiet), c.muted]] : [],
			...projectNotes(x, rows, copy.usage.failedLine),
		],
	});
};

// ================================================================== tab 4: Spend over time
const PERIODS = ['days', 'weeks', 'months'] as const;
type By = (typeof PERIODS)[number];
// Newest first.
const periodsOf = (report: UsageReport, by: By, n: number): {label: string; days: string[]}[] =>
	by === 'days'
		? U.lastDays(report, Math.min(31, n))
				.map(d => ({label: dayLabel(d, {weekday: 'short', day: 'numeric', month: 'short'}), days: [d]}))
				.reverse()
		: by === 'weeks'
			? U.blocks(U.lastDays(report, 7 * Math.min(26, n)), 7)
					.map(ds => ({label: `${dayLabel(ds[0]!)}–${dayLabel(ds.at(-1)!)}`, days: ds}))
					.reverse()
			: U.months(report.days)
					.slice(-Math.min(13, n))
					.map((m, i, all) => ({label: dayLabel(`${m.month}-15`, {month: 'short', year: 'numeric'}) + (i === all.length - 1 ? copy.usage.spend.soFar : ''), days: m.days}))
					.reverse();
const overTime = (g: Grid, W: number, H: number, x: Ctx, by: By) => {
	const list = periodsOf(x.report, by, Math.max(3, H - 4));
	const es = x.report.entities;
	const anyBilled = (U.sumOf(es, x.report.days, U.isBilled)?.usd ?? 0) >= 0.005;
	const lw = by === 'days' ? 13 : 15;
	const tw = 9;
	const cw = 14;
	const pw = anyBilled ? 11 : 0;
	let k = x.groups.length;
	while (k > 0 && W - lw - tw - 2 - k * cw - pw - 1 < 18) k--;
	const bw = W - lw - tw - 2 - k * cw - pw - 1;
	const rows = list.map(p => ({p, t: U.sumOf(es, p.days), vals: x.groups.map(gr => U.sumOf(gr.entities, p.days)?.usd ?? 0)}));
	const max = Math.max(0, ...rows.map(r => r.t?.usd ?? 0));
	g.put(0, 0, [
		[copy.usage.spend.title(by, list.length), undefined, true],
		[copy.usage.spend.subtitle(by), c.muted],
	], W);
	g.put(0, 1, [
		[fit('', lw) + copy.usage.spend.total.padStart(tw) + '  ' + ' '.repeat(Math.max(0, bw)), c.muted],
		...x.groups.slice(0, k).map((gr): Seg => [fitStart(gr.group, cw), gr.color]),
		...(anyBilled ? ([[copy.usage.spend.billed.padStart(pw), AGENT_COLOR['anthropic-api']]] as Seg[]) : []),
	]);
	rows.forEach(({p, t, vals}, i) => {
		const y = 2 + i;
		g.put(0, y, [[fit(p.label, lw), i === 0 ? WHITE : undefined, i === 0]], lw);
		g.put(lw, y, [[amt(t).padStart(tw), undefined, true]]);
		if (t && t.usd > 0) g.put(lw + tw + 2, y, stackBar(x.groups.map((gr, j) => ({v: vals[j]!, color: gr.color})), max, bw), lw + tw + 2 + bw);
		let xx = lw + tw + 2 + bw;
		x.groups.slice(0, k).forEach(gr => {
			g.put(xx, y, [[amt(U.sumOf(gr.entities, p.days)).padStart(cw), c.muted]]);
			xx += cw;
		});
		if (anyBilled) g.put(xx, y, [[amt(U.sumOf(es, p.days, U.isBilled)).padStart(pw), AGENT_COLOR['anthropic-api']]]);
	});
	const hidden = x.groups.slice(k).map(gr => gr.group);
	g.put(0, H - 1, [[copy.usage.spend.legend(anyBilled, hidden), c.muted]], W);
};

// ================================================================== tab 5: Models
const MRANGES = [7, 30, 90, 365] as const;
const modelsTab = (g: Grid, W: number, H: number, x: Ctx, ri: number) => {
	const range = MRANGES[ri]!;
	const days = U.lastDays(x.report, range);
	const all = U.modelRows(x.report.entities, days);
	const rows = all.filter(m => !agentInfo(m.agent).billed && m.usd !== null && m.usd >= 0.005);
	const billed = all.filter(m => agentInfo(m.agent).billed && m.usd !== null && m.usd >= 0.005);
	const top = Math.max(0, ...rows.map(m => m.usd!));
	const t = rows.reduce((s, m) => s + m.usd!, 0);
	const wide = W >= 120;
	const nameW = wide ? 28 : 22;
	const aw = wide ? 18 : 12;
	const bw = wide ? 20 : 12;
	g.put(0, 0, [
		[copy.usage.models.title(range), undefined, true],
		[wide ? copy.usage.models.subtitle : copy.usage.models.subtitleShort, c.muted],
		[amt(U.sumOf(x.report.entities, days)), undefined, true],
	], W);
	g.put(0, 1, [[fit(`  ${copy.usage.models.model}`, nameW + 2) + fit(copy.usage.models.agent, aw) + '$'.padStart(8) + '  ' + fit(copy.usage.models.share, bw + 6) + ` ${copy.usage.models.where}`, c.muted]], W);
	const late = x.report.entities.filter(e => e.historyFrom && e.historyFrom > days[0]! && (U.sumOf([e], days)?.usd ?? 0) > 0);
	const notes = present(
		billed.length ? [[copy.usage.models.billed, c.muted], [billed.map(m => `${m.model} ${money(m.usd!)}`).join(', '), AGENT_COLOR['anthropic-api']]] : [],
		unpricedSegs(x.all.map(e => whoOf(x, e)), days),
		late.length ? [[copy.usage.models.late(late.map(e => `${e.label} ${dayLabel(e.historyFrom!)}`)), c.muted]] : [],
	);
	const room = H - 2 - notes.length - 1;
	const shown = rows.length > room ? rows.slice(0, Math.max(0, room - 1)) : rows;
	if (!rows.length) g.put(2, 2, [[copy.usage.models.none, c.muted]], W);
	shown.forEach((m, i) => {
		const y = 2 + i;
		const info = agentInfo(m.agent);
		let xx = g.put(0, y, [['■ ', agentColor(m.agent)], [fit(m.model, nameW)]]);
		xx = g.put(xx, y, [[fit(info.label, aw), agentColor(m.agent)]]);
		xx = g.put(xx, y, [[money(m.usd!).padStart(8), undefined, true], ['  ']]);
		xx = g.put(xx, y, [[bar(m.usd!, top, bw).padEnd(bw), agentColor(m.agent)], [(m.usd! / t < 0.005 ? '<1%' : `${Math.round((m.usd! / t) * 100)}%`).padStart(5), c.muted], ['  ']]);
		const ents = [...m.where].filter((w): w is [string, number] => w[1] !== null).sort((p, q) => q[1] - p[1]);
		const cents = ents.filter(([, v]) => v >= 0.005);
		const max = wide ? 4 : 2;
		const where: Seg[] = cents.slice(0, max).map(([id, v], j): Seg => [(j ? ` ${gl.dot} ` : '') + `${U.entityOf(x.report, id).label} ${money(v)}`, c.muted]);
		if (cents.length > max) where.push([` +${cents.length - max}`, c.muted]);
		if (cents.length < ents.length) where.push([copy.usage.models.underCent(cents.length > 0, ents.length - cents.length), c.muted]);
		g.put(xx, y, where, W);
	});
	if (shown.length < rows.length) {
		const rest = rows.slice(shown.length);
		g.put(2, 2 + shown.length, [[copy.usage.models.more(rest.length, money(rest.reduce((s, m) => s + m.usd!, 0))), c.muted]], W);
	}
	notes.forEach((n, i) => g.put(0, H - notes.length + i, n, W));
};

// ================================================================== tab 6: Sources
// Returns how far it can scroll.
const sourcesTab = (g: Grid, W: number, H: number, x: Ctx, live: U.Limit[], scroll: number): number => {
	// T3's, then Antigravity's from the report, as the summary has them.
	const all = [...live, ...x.limits.filter(l => l.readAt !== null)];
	const r = x.report;
	type Row = Seg[];
	const nw = 20;
	const gw = 14;
	const kw = W < 100 ? 11 : 20;
	const sw = 19;
	const fw = 14;
	const lines: Row[] = [];
	if (r.pending.length) lines.push([[copy.usage.reading.waiting(r.pending), c.accent]]);
	lines.push([[fit(copy.usage.sources.source, nw) + fit(copy.usage.sources.group, gw) + fit(copy.usage.sources.readWith, kw) + fit(copy.usage.sources.status, sw) + fit(copy.usage.sources.from, fw) + (W < 100 ? '' : copy.usage.sources.note), c.muted]]);
	for (const s of r.sources) {
		const from = s.ok ? U.historyOfSource(r, s.name) : null;
		lines.push([
			[fit(s.name, nw)],
			[fit(s.group, gw), c.muted],
			[fit(W < 100 && s.kind === 'chad_llm' ? s.kind : copy.usage.sources.kind[s.kind], kw), c.muted],
			s.ok ? [fit(`${gl.tick} ${copy.usage.sources.read(s.seconds)}`, sw), c.ok] : [fit(`${gl.cross} ${copy.usage.sources.failed}`, sw), c.err],
			// A source of Antigravity's limits keeps no records of spend.
			[fit(s.kind === 'agy-limits' ? '' : s.ok ? (from ? longDay(from) : copy.usage.sources.noRecords) : '—', fw), s.ok && from ? undefined : c.muted],
			W < 100 ? [''] : s.ok && s.folderProblems.length ? [copy.usage.sources.foldersFailed, c.err] : s.ok ? [s.note ?? (s.kind === 'chad_llm' ? copy.usage.sources.apps(s.entities.length) : s.kind === 'agy-limits' ? copy.usage.sources.agyNote : ''), c.muted] : [s.error, c.err],
		]);
	}
	// What went wrong with each source that couldn't be read, in full.
	for (const f of U.failedSources(r)) {
		lines.push([]);
		wrapText(`${f.name}: ${f.error}`, W).forEach(l => lines.push([[l, c.err]]));
	}
	for (const l of folderLines(x)) {
		lines.push([]);
		wrapText(l[0]![0], W).forEach(w => lines.push([[w, c.err]]));
	}
	// The limits, from T3, and how each was split.
	lines.push([]);
	lines.push([[fit(copy.usage.sources.limit, nw + gw) + fit(copy.usage.sources.used, 8) + fit(copy.usage.sources.asOf, 14) + copy.usage.sources.splitHow, c.muted]]);
	for (const l of all) {
		const s = l.account ? x.splits.get(l.key) : undefined;
		const how =
			l.unplaced === 'noAccount'
				? copy.usage.sources.noAccount
				: l.unplaced === 'noReset'
					? l.window.usedPct === 0
						? unusedText(l)
						: copy.usage.sources.noReset
					: l.unplaced === 'noLength'
						? copy.usage.sources.noLength(l.window.label)
						: !s || s.state === 'unused'
							? copy.usage.nothingUsedYet
							: s.state === 'unsplit'
								? copy.usage.sources.notRead
								: (k => (k ? copy.usage.sources.counted(k.from, k.start) : copy.usage.sources.fromReset(clock(s.split.window.start, x.now))))(countedFrom(s, x.now));
		lines.push([
			[fit(fullName(l), nw + gw), accountColor(l)],
			[fit(pctText(l.window.usedPct), 8), pctCol(l.window.usedPct), true],
			[fit(l.readAt === null ? copy.usage.sources.live : copy.usage.sources.readAt(clock(l.readAt, x.now)), 14), c.muted],
			[how, l.unplaced && l.unplaced !== 'noReset' ? c.warn : c.muted],
		]);
	}
	if (!all.length) lines.push([[copy.usage.noLimits, c.muted]]);
	const quiet = U.quietSources(r);
	const agents = U.unaccountedAgents(r).map(a => agentInfo(a).label);
	const notes = present(
		r.agyLimits === 'not set up' ? [[copy.usage.agyNotSetUp, c.warn]] : [],
		quiet.length ? [[copy.usage.sources.quiet(quiet.map(s => s.name)), c.muted]] : [],
		agents.length ? [[copy.usage.sources.noLimit(agents), c.muted]] : [],
		[[copy.usage.sources.countedHow, c.muted]],
		[[copy.usage.unknownDays, c.muted]],
	);
	const room = Math.max(1, H - notes.length - 1);
	const max = lines.length > room ? lines.length - room + 1 : 0;
	const s = Math.min(scroll, max);
	const shown = max ? lines.slice(s, s + room - 1) : lines;
	shown.forEach((l, i) => g.put(0, i, l, W));
	if (max) g.put(0, room - 1, [[s < max ? copy.usage.moreBelow(lines.length - s - shown.length) : copy.usage.moreAbove, c.muted]], W);
	notes.forEach((n, i) => g.put(0, H - notes.length + i, n, W));
	return max;
};

// ================================================================== while it is read
const STATE_GLYPH: Record<SourceProgress['state'], [string, string]> = {waiting: [gl.pending, c.muted], reading: ['', c.accent], done: [gl.tick, c.ok], failed: [gl.cross, c.err]};
const reading = (g: Grid, W: number, H: number, live: U.Limit[], busy: {reader: string; progress: SourceProgress[] | null} | null, tick: number, now: number) => {
	const progress = busy?.progress ?? null;
	const relay = progress?.find(p => p.relayLimits)?.relayLimits;
	const limits = relay ? [...live, ...U.relayLimitsOf(relay, now).filter(l => current(l, now))] : live;
	let y = 0;
	g.put(0, y++, [[copy.usage.reading.limits, c.accent, true], [copy.usage.reading.limitsSubtitle, c.muted]], W);
	const lab = Math.min(36, Math.max(22, ...limits.map(l => fullName(l).length + 1)));
	const bw = Math.min(52, W - lab - 26);
	for (const l of limits) {
		g.put(0, y, [[fit(fullName(l), lab), accountColor(l)]]);
		g.put(lab, y, gauge(l.window.usedPct, U.elapsedPct(l, now), bw, accountColor(l)));
		g.put(lab + bw + 1, y++, [[pctText(l.window.usedPct).padStart(4), pctCol(l.window.usedPct), true], [l.ref ? `  ${copy.usage.resetsIn}${duration(l.ref.resetsAt - now)}` : '', c.muted]], W);
	}
	if (!limits.length) g.put(0, y++, [[copy.usage.noLimits, c.muted]], W);
	if (!progress) {
		g.put(0, y++, [[copy.usage.reading.relayLater, c.muted]], W);
		if (busy) g.put(0, y + 1, [[`${gl.spinner[tick % gl.spinner.length]} `, c.accent], [copy.usage.reading.asking(busy.reader), c.muted]], W);
		return;
	}
	const done = progress.filter(p => p.state === 'done' || p.state === 'failed').length;
	if (H - y > 6) y++;
	g.put(0, y++, [[copy.usage.reading.sources, c.accent, true], [copy.usage.reading.count(done, progress.length), c.muted]], W);
	const cols = Math.max(1, Math.ceil(progress.length / Math.max(1, H - y)));
	const rows = Math.ceil(progress.length / cols);
	const colW = Math.floor(W / cols);
	progress.forEach((p, i) => {
		const cx = Math.floor(i / rows) * colW;
		const cy = y + (i % rows);
		const [glyph, color] = STATE_GLYPH[p.state];
		const label = copy.usage.reading.state[p.state];
		const detail = p.state === 'failed' && p.detail && p.detail.length + 42 < colW ? p.detail : null;
		g.put(cx, cy, [[`${p.state === 'reading' ? gl.spinner[tick % gl.spinner.length] : glyph} `, color], [fit(p.name, Math.min(21, colW - 11))], [' ' + label, p.state === 'failed' ? c.err : c.muted], [detail ? `  ${detail}` : '', c.muted]], cx + colW - 1);
	});
};

// ================================================================== the view
const TABS = copy.usage.tabs;
const TAB = {summary: 0, machines: 1, projects: 2, spend: 3, models: 4, sources: 5};
const CHROME = 6;
const keySegs = (keys: [string, string][]): Seg[] => keys.flatMap(([k, what], i): Seg[] => [[(i ? '   ' : '') + k, WHITE, true], [' ' + what, c.muted]]);
const Chrome = ({tabs, tab, width, height, subtitle, footer, children}: {tabs: boolean; tab: number; width: number; height: number; subtitle: Seg[]; footer: Seg[]; children: ReactNode}) => (
	<Box flexDirection="column" width={width} height={height}>
		<Text wrap="truncate-end">
			<Text color={c.accent} bold>{` ${copy.usage.title}  `}</Text>
			{tabs
				? TABS.map((t, i) => (
						<Text key={t}>
							<Text color={i === tab ? 'black' : c.muted} backgroundColor={i === tab ? c.accent : undefined} bold={i === tab}>{` ${i + 1} ${t} `}</Text>
							<Text> </Text>
						</Text>
					))
				: null}
		</Text>
		<Text color={c.subtle}>{'─'.repeat(width)}</Text>
		<Text wrap="truncate-end">
			<Text> </Text>
			{subtitle.map((s, i) => (
				<Text key={i} color={s[1]} bold={s[2]}>
					{s[0]}
				</Text>
			))}
		</Text>
		<Box flexDirection="column" paddingX={1} marginTop={1} height={height - CHROME} overflow="hidden">
			{children}
		</Box>
		<Text color={c.subtle}>{'─'.repeat(width)}</Text>
		<Text wrap="truncate-end">
			<Text> </Text>
			{footer.map((s, i) => (
				<Text key={i} color={s[1]} bold={s[2]}>
					{s[0]}
				</Text>
			))}
		</Text>
	</Box>
);

// The machine a read runs on, as the backend picks it (Backend.usageReader).
type Reader = CollectOptions['reader'];
// The last report read while t3tui runs, and the machine it was read on.
export type KeptUsage = {report: UsageReport; reader: string};

export type ReadUsage = (opts: CollectOptions) => Promise<UsageReport>;

const REFRESH_MS = 60_000;
const current = (l: U.Limit, now: number) => l.window.resetsAt === null || l.window.resetsAt > now;

export const UsageView = ({
	width,
	height,
	usage,
	threads,
	kept,
	onRead,
	read,
	pickReader,
	refreshUsage,
	onClose,
}: {
	width: number;
	height: number;
	usage: Usage; // T3's live limits
	threads: Thread[]; // the ones t3tui has, whose titles name the scratch folders they work in
	kept: KeptUsage | null;
	onRead: (kept: KeptUsage) => void;
	read: ReadUsage; // collectUsage, or a stand-in in the tests
	refreshUsage: (fresh: boolean) => Promise<Usage>;
	pickReader: () => Reader; // asked at each read, since machines come and go; throws when none is up
	onClose: () => void;
}) => {
	const [tab, setTab] = useState(0);
	const [sel, setSel] = useState<string | null>(null); // a row of the summary table
	const [mid, setMid] = useState<string | null>(null); // the entity on the Machines tab
	const [psel, setPsel] = useState<string | null>(null); // a row of the projects' table
	const [open, setOpen] = useState<string | null>(null); // the project opened from it, by key
	const [tsel, setTsel] = useState<string | null>(null); // a row of Scratch threads' table
	const [chartBy, setChartBy] = useState<'days' | 'weeks'>('days');
	const [by, setBy] = useState(0);
	const [mi, setMi] = useState(1);
	const [scroll, setScroll] = useState(0);
	const scrollMax = useRef(0);
	// A read under way: the machine it runs on, and each source's progress once
	// that machine has listed them.
	const [busy, setBusy] = useState<{reader: string; progress: SourceProgress[] | null; partial?: UsageReport; since: number} | null>(null);
	// Why the last read failed, and on which machine; `reader` is null when no
	// machine was up to read on.
	const [error, setError] = useState<{reader: string | null; message: string} | null>(null);
	const now = Date.now();
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
	// A day in the report is a calendar day in its original time zone. Never
	// label the previous day's totals "today" while a new read is running.
	const today = U.dayIn(now, tz);
	const usable = (r: UsageReport) => r.tz === tz && r.days.at(-1) === today;
	const cached = kept && usable(kept.report) ? kept.report : null;
	const report = cached ?? (busy?.partial && usable(busy.partial) ? busy.partial : null);
	const live = U.limitsOf(usage).filter(l => current(l, now));
	const changed = report !== null && live.some(l => l.ref && !U.splitFor(report, l));
	const [request, setRequest] = useState<{fresh: boolean} | null>(null);
	const tick = useTick(busy ? (report ? 1000 : 160) : 15_000);

	// One timer, only while visible and idle. A changed window invalidates
	// its shares immediately. Reopening within a minute costs no SSH work.
	useEffect(() => {
		if (request) return;
		// If the view opened during startup, retry the local reader check
		// promptly. No source commands run until a machine is connected.
		const delay = error ? (error.reader === null ? 3000 : REFRESH_MS) : !report || changed ? 0 : report.readAt + REFRESH_MS - Date.now();
		const refresh = () => setRequest({fresh: false});
		if (delay <= 0) return refresh();
		const timer = setTimeout(refresh, delay);
		return () => clearTimeout(timer);
	}, [request, report, changed, error]);

	useEffect(() => {
		if (!request) return;
		let reader: Reader;
		try {
			reader = pickReader();
		} catch (e) {
			setError({reader: null, message: (e as Error).message});
			setRequest(null);
			return;
		}
		const abort = new AbortController();
		setBusy({reader: reader.label, progress: null, since: Date.now()});
		setError(null);
		read({
			reader,
			getWindows: async () => {
				const limits = U.limitsOf(await refreshUsage(request.fresh));
				return U.windowRefs(limits.filter(l => current(l, Date.now())));
			},
			tz,
			days: 365,
			onProgress: (p, partial) => !abort.signal.aborted && setBusy(b => (b ? {...b, progress: p, partial: partial ?? b.partial} : b)),
			signal: abort.signal,
		}).then(
			report => {
				if (abort.signal.aborted) return;
				onRead({report, reader: reader.label});
				setBusy(null);
				setRequest(null);
			},
			(e: Error) => {
				if (abort.signal.aborted) return;
				setBusy(null);
				setError({reader: reader.label, message: e.message});
				setRequest(null);
			},
		);
		return () => abort.abort();
	}, [request]);

	const projects = useMemo(() => report && tab === TAB.projects ? U.projectsOf(report, threads) : null, [report, threads, tab]);
	const x = report ? ctxOf(report, projects, live, now) : null;
	// New machines can arrive above the cursor and projects can change
	// rank. Follow the chosen row by key while it is still in the report.
	const rowOf = (id: string | null, list: Who[]) => Math.max(0, list.findIndex(r => r.key === id));
	const rows = x ? x.all.map(e => whoOf(x, e)).filter(who => active(x, who)) : [];
	const selected = rowOf(sel, rows);
	const shownEntity = x ? (x.all.find(e => e.id === mid) ?? x.all.find(e => e.id === rows[selected]?.key) ?? x.all[0] ?? null) : null;
	// The Projects tab's rows, and the project opened from them.
	const W = width - 2;
	const whos = (among: U.Project[]) => (x ? among.map(p => whoIs(x, among, p, projectW(W) - 3)).filter(who => active(x, who)) : []);
	const onProjects = projects !== null;
	const projectRows = projects ? whos(projects.list) : [];
	const project = projects?.list.find(p => p.key === open) ?? null;
	// Scratch threads open as a table, so the pages ↑ and ↓ step through leave it out.
	const pages = projects ? projects.list.filter(p => p.kind !== 'scratch') : [];
	const threadRows = project?.kind === 'scratch' ? whos(project.members) : [];

	const go = (t: number) => (setTab(t), setScroll(0), setOpen(null));
	useKeys((input: string, key: Key) => {
		const plain = !key.ctrl && !key.meta && !key.super;
		if (key.escape) {
			if (x && tab === TAB.machines) return go(TAB.summary);
			if (project) return setOpen(null);
			return onClose();
		}
		if (plain && input === 'r' && !request) return setRequest({fresh: true});
		if (!x) return;
		const n = Number(input);
		if (plain && Number.isInteger(n) && n >= 1 && n <= TABS.length) return go(n - 1);
		if (key.leftArrow) return go((tab + TABS.length - 1) % TABS.length);
		if (key.rightArrow) return go((tab + 1) % TABS.length);
		if (tab === TAB.summary && rows.length) {
			if (key.upArrow) return setSel(rows[(selected + rows.length - 1) % rows.length]!.key);
			if (key.downArrow) return setSel(rows[(selected + 1) % rows.length]!.key);
			if (key.return) return setMid(rows[selected]!.key), go(TAB.machines);
		}
		if (tab === TAB.machines && shownEntity && (key.upArrow || key.downArrow)) {
			const i = x.all.indexOf(shownEntity);
			const next = x.all[(i + (key.upArrow ? x.all.length - 1 : 1)) % x.all.length]!;
			setMid(next.id);
			const row = rows.findIndex(r => r.key === next.id);
			if (row >= 0) setSel(next.id);
			return;
		}
		if (onProjects && (key.upArrow || key.downArrow)) {
			const step = (at: number, n: number) => (at + (key.upArrow ? n - 1 : 1)) % n;
			if (!project) return projectRows.length ? setPsel(projectRows[step(rowOf(psel, projectRows), projectRows.length)]!.key) : undefined;
			if (project.kind === 'scratch') return threadRows.length ? setTsel(threadRows[step(rowOf(tsel, threadRows), threadRows.length)]!.key) : undefined;
			// On a page: the project before or after it, whether or not the table has a row for it.
			const next = pages[step(pages.indexOf(project), pages.length)]!;
			const row = projectRows.findIndex(r => r.key === next.key);
			if (row >= 0) setPsel(next.key);
			return setOpen(next.key);
		}
		if (onProjects && !project && key.return && projectRows.length) return setTsel(null), setOpen(projectRows[rowOf(psel, projectRows)]!.key);
		if ((tab === TAB.machines || (project && project.kind !== 'scratch')) && key.tab) return setChartBy(b => (b === 'days' ? 'weeks' : 'days'));
		if (tab === TAB.spend && key.tab) return setBy(b => (b + 1) % PERIODS.length);
		if (tab === TAB.models && key.tab) return setMi(r => (r + 1) % MRANGES.length);
		if (tab === TAB.sources && key.upArrow) return setScroll(s => Math.max(0, Math.min(s, scrollMax.current) - 1));
		if (tab === TAB.sources && key.downArrow) return setScroll(s => Math.min(scrollMax.current, s + 1));
	}, POPUP);

	const H = height - CHROME;
	const failedCount = report ? U.failedSources(report).length : 0;
	const wide = width >= 120;
	const busyText = (b: NonNullable<typeof busy>) => {
		const done = b.progress ? b.progress.filter(p => p.state === 'done' || p.state === 'failed').length : null;
		const elapsed = Math.floor((now - b.since) / 1000);
		if (cached && b.reader === kept?.reader) return copy.usage.reading.refresh(elapsed);
		return copy.usage.reading.progress(b.reader, done, b.progress?.length ?? null, elapsed);
	};
	const subtitle: Seg[] = [];
	if (cached && kept) {
		subtitle.push([copy.usage.readOn(kept.reader, clock(cached.readAt, now, true)), c.muted]);
		if (failedCount) subtitle.push([` ${gl.dot} ${copy.usage.failedCount(failedCount)}`, c.warn]);
	}
	if (report?.pending.length) subtitle.push([copy.usage.reading.partial, c.warn]);
	if (busy) subtitle.push([(report ? ` ${gl.dot} ` : '') + busyText(busy), c.accent]);
	else if (error && report) subtitle.push([` ${gl.dot} ${copy.usage.readFailed(error.message)}`, c.err]);
	else if (report) subtitle.push([` ${gl.dot} ${wide ? copy.usage.dollarsLong : copy.usage.dollarsShort}`, c.muted]);

	let body: ReactNode;
	let keys: [string, string][];
	if (!report && error) {
		body = paint(W, H, g => {
			g.put(0, 0, [[error.reader === null ? copy.usage.noReaderTitle : copy.usage.failedTitle(error.reader), c.err, true]], W);
			wrapText(error.message, W).forEach((l, i) => g.put(0, 2 + i, [[l, c.err]], W));
		});
		keys = [['r', copy.usage.keys.tryAgain], ['esc', copy.usage.keys.close]];
	} else if (!report || !x) {
		body = paint(W, H, g => reading(g, W, H, live, busy, tick, now));
		keys = [['esc', copy.usage.keys.stop]];
	} else {
		let max = 0;
		body = paint(W, H, g => {
			if (tab === TAB.summary) summary(g, W, H, x, rows, selected);
			else if (tab === TAB.machines) {
				if (!shownEntity) return void g.put(0, 0, [[copy.usage.machine.none, c.muted]], W);
				const about = `${shownEntity.group} ${gl.dot} ${shownEntity.historyFrom ? copy.usage.machine.recordsFrom(longDay(shownEntity.historyFrom)) : copy.usage.machine.noRecords}`;
				detail(g, W, H, x, {who: whoOf(x, shownEntity), about, at: x.all.indexOf(shownEntity), of: x.all.length, machines: false}, chartBy);
			} else if (project?.kind === 'scratch') threadsTab(g, W, H, x, project, threadRows, rowOf(tsel, threadRows));
			else if (project) detail(g, W, H, x, {who: whoIs(x, x.projects!.list, project, W), about: projectAbout(project), at: pages.indexOf(project), of: pages.length, machines: true}, chartBy);
			else if (tab === TAB.projects) projectsTab(g, W, H, x, projectRows, rowOf(psel, projectRows));
			else if (tab === TAB.spend) overTime(g, W, H, x, PERIODS[by]!);
			else if (tab === TAB.models) modelsTab(g, W, H, x, mi);
			else max = sourcesTab(g, W, H, x, live, scroll);
		});
		scrollMax.current = max;
		const k = copy.usage.keys;
		keys = [
			...(
				[
					[['↑/↓', k.choose], ['enter', k.open]],
					[['↑/↓', k.another], ['tab', k.daysOrWeeks], ['esc', k.back]],
					project?.kind === 'scratch' ? [['↑/↓', k.scroll], ['esc', k.backToProjects]] : project ? [['↑/↓', k.anotherProject], ['tab', k.daysOrWeeks], ['esc', k.backToProjects]] : [['↑/↓', k.chooseProject], ['enter', k.openProject]],
					[['tab', k.periods]],
					[['tab', k.ranges]],
					max ? [['↑/↓', k.scroll]] : [],
				] as [string, string][][]
			)[tab]!,
			[`1-${TABS.length} or ←/→`, k.tabs],
			...(busy ? [] : ([['r', k.readAgain]] as [string, string][])),
			...(tab === TAB.machines || project ? [] : ([['esc', k.close]] as [string, string][])),
		];
	}
	return (
		<Chrome tabs={!!x} tab={tab} width={width} height={height} subtitle={subtitle} footer={keySegs(keys)}>
			{body}
		</Chrome>
	);
};
