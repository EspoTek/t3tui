import {useEffect, type ReactNode} from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Thread} from './model.ts';
import {ago, elapsed} from './backend.tsx';
import {glyphFor, pad, padStart, prParts, sectionColor, sectionOf, type Section} from './ui.tsx';

// Needs attention is pinned to the top. Everything that doesn't need you
// (shelved, working, settled, in that order) stacks against the bottom, so
// the space between them is a quiet gap rather than a list to read.
const topSections: Section[] = ['attention'];
const bottomSections: Section[] = ['shelved', 'working', 'settled'];
export const navSections: Section[] = [...topSections, ...bottomSections];

const byRecency = (ts: Thread[]) => [...ts].sort((a, b) => b.updatedAt - a.updatedAt);

// The order Shift+↑/↓ (and ⌘↑/↓) step through.
export const navOrder = (threads: Thread[]): Thread[] => navSections.flatMap(s => byRecency(threads.filter(t => sectionOf(t) === s)));

type Line = {key: string; node: ReactNode; threadId?: string};

const why = (t: Thread, now: number) => {
	const s = sectionOf(t);
	if (s === 'working') return elapsed(t.startedAt, now);
	if (s === 'attention') return `${copy.reasons[t.reason ?? 'finished']} ${ago(t.updatedAt, now)}`;
	return ago(t.updatedAt, now);
};

export const Sidebar = ({
	threads,
	machineCount,
	width: W,
	height,
	currentId,
	focused,
	tick,
	flashId,
	scroll,
	onLayout,
}: {
	threads: Thread[];
	machineCount: number;
	width: number;
	height: number;
	currentId: string | null;
	// Focused with ⌘B: the current row is drawn in reverse so you can see where you are.
	focused: boolean;
	tick: number;
	flashId: string | null;
	// When the list is taller than the window: the first row shown, or null to
	// keep the current thread in view. `onLayout` reports the row shown first
	// and the largest first row there can be (0 when everything fits).
	scroll: number | null;
	onLayout: (layout: {offset: number; max: number}) => void;
}) => {
	const now = Date.now();
	const current = threads.find(t => t.id === currentId) ?? null;

	const rows = (t: Thread, twoLine: boolean): Line[] => {
		const {glyph, color} = glyphFor(t, tick);
		const isCurrent = t.id === currentId;
		const flashing = t.id === flashId;
		// The arrival flash and the focused cursor are the two things here that shout.
		const cursor = focused && isCurrent;
		const loud = flashing || cursor;
		const tone = (x: string | undefined) => (flashing ? c.attention : cursor ? c.accent : x);
		const marker = isCurrent ? g.block : ' ';
		const pr = t.pr ? prParts(t.pr) : [];
		const prWidth = pr.reduce((n, p) => n + p.text.length, 0) + (pr.length ? 1 : 0);
		const right = why(t, now);
		if (!twoLine) {
			return [
				{
					key: t.id,
					threadId: t.id,
					node: (
						<Text inverse={loud}>
							<Text color={tone(c.accent)}>{marker}</Text>
							<Text color={tone(color)}>{glyph} </Text>
							<Text color={tone(isCurrent ? c.accent : sectionOf(t) === 'shelved' ? c.muted : c.text)} bold={isCurrent}>
								{pad(t.title, W - 4 - right.length - 1)}
							</Text>
							<Text color={tone(c.faint)}>{padStart(right, right.length + 1)}</Text>
						</Text>
					),
				},
			];
		}
		const where = `${t.projectName} ${g.dot} ${t.machineName}`;
		return [
			{
				key: `${t.id}-a`,
				threadId: t.id,
				node: (
					<Text inverse={loud}>
						<Text color={tone(c.accent)}>{marker}</Text>
						<Text color={tone(color)}>{glyph} </Text>
						<Text color={tone(isCurrent ? c.accent : c.text)} bold={isCurrent}>
							{pad(t.title, W - 3 - prWidth)}
						</Text>
						{pr.map((p, i) => (
							<Text key={i} color={tone(p.color)}>
								{i === 0 ? ' ' : ''}
								{p.text}
							</Text>
						))}
					</Text>
				),
			},
			{
				key: `${t.id}-b`,
				threadId: t.id,
				node: (
					<Text inverse={loud}>
						<Text color={tone(c.muted)}>{pad('   ' + where, W - right.length - 1)}</Text>
						<Text color={tone(sectionOf(t) === 'attention' ? color : c.faint)}>{padStart(right, right.length + 1)}</Text>
					</Text>
				),
			},
		];
	};

	const section = (s: Section): Line[] => {
		const list = byRecency(threads.filter(t => sectionOf(t) === s));
		if (!list.length) return [];
		const header: Line = {
			key: s,
			node: (
				<Text>
					<Text color={sectionColor[s]} bold>
						{' ' + copy.sections[s].toUpperCase()}
					</Text>
					<Text color={c.faint}> {list.length}</Text>
				</Text>
			),
		};
		const gap: Line = {key: `${s}-gap`, node: <Text> </Text>};
		// Settled shows only its count until you move into it.
		if (s === 'settled' && !(current && sectionOf(current) === 'settled')) return [gap, header];
		const twoLine = s === 'attention' || s === 'working';
		return [gap, header, ...list.flatMap(t => rows(t, twoLine))];
	};

	const top = topSections.flatMap(section);
	const bottom = bottomSections.flatMap(section);
	const body = height - 1;
	let lines: Line[];
	let offset = 0;
	let max = 0;
	if (top.length + bottom.length <= body) {
		const gap = body - top.length - bottom.length;
		lines = [...top, ...Array.from({length: gap}, (_, i) => ({key: `spacer-${i}`, node: <Text> </Text>})), ...bottom];
	} else {
		// Too many to fit: one list that scrolls to keep the current thread in
		// view, unless the wheel has moved it.
		const all = [...top, ...bottom];
		max = all.length - body;
		const at = all.findIndex(l => l.threadId === currentId);
		offset = scroll === null ? (at > body - 3 ? Math.min(at - body + 3, max) : 0) : Math.max(0, Math.min(scroll, max));
		lines = all.slice(offset, offset + body);
	}
	// Braces: an effect may only return a cleanup function, never the callback's result.
	useEffect(() => {
		onLayout({offset, max});
	}, [offset, max]);

	return (
		<Box width={W} height={height} flexDirection="column" overflow="hidden" flexShrink={0}>
			<Text>
				<Text color={c.accent} bold inverse={focused}>
					{' t3tui '}
				</Text>
				<Text color={c.faint}>{padStart(`${machineCount} ${machineCount === 1 ? 'machine' : 'machines'}`, W - 7)}</Text>
			</Text>
			{lines.map(l => (
				<Box key={l.key} flexShrink={0} width={W}>
					{l.node}
				</Box>
			))}
		</Box>
	);
};
