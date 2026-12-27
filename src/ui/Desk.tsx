import {useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Box, Text, measureElement, type DOMElement} from 'ink';
import type {Desk, Result, Turn} from '../desk/desk.ts';
import {copy} from './copy.ts';
import {barRow, clamped, deskLink, etaText, inboxRows, listRows, messageRows, resultsRows, when, type InboxLayout} from './deskRows.ts';
import {useEverySecond} from './keys.tsx';
import type {Row} from './rows.ts';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import {SPINNER} from './spinners.ts';
import {c} from './theme.ts';
import {RowView, duration, verbFor} from './Transcript.tsx';
import {MOD} from './ui.tsx';

// A thread as you follow it (src/desk): its inbox on the left, with what waits
// for you near the top of it and its lists below, and on the right what its agent
// has to show you, the message you are on, whole, or the conversation. The panes here
// take rows from deskRows.ts and do what every pane of t3tui does: text in them can be
// selected and copied, links open, and the wheel scrolls the one it is over.

export type PaneMouse = {pane: {current: PaneHandle | null}; selected: Range | null; onChanged: () => void};

// Rows in a box, scrolled when there are more than fit, with a thin bar that
// says so. It keeps its own place: at the top for each `about`, and at `jump`
// when you go to that. From then on it stays with it while rows come and go
// around it, unless you have scrolled it out of view.
export const RowsPane = ({rows, width, height, mouse, about, jump = null}: {rows: Row[]; width: number; height: number; mouse: PaneMouse; about: string; jump?: {id: string; from: number; to: number} | null}) => {
	const box = useRef<DOMElement>(null);
	const [scroll, setScroll] = useState(0);
	const max = Math.max(0, rows.length - height);
	const top = Math.min(scroll, max);
	const limit = useRef(max);
	limit.current = max;
	useLayoutEffect(() => setScroll(0), [about]);
	const last = useRef<{id: string; inView: boolean} | null>(null);
	useLayoutEffect(() => {
		const stays = last.current?.id === jump?.id && !last.current?.inView;
		if (jump && !stays) setScroll(at => (jump.from >= Math.min(at, max) && jump.to < Math.min(at, max) + height ? at : Math.max(0, Math.min(max, jump.from - Math.min(2, Math.floor(height / 4))))));
	}, [jump?.id, jump?.from, jump?.to, height]);
	useLayoutEffect(() => {
		last.current = jump && {id: jump.id, inView: jump.to >= top && jump.from < top + height};
	});
	usePane(mouse.pane, {
		rect: () => screenRect(box.current!),
		top: () => top,
		line: r => rowLine(rows[r]),
		scroll: by => setScroll(at => Math.max(0, Math.min(limit.current, Math.min(at, limit.current) + by))),
		link: cell => linkIn(rows[cell.row], cell.col),
		code: cell => codeIn(rows[cell.row]),
	});
	const said = useMemo(() => rows.map(row => row.map(s => s.text).join('')).join('\n'), [rows]);
	const changed = useRef(mouse.onChanged);
	changed.current = mouse.onChanged;
	useEffect(() => changed.current(), [said]);
	const thumb = max ? Math.max(1, Math.round((height * height) / rows.length)) : 0;
	const thumbAt = max ? Math.round(((height - thumb) * top) / max) : 0;
	return (
		<Box ref={box} width={width} height={height} flexDirection="row" flexShrink={0} overflow="hidden">
			<Box width={width - 1} height={height} flexDirection="column" flexShrink={0}>
				{rows.slice(top, top + height).map((row, i) => {
					const columns = columnsOf(mouse.selected, top + i);
					return <RowView key={top + i} row={columns ? highlighted(row, columns, width - 1) : row} />;
				})}
			</Box>
			{max ? (
				<Box width={1} height={height} flexDirection="column" flexShrink={0}>
					{Array.from({length: height}, (_, i) => (
						<Text key={i} color={c.subtle}>
							{i >= thumbAt && i < thumbAt + thumb ? '▐' : ' '}
						</Text>
					))}
				</Box>
			) : null}
		</Box>
	);
};

// How tall a box has come out, measured after every draw as the conversation
// measures itself (Transcript.tsx).
const useHeight = () => {
	const box = useRef<DOMElement>(null);
	const [height, setHeight] = useState<number | null>(null);
	useLayoutEffect(() => {
		if (!box.current) return;
		const h = measureElement(box.current).height;
		if (h !== height) setHeight(h);
	});
	return [box, height] as const;
};

