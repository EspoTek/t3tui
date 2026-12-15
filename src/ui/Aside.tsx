import {useRef} from 'react';
import {Box, Text, type DOMElement} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Msg, ToolOutput} from './model.ts';
import {LoadingLine, messagesRows, plainRows, RowView, WorkingLine} from './Transcript.tsx';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import type {Row} from './rows.ts';
import {pad} from './ui.tsx';

// /btw, as Claude Code shows a side question: the question and the side
// chat's answer in a box above the input, while the thread carries on behind
// it, until Esc closes it. The answer is drawn as the conversation draws a
// reply, and the box is a pane of its own (selection.ts), so the mouse does in
// it what it does in the conversation: a drag selects for ⌘C, a click opens a
// link, and the wheel scrolls an answer longer than the box.

// The box's border and the space inside it on each side.
export const ASIDE_INSET = 4;

// The rows inside the box: the question as you typed it, then the side chat's
// own messages but for that question, which is already on top. `width` is the
// width inside the box.
export const asideRows = (question: string, messages: Msg[] | null, keywords: boolean, width: number, expanded: boolean, day: string, outputs: ReadonlyMap<string, ToolOutput>): Row[] => {
	const asked = plainRows(question, width - 2).map((row, i): Row => [{text: i === 0 ? `${g.prompt} ` : '  ', color: c.muted, chrome: true}, ...row]);
	return [...asked, ...messagesRows((messages ?? []).filter(m => m.kind !== 'user'), keywords, width, expanded, day, outputs)];
};

export const AsideBox = ({
	rows,
	width,
	height,
	top,
	state,
	seed,
	startedAt,
	pane,
	selected,
	scrollBy,
}: {
	rows: Row[];
	// The box's whole width, and the most rows of the answer it shows.
	width: number;
	height: number;
	// The row shown at the top of the box, counted from the first.
	top: number;
	// What the side chat is doing: being made, answering, or done.
	state: 'starting' | 'working' | 'done';
	seed: string;
	startedAt: number;
	// For selecting text with the mouse and clicking links (see selection.ts).
	pane: {current: PaneHandle | null};
	selected: Range | null;
	scrollBy: (rows: number) => void;
}) => {
	const view = useRef<DOMElement>(null);
	const shown = rows.slice(top, top + height);
	const below = rows.length - top - shown.length;
	usePane(pane, {
		rect: () => screenRect(view.current!),
		top: () => top,
		line: r => rowLine(rows[r]),
		scroll: scrollBy,
		link: cell => linkIn(rows[cell.row], cell.col),
		code: cell => codeIn(rows[cell.row]),
	});
	const inner = width - ASIDE_INSET;
	return (
		<Box width={width} flexShrink={0} flexDirection="column" borderStyle="round" borderColor={c.accent} paddingX={1}>
			<Text wrap="truncate-end">
				<Text color={c.accent} bold>
					{pad(copy.aside.title, inner - copy.aside.close.length)}
				</Text>
				<Text color={c.muted}>{copy.aside.close}</Text>
			</Text>
			<Box ref={view} flexDirection="column" flexShrink={0}>
				{shown.map((row, i) => {
					const columns = columnsOf(selected, top + i);
					return <RowView key={top + i} row={columns ? highlighted(row, columns, inner) : row} />;
				})}
			</Box>
			{below > 0 ? <Text color={c.muted}>{copy.aside.more(below)}</Text> : null}
			{state === 'starting' ? <LoadingLine text={copy.aside.starting} /> : state === 'working' ? <WorkingLine seed={seed} startedAt={startedAt} /> : null}
		</Box>
	);
};
