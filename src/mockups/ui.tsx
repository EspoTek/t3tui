import React from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {PullRequest, Thread} from './data.ts';

// All mockup text is ASCII plus single-width symbols, so length is width.
export const trunc = (s: string, w: number): string => {
	if (w <= 0) return '';
	if (s.length <= w) return s;
	return w === 1 ? '…' : s.slice(0, w - 1) + '…';
};
export const pad = (s: string, w: number): string => trunc(s, w).padEnd(w);
export const padStart = (s: string, w: number): string => trunc(s, w).padStart(w);

// statusline.sh's thresholds and colours: 31 red, 33 yellow, 32 green.
export const pctColor = (p: number) => (p >= 90 ? 'red' : p >= 70 ? 'yellow' : 'green');

export const bar = (p: number, width = 10) => {
	const filled = Math.min(width, Math.floor((p / 100) * width));
	return g.fill.repeat(filled) + g.empty.repeat(width - filled);
};

export const fmtTokens = (n: number) =>
	n >= 1_000_000 ? `${Math.floor(n / 1_000_000)}.${Math.floor((n % 1_000_000) / 100_000)}M` : n >= 1000 ? `${Math.floor(n / 1000)}k` : `${n}`;

export type Section = 'attention' | 'working' | 'shelved' | 'settled';
export const sectionOrder: Section[] = ['attention', 'working', 'shelved', 'settled'];
export const sectionOf = (t: Thread): Section => (t.shelved ? 'shelved' : t.status);
export const sectionColor: Record<Section, string> = {
	attention: c.attention,
	working: c.working,
	shelved: c.shelved,
	settled: c.settled,
};

export const glyphFor = (t: Thread, tick: number): {glyph: string; color?: string} => {
	const s = sectionOf(t);
	if (s === 'shelved') return {glyph: g.shelved, color: c.shelved};
	if (s === 'settled') return {glyph: g.settled, color: c.settled};
	if (s === 'working') return {glyph: g.spinner[tick % g.spinner.length]!, color: c.working};
	if (t.reason === 'error') return {glyph: g.cross, color: c.err};
	return {glyph: g.attention, color: c.attention};
};

export const providerColor = {claude: c.claude, codex: c.codex, agy: c.agy} as const;

export const prParts = (pr: PullRequest): {text: string; color?: string}[] => {
	if (pr.state === 'merged') return [{text: `#${pr.number} ${copy.pr.merged}`, color: c.model}];
	const checks =
		pr.checks === 'pass'
			? {text: g.check, color: c.ok}
			: pr.checks === 'fail'
				? {text: `${g.cross}${pr.total - pr.passed}`, color: c.err}
				: {text: g.pending, color: c.warn};
	return [{text: `#${pr.number}`, color: c.muted}, checks];
};

export const prLong = (pr: PullRequest): {text: string; color?: string}[] => {
	if (pr.state === 'merged') return [{text: `PR #${pr.number} ${copy.pr.merged}`, color: c.model}];
	const checkColor = pr.checks === 'pass' ? c.ok : pr.checks === 'fail' ? c.err : c.warn;
	const review = pr.review ? copy.pr.review[pr.review] : null;
	const reviewColor = pr.review === 'approved' ? c.ok : pr.review === 'changes' ? c.err : c.muted;
	return [
		{text: `PR #${pr.number}`, color: c.text},
		{text: `  ${copy.pr.checks[pr.checks]} ${pr.passed}/${pr.total}`, color: checkColor},
		...(review ? [{text: `  ${review}`, color: reviewColor}] : []),
	];
};

// A row of coloured segments on one line.
export const Segs = ({parts}: {parts: {text: string; color?: string; bold?: boolean; dim?: boolean}[]}) => (
	<Text wrap="truncate-end">
		{parts.map((p, i) => (
			<Text key={i} color={p.color} bold={p.bold} dimColor={p.dim}>
				{p.text}
			</Text>
		))}
	</Text>
);

// A centred panel drawn over whatever is underneath.
export const Panel = ({
	width,
	height,
	areaWidth,
	areaHeight,
	title,
	footer,
	children,
	top,
}: {
	width: number;
	height: number;
	areaWidth: number;
	areaHeight: number;
	title: string;
	footer?: string;
	children: React.ReactNode;
	top?: number;
}) => {
	const w = Math.min(width, areaWidth - 2);
	const h = Math.min(height, areaHeight - 2);
	const left = Math.max(0, Math.floor((areaWidth - w) / 2));
	const y = top ?? Math.max(0, Math.floor((areaHeight - h) / 3));
	// No background colour: a layer of plain spaces blanks out what's underneath,
	// so the popup takes the terminal's own background (and its translucency).
	return (
		<>
			<Box position="absolute" left={left} top={y} width={w} height={h} flexDirection="column">
				{Array.from({length: h}, (_, i) => (
					<Text key={i}>{' '.repeat(w)}</Text>
				))}
			</Box>
		<Box
			position="absolute"
			left={left}
			top={y}
			width={w}
			height={h}
			borderStyle="round"
			borderColor={c.accent}
			flexDirection="column"
			paddingX={1}
		>
			<Text color={c.accent} bold wrap="truncate-end">
				{title}
			</Text>
			<Box flexDirection="column" flexGrow={1} overflow="hidden">
				{children}
			</Box>
			{footer ? (
				<Text color={c.muted} wrap="truncate-end">
					{footer}
				</Text>
			) : null}
		</Box>
		</>
	);
};

// Plain fuzzy match: every character of the query appears in order.
export const fuzzy = (query: string, text: string) => {
	const q = query.toLowerCase().replace(/\s+/g, '');
	const s = text.toLowerCase();
	let i = 0;
	for (const ch of s) if (ch === q[i]) i++;
	return i === q.length;
};

export const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 32);

// "now", "9m", "3h", "2d", "1w" (or a date) as minutes, for sorting by recency.
export const ageMinutes = (updated: string): number => {
	if (updated === 'now') return 0;
	const m = /^(\d+)([mhdw])$/.exec(updated);
	if (!m) return 60 * 24 * 30;
	return Number(m[1]) * {m: 1, h: 60, d: 60 * 24, w: 60 * 24 * 7}[m[2] as 'm' | 'h' | 'd' | 'w'];
};

// How long a working thread has been going, live.
export const elapsedFor = (t: Thread): string => {
	if (t.startedAt === undefined) return '';
	const sec = Math.max(0, Math.floor((Date.now() - t.startedAt) / 1000));
	return sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
};

// Word-wrap to a width ourselves: Ink keeps the space it breaks on, which
// leaves wrapped lines with a stray leading space.
export const wrapText = (text: string, width: number): string[] => {
	const out: string[] = [];
	for (const para of text.split('\n')) {
		let line = '';
		for (const word of para.split(/ +/)) {
			if (!line) line = word;
			else if (line.length + 1 + word.length <= width) line += ' ' + word;
			else {
				out.push(line);
				line = word;
			}
			while (line.length > width) {
				out.push(line.slice(0, width));
				line = line.slice(width);
			}
		}
		out.push(line);
	}
	return out;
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