// What the agent is at: its spinner and how long it has been, when it expects
// to finish, and the last thing it wrote, until there is news of it. It always
// takes the same rows, so that the news under it stays where it is; in a narrow
// window it is the first of them alone. It keeps its own clock.
const NOW_ROWS = 4;
const NowLine = ({desk, width, seed, startedAt, brief}: {desk: Desk; width: number; seed: string; startedAt: number; brief: boolean}) => {
	useEverySecond();
	const now = Date.now();
	const eta = etaText(desk.eta, now);
	const said = desk.now && !brief ? clamped(desk.now.text, width - 2, 2, {color: c.muted}) : [];
	return (
		<Box flexDirection="column" flexShrink={0} width={width} height={brief ? 1 : NOW_ROWS}>
			<Text wrap="truncate-end">
				<Text color={c.claude}>{SPINNER.star}</Text>
				<Text color={c.shimmer}>{` ${copy.working(verbFor(seed)[0])}`}</Text>
				<Text color={c.muted}>{` (${duration(Math.max(0, Math.floor((now - startedAt) / 1000)))})`}</Text>
				{eta ? <Text color={eta.late ? c.warn : c.muted}>{`  ${eta.text}`}</Text> : null}
			</Text>
			{said.map((row, i) => (
				<RowView key={i} row={[{text: '  ', chrome: true}, ...row]} />
			))}
		</Box>
	);
};

// The inbox, with the lists below it, which keep their place whatever else is on
// screen. `onLayout` hears which lines are in it, top to bottom, for the keys that
// step through them.
// The most of the height the lists take, and in a short window.
const MOST_LISTS = 0.35;
const MOST_LISTS_SHORT = 0.2;
const SHORT = 18;
export const InboxColumn = ({
	desk,
	threadId,
	width,
	on,
	open,
	seenAt,
	passedOpen,
	allNeeds,
	working,
	compact,
	mouse,
	listsMouse,
	onLayout,
}: {
	desk: Desk;
	threadId: string;
	width: number;
	// The line you are on, and the turn the right side has open.
	on: string | null;
	open: string | null;
	seenAt: number;
	passedOpen: boolean;
	// Whether every one of what needs you is shown, however many there are.
	allNeeds: boolean;
	// The run in progress, or null.
	working: {seed: string; startedAt: number} | null;
	// In a narrow window it is a band over the rest: no lists there.
	compact: boolean;
	mouse: PaneMouse;
	listsMouse: PaneMouse;
	onLayout: (order: string[]) => void;
}) => {
	const [box, height] = useHeight();
	const w = width - 2;
	const day = new Date().toDateString();
	const lists = useMemo(() => (height === null || compact ? [] : listRows(desk, w, Math.floor(height * (height < SHORT ? MOST_LISTS_SHORT : MOST_LISTS)))), [desk.todo, desk.untested, w, height, compact]);
	const top = !working ? 0 : compact ? 1 : NOW_ROWS;
	const room = height === null ? 0 : Math.max(0, height - top - (lists.length ? lists.length + 1 : 0));
	const layout: InboxLayout = useMemo(() => inboxRows(desk, w, room, Date.now(), {on, open, seenAt, passedOpen, allNeeds}), [desk.turns, desk.since, desk.needs, desk.passed, desk.secrets, desk.needsAre, allNeeds, passedOpen, w, room, on, open, seenAt, day]);
	const report = useRef(onLayout);
	report.current = onLayout;
	// Braces: an effect may only return a cleanup function, never the callback's result.
	useEffect(() => {
		report.current(layout.order);
	}, [layout.order.join('\n')]);
	const place = on === null ? undefined : layout.at.get(on);
	return (
		<Box ref={box} width={width} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1} overflow="hidden">
			{height === null ? null : (
				<>
					{working ? <NowLine desk={desk} width={w} seed={working.seed} startedAt={working.startedAt} brief={compact} /> : null}
					{room ? <RowsPane rows={layout.rows} width={width - 1} height={room} mouse={mouse} about={threadId} jump={place ? {...place, id: on!} : null} /> : null}
					{lists.length ? (
						<Box flexDirection="column" flexShrink={0}>
							<Text color={c.subtle}>{'─'.repeat(w)}</Text>
							<RowsPane rows={lists} width={width - 1} height={lists.length} mouse={listsMouse} about={threadId} />
						</Box>
					) : null}
				</>
			)}
		</Box>
	);
};

