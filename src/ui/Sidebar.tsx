import {useEffect, type ReactNode} from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Thread} from './model.ts';
import {ago, elapsed} from './backend.tsx';
import {useTick} from './keys.tsx';
import {glyphFor, pad, padStart, prParts, sectionColor, sectionOf, type Section} from './ui.tsx';

// The thread list, down the whole left side of the window. Needs attention is
// pinned under the title, starting with the new threads you have begun typing
// and not sent. The first nine rows carry their number at the left edge, which
// is the key that opens them (⌘1 to ⌘9).
// Everything that doesn't need you (kicked, working, settled, in that order)
// stacks against the bottom, so the space between them is a quiet gap rather
// than a list to read.
const topSections: Section[] = ['attention'];
const bottomSections: Section[] = ['shelved', 'working', 'settled'];
export const navSections: Section[] = [...topSections, ...bottomSections];

// A thread keeps its place in its section and moves only when it changes
// section, when it goes to the top of the new one. (T3 updates a working
// thread many times a minute, so ordering by last update made the list jump
// about on its own.) When each thread joined its section is remembered for as
// long as t3tui runs. One already there when t3tui starts is placed by when it
// started working, or by its last update as it stood then.
const joined = new Map<string, {section: Section; at: number}>();
const joinedAt = (t: Thread): number => {
	const section = sectionOf(t);
	const known = joined.get(t.id);
	if (known?.section === section) return known.at;
	const at = known ? Date.now() : section === 'working' ? (t.startedAt ?? t.updatedAt) : t.updatedAt;
	joined.set(t.id, {section, at});
	return at;
};
const inOrder = (ts: Thread[]) => [...ts].sort((a, b) => joinedAt(b) - joinedAt(a) || (a.id < b.id ? -1 : 1));

// The order Shift+↑/↓ (and ⌘↑/↓) step through the threads in. The unsent new
// threads come before them (see Workspace).
export const navOrder = (threads: Thread[]): Thread[] => navSections.flatMap(s => inOrder(threads.filter(t => sectionOf(t) === s)));

// A new thread you have typed in and not sent: its id, and the start of what you typed.
export type DraftRow = {id: string; preview: string};

// `id` is the thread or unsent new thread a line belongs to.
type Line = {key: string; node: ReactNode; id?: string};

const why = (t: Thread, now: number) => {
	const s = sectionOf(t);
	if (s === 'working') return elapsed(t.startedAt, now);
	if (s === 'attention') return `${copy.reasons[t.reason ?? 'finished']} ${ago(t.updatedAt, now)}`;
	return ago(t.updatedAt, now);
};

