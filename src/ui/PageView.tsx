import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Box, Text, measureElement, type DOMElement} from 'ink';
import type {Desk} from '../desk/desk.ts';
import {copy} from './copy.ts';
import {BETWEEN, logRows, logWidth} from './logRows.ts';
import {barRow, deskLink, pageRows, WIDEST, workRows, type PageLook} from './pageRows.ts';
import {useEverySecond} from './keys.tsx';
import type {Row} from './rows.ts';
import {sidesRows} from './sidesRows.ts';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import {SPINNER} from './spinners.ts';
import {c} from './theme.ts';
import {RowView, verbFor} from './Transcript.tsx';
import {MOD} from './ui.tsx';

// A thread as you see it: its page (src/pages), with what its agent is at over it while
// it works, its log at its right, and the question you are asked argued over all of it. The panes here take rows from pageRows.ts and logRows.ts and do what every pane of t3tui
// does: text in them can be selected and copied, links open, and the wheel scrolls the
// one it is over.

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

// What the agent is at. It keeps its own clock.
const Working = ({desk, seed, startedAt, width, short, mouse}: {desk: Desk; seed: string; startedAt: number; width: number; short: boolean; mouse: PaneMouse}) => {
	useEverySecond();
	const rows = workRows(desk, copy.working(verbFor(seed)[0]), startedAt, Date.now(), SPINNER.star, width - 1, short);
	return (
		<Box flexDirection="column" flexShrink={0}>
			<RowsPane rows={rows} width={width} height={rows.length} mouse={mouse} about="" />
			<Text color={c.subtle}>{'─'.repeat(width - 1)}</Text>
		</Box>
	);
};

// The page of a thread. `onLayout` hears what is on it to go to, top to bottom, for the
// keys that step through it.
const SHORT = 22;
// The two sides of a question go over the page only where this much is left under them.
const LEAST_UNDER = 14;
export const PageView = ({
	desk,
	threadId,
	width,
	working,
	asking,
	mouse,
	sidesMouse,
	stepsMouse,
	logMouse,
	onLayout,
	...look
}: Omit<PageLook, 'now' | 'argued'> & {
	threadId: string;
	width: number;
	// The run in progress, or null.
	working: {seed: string; startedAt: number} | null;
	// The question the prompt below is on, by its key.
	asking: string | null;
	mouse: PaneMouse;
	sidesMouse: PaneMouse;
	stepsMouse: PaneMouse;
	logMouse: PaneMouse;
	onLayout: (order: string[]) => void;
}) => {
	const [box, height] = useHeight();
	const day = new Date().toDateString();
	const {standing, problem, on, asked, opened, passedOpen, settleKey} = look;
	// Each pane is a column wider than its rows, for the bar that says there is more.
	const all = width - 3;
	const logW = logWidth(all);
	const log = useMemo(() => logRows(desk, logW ?? Math.min(all, WIDEST), Date.now()), [desk, logW, all, day]);
	const beside = log !== null && logW !== null;
	const w = beside ? all - BETWEEN - logW : all;
	// With nothing asked below, as while you type a message, the first that has any.
	const question = [...desk.needs, ...desk.passed].find(n => n.key === asking) ?? desk.needs.find(n => n.sides);
	const sides = useMemo(() => (question ? sidesRows(question, width - 2) : null), [question, width]);
	const over = sides && height !== null && height - sides.length - 1 >= LEAST_UNDER ? sides : null;
	const argued = over ? question!.key : null;
	const {rows, at, order} = useMemo(() => pageRows({desk, standing, problem, on, asked, argued, opened, passedOpen, settleKey, now: Date.now()}, w), [desk, standing, problem, on, asked, argued, opened, passedOpen, settleKey, w, day]);
	const report = useRef(onLayout);
	report.current = onLayout;
	// Braces: an effect may only return a cleanup function, never the callback's result.
	useEffect(() => {
		report.current(order);
	}, [order.join('\n')]);
	const about = `${threadId} ${desk.page?.at} ${desk.reply?.run}`;
	const under = useMemo(() => (log && !beside ? [...rows, [], ...log] : rows), [rows, log, beside]);
	const place = on === null ? undefined : at.get(on);
	return (
		<Box ref={box} width={width} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1} overflow="hidden">
			{height === null ? null : (
				<>
					{over ? (
						<Box flexDirection="column" flexShrink={0}>
							<RowsPane rows={over} width={width - 1} height={over.length} mouse={sidesMouse} about="" />
							<Text color={c.subtle}>{'─'.repeat(width - 2)}</Text>
						</Box>
					) : null}
					{working && desk.going ? <Working desk={desk} seed={working.seed} startedAt={working.startedAt} width={width - 1} short={height < SHORT} mouse={stepsMouse} /> : null}
					<Box flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="row" overflow="hidden">
						<Rest rows={under} width={w + 1} mouse={mouse} about={about} jump={place ? {...place, id: on!} : null} />
						{beside ? (
							<>
								<Box width={BETWEEN} flexShrink={0} borderStyle="single" borderColor={c.subtle} borderTop={false} borderBottom={false} borderRight={false} />
								<Rest rows={log} width={logW + 1} mouse={logMouse} about={about} />
							</>
						) : null}
					</Box>
				</>
			)}
		</Box>
	);
};
// A pane as tall as what is left.
const Rest = (p: Omit<Parameters<typeof RowsPane>[0], 'height'>) => {
	const [box, height] = useHeight();
	return (
		<Box ref={box} width={p.width} flexShrink={0} flexDirection="column" overflow="hidden">
			{height ? <RowsPane {...p} height={height} /> : null}
		</Box>
	);
};

// The line over the conversation: what is there, with what a click shows instead. `page`:
// there is one to go back to, and otherwise `about` says why there isn't.
export const ConversationBar = ({width, about, page, expanded, mouse}: {width: number; about: string; page: boolean; expanded: boolean; mouse: PaneMouse}) => (
	<Box paddingLeft={1} flexShrink={0}>
		<RowsPane
			rows={[barRow(width - 2, copy.page.conversation, about, [{text: expanded ? copy.page.foldOutput : copy.page.expandOutput, key: 'ctrl+o', link: deskLink('output')}, ...(page ? [{text: copy.page.show, key: `${MOD}+j`, link: deskLink('page')}] : [])])]}
			width={width - 1}
			height={1}
			mouse={mouse}
			about=""
		/>
	</Box>
);