// What the right side shows: what the agent has up, the message you are on, or the
// conversation.
export type Side = 'shown' | 'message' | 'conversation';
// The line over it: what is there, with what a click shows instead.
export const SideBar = ({width, view, turn, about, shown, expanded, mouse}: {width: number; view: Side; turn: Turn | null; about: string; shown: number; expanded: boolean; mouse: PaneMouse}) => {
	const key = `${MOD}+j`;
	const toConversation = {text: copy.desk.showConversation, key, link: deskLink('conversation')};
	const toShown = {text: copy.desk.showShown(shown), key, link: deskLink('shown')};
	const row =
		view === 'shown'
			? barRow(width - 2, copy.desk.shownTitle, '', [toConversation])
			: view === 'message'
			? barRow(width - 2, copy.desk.message, turn ? `${when(turn.at, Date.now())}  ${turn.yours ? `“${turn.yours.text}”` : copy.desk.byItself}` : '', [shown ? toShown : toConversation])
			: barRow(width - 2, copy.desk.conversation, about, [{text: expanded ? copy.desk.foldOutput : copy.desk.expandOutput, key: 'ctrl+o', link: deskLink('output')}, ...(shown ? [toShown] : [])]);
	return (
		<Box paddingLeft={1} flexShrink={0}>
			<RowsPane rows={[row]} width={width - 1} height={1} mouse={mouse} about="" />
		</Box>
	);
};

// What the agent has up, the ones you pinned first.
export const ShownColumn = ({results, pins, opened, width, on, seenAt, threadId, mouse}: {results: Result[]; pins: string[]; opened: (r: Result) => boolean; width: number; on: string | null; seenAt: number; threadId: string; mouse: PaneMouse}) => {
	const [box, height] = useHeight();
	const w = width - 3;
	const {rows, at} = useMemo(() => resultsRows([...results.filter(r => pins.includes(r.id)), ...results.filter(r => !pins.includes(r.id))], w, {on, seenAt, opened, pinned: r => pins.includes(r.id)}), [results, pins, w, on, seenAt, opened]);
	const place = on === null ? undefined : at.get(on);
	return (
		<Box ref={box} width={width} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1} overflow="hidden">
			{height ? <RowsPane rows={rows} width={width - 1} height={height} mouse={mouse} about={threadId} jump={place ? {...place, id: on!} : null} /> : null}
		</Box>
	);
};

// A message whole, under the results you pinned, which stay over any message and
// take at most this much of the height.
const MOST_PINNED = 0.5;
export const MessageColumn = ({
	turn,
	results,
	pins,
	opened,
	width,
	on,
	seenAt,
	mouse,
	pinnedMouse,
}: {
	turn: Turn | null;
	// Every result of the thread, and the ones you pinned, by id.
	results: Result[];
	pins: string[];
	// Whether a result that isn't this message's own is open.
	opened: (r: Result) => boolean;
	width: number;
	// The line of the inbox you are on.
	on: string | null;
	seenAt: number;
	mouse: PaneMouse;
	pinnedMouse: PaneMouse;
}) => {
	const [box, height] = useHeight();
	const w = width - 3;
	const day = new Date().toDateString();
	const pinned = useMemo(() => resultsRows(results.filter(r => pins.includes(r.id)), w, {on, seenAt, opened, pinned: () => true}).rows, [results, pins, w, on, seenAt, opened]);
	const {rows, at} = useMemo(
		() => (turn ? messageRows(turn, results.filter(r => r.turn !== turn.id && !pins.includes(r.id)), w, {on, seenAt, now: Date.now(), pinned: r => pins.includes(r.id), opened}) : {rows: [[{text: copy.desk.noMessage, color: c.muted}]], at: new Map<string, {from: number; to: number}>()}),
		[turn, results, pins, w, on, seenAt, opened, day],
	);
	const over = pinned.length && height !== null ? Math.min(pinned.length + 1, Math.max(3, Math.floor(height * MOST_PINNED))) : 0;
	const place = on === null ? undefined : at.get(on);
	return (
		<Box ref={box} width={width} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1} overflow="hidden">
			{height === null ? null : (
				<>
					{over ? (
						<>
							<RowsPane rows={pinned} width={width - 1} height={over - 1} mouse={pinnedMouse} about={pins.join(' ')} />
							<Text color={c.subtle}>{'─'.repeat(w)}</Text>
						</>
					) : null}
					{height > over ? <RowsPane rows={rows} width={width - 1} height={height - over} mouse={mouse} about={turn?.id ?? ''} jump={place ? {...place, id: on!} : null} /> : null}
				</>
			)}
		</Box>
	);
};

export const VerticalRule = ({children}: {children: ReactNode}) => (
	<Box flexGrow={1} flexShrink={1} flexBasis={0} borderStyle="single" borderColor={c.subtle} borderTop={false} borderBottom={false} borderRight={false} flexDirection="column">
		{children}
	</Box>
);
