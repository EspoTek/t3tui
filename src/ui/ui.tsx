import type {ReactNode} from 'react';
import {homedir} from 'node:os';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {SPINNER} from './spinners.ts';
import {copy} from './copy.ts';
import type {PullRequest, Thread} from './model.ts';
import {DOCK} from '../app/launch.ts';

// UI text is ASCII plus single-width symbols, so length is width.
export const trunc = (s: string, w: number): string => {
	if (w <= 0) return '';
	if (s.length <= w) return s;
	return w === 1 ? '…' : s.slice(0, w - 1) + '…';
};
export const pad = (s: string, w: number): string => trunc(s, w).padEnd(Math.max(0, w));
export const padStart = (s: string, w: number): string => trunc(s, w).padStart(Math.max(0, w));

// statusline.sh's thresholds and colours: 31 red, 33 yellow, 32 green.
export const pctColor = (p: number) => (p >= 90 ? 'red' : p >= 70 ? 'yellow' : 'green');

export const bar = (p: number, width = 10) => {
	const filled = Math.max(0, Math.min(width, Math.floor((p / 100) * width)));
	return g.fill.repeat(filled) + g.empty.repeat(width - filled);
};

// T3's permission modes, in the order Shift+Tab steps through them (Claude
// Code's order, with bypass last), and how each is drawn wherever it is named:
// the line under the statusline and the new-thread screen. `hint` is whether
// the mode line says how to change it.
export const MODES = ['auto', 'approval-required', 'auto-accept-edits', 'plan', 'full-access'];
const modeStyles: Record<string, {glyph: string; color: string; hint: boolean}> = {
	auto: {glyph: g.play, color: c.warn, hint: true},
	'approval-required': {glyph: g.pause, color: c.muted, hint: false},
	'auto-accept-edits': {glyph: g.play, color: c.acceptEdits, hint: true},
	plan: {glyph: g.pause, color: c.plan, hint: true},
	'full-access': {glyph: g.play, color: c.bypass, hint: true},
};
// A mode T3 adds later still shows, under its own name.
export const modeLook = (mode: string) => {
	const style = modeStyles[mode] ?? {glyph: g.play, color: c.muted, hint: false};
	return {...style, text: `${style.glyph} ${copy.modes[mode] ?? mode}`};
};

export type Section = 'attention' | 'working' | 'kicked' | 'settled';
// A thread at work in which something waits on you needs you, and carries on
// meanwhile: a question, and just as much something only you can do. (It was only the
// questions until 27 Dec 2026, when three threads waited on you under Working, one of
// them held up until you plugged a phone in.)
export const sectionOf = (t: Thread): Section => (t.kickedUntil !== null ? 'kicked' : t.needs && t.status === 'working' ? 'attention' : t.status);
export const sectionColor: Record<Section, string | undefined> = {
	attention: c.attention,
	working: c.working,
	kicked: c.kicked,
	settled: c.settled,
};

export const glyphFor = (t: Thread): {glyph: string; color?: string} => {
	const s = sectionOf(t);
	if (s === 'kicked') return {glyph: g.kicked, color: c.kicked};
	if (s === 'settled') return {glyph: g.settled, color: c.settled};
	if (t.status === 'working') return {glyph: SPINNER.list, color: s === 'attention' ? c.attention : c.working};
	if (t.reason === 'error') return {glyph: g.cross, color: c.err};
	return {glyph: g.attention, color: c.attention};
};

export const prParts = (pr: PullRequest): {text: string; color?: string}[] => {
	if (pr.state === 'merged') return [{text: `#${pr.number}`, color: c.model}];
	if (pr.state === 'closed') return [{text: `#${pr.number}`, color: c.muted}];
	const checks =
		pr.checks === 'pass'
			? [{text: g.check, color: c.ok}]
			: pr.checks === 'fail'
				? [{text: `${g.cross}${pr.total - pr.passed}`, color: c.err}]
				: pr.checks === 'pending'
					? [{text: g.pending, color: c.warn}]
					: pr.checks === 'error'
						? [{text: '?', color: c.err}]
						: [];
	return [{text: `#${pr.number}`, color: c.muted}, ...checks];
};

export const prLong = (pr: PullRequest): {text: string; color?: string}[] => {
	if (pr.state === 'merged') return [{text: `PR #${pr.number} ${copy.pr.merged}`, color: c.model}];
	const parts: {text: string; color?: string}[] = [{text: `PR #${pr.number}`, color: c.text}];
	if (pr.checks !== 'none') {
		const checkColor = pr.checks === 'pass' ? c.ok : pr.checks === 'fail' || pr.checks === 'error' ? c.err : c.warn;
		parts.push({text: `  ${copy.pr.checks[pr.checks]} ${pr.passed}/${pr.total}`, color: checkColor});
	}
	if (pr.review) {
		const reviewColor = pr.review === 'approved' ? c.ok : pr.review === 'changes' ? c.err : c.muted;
		parts.push({text: `  ${copy.pr.review[pr.review]}`, color: reviewColor});
	}
	return parts;
};

