import {useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Box, Text, measureElement, type DOMElement} from 'ink';
import type {Desk, News, Result} from '../desk/desk.ts';
import {copy} from './copy.ts';
import {barRow, clamped, deskLink, etaText, listRows, newsRows, resultRows, type NewsLayout} from './deskRows.ts';
import {useEverySecond} from './keys.tsx';
import {markdownRows} from './markdown.tsx';
import type {Row} from './rows.ts';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import {SPINNER} from './spinners.ts';
import {c} from './theme.ts';
import {RowView, duration, plainRows, verbFor} from './Transcript.tsx';
import {MOD} from './ui.tsx';

// A thread as you follow it (src/desk): its news on the left, with what waits
// for you above it and its lists below, and on the right its results or the
// conversation. The panes here take rows from deskRows.ts and do what every
// pane of t3tui does: text in them can be selected and copied, links open, and
// the wheel scrolls the one it is over.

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

// The news, with the questions above it and the lists below, which keep their
// place whatever else is on screen. `onLayout` hears which messages are in it,
// top to bottom, for the keys that step through them.
// The most of the height the lists take, and in a short window.
const MOST_LISTS = 0.45;
const MOST_LISTS_SHORT = 0.25;
const SHORT = 18;
export const NewsColumn = ({
	desk,
	threadId,
	width,
	on,
	seenAt,
	earlier,
	allNeeds,
	working,
	compact,
	withLists,
	mouse,
	listsMouse,
	onLayout,
}: {
	desk: Desk;
	threadId: string;
	width: number;
	// The message or question you are on.
	on: string | null;
	seenAt: number;
	earlier: boolean;
	// Whether every one of what needs you is shown, however many there are.
	allNeeds: boolean;
	// The run in progress, or null.
	working: {seed: string; startedAt: number} | null;
	// In a narrow window it is a band over the rest: no lists there.
	compact: boolean;
	// Not while they are beside a question (ListStrip).
	withLists: boolean;
	mouse: PaneMouse;
	listsMouse: PaneMouse;
	onLayout: (order: string[]) => void;
}) => {
	const [box, height] = useHeight();
	const w = width - 2;
	const day = new Date().toDateString();
	const lists = useMemo(() => (height === null || compact || !withLists ? [] : listRows(desk, w, Math.floor(height * (height < SHORT ? MOST_LISTS_SHORT : MOST_LISTS)))), [desk.todo, desk.untested, withLists, w, height, compact]);
	const top = !working ? 0 : compact ? 1 : NOW_ROWS;
	const room = height === null ? 0 : Math.max(0, height - top - (lists.length ? lists.length + 1 : 0));
	const layout: NewsLayout = useMemo(() => newsRows(desk, w, room, Date.now(), {on, seenAt, earlier, allNeeds}), [desk.answer, desk.news, desk.needs, desk.secrets, desk.needsAre, allNeeds, w, room, on, seenAt, earlier, day]);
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

// The lists beside the question that takes the input's place, where they take no
// height from the results. Null when there is nothing in them.
const STRIP_ROWS = 14;
export const stripWidth = (desk: Desk, main: number): number => (main >= STRIP_MIN && listRows(desk, 40, STRIP_ROWS).length ? Math.round(main * 0.38) : 0);
const STRIP_MIN = 96;
export const ListStrip = ({desk, threadId, width, mouse}: {desk: Desk; threadId: string; width: number; mouse: PaneMouse}) => {
	const rows = listRows(desk, width - 2, STRIP_ROWS);
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Text color={c.subtle}>{'─'.repeat(width)}</Text>
			<Box paddingLeft={1}>
				<RowsPane rows={rows} width={width - 1} height={rows.length} mouse={mouse} about={threadId} />
			</Box>
		</Box>
	);
};

