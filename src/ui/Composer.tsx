import {useReducer, useRef, type ReactNode} from 'react';
import {Box, Text, type DOMElement, type Key} from 'ink';
import {c} from './theme.ts';
import stringWidth from 'string-width';
import * as ed from './editor.ts';
import {keywordColours} from './keywords.ts';
import {columnsOf, screenRect, textOf, usePane, type PaneHandle, type Range} from './selection.ts';

// The composer is a thin hook around the pure editing rules in editor.ts. What
// you type stays in memory only (the undo stack, long pastes, and everything
// typed and not sent), since prompts can hold secrets. The one exception is
// the restart of an update, which carries unsent text over (app/resume.ts).

export type {ComposerResult} from './editor.ts';

export const useComposer = (initial = '', history: string[] = []) => {
	const st = useRef<ed.EditorState | null>(null);
	if (!st.current) st.current = ed.createEditor(initial, history);
	// Moving up and down follows the rows as drawn, so the hook needs the
	// width the view last drew at. Until it has drawn, lines do not wrap.
	const width = useRef(Infinity);
	const [, force] = useReducer((x: number) => x + 1, 0);
	const state = () => st.current!;
	const commit = (next: ed.EditorState) => {
		if (next === st.current) return;
		st.current = next;
		force();
	};

	return {
		get value() {
			return state().value;
		},
		get cursor() {
			return state().cursor;
		},
		get notice() {
			return state().notice;
		},
		// The text with every paste placeholder expanded: what would be sent.
		get text() {
			return ed.text(state());
		},
		get pastes() {
			return state().pastes;
		},
		setNotice: (notice: string | null) => commit({...state(), notice}),
		handle: (input: string, key: Key): ed.ComposerResult => {
			const {state: next, result} = ed.handleKey(state(), input, key, ed.textColumns(width.current), Date.now());
			commit(next);
			return result;
		},
		paste: (text: string) => commit(ed.paste(state(), text)),
		clear: (withNotice: boolean) => commit(ed.clear(state(), withNotice)),
		set: (value: string) => commit(ed.setValue(state(), value)),
		// Like set, for when the text already there would otherwise be lost: ↑ can still reach it.
		replace: (value: string) => commit(ed.setValue(state(), value, true)),
		setHistory: (entries: string[]) => commit(ed.setBase(state(), entries)),
		// Called by ComposerView while drawing; it does not re-render.
		setWidth: (w: number) => {
			width.current = w;
		},
	};
};

export type Composer = ReturnType<typeof useComposer>;

type Span = {text: string; color: string | undefined; inverse: boolean};

// A selection counts columns from the left of the input, where the prompt
// takes the first two; the text's own columns start after it.
const PROMPT = 2;
const shifted = (columns: [number, number] | null): [number, number] | null => columns && [columns[0] - PROMPT, columns[1] - PROMPT];

// One drawn row as runs of text that share a look: paste placeholders muted,
// keywords in their own colours (see keywords.ts), the cursor cell inverse (a
// space when the cursor is at the end of the row).
// `selected` is the columns of the row's text that are selected, if any; they
// are drawn inverse, as the cursor is.
const spans = (value: string, row: ed.Row, cursor: number | null, ranges: [number, number][], colours: (string | undefined)[], selected: [number, number] | null) => {
	const out: Span[] = [];
	const add = (text: string, color: string | undefined, inverse: boolean) => {
		const last = out.at(-1);
		if (last && last.color === color && last.inverse === inverse) last.text += text;
		else out.push({text, color, inverse});
	};
	let at = row.start;
	let col = 0;
	while (at < row.end) {
		const next = ed.nextGrapheme(value, at);
		const from = at;
		const text = value.slice(from, next);
		const isSelected = !!selected && col >= selected[0] && col < selected[1];
		add(text, ranges.some(([a, b]) => from >= a && from < b) ? c.muted : colours[from], (from === cursor) !== isSelected);
		col += stringWidth(text);
		at = next;
	}
	if (cursor === row.end) add(' ', undefined, true);
	return out;
};

// Claude Code's input: a ❯ prompt between two grey rules. The ❯ turns grey
// while the agent works (`dim`), and the placeholder is dimmed text. Long text
// wraps under itself, and past maxRows only a window around the cursor shows.
// `keywords` is whether the message goes to a Claude agent, which is the one
// that acts on the words keywords.ts colours.
export const ComposerView = ({
	composer,
	width,
	focused,
	dim,
	placeholder,
	keywords,
	pane,
	selected,
	maxRows = 10,
}: {
	composer: Composer;
	width: number;
	focused: boolean;
	dim: boolean;
	placeholder: string;
	keywords: boolean;
	// For selecting text with the mouse (see selection.ts): the view fills in
	// `pane`, and draws `selected`, which counts the input's rows from its first.
	pane: {current: PaneHandle | null};
	selected: Range | null;
	maxRows?: number;
}) => {
	composer.setWidth(width);
	const top = useRef(0);
	const rowsBox = useRef<DOMElement>(null);
	const {value, cursor} = composer;
	// The rows under the top rule. The prompt's two columns are not text.
	usePane(pane, {
		rect: () => screenRect(rowsBox.current!),
		top: () => top.current,
		text: range => {
			const rows = ed.layout(value, ed.textColumns(width));
			return textOf(range, r => {
				const row = rows[r];
				return row && {parts: [{text: '  ', chrome: true}, {text: value.slice(row.start, row.end)}], join: row.nl || r === rows.length - 1 ? null : ''};
			});
		},
	});
	const rule = <Text color={c.rule}>{'─'.repeat(width)}</Text>;
	const prompt = (first: boolean) => <Text color={focused && !dim ? c.text : c.muted}>{first ? '❯ ' : '  '}</Text>;

	let body: ReactNode;
	if (value === '') {
		top.current = 0;
		body = (
			<Text wrap="truncate-end">
				{prompt(true)}
				{/* The cursor sits on the placeholder's first letter, as Claude Code's does. */}
				<Text inverse={focused} dimColor={!focused}>
					{placeholder[0]}
				</Text>
				<Text dimColor>{placeholder.slice(1)}</Text>
			</Text>
		);
	} else {
		const rows = ed.layout(value, ed.textColumns(width));
		const cursorRow = ed.rowOf(rows, cursor);
		// Keep the window where it was while the cursor stays inside it.
		let first = top.current;
		if (cursorRow < first) first = cursorRow;
		if (cursorRow >= first + maxRows) first = cursorRow - maxRows + 1;
		first = Math.max(0, Math.min(first, rows.length - maxRows));
		top.current = first;
		const ranges = ed.pasteRanges(value, composer.pastes);
		const colours = keywords ? keywordColours(value) : [];
		body = rows.slice(first, first + maxRows).map((row, k) => {
			const i = first + k;
			return (
				<Text key={i}>
					{prompt(i === 0)}
					{spans(value, row, focused && i === cursorRow ? cursor : null, ranges, colours, shifted(columnsOf(selected, i))).map((s, j) => (
						<Text key={j} inverse={s.inverse} color={s.color}>
							{s.text}
						</Text>
					))}
				</Text>
			);
		});
	}

	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			{rule}
			<Box ref={rowsBox} flexDirection="column" flexShrink={0}>
				{body}
			</Box>
			{rule}
		</Box>
	);
};
