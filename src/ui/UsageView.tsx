import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g as gl} from './theme.ts';
import {copy} from './copy.ts';
import type {Usage} from './model.ts';
import {POPUP, useKeys, useTick} from './keys.tsx';
import {wrapText} from './ui.tsx';
import {SETTINGS_FILE, SettingsError, readSettings} from '../app/settings.ts';
import type {CollectOptions} from '../usage/collect.ts';
import {agentInfo, type Entity, type SourceProgress, type UsageReport} from '../usage/types.ts';
import * as U from '../usage/model.ts';

// The Usage view (⌘U, /usage): what every machine's coding agents used,
// against the accounts' limits, over the whole window. Five tabs:
//   Summary  a row per machine or app (grouped), a column per limit, each
//            cell a bar of that machine's points of the whole limit; ↑/↓
//            and enter open a machine on Machines
//   Machines one machine: its share of each limit, its models, its spend by
//            day or week
//   Spend    spend by day, week or month, split by group
//   Models   models by API-equivalent $ over 7, 30, 90 or 365 days
//   Sources  what was read from where, and what couldn't be
// The limits are T3's, live; the rest is a UsageReport read through the
// relay named in settings.json (src/usage/types.ts), which takes several
// seconds over ssh, so the limits and each source's progress show while it
// is read. The last report is kept while t3tui runs (`kept`), so opening the
// view again shows it at once; r reads it again.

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
const SEL_BG = '#303030';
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
const clock = (ms: number, near: number) => {
	const d = new Date(ms);
	const time = d.toLocaleTimeString('en-AU', {hour: '2-digit', minute: '2-digit', hour12: false});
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
// Points with how far they can be trusted: ≥ a lower bound, ≤ an upper bound.
const ptsText = (k: Extract<U.Cell, {kind: 'pts'}>) =>
	k.points < 0.05 ? (k.bound === 'lower' ? '≥0.0' : '<0.1') : (k.bound === 'lower' ? '≥' : k.bound === 'upper' ? '≤' : '') + pts(k.points);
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
};
const ctxOf = (report: UsageReport, usage: Usage, now: number): Ctx => {
	// T3's limits on the three accounts, then Antigravity's from the report.
	const limits = [...U.limitsOf(usage).filter(l => l.account !== null), ...U.relayLimitsOf(report.relayLimits, report.readAt)];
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

// ---------------------------------------------------------------- notes several tabs carry
const billedSegs = (x: Ctx, W: number): Seg[] => {
	const all = x.report.entities;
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
const failedLines = (x: Ctx): Seg[][] => {
	const failed = U.failedSources(x.report);
	const spend = failed.filter(s => U.SPEND_KINDS.includes(s.kind));
	const agy = failed.filter(s => s.kind === 'agy-limits');
	return [
		spend.length ? [[copy.usage.failedLine(spend.map(s => ({name: s.name, error: s.error}))), c.err]] : [],
		...agy.map((s): Seg[] => [[copy.usage.agyFailed(s.name, s.error), c.err]]),
		x.report.agyLimits === 'not set up' ? [[copy.usage.agyNotSetUp, c.warn]] : [],
	];
};
// Models with tokens and no list price, and where: in no $ and no split.
const unpricedSegs = (x: Ctx, days: string[], extra: {entity: Entity; model: string}[] = []): Seg[] => {
	const where = new Map<string, Set<string>>();
	for (const r of U.unpricedIn(x.report.entities, days)) for (const id of r.where.keys()) where.set(r.model, (where.get(r.model) ?? new Set()).add(U.entityOf(x.report, id).label));
	for (const u of extra) where.set(u.model, (where.get(u.model) ?? new Set()).add(u.entity.label));
	return where.size ? [[copy.usage.unpriced([...where].map(([model, on]) => ({model, on: [...on]}))), c.muted]] : [];
};

// ================================================================== tab 1: Summary, the machine table
const summary = (g: Grid, W: number, H: number, x: Ctx, sel: Entity[], selected: number) => {
	const wide = W >= 120;
	const lw = wide ? 22 : 20;
	const dw = 9;
	const avail = W - lw - dw - 1;
	// Column widths for a set of columns: the 5-hour ones narrow first when the
	// 7-day ones would be too narrow for a bar.
	const widths = (ls: U.Limit[]) => {
		const n5 = ls.filter(l => l.span === '5h').length;
		const n7 = ls.length - n5;
		const cw5 = n7 ? (wide && (avail - n5 * 13) / n7 >= 16 ? 13 : 9) : Math.floor(avail / Math.max(1, n5));
		return {cw5, cw7: n7 ? Math.floor((avail - n5 * cw5) / n7) : cw5};
	};
	// A column too narrow for its figures leaves the unused ones out (5-hour
	// ones first, last first): they have nothing to split, and a note names them.
	const MIN_COL = 8;
	let cols = x.limits;
	while (widths(cols).cw7 < MIN_COL) {
		const drop = [...cols].reverse().sort((a, b) => (a.span === '5h' ? 0 : 1) - (b.span === '5h' ? 0 : 1)).find(l => split(x, l).state === 'unused');
		if (!drop) break;
		cols = cols.filter(l => l !== drop);
	}
	const hidden = x.limits.filter(l => !cols.includes(l));
	const {cw5, cw7} = widths(cols);
	const cwOf = (l: U.Limit) => (l.span === '5h' ? cw5 : cw7);
	const xs: number[] = [];
	let at = lw;
	for (const l of cols) xs.push(at), (at += cwOf(l));
	const week = U.lastDays(x.report, 7);
	const models = cols.some(l => l.window.model !== null);
	const head = models ? 4 : 3; // the rows above the table's first

	g.put(0, 0, [
		[copy.usage.summary.title, undefined, true],
		[wide ? copy.usage.summary.subtitle : copy.usage.summary.subtitleShort, c.muted],
	]);
	cols.forEach((l, i) => {
		const cw = cwOf(l);
		const first = cols.findIndex(m => m.provider === l.provider && m.accountLabel === l.accountLabel) === i;
		// The model a window is for goes on a row of its own when any has one.
		const long = limitName(l, wide, first, !models);
		g.put(xs[i]! + 1, 1, [[long.length < cw - 1 ? long : limitName(l, false, first, !models), accountColor(l), true]], xs[i]! + cw);
		if (models && l.window.model) g.put(xs[i]! + 1, 2, [[l.window.model, accountColor(l)]], xs[i]! + cw);
		const s = split(x, l);
		const sub =
			s.state === 'unused'
				? unusedText(l).length < cw
					? unusedText(l)
					: copy.usage.unused
				: s.state === 'unsplit'
					? copy.usage.cantSplit.length < cw
						? copy.usage.cantSplit
						: copy.usage.notSplit
					: l.ref
						? (cw >= 18 ? copy.usage.resetsIn : '') + duration(l.ref.resetsAt - x.now)
						: '';
		g.put(xs[i]! + 1, head - 1, [[sub, c.muted]], xs[i]! + cw);
	});
	g.right(W, 1, [['$', c.muted, true]]);
	g.right(W, head - 1, [[copy.usage.summary.dollarColumn, c.muted]]);

	// A cell: a framed bar over the whole limit when there's room, then the points.
	const cellSegs = (cw: number, k: U.Cell, color: string): Seg[] => {
		const bw = cw - 9;
		if (k.kind !== 'pts') return k.kind === 'unsplit' ? [] : [[' '.repeat(Math.max(0, cw - 2)) + (k.kind === 'nologs' ? '—' : k.kind === 'unknown' ? '?' : gl.dot), c.muted]];
		const num = ptsText(k);
		return [...(bw >= 3 ? framed([[bar(k.points, 100, bw), color]], bw) : [[' '.repeat(Math.max(0, cw - 7))] as Seg]), [num.padStart(6), undefined, true], [' ']];
	};
	type Line = {e?: Entity; paint: (y: number) => void};
	const lines: Line[] = [];
	for (const gr of x.groups) {
		const es = gr.entities.filter(e => sel.includes(e));
		if (!es.length) continue;
		lines.push({
			paint: y => {
				g.put(0, y, [[gr.group, gr.color, true]], lw);
				cols.forEach((l, i) => {
					const ks = es.map(e => cellOf(x, l, e));
					const p = ks.reduce((s, k) => s + (k.kind === 'pts' ? k.points : 0), 0);
					// A bound when any of its machines' is; nothing when one of them isn't known.
					const mark = ks.some(k => k.kind === 'pts' && k.bound === 'upper') ? '≤' : ks.some(k => k.kind === 'pts' && k.bound === 'lower') ? '≥' : '';
					if (p > 0 && !ks.some(k => k.kind === 'unknown')) g.right(xs[i]! + cwOf(l) - 1, y, [[p < 0.05 ? (mark === '≥' ? '≥0.0' : '<0.1') : mark + pts(p), c.muted]]);
				});
				g.right(W, y, [[amt(U.sumOf(es, week)), c.muted]]);
			},
		});
		for (const e of es)
			lines.push({
				e,
				paint: y => {
					const on = sel[selected] === e;
					if (on) g.shade(0, y, W, SEL_BG), g.put(0, y, [['▌', c.accent, true, SEL_BG]]);
					g.put(2, y, [[fit(e.label, lw - 3).trimEnd()]], lw);
					cols.forEach((l, i) => g.put(xs[i]!, y, cellSegs(cwOf(l), cellOf(x, l, e), x.color(e)), xs[i]! + cwOf(l)));
					g.right(W, y, [[amt(U.sumOf([e], week))]]);
					if (on) g.shade(0, y, W, SEL_BG);
				},
			});
	}

	const quiet = x.all.filter(e => !sel.includes(e));
	const none = quiet.filter(e => {
		const a = U.sumOf([e], week);
		return a !== null && !a.partial;
	});
	const unknown = quiet.filter(e => !none.includes(e));
	const stale = x.limits.flatMap(l => {
		const s = split(x, l);
		return s.state === 'split' && s.usedPct !== l.window.usedPct ? [{name: fullName(l), then: pctText(s.usedPct), now: pctText(l.window.usedPct)}] : [];
	});
	// Limits that start alike share one note.
	const counted: {names: string[]; from: string[]; start: string}[] = [];
	for (const l of x.limits) {
		const s = split(x, l);
		const k = s.state === 'split' ? countedFrom(s, x.now) : null;
		if (!k) continue;
		const same = counted.find(c0 => c0.start === k.start && c0.from.join() === k.from.join());
		if (same) same.names.push(fullName(l));
		else counted.push({names: [fullName(l)], ...k});
	}
	const unsplit = x.limits.filter(l => split(x, l).state === 'unsplit').map(fullName);
	const split0 = x.limits.map(l => split(x, l)).find(s => s.state === 'split');
	const missing = split0?.state === 'split' ? split0.missing : [];
	const unknownCells = x.limits.some(l => x.all.some(e => cellOf(x, l, e).kind === 'unknown'));
	const relayAt = x.limits.find(l => l.readAt !== null)?.readAt ?? null;
	// Used, but no machine read logged any of it: the use came from somewhere unread.
	const unlogged = x.limits.filter(l => {
		const s = split(x, l);
		return s.state === 'split' && s.total < 0.005;
	}).map(fullName);
	const splitUnpriced = x.limits.flatMap(l => {
		const s = split(x, l);
		return s.state === 'split' ? s.unpriced : [];
	});
	const notes = present(
		[[copy.usage.summary.total, c.muted], [amt(U.sumOf(x.report.entities, week)), undefined, true]],
		billedSegs(x, W),
		...failedLines(x),
		missing.length ? [[copy.usage.summary.upper(missing), c.warn]] : [],
		unknownCells ? [[copy.usage.summary.unknownShare, c.muted]] : [],
		relayAt !== null ? [[copy.usage.summary.relayLimits(clock(relayAt, x.now)), c.muted]] : [],
		unlogged.length ? [[copy.usage.summary.unlogged(unlogged), c.warn]] : [],
		hidden.length ? [[copy.usage.summary.hidden(hidden.map(l => `${fullName(l)} ${unusedText(l)}`)), c.muted]] : [],
		none.length || unknown.length ? [[copy.usage.summary.quiet(none.map(e => e.label), unknown.map(e => e.label)), c.muted]] : [],
		counted.length ? [[copy.usage.summary.counted(counted), c.muted]] : [],
		unsplit.length ? [[copy.usage.summary.unsplit(unsplit), c.muted]] : [],
		stale.length ? [[copy.usage.summary.stale(clock(x.report.readAt, x.now), stale), c.warn]] : [],
		unpricedSegs(x, week, splitUnpriced),
	);

	const top = head;
	const room = Math.max(1, H - notes.length - 2 - top);
	const totalY = top + Math.min(room, lines.length);
	const selLine = lines.findIndex(l => l.e === sel[selected]);
	const first = lines.length <= room ? 0 : Math.max(0, Math.min(selLine - Math.floor(room / 2), lines.length - room));
	lines.slice(first, first + room).forEach((l, i) => l.paint(top + i));
	if (!lines.length) g.put(2, top, [[copy.usage.summary.noRows, c.muted]], W);
	g.put(0, totalY + (lines.length ? 0 : 1), [[copy.usage.summary.used, undefined, true], [lines.length > room ? copy.usage.summary.rows(first + 1, first + room, lines.length) : '', c.muted]], lw);
	cols.forEach((l, i) => {
		const cw = cwOf(l);
		const bw = cw - 9;
		const pct: Seg = [pctText(l.window.usedPct).padStart(6), pctCol(l.window.usedPct), true];
		g.put(xs[i]!, totalY + (lines.length ? 0 : 1), bw >= 3 ? [['▕', FRAME], ...gauge(l.window.usedPct, U.elapsedPct(l, x.now), bw, accountColor(l)), ['▏', FRAME], pct] : [[' '.repeat(Math.max(0, cw - 7))], pct], xs[i]! + cw);
	});
	notes.forEach((n, i) => g.put(0, H - notes.length + i, n, W));
};

// ================================================================== tab 2: Machines, one in detail
type ColState = 'none' | 'partial' | 'full';
type Col = {state: ColState; segs: {v: number; color: string}[]};
const colState = (es: Entity[], ds: string[]): ColState =>
	!es.some(e => ds.some(d => U.known(e, d))) ? 'none' : es.some(e => ds.some(d => !U.known(e, d))) ? 'partial' : 'full';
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

const machine = (g: Grid, W: number, H: number, x: Ctx, e: Entity, by: 'days' | 'weeks') => {
	const wide = W >= 118;
	const at = x.all.indexOf(e);
	g.put(0, 0, [
		[e.label, x.color(e), true],
		[` ${gl.dot} ${e.group} ${gl.dot} `, c.muted],
		[e.historyFrom ? copy.usage.machine.recordsFrom(longDay(e.historyFrom)) : copy.usage.machine.noRecords, c.muted],
	], W - 12);
	g.right(W, 0, [[copy.usage.machine.position(at + 1, x.all.length), c.muted]]);

	// Its share of each limit: its part in its own colour, the rest in grey.
	const leftW = wide ? Math.floor(W * 0.6) - 2 : W;
	// As wide as the longest limit's name, within reason.
	const lab = Math.min(36, Math.max(20, ...x.limits.map(l => fullName(l).length + 1)));
	const rw = 22;
	const bw = Math.max(8, leftW - lab - 2 - rw - 1);
	let y = 2;
	g.put(0, y++, [[copy.usage.machine.shareTitle, undefined, true], [wide ? copy.usage.machine.shareSubtitle : copy.usage.machine.shareSubtitleShort, c.muted]], leftW);
	const shown = x.limits.filter(l => wide || l.span !== '5h' || l.window.usedPct > 0);
	for (const l of shown) {
		const k = cellOf(x, l, e);
		const s = split(x, l);
		const usedThen = s.state === 'split' ? s.usedPct : l.window.usedPct;
		g.put(0, y, [[fullName(l), accountColor(l), l.span !== '5h']], lab);
		const mine = k.kind === 'pts' ? k.points : 0;
		g.put(lab + 1, y, framed(stackBar([{v: mine, color: x.color(e)}, {v: usedThen - mine, color: DIM}], 100, bw), bw));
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
							? [[copy.usage.machine.noneOf(pctText(usedThen)), c.muted]]
							: [[s.state === 'unsplit' && s.why === 'notRead' ? copy.usage.machine.notRead : copy.usage.cantSplit, c.muted]];
		g.put(lab + bw + 4, y++, right, leftW);
	}
	const unshown = x.limits.filter(l => !shown.includes(l));
	if (unshown.length) g.put(0, y++, [[copy.usage.machine.unusedFive(unshown.map(fullName)), c.muted]], leftW);
	y++;
	g.put(0, y++, [
		[copy.usage.machine.spend, undefined, true],
		...SPEND_COLS.flatMap(([label, n]): Seg[] => [[`  ${label} `, c.muted], [amt(U.sumOf([e], U.lastDays(x.report, n))), undefined, true]]),
	], leftW);

	// Its models over the last 30 days.
	const d30 = U.lastDays(x.report, 30);
	const ms = U.modelRows([e], d30).filter(m => m.usd === null || m.usd >= 0.005);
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
		chartTop = y + 1;
	}

	// Spend as columns, stacked by agent; blank before its records start.
	const n = Math.min(by === 'days' ? 30 : 26, Math.max(1, Math.floor((W - 8) / 2)));
	const bks = by === 'days' ? U.lastDays(x.report, n).map(d => [d]) : U.blocks(U.lastDays(x.report, n * 7), 7);
	const flat = bks.flat();
	const agentUsd = (ds: string[], agent: string) => U.sumOf([e], ds, s => U.isEquivalent(s) && s.agent === agent)?.usd ?? 0;
	const agents = [...new Set(flat.flatMap(d => (e.daily[d] ?? []).filter(U.isEquivalent).map(s => s.agent)))].sort((p, q) => agentUsd(flat, q) - agentUsd(flat, p));
	const cols = bks.map((ds): Col => ({state: colState([e], ds), segs: agents.map(a => ({v: agentUsd(ds, a), color: agentColor(a)}))}));
	const ch = H - chartTop - 3;
	g.put(0, chartTop, [
		[by === 'days' ? copy.usage.machine.byDay(bks.length) : copy.usage.machine.byWeek(bks.length), undefined, true],
		[wide ? (by === 'days' ? copy.usage.machine.chartSubtitle : copy.usage.machine.chartSubtitleWeeks) : copy.usage.machine.chartSubtitleShort, c.muted],
	], W);
	if (ch >= 4) {
		vChart(g, 0, chartTop + 1, W, ch, cols, bks.map((ds, i) => (i === bks.length - 1 ? copy.usage.today : dayLabel(ds[0]!))));
		const billed = U.sumOf([e], flat, U.isBilled);
		g.put(0, chartTop + 1 + ch, agents.length
			? agents.flatMap((a, i): Seg[] => [[(i ? '   ' : '') + '■ ', agentColor(a)], [agentInfo(a).label, c.muted]])
			: [[billed && billed.usd >= 0.005 ? copy.usage.machine.onlyBilled(money(billed.usd)) : copy.usage.machine.nothing, c.muted]], W);
	}
	g.put(0, H - 1, [[copy.usage.unknownDays, c.muted]], W);
};

// ================================================================== tab 3: Spend over time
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

// ================================================================== tab 4: Models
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
		unpricedSegs(x, days),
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

// ================================================================== tab 5: Sources
// Returns how far it can scroll.
const sourcesTab = (g: Grid, W: number, H: number, x: Ctx, live: U.Limit[], scroll: number): number => {
	// T3's, then the relay's (Antigravity's), as the summary has them.
	const all = [...live, ...x.limits.filter(l => l.readAt !== null)];
	const r = x.report;
	type Row = Seg[];
	const nw = 20;
	const gw = 14;
	const kw = 20;
	const sw = 20;
	const fw = 14;
	const lines: Row[] = [];
	lines.push([[fit(copy.usage.sources.source, nw) + fit(copy.usage.sources.group, gw) + fit(copy.usage.sources.readWith, kw) + fit(copy.usage.sources.status, sw) + fit(copy.usage.sources.from, fw) + copy.usage.sources.note, c.muted]]);
	for (const s of r.sources) {
		const from = s.ok ? U.historyOfSource(r, s.name) : null;
		lines.push([
			[fit(s.name, nw)],
			[fit(s.group, gw), c.muted],
			[fit(copy.usage.sources.kind[s.kind], kw), c.muted],
			s.ok ? [fit(`${gl.tick} ${copy.usage.sources.read(s.seconds)}`, sw), c.ok] : [fit(`${gl.cross} ${copy.usage.sources.failed}`, sw), c.err],
			// A source of Antigravity's limits keeps no records of spend.
			[fit(s.kind === 'agy-limits' ? '' : s.ok ? (from ? longDay(from) : copy.usage.sources.noRecords) : '—', fw), s.ok && from ? undefined : c.muted],
			s.ok ? [s.note ?? (s.kind === 'chad_llm' ? copy.usage.sources.apps(s.entities.length) : s.kind === 'agy-limits' ? copy.usage.sources.agyNote : ''), c.muted] : [s.error, c.err],
		]);
	}
	// What went wrong with each source that couldn't be read, in full.
	for (const f of U.failedSources(r)) {
		lines.push([]);
		wrapText(`${f.name}: ${f.error}`, W).forEach(l => lines.push([[l, c.err]]));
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
	const max = Math.max(0, lines.length - room);
	const s = Math.min(scroll, max);
	const shown = max ? lines.slice(s, s + room - 1) : lines;
	shown.forEach((l, i) => g.put(0, i, l, W));
	if (max) g.put(0, room - 1, [[s < max ? copy.usage.moreBelow(lines.length - s - shown.length) : copy.usage.moreAbove, c.muted]], W);
	notes.forEach((n, i) => g.put(0, H - notes.length + i, n, W));
	return max;
};

// ================================================================== while it is read
const STATE_GLYPH: Record<SourceProgress['state'], [string, string]> = {waiting: [gl.pending, c.muted], reading: ['', c.accent], done: [gl.tick, c.ok], failed: [gl.cross, c.err]};
const reading = (g: Grid, W: number, H: number, live: U.Limit[], progress: SourceProgress[] | null, relay: string, tick: number, now: number) => {
	let y = 0;
	g.put(0, y++, [[copy.usage.reading.limits, undefined, true], [copy.usage.reading.limitsSubtitle, c.muted]], W);
	const lab = 24;
	const bw = Math.max(10, Math.min(40, W - lab - 30));
	for (const l of live) {
		g.put(0, y, [[fit(fullName(l), lab), accountColor(l)]]);
		g.put(lab, y, [['▕', FRAME], ...gauge(l.window.usedPct, U.elapsedPct(l, now), bw, accountColor(l)), ['▏', FRAME]]);
		g.put(lab + bw + 3, y++, [[pctText(l.window.usedPct).padStart(4), pctCol(l.window.usedPct), true], [l.ref ? `  ${copy.usage.resetsIn}${duration(l.ref.resetsAt - now)}` : '', c.muted]], W);
	}
	if (!live.length) g.put(0, y++, [[copy.usage.noLimits, c.muted]], W);
	// T3 doesn't report Antigravity's limits: the relay reads them with the report.
	g.put(0, y++, [[copy.usage.reading.relayLater, c.muted]], W);
	y++;
	if (!progress) {
		g.put(0, y++, [[`${gl.spinner[tick % gl.spinner.length]} `, c.accent], [copy.usage.reading.asking(relay), c.muted]], W);
		return;
	}
	const done = progress.filter(p => p.state === 'done' || p.state === 'failed').length;
	g.put(0, y++, [[copy.usage.reading.sources, undefined, true], [copy.usage.reading.count(done, progress.length), c.muted]], W);
	const rows = Math.max(1, H - y);
	const cols = Math.max(1, Math.ceil(progress.length / rows));
	const colW = Math.floor(W / cols);
	progress.forEach((p, i) => {
		const cx = Math.floor(i / rows) * colW;
		const cy = y + (i % rows);
		const [glyph, color] = STATE_GLYPH[p.state];
		g.put(cx, cy, [[`${p.state === 'reading' ? gl.spinner[tick % gl.spinner.length] : glyph} `, color], [fit(p.name, 20)], [` ${copy.usage.reading.state[p.state]}`, p.state === 'failed' ? c.err : c.muted], [p.detail ? ` ${p.detail}` : '', p.state === 'failed' ? c.err : c.muted]], cx + colW - 1);
	});
};

// ================================================================== the view
const TABS = copy.usage.tabs;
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

// The relay from settings.json, or why there is none to use.
type Relay = {kind: 'relay'; host: string} | {kind: 'unset'} | {kind: 'bad'; error: string};
const relayOf = (): Relay => {
	try {
		const host = readSettings().usageRelay;
		return host === null ? {kind: 'unset'} : {kind: 'relay', host};
	} catch (e) {
		// A settings file t3tui can't use is said on screen, in its own words.
		if (e instanceof SettingsError) return {kind: 'bad', error: e.message};
		throw e;
	}
};

export type ReadUsage = (opts: CollectOptions) => Promise<UsageReport>;

export const UsageView = ({
	width,
	height,
	usage,
	kept,
	onRead,
	read,
	onClose,
}: {
	width: number;
	height: number;
	usage: Usage; // T3's live limits
	kept: UsageReport | null; // the last report read while t3tui runs
	onRead: (report: UsageReport) => void;
	read: ReadUsage; // collectUsage, or a stand-in in the tests
	onClose: () => void;
}) => {
	const [relay] = useState(relayOf);
	const [tab, setTab] = useState(0);
	const [sel, setSel] = useState(0); // a row of the summary table
	const [mid, setMid] = useState<string | null>(null); // the entity on the Machines tab
	const [chartBy, setChartBy] = useState<'days' | 'weeks'>('days');
	const [by, setBy] = useState(0);
	const [mi, setMi] = useState(1);
	const [scroll, setScroll] = useState(0);
	const scrollMax = useRef(0);
	// A read under way: each source's progress once the relay has listed them.
	const [busy, setBusy] = useState<{progress: SourceProgress[] | null; since: number} | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [reads, setReads] = useState(kept ? 0 : 1); // bumped by r; opening with no report reads at once
	const usageNow = useRef(usage);
	usageNow.current = usage;
	const tick = useTick(busy ? 120 : 30_000);

	useEffect(() => {
		if (relay.kind !== 'relay' || reads === 0) return;
		const abort = new AbortController();
		setBusy({progress: null, since: Date.now()});
		setError(null);
		read({
			relay: relay.host,
			windows: U.windowRefs(U.limitsOf(usageNow.current)),
			tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
			days: 365,
			onProgress: p => !abort.signal.aborted && setBusy(b => (b ? {...b, progress: p} : b)),
			signal: abort.signal,
		}).then(
			report => {
				if (abort.signal.aborted) return;
				setBusy(null);
				onRead(report);
			},
			(e: Error) => {
				// Closing the view stops the read: that is no error to show.
				if (abort.signal.aborted) return;
				setBusy(null);
				setError(e.message);
			},
		);
		return () => abort.abort();
	}, [reads]);

	const now = Date.now();
	const report = kept;
	const x = report ? ctxOf(report, usage, now) : null;
	const live = U.limitsOf(usage);
	const week = report ? U.lastDays(report, 7) : [];
	// The summary's rows: those that used a limit or spent anything in 7 days.
	const rows = x ? x.all.filter(e => x.limits.some(l => cellOf(x, l, e).kind === 'pts') || (U.sumOf([e], week)?.usd ?? 0) >= 0.005) : [];
	const selected = Math.min(sel, Math.max(0, rows.length - 1));
	const shownEntity = x ? (x.all.find(e => e.id === mid) ?? rows[selected] ?? x.all[0] ?? null) : null;

	const go = (t: number) => (setTab(t), setScroll(0));
	useKeys((input: string, key: Key) => {
		const plain = !key.ctrl && !key.meta && !key.super;
		if (key.escape) {
			if (x && tab === 1) return go(0);
			return onClose();
		}
		if (plain && input === 'r' && relay.kind === 'relay' && !busy) return setReads(n => n + 1);
		if (!x) return;
		const n = Number(input);
		if (plain && Number.isInteger(n) && n >= 1 && n <= TABS.length) return go(n - 1);
		if (key.leftArrow) return go((tab + TABS.length - 1) % TABS.length);
		if (key.rightArrow) return go((tab + 1) % TABS.length);
		if (tab === 0 && rows.length) {
			if (key.upArrow) return setSel((selected + rows.length - 1) % rows.length);
			if (key.downArrow) return setSel((selected + 1) % rows.length);
			if (key.return) return setMid(rows[selected]!.id), go(1);
		}
		if (tab === 1 && shownEntity && (key.upArrow || key.downArrow)) {
			const i = x.all.indexOf(shownEntity);
			const next = x.all[(i + (key.upArrow ? x.all.length - 1 : 1)) % x.all.length]!;
			setMid(next.id);
			if (rows.includes(next)) setSel(rows.indexOf(next));
			return;
		}
		if (tab === 1 && key.tab) return setChartBy(b => (b === 'days' ? 'weeks' : 'days'));
		if (tab === 2 && key.tab) return setBy(b => (b + 1) % PERIODS.length);
		if (tab === 3 && key.tab) return setMi(r => (r + 1) % MRANGES.length);
		if (tab === 4 && key.upArrow) return setScroll(s => Math.max(0, Math.min(s, scrollMax.current) - 1));
		if (tab === 4 && key.downArrow) return setScroll(s => Math.min(scrollMax.current, s + 1));
	}, POPUP);

	const W = width - 2;
	const H = height - CHROME;
	const host = relay.kind === 'relay' ? relay.host : '';
	const failedCount = report ? U.failedSources(report).length : 0;
	const wide = width >= 120;
	const busyText = (b: NonNullable<typeof busy>) => {
		const done = b.progress ? b.progress.filter(p => p.state === 'done' || p.state === 'failed').length : null;
		return copy.usage.readingAgain(host, done, b.progress?.length ?? null, Math.floor((now - b.since) / 1000));
	};
	const subtitle: Seg[] =
		relay.kind !== 'relay'
			? []
			: report
				? [
						[wide ? copy.usage.dollarsLong : copy.usage.dollarsShort, c.muted],
						...(busy
							? ([[` ${gl.dot} ${busyText(busy)}`, c.accent]] as Seg[])
							: error
								? ([[` ${gl.dot} ${copy.usage.readFailed(error)}`, c.err]] as Seg[])
								: ([[` ${gl.dot} ${copy.usage.readAt(host, clock(report.readAt, now))}`, c.muted]] as Seg[])),
						...(failedCount ? ([[` ${gl.dot} ${copy.usage.failedCount(failedCount)}`, c.err]] as Seg[]) : []),
					]
				: busy
					? [[busyText(busy), c.muted]]
					: [];

	let body: ReactNode;
	let keys: [string, string][];
	if (relay.kind === 'unset' || relay.kind === 'bad') {
		// A heading, then each paragraph wrapped, a blank line between them.
		const [head, ...paras] = relay.kind === 'unset' ? copy.usage.noRelay(SETTINGS_FILE) : [copy.usage.badSettings, relay.error];
		body = paint(W, H, g => {
			let y = 0;
			g.put(0, y++, [[head!, undefined, true]], W);
			for (const p of paras) {
				y++;
				for (const l of wrapText(p, W)) g.put(0, y++, [[l, relay.kind === 'bad' ? c.err : c.muted]], W);
			}
		});
		keys = [['esc', copy.usage.keys.close]];
	} else if (!report && error) {
		body = paint(W, H, g => {
			g.put(0, 0, [[copy.usage.failedTitle(host), c.err, true]], W);
			wrapText(error, W).forEach((l, i) => g.put(0, 2 + i, [[l, c.err]], W));
		});
		keys = [['r', copy.usage.keys.tryAgain], ['esc', copy.usage.keys.close]];
	} else if (!report || !x) {
		body = paint(W, H, g => reading(g, W, H, live, busy?.progress ?? null, host, tick, now));
		keys = [['esc', copy.usage.keys.stop]];
	} else {
		let max = 0;
		body = paint(W, H, g => {
			if (tab === 0) summary(g, W, H, x, rows, selected);
			else if (tab === 1) shownEntity ? machine(g, W, H, x, shownEntity, chartBy) : g.put(0, 0, [[copy.usage.machine.none, c.muted]], W);
			else if (tab === 2) overTime(g, W, H, x, PERIODS[by]!);
			else if (tab === 3) modelsTab(g, W, H, x, mi);
			else max = sourcesTab(g, W, H, x, live, scroll);
		});
		scrollMax.current = max;
		const k = copy.usage.keys;
		keys = [
			...(
				[
					[['↑/↓', k.choose], ['enter', k.open]],
					[['↑/↓', k.another], ['tab', k.daysOrWeeks], ['esc', k.back]],
					[['tab', k.periods]],
					[['tab', k.ranges]],
					max ? [['↑/↓', k.scroll]] : [],
				] as [string, string][][]
			)[tab]!,
			['1-5 or ←/→', k.tabs],
			...(busy ? [] : ([['r', k.readAgain]] as [string, string][])),
			...(tab === 1 ? [] : ([['esc', k.close]] as [string, string][])),
		];
	}
	return (
		<Chrome tabs={!!x && relay.kind === 'relay'} tab={tab} width={width} height={height} subtitle={subtitle} footer={keySegs(keys)}>
			{body}
		</Chrome>
	);
};