// What the right side shows: the results, the last reply whole, or the conversation.
export type Side = 'results' | 'reply' | 'conversation';
// The line over it, with what a click shows instead.
export const SideBar = ({width, view, about, results, folded, expanded, mouse}: {width: number; view: Side; about: string; results: number; folded: boolean; expanded: boolean; mouse: PaneMouse}) => {
	const key = `${MOD}+j`;
	const row =
		view === 'reply'
			? barRow(width - 2, copy.desk.reply, '', [...(results ? [{text: copy.desk.showResults(results), link: deskLink('results')}] : []), {text: copy.desk.showConversation, key, link: deskLink('conversation')}])
			: view === 'results'
			? barRow(width - 2, copy.desk.results, String(results), [{text: folded ? copy.desk.openAll : copy.desk.foldAll, link: deskLink('foldAll')}, {text: copy.desk.showConversation, key, link: deskLink('conversation')}])
			: barRow(width - 2, copy.desk.conversation, about, [{text: expanded ? copy.desk.foldOutput : copy.desk.expandOutput, key: 'ctrl+o', link: deskLink('output')}, {text: copy.desk.showResults(results), key, link: deskLink('results')}]);
	return (
		<Box paddingLeft={1} flexShrink={0}>
			<RowsPane rows={[row]} width={width - 1} height={1} mouse={mouse} about="" />
		</Box>
	);
};

// The rest of a message: a heading for it, its Markdown, and what a click opens.
export type Reading = {id: string; title: string; markdown: string; link: string | null};
// The results, and under them the rest of the message you are on, which takes
// at most this much of the height.
const MOST_READING = 0.45;
// With fewer rows than this there is one pane and not two: the message, while
// you are on one.
const TWO_PANES_MIN = 8;
export const ResultsColumn = ({
	results,
	threadId,
	width,
	pins,
	folded,
	about,
	seenAt,
	reading,
	mouse,
	readingMouse,
}: {
	results: Result[];
	threadId: string;
	width: number;
	pins: string[];
	folded: (r: Result, nth: number) => boolean;
	// The result the message you are on is about.
	about: string | null;
	seenAt: number;
	reading: Reading | null;
	mouse: PaneMouse;
	readingMouse: PaneMouse;
}) => {
	const [box, height] = useHeight();
	const w = width - 3;
	const {rows, at} = useMemo(() => (results.length ? resultRows(results, w, {pinned: r => pins.includes(r.id), folded, on: about, seenAt}) : {rows: plainRows(copy.desk.noResults, w, {color: c.muted}), at: new Map<string, number>()}), [results, w, pins, folded, about, seenAt]);
	const text = useMemo(
		() => (reading ? [...(reading.link ? [[{text: copy.desk.openPage, color: c.accent, underline: true, link: reading.link}], [{text: ''}]] : []), ...markdownRows(reading.markdown, w)] : []),
		[reading?.id, reading?.markdown, reading?.link, w],
	);
	const under = !text.length || height === null ? 0 : height < TWO_PANES_MIN || !results.length ? height : Math.min(text.length + 2, Math.max(4, Math.floor(height * MOST_READING)));
	// Its heading and the blank row under that, where there is room for them. By
	// itself it has the line over this side for a heading.
	const headed = results.length && under > (height !== null && height < TWO_PANES_MIN ? 3 : 0) ? 2 : 0;
	const from = about === null ? undefined : at.get(about);
	return (
		<Box ref={box} width={width} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1} overflow="hidden">
			{height === null ? null : (
				<>
					{height > under ? <RowsPane rows={rows} width={width - 1} height={height - under} mouse={mouse} about={`${threadId} ${pins.join(' ')}`} jump={from === undefined ? null : {from, to: from + 3, id: about!}} /> : null}
					{under ? (
						<>
							{headed ? <RowView row={[{text: '── ', color: c.subtle}, {text: reading!.title, color: c.muted, bold: true}, {text: ` ${'─'.repeat(Math.max(0, w - reading!.title.length - 4))}`, color: c.subtle}]} /> : null}
							{headed ? <RowView row={[]} /> : null}
							<RowsPane rows={text} width={width - 1} height={under - headed} mouse={readingMouse} about={reading!.markdown} />
						</>
					) : null}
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

// The rest of a message, for the pane under the results: what it came with, or
// else what the agent wrote just before it. Null when the line said it all.
export const restOf = (n: News, before: (place: string) => string | null): Reading | null => {
	const link = n.link ?? null;
	const rest = (title: string, markdown: string | null) => (markdown === null ? null : {id: n.id, title, markdown, link});
	if (link !== null) return rest(copy.desk.page, n.detail ?? '');
	if (n.detail !== null && n.kind !== 'answer') return rest(copy.desk.wholeMessage, n.detail);
	return n.kind === 'found' || n.kind === 'did' || n.kind === 'decided' || n.kind === 'problem' ? rest(copy.desk.wrote, before(n.place)) : null;
};