export const Sidebar = ({
	threads,
	drafts,
	machineCount,
	width: W,
	height,
	cursor,
	numbered,
	settledOpen,
	focused,
	flashId,
	scroll,
	onLayout,
}: {
	threads: Thread[];
	drafts: DraftRow[];
	machineCount: number;
	width: number;
	height: number;
	// What is open: an unsent new thread's id, a thread's id, or null.
	cursor: string | null;
	// The rows that have a number key, first to ninth, by the id of the thread
	// or unsent new thread on each.
	numbered: string[];
	// Whether Settled lists its threads or shows only its count.
	settledOpen: boolean;
	// Focused with ⌘B: the current row is drawn in reverse so you can see where you are.
	focused: boolean;
	flashId: string | null;
	// When the list is taller than the window: the first row shown, or null to
	// keep the current thread in view. `onLayout` reports the row shown first
	// and the largest first row there can be (0 when everything fits).
	scroll: number | null;
	onLayout: (layout: {offset: number; max: number}) => void;
}) => {
	// The list keeps its own time: the spinners turn and the elapsed times count
	// while something is working, and "4m ago" moves on every half minute.
	const working = threads.some(t => t.status === 'working');
	const tick = useTick(120, working);
	useTick(working ? 1000 : 30_000);
	const now = Date.now();

	// A row's left edge: its number key if it has one, grey like the rest of
	// the quiet text, or in the current row's colour on the row that is open.
	const edge = (id: string, isCurrent: boolean, tone: (x: string | undefined) => string | undefined) => {
		const n = numbered.indexOf(id) + 1;
		return (
			<Text color={tone(isCurrent ? c.accent : c.faint)} bold={isCurrent}>
				{n ? String(n) : ' '}
			</Text>
		);
	};
	// The row that is open is marked by colour alone: a grey band behind it (the
	// one your own messages sit on, which reads on a dark window and a light
	// one), with its number and title in the accent colour. With the list
	// focused the row is drawn in reverse instead, as before.
	const band = (isCurrent: boolean, loud: boolean) => (isCurrent && !loud ? c.userBg : undefined);

	// An unsent new thread: its name, and under it the start of what you typed.
	const draftRows = (d: DraftRow): Line[] => {
		const isCurrent = d.id === cursor;
		const loud = focused && isCurrent;
		const tone = (x: string | undefined) => (loud ? c.accent : x);
		const preview = d.preview.trim().split('\n')[0]!.replace(/\s+/g, ' ') || copy.sidebar.draftEmpty;
		return [
			{
				key: `${d.id}-a`,
				id: d.id,
				node: (
					<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
						{edge(d.id, isCurrent, tone)}
						<Text color={tone(c.attention)}>{g.session} </Text>
						<Text color={tone(isCurrent ? c.accent : c.text)} bold={isCurrent}>
							{pad(copy.sidebar.draft, W - 3)}
						</Text>
					</Text>
				),
			},
			{
				key: `${d.id}-b`,
				id: d.id,
				node: (
					<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
						<Text color={tone(c.muted)}>{pad('   ' + preview, W - copy.sidebar.draftTag.length - 1)}</Text>
						<Text color={tone(c.attention)}>{padStart(copy.sidebar.draftTag, copy.sidebar.draftTag.length + 1)}</Text>
					</Text>
				),
			},
		];
	};

	const rows = (t: Thread, twoLine: boolean): Line[] => {
		const {glyph, color} = glyphFor(t, tick);
		const isCurrent = t.id === cursor;
		const flashing = t.id === flashId;
		// The arrival flash and the focused cursor are the two things here that shout.
		const atCursor = focused && isCurrent;
		const loud = flashing || atCursor;
		const tone = (x: string | undefined) => (flashing ? c.attention : atCursor ? c.accent : x);
		const pr = t.pr ? prParts(t.pr) : [];
		const prWidth = pr.reduce((n, p) => n + p.text.length, 0) + (pr.length ? 1 : 0);
		const right = why(t, now);
		if (!twoLine) {
			return [
				{
					key: t.id,
					id: t.id,
					node: (
						<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
							{edge(t.id, isCurrent, tone)}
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
				id: t.id,
				node: (
					<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
						{edge(t.id, isCurrent, tone)}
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
				id: t.id,
				node: (
					<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
						<Text color={tone(c.muted)}>{pad('   ' + where, W - right.length - 1)}</Text>
						<Text color={tone(sectionOf(t) === 'attention' ? color : c.faint)}>{padStart(right, right.length + 1)}</Text>
					</Text>
				),
			},
		];
	};

	const section = (s: Section): Line[] => {
		const list = inOrder(threads.filter(t => sectionOf(t) === s));
		// Unsent new threads are the first things in Needs attention.
		const unsent = s === 'attention' ? drafts : [];
		if (!list.length && !unsent.length) return [];
		const header: Line = {
			key: s,
			node: (
				<Text>
					<Text color={sectionColor[s]} bold>
						{' ' + copy.sections[s].toUpperCase()}
					</Text>
					<Text color={c.faint}> {list.length + unsent.length}</Text>
				</Text>
			),
		};
		const gap: Line = {key: `${s}-gap`, node: <Text> </Text>};
		// Settled shows only its count until you move into it, and with it the
		// one thread that is open if that was brought out of it (see Workspace).
		if (s === 'settled' && !settledOpen) return [gap, header, ...list.filter(t => t.id === cursor).flatMap(t => rows(t, false))];
		const twoLine = s === 'attention' || s === 'working';
		return [gap, header, ...unsent.flatMap(draftRows), ...list.flatMap(t => rows(t, twoLine))];
	};

	const top = topSections.flatMap(section);
	const bottom = bottomSections.flatMap(section);
	// The title stays put above the list.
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
		const at = all.findIndex(l => l.id !== undefined && l.id === cursor);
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
