import {useEffect, type ReactNode} from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Thread} from './model.ts';
import {ago, elapsed} from './backend.tsx';
import {useEverySecond, useTick} from './keys.tsx';
import {clock} from './deskRows.ts';
import {glyphFor, pad, padStart, prParts, sectionColor, sectionOf, type Section} from './ui.tsx';

// The thread list, down the whole left side of the window. Needs attention is
// pinned under the title, starting with the new threads you have begun typing
// and not sent. The first nine rows outside Kicked carry their number at the
// left edge, which is the key that opens them (⌘1 to ⌘9; see threadList).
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

// A new thread not yet sent: its id, and what you typed in it.
export type DraftRow = {id: string; preview: string};

// Whether a new thread stays in Needs attention as a draft when you leave it:
// only if you typed something in it. One you typed nothing in is dropped, and
// it has no number key either (see threadList).
export const keptOnLeaving = (typed: string) => typed.trim() !== '';

// A row of the thread list: an unsent new thread or a thread, with the number
// key that opens it, or null on a row that has none.
export type ListRow = {id: string; number: number | null} & ({kind: 'draft'; draft: DraftRow} | {kind: 'thread'; thread: Thread});
// A section as the list draws it: how many it holds, and the rows it shows.
export type ListSection = {section: Section; count: number; rows: ListRow[]};

// The thread list, top to bottom, as the sidebar draws it and as ⌘1 to ⌘9
// count it, whether or not the sidebar is on screen; both read the numbers
// from here. `order` is navOrder's. The unsent new threads are the first rows
// of Needs attention. Settled shows its threads only while it is open, and
// otherwise only the one that is open (`here`), if that was brought out of it
// (see Workspace). The first nine rows outside Kicked are numbered from the
// top; Kicked's rows have no number, and the numbers carry on below it. A
// new thread you typed nothing in has no number either, because leaving it
// drops it (keptOnLeaving): numbered, it would move every number below it up
// by one on the way to the row you pressed.
export const threadList = (order: Thread[], drafts: DraftRow[], here: string | null, settledOpen: boolean): ListSection[] => {
	let numbers = 0;
	const number = (numbered: boolean) => (!numbered || numbers === 9 ? null : ++numbers);
	return navSections.map(s => {
		const list = order.filter(t => sectionOf(t) === s);
		const unsent = s === 'attention' ? drafts : [];
		const shown = s === 'settled' && !settledOpen ? list.filter(t => t.id === here) : list;
		const rows: ListRow[] = [
			...unsent.map(d => ({id: d.id, number: number(keptOnLeaving(d.preview)), kind: 'draft' as const, draft: d})),
			...shown.map(t => ({id: t.id, number: number(s !== 'shelved'), kind: 'thread' as const, thread: t})),
		];
		return {section: s, count: unsent.length + list.length, rows};
	});
};

// `id` is the thread or unsent new thread a line belongs to.
type Line = {key: string; node: ReactNode; id?: string};

const why = (t: Thread, now: number) => {
	const s = sectionOf(t);
	if (s === 'working') return elapsed(t.startedAt, now);
	if (s === 'attention') return `${t.answered && (t.reason ?? 'finished') === 'finished' ? copy.desk.answered : copy.reasons[t.reason ?? 'finished']} ${ago(t.updatedAt, now)}`;
	return ago(t.updatedAt, now);
};

