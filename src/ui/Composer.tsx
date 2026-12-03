import {useReducer, useRef} from 'react';
import {Box, Text, type Key} from 'ink';
import {c} from './theme.ts';
import {copy} from './copy.ts';

// The composer keeps everything in memory only: a stack of snapshots taken
// before anything destructive (clear, delete word, a run of backspaces), so
// ^Z can bring text back. Nothing is ever written to disk, since prompts can
// hold secrets.

type State = {
	value: string;
	cursor: number;
	snapshots: string[];
	history: string[];
	historyIndex: number | null;
	lastOp: 'type' | 'delete' | null;
	notice: string | null;
};

export type ComposerResult = {type: 'submit'; text: string} | {type: 'handled'} | {type: 'unhandled'};

export const useComposer = (initial = '', history: string[] = []) => {
	const st = useRef<State>({
		value: initial,
		cursor: initial.length,
		snapshots: [],
		history,
		historyIndex: null,
		lastOp: null,
		notice: null,
	});
	const [, force] = useReducer((x: number) => x + 1, 0);
	const update = (patch: Partial<State>) => {
		Object.assign(st.current, patch);
		force();
	};
	const snapshot = () => {
		const s = st.current;
		if (s.value && s.snapshots.at(-1) !== s.value) s.snapshots.push(s.value);
	};

	const clear = (withNotice: boolean) => {
		const n = st.current.value.length;
		if (!n) return;
		snapshot();
		update({value: '', cursor: 0, lastOp: null, historyIndex: null, notice: withNotice ? copy.composer.cleared(n) : null});
	};

	const set = (value: string) => update({value, cursor: value.length, historyIndex: null, notice: null});

	const handle = (input: string, key: Key): ComposerResult => {
		const s = st.current;
		const {value, cursor} = s;

		if (key.ctrl && input === 'z') {
			const prev = s.snapshots.pop();
			if (prev === undefined) {
				update({notice: copy.composer.nothingToRestore});
				return {type: 'handled'};
			}
			update({value: prev, cursor: prev.length, lastOp: null, notice: copy.composer.restored(prev.length)});
			return {type: 'handled'};
		}
		if (key.ctrl && input === 'u') {
			clear(true);
			return {type: 'handled'};
		}
		if (key.ctrl && input === 'w') {
			if (!cursor) return {type: 'handled'};
			snapshot();
			const before = value.slice(0, cursor).replace(/\S+\s*$/, '');
			update({value: before + value.slice(cursor), cursor: before.length, lastOp: null, notice: null});
			return {type: 'handled'};
		}
		if (key.ctrl && input === 'a') {
			update({cursor: value.lastIndexOf('\n', cursor - 1) + 1});
			return {type: 'handled'};
		}
		if (key.ctrl && input === 'e') {
			const nl = value.indexOf('\n', cursor);
			update({cursor: nl === -1 ? value.length : nl});
			return {type: 'handled'};
		}
		if (key.return) {
			if (value[cursor - 1] === '\\') {
				const v = value.slice(0, cursor - 1) + '\n' + value.slice(cursor);
				update({value: v, cursor, lastOp: 'type', notice: null});
				return {type: 'handled'};
			}
			if (!value.trim()) return {type: 'handled'};
			const text = value;
			s.history.push(text);
			update({value: '', cursor: 0, snapshots: [], historyIndex: null, lastOp: null, notice: null});
			return {type: 'submit', text};
		}
		if (key.backspace || key.delete) {
			if (!cursor) return {type: 'handled'};
			if (s.lastOp !== 'delete') snapshot();
			update({value: value.slice(0, cursor - 1) + value.slice(cursor), cursor: cursor - 1, lastOp: 'delete', notice: null});
			return {type: 'handled'};
		}
		if (key.leftArrow) {
			update({cursor: Math.max(0, cursor - 1)});
			return {type: 'handled'};
		}
		if (key.rightArrow) {
			update({cursor: Math.min(value.length, cursor + 1)});
			return {type: 'handled'};
		}
		if ((key.upArrow || key.downArrow) && !key.shift && !value.includes('\n')) {
			if (!value && key.downArrow && s.historyIndex === null) return {type: 'unhandled'};
			if (value && s.historyIndex === null) return {type: 'unhandled'};
			const h = s.history;
			if (!h.length) return {type: 'handled'};
			let i = s.historyIndex ?? h.length;
			i = key.upArrow ? Math.max(0, i - 1) : i + 1;
			if (i >= h.length) {
				update({value: '', cursor: 0, historyIndex: null});
				return {type: 'handled'};
			}
			update({value: h[i]!, cursor: h[i]!.length, historyIndex: i});
			return {type: 'handled'};
		}
		if (key.ctrl || key.meta || key.escape || key.tab || key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
			return {type: 'unhandled'};
		}
		if (input) {
			const text = input.replace(/\r\n?/g, '\n');
			update({
				value: value.slice(0, cursor) + text + value.slice(cursor),
				cursor: cursor + text.length,
				lastOp: 'type',
				historyIndex: null,
				notice: null,
			});
			return {type: 'handled'};
		}
		return {type: 'unhandled'};
	};

	return {
		get value() {
			return st.current.value;
		},
		get cursor() {
			return st.current.cursor;
		},
		get notice() {
			return st.current.notice;
		},
		setNotice: (notice: string | null) => update({notice}),
		handle,
		clear,
		set,
	};
};

export type Composer = ReturnType<typeof useComposer>;

// Rows the composer needs for its current text at this width: the text plus
// the rule above and below it.
export const composerHeight = (value: string, width: number) => {
	const inner = Math.max(10, width - 2);
	const rows = (value || ' ').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length + 1) / inner)), 0);
	return Math.min(rows, 8) + 2;
};

// Claude Code's input: a ❯ prompt between two horizontal rules.
export const ComposerView = ({composer, width, focused, placeholder}: {composer: Composer; width: number; focused: boolean; placeholder: string}) => {
	const {value, cursor} = composer;
	const lines = value.split('\n');
	const rule = <Text color={c.rule}>{'─'.repeat(width)}</Text>;
	const prompt = (first: boolean) => <Text color={focused ? c.text : c.muted}>{first ? '❯ ' : '  '}</Text>;
	let offset = 0;
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			{rule}
			{value === '' ? (
				<Text wrap="truncate-end">
					{prompt(true)}
					{focused ? <Text inverse> </Text> : <Text> </Text>}
					<Text color={c.faint}>{placeholder}</Text>
				</Text>
			) : (
				lines.map((line, i) => {
					const start = offset;
					offset += line.length + 1;
					const at = cursor - start;
					const hasCursor = focused && at >= 0 && at <= line.length;
					return (
						<Text key={i}>
							{prompt(i === 0)}
							{hasCursor ? (
								<>
									<Text>{line.slice(0, at)}</Text>
									<Text inverse>{line[at] ?? ' '}</Text>
									<Text>{line.slice(at + 1)}</Text>
								</>
							) : (
								<Text>{line}</Text>
							)}
						</Text>
					);
				})
			)}
			{rule}
		</Box>
	);
};