// Claude Code opens its dialogs (/model, /effort, /resume) at the bottom, in
// place of the input: a ▔ edge in the accent colour, a bold title, an optional
// grey subtitle, the body, and an italic grey footer.
// `gap` is the blank row before the body; a search box sits right under the title.
export const Dialog = ({width, title, subtitle, footer, gap = true, children}: {width: number; title: string; subtitle?: string; footer?: string; gap?: boolean; children: ReactNode}) => (
	<Box flexDirection="column" width={width} flexShrink={0}>
		<Text color={c.accent}>{g.edge.repeat(width)}</Text>
		<Box flexDirection="column" paddingX={2} width={width}>
			<Text color={c.accent} bold wrap="truncate-end">
				{title}
			</Text>
			{subtitle ? <Text color={c.muted}>{subtitle}</Text> : null}
			<Box flexDirection="column" marginTop={gap ? 1 : 0}>
				{children}
			</Box>
			{footer ? (
				<Box marginTop={1}>
					<Text color={c.muted} italic wrap="truncate-end">
						{footer}
					</Text>
				</Box>
			) : null}
		</Box>
	</Box>
);
// Rows a Dialog adds around its body.
export const dialogChrome = (subtitle: string | undefined, width: number, footer = true) => 3 + (subtitle ? wrapText(subtitle, width - 4).length : 0) + (footer ? 2 : 0);

// The rounded search box at the top of Claude Code's /resume.
export const SearchBox = ({value, placeholder, width, focused = true}: {value: string; placeholder: string; width: number; focused?: boolean}) => (
	<Box borderStyle="round" borderDimColor width={width} flexShrink={0} paddingX={1}>
		<Text wrap="truncate-end">
			<Text color={c.muted}>{g.search} </Text>
			{value ? <Text>{value}</Text> : null}
			{value ? (focused ? <Text inverse> </Text> : null) : (
				<>
					<Text color={c.muted} inverse={focused}>
						{placeholder[0]}
					</Text>
					<Text color={c.muted}>{placeholder.slice(1)}</Text>
				</>
			)}
		</Text>
	</Box>
);
export const SEARCH_BOX_ROWS = 3;

// One choice in a dialog list: the ❯ pointer, an optional number, the label
// (green with ✔ when it is the current one, accent when selected).
export const Choice = ({selected, label, number, current, labelWidth, detail}: {selected: boolean; label: string; number?: number; current?: boolean; labelWidth?: number; detail?: string}) => {
	const shown = current ? `${label} ${g.tick}` : label;
	return (
		<Text wrap="truncate-end">
			<Text color={c.accent}>{selected ? `${g.prompt} ` : '  '}</Text>
			{number !== undefined ? <Text color={c.muted}>{`${number}.`.padEnd(4)}</Text> : null}
			<Text color={current ? c.ok : selected ? c.accent : undefined}>{labelWidth ? pad(shown, labelWidth) : shown}</Text>
			{detail ? <Text color={c.muted}>{(labelWidth ? ' ' : '  ') + detail}</Text> : null}
		</Text>
	);
};

// The slice of a list to show so that the selected item stays in view.
export const windowAround = <T,>(items: T[], sel: number, rows: number) => {
	const start = Math.max(0, Math.min(sel - Math.floor(rows / 2), items.length - rows));
	return {start, items: items.slice(start, start + rows)};
};

// A long folder keeps its end: "/…/scratchpad/ccrun", as Claude Code shortens it.
export const shortPath = (path: string, width: number) => {
	const p = path.replace(homedir(), '~');
	if (p.length <= width) return p;
	const parts = p.split('/');
	let tail = parts.pop()!;
	while (parts.length && `/…/${parts.at(-1)}/${tail}`.length <= width) tail = `${parts.pop()}/${tail}`;
	return trunc(`/…/${tail}`, width);
};

// Plain fuzzy match: every character of the query appears in order.
export const fuzzy = (query: string, text: string) => {
	const q = query.toLowerCase().replace(/\s+/g, '');
	const s = text.toLowerCase();
	let i = 0;
	for (const ch of s) if (ch === q[i]) i++;
	return i === q.length;
};

// Rank a fuzzy match: the name itself beats a match spread across fields.
export const matchRank = (query: string, name: string, rest: string): number => {
	const q = query.toLowerCase().trim();
	if (!q) return 0;
	const n = name.toLowerCase();
	if (n.startsWith(q)) return 0;
	if (n.includes(q)) return 1;
	if (rest.toLowerCase().includes(q)) return 2;
	return fuzzy(q, n) ? 3 : 4;
};

export const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 40);

// Word-wrap to a width ourselves: Ink keeps the space it breaks on, which
// leaves wrapped lines with a stray leading space.
export const wrapText = (text: string, width: number): string[] => {
	const out: string[] = [];
	const w = Math.max(1, width);
	for (const para of text.split('\n')) {
		let line = '';
		for (const word of para.split(/ +/)) {
			if (!line) line = word;
			else if (line.length + 1 + word.length <= w) line += ' ' + word;
			else {
				out.push(line);
				line = word;
			}
			while (line.length > w) {
				out.push(line.slice(0, w));
				line = line.slice(w);
			}
		}
		out.push(line);
	}
	return out;
};

// cmd in the t3tui Dock app (Alacritty sends ESC + key for ⌘ + key), opt in
// Terminal.app with "Use Option as Meta key", and over SSH; written as
// Claude Code writes keys, e.g. opt+b.
export const MOD = DOCK ? 'cmd' : 'opt';