export const Sidebar = ({
	list,
	machineCount,
	width: W,
	height,
	cursor,
	focused,
	flashId,
	scroll,
	onLayout,
	rowIds,
	forYou,
}: {
	// What to draw, from threadList.
	list: ListSection[];
	machineCount: number;
	width: number;
	height: number;
	// What is open: an unsent new thread's id, a thread's id, or null.
	cursor: string | null;
	// Focused with ⌘B: the current row is drawn in reverse so you can see where you are.
	focused: boolean;
	flashId: string | null;
	// When the list is taller than the window: the first row shown, or null to
	// keep the current thread in view. `onLayout` reports the row shown first
	// and the largest first row there can be (0 when everything fits).
	scroll: number | null;
	onLayout: (layout: {offset: number; max: number}) => void;
	// Filled in on every draw: the thread or unsent new thread on each row
	// under the title, top to bottom (undefined on a heading or a gap), for a
	// right-click on a row (see ContextMenu.tsx).
	rowIds: {current: (string | undefined)[]};
	// What each thread has for you (see src/desk): news since you were last in it,
	// and when it expects to finish, for one at work. What needs you in it is the
	// thread's own (`needs`).
	forYou: (t: Thread) => {news: number; finish: number | null};
}) => {
	// The list keeps its own time: the elapsed times count while something is
	// working, and "4m ago" moves on every half minute. (spinners.ts turns the
	// spinners.)
	const working = list.some(s => s.rows.some(r => r.kind === 'thread' && r.thread.status === 'working'));
	useEverySecond(working);
	useTick(30_000, !working);
	const now = Date.now();

	// A row's left edge: its number key if it has one, grey like the rest of
	// the quiet text, or in the current row's colour on the row that is open.
	const edge = (n: number | null, isCurrent: boolean, tone: (x: string | undefined) => string | undefined) => (
		<Text color={tone(isCurrent ? c.accent : c.faint)} bold={isCurrent}>
			{n === null ? ' ' : String(n)}
		</Text>
	);
	// The row that is open is marked by colour alone: a grey band behind it (the
	// one your own messages sit on, which reads on a dark window and a light
	// one), with its number and title in the accent colour. With the list
	// focused the row is drawn in reverse instead, as before.
	const band = (isCurrent: boolean, loud: boolean) => (isCurrent && !loud ? c.userBg : undefined);

	// An unsent new thread: its name, and under it the start of what you typed.
	const draftRows = (d: DraftRow, n: number | null): Line[] => {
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
						{edge(n, isCurrent, tone)}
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

	const rows = (t: Thread, n: number | null, twoLine: boolean): Line[] => {
		const {glyph, color} = glyphFor(t);
		const isCurrent = t.id === cursor;
		const flashing = t.id === flashId;
		// The arrival flash and the focused cursor are the two things here that shout.
		const atCursor = focused && isCurrent;
		const loud = flashing || atCursor;
		const tone = (x: string | undefined) => (flashing ? c.attention : atCursor ? c.accent : x);
		const {news, finish} = forYou(t);
		// You kicked a thread so as not to think about it, so its row doesn't count
		// what waits on you in it.
		const needs = sectionOf(t) === 'shelved' ? 0 : t.needs;
		const pr: {text: string; color?: string; badge?: true}[] = [...(t.pr ? prParts(t.pr) : []), ...(news ? [{text: `${t.pr ? ' ' : ''}${news}`, color: c.accent}] : []), ...(needs ? [{text: t.pr || news ? ' ' : ''}, {text: ` ${needs} `, color: c.attention, badge: true as const}] : [])];
		const prWidth = pr.reduce((n, p) => n + p.text.length, 0) + (pr.length ? 1 : 0);
		const since = t.status === 'working' && finish !== null && finish > now ? copy.sidebar.finish(clock(finish)) : null;
		// That it waits on you says more than that it is finished, and takes the place
		// of that; an approval or a failure keeps its word.
		const forMe = needs && twoLine ? copy.desk.waitsOnYou : '';
		const plainly = needs && (t.reason === 'finished' || t.reason === 'question') ? ago(t.updatedAt, now) : why(t, now);
		const right = `${forMe}${forMe ? ' ' : ''}${since ?? plainly}`;
		// Finished and with nothing for you is the quietest thing to be told.
		const end = (color: string | undefined) => (
			<>
				<Text color={tone(c.attention)} bold={!!forMe}>{` ${forMe}`}</Text>
				<Text color={tone(forMe || (t.clear && !news) ? c.faint : color)}>{right.slice(forMe.length)}</Text>
			</>
		);
		if (!twoLine) {
			return [
				{
					key: t.id,
					id: t.id,
					node: (
						<Text inverse={loud} backgroundColor={band(isCurrent, loud)}>
							{edge(n, isCurrent, tone)}
							<Text color={tone(color)}>{glyph} </Text>
							<Text color={tone(isCurrent ? c.accent : sectionOf(t) === 'shelved' ? c.muted : c.text)} bold={isCurrent}>
								{pad(t.title, W - 4 - right.length - 1 - (news || needs ? prWidth : 0))}
							</Text>
							{news || needs ? pr.map((p, i) => (
								<Text key={i} color={tone(p.color)} bold={p.badge} inverse={p.badge && !loud}>
									{i === 0 ? ' ' : ''}
									{p.text}
								</Text>
							)) : null}
							{end(c.faint)}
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
						{edge(n, isCurrent, tone)}
						<Text color={tone(color)}>{glyph} </Text>
						<Text color={tone(isCurrent ? c.accent : c.text)} bold={isCurrent}>
							{pad(t.title, W - 3 - prWidth)}
						</Text>
						{pr.map((p, i) => (
							<Text key={i} color={tone(p.color)} bold={p.badge} inverse={p.badge && !loud}>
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
						{end(sectionOf(t) === 'attention' ? color : c.faint)}
					</Text>
				),
			},
		];
	};

	// The rows come from threadList, which also decides what a shut Settled shows.
	const section = ({section: s, count, rows: shown}: ListSection): Line[] => {
		if (!count) return [];
		const header: Line = {
			key: s,
			node: (
				<Text>
					<Text color={sectionColor[s]} bold>
						{' ' + copy.sections[s].toUpperCase()}
					</Text>
					<Text color={c.faint}> {count}</Text>
				</Text>
			),
		};
		const gap: Line = {key: `${s}-gap`, node: <Text> </Text>};
		const twoLine = s === 'attention' || s === 'working';
		return [gap, header, ...shown.flatMap(r => (r.kind === 'draft' ? draftRows(r.draft, r.number) : rows(r.thread, r.number, twoLine)))];
	};
	const sections = (names: Section[]) => list.filter(s => names.includes(s.section)).flatMap(section);

	const top = sections(topSections);
	const bottom = sections(bottomSections);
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
	rowIds.current = lines.map(l => l.id);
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
