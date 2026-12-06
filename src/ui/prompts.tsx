import {useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {AgentCommand, Approval, Question, SecretRequest} from './model.ts';
import {isCtrl, useKeys} from './keys.tsx';
import {trunc, wrapText} from './ui.tsx';

const INLINE = 5;

// Approvals and questions take the place of the input, laid out like Claude
// Code's permission prompts: a rule in the accent colour, a bold title, what
// is being asked, numbered options. Keys a prompt doesn't use (⌘K, ⌘S,
// shift+arrows…) go back to the workspace through onOther, so a waiting
// thread never traps you.

const Option = ({selected, n, label, width}: {selected: boolean; n: number; label: string; width: number}) => (
	<Text wrap="truncate-end">
		<Text color={c.accent}>{selected ? ` ${g.prompt} ` : '   '}</Text>
		<Text color={c.muted}>{`${n}. `}</Text>
		<Text color={selected ? c.accent : undefined}>{trunc(label, width - 7)}</Text>
	</Text>
);

export const ApprovalPrompt = ({
	approval,
	width,
	active,
	onAnswer,
	onOther,
}: {
	approval: Approval;
	width: number;
	active: boolean;
	onAnswer: (choice: 0 | 1 | 2) => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
	const [sel, setSel] = useState(0);
	const options = copy.approval.options;
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			// Esc is "No", as in Claude Code.
			if (key.escape) return onAnswer(2);
			if (key.upArrow) return setSel(s => Math.max(0, s - 1));
			if (key.downArrow) return setSel(s => Math.min(options.length - 1, s + 1));
			if (/^[123]$/.test(input)) return onAnswer((Number(input) - 1) as 0 | 1 | 2);
			if (key.return) onAnswer(sel as 0 | 1 | 2);
		},
		INLINE,
		active,
	);
	const title = copy.approval.titles[approval.tool] ?? copy.approval.titleOther;
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Text color={c.accent}>{'─'.repeat(width)}</Text>
			<Text color={c.accent} bold>
				{` ${title}`}
			</Text>
			{approval.reason ? <Text color={c.muted}>{` ${trunc(approval.reason, width - 2)}`}</Text> : null}
			{/* What is asked for, between dashed rules, as Claude Code shows the command. */}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{wrapText(approval.command, width - 2)
				.slice(0, 6)
				.map((l, i) => (
					<Text key={i}>{` ${l}`}</Text>
				))}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			<Text>{` ${copy.approval.question}`}</Text>
			{options.map((o, i) => (
				<Option key={o} selected={i === sel} n={i + 1} label={o} width={width} />
			))}
			<Box marginTop={1}>
				<Text color={c.muted}>{` ${copy.approval.footer}`}</Text>
			</Box>
		</Box>
	);
};

// A request can hold several questions: they're asked one after another and
// sent together. The last option hands the answer to the input.
export const QuestionPrompt = ({
	question,
	width,
	active,
	onDone,
	onOther,
	onTypeAnswer,
}: {
	question: Question;
	width: number;
	active: boolean;
	onDone: (answers: Record<string, unknown>) => void;
	onOther: (input: string, key: Key) => boolean;
	onTypeAnswer: (answersSoFar: Record<string, unknown>, questionId: string) => void;
}) => {
	const [index, setIndex] = useState(0);
	const [answers, setAnswers] = useState<Record<string, unknown>>({});
	const [sel, setSel] = useState(0);
	const item = question.items[Math.min(index, question.items.length - 1)]!;
	const labels = [...item.options.map(o => o.label), ...(item.allowCustom ? [copy.question.other] : [])];
	const choose = (i: number) => {
		if (item.allowCustom && i === item.options.length) return onTypeAnswer(answers, item.id);
		const next = {...answers, [item.id]: item.options[i]!.value};
		if (index + 1 < question.items.length) {
			setAnswers(next);
			setIndex(index + 1);
			setSel(0);
		} else onDone(next);
	};
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			if (key.upArrow) return setSel(s => Math.max(0, s - 1));
			if (key.downArrow) return setSel(s => Math.min(labels.length - 1, s + 1));
			if (/^[1-9]$/.test(input) && Number(input) <= labels.length) return choose(Number(input) - 1);
			if (key.return) choose(sel);
		},
		INLINE,
		active,
	);
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Text color={c.accent}>{'─'.repeat(width)}</Text>
			<Text wrap="truncate-end">
				<Text color={c.accent} bold>
					{` ${item.header || item.question}`}
				</Text>
				{question.items.length > 1 ? <Text color={c.muted}>{`  ${copy.question.of(index + 1, question.items.length)}`}</Text> : null}
			</Text>
			{item.header ? (
				<Box flexDirection="column" marginTop={1}>
					{wrapText(item.question, width - 2).map((l, i) => (
						<Text key={i}>{` ${l}`}</Text>
					))}
				</Box>
			) : null}
			<Box flexDirection="column" marginTop={1}>
				{labels.map((label, i) => {
					const desc = item.options[i]?.description;
					return (
						<Box key={label} flexDirection="column" flexShrink={0}>
							<Option selected={i === sel} n={i + 1} label={label} width={width} />
							{desc ? <Text color={c.muted}>{'      ' + trunc(desc, width - 7)}</Text> : null}
						</Box>
					);
				})}
			</Box>
			<Box marginTop={1}>
				<Text color={c.muted}>{` ${copy.question.footer}`}</Text>
			</Box>
		</Box>
	);
};

// T3 asking for a secret on the agent's behalf (an API token, a password). It
// is typed here and sent straight to T3: it is drawn as dots, and it never
// goes into the conversation, the input's history or anything t3tui keeps.
// Esc declines, and the agent is told.
const MASK = '•';
export const SecretPrompt = ({
	request,
	width,
	active,
	onAnswer,
	onOther,
}: {
	request: SecretRequest;
	width: number;
	active: boolean;
	onAnswer: (values: Record<string, string> | null) => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
	const [values, setValues] = useState<string[]>(() => request.fields.map(() => ''));
	const [at, setAt] = useState(0);
	const n = request.fields.length;
	const change = (fn: (v: string) => string) => setValues(vs => vs.map((v, i) => (i === at ? fn(v) : v)));
	// A secret is one line, so line breaks around a pasted one are dropped.
	const add = (text: string) => change(v => v + text.replace(/[\r\n]+/g, ''));
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			if (key.escape) return onAnswer(null);
			if (key.tab || key.downArrow) return setAt(i => (i + 1) % n);
			if (key.upArrow) return setAt(i => (i + n - 1) % n);
			if (key.return) {
				// Enter moves to the first field still empty, and saves once none is.
				const empty = values.findIndex(v => !v);
				if (empty !== -1) return setAt(empty);
				return onAnswer(Object.fromEntries(request.fields.map((f, i) => [f.name, values[i]!])));
			}
			if (isCtrl(input, key, 'u') || (key.backspace && (key.meta || key.ctrl))) return change(() => '');
			if (key.backspace) return change(v => v.slice(0, -1));
			if (input && !key.ctrl && !key.meta && !key.super) add(input);
		},
		INLINE,
		active,
		false,
		add,
	);
	const labelW = n > 1 ? Math.max(...request.fields.map(f => f.label.length)) + 2 : 0;
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Text color={c.accent}>{'─'.repeat(width)}</Text>
			<Text color={c.accent} bold wrap="truncate-end">
				{` ${request.label}`}
			</Text>
			{wrapText(request.reason, width - 2).map((l, i) => (
				<Text key={i} color={c.muted}>{` ${l}`}</Text>
			))}
			{request.url ? <Text wrap="truncate-end">{` ${request.url}`}</Text> : null}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{request.fields.map((f, i) => {
				const value = values[i]!;
				const shown = f.secret ? MASK.repeat(value.length) : value;
				const room = Math.max(4, width - 4 - labelW);
				const current = active && i === at;
				return (
					<Text key={f.name} wrap="truncate-end">
						<Text color={c.accent}>{i === at ? ` ${g.prompt} ` : '   '}</Text>
						{n > 1 ? <Text color={i === at ? undefined : c.muted}>{f.label.padEnd(labelW)}</Text> : null}
						{value ? (
							<>
								{/* The end of a long value stays in view, under the cursor. */}
								<Text>{shown.slice(-(room - 1))}</Text>
								{current ? <Text inverse> </Text> : null}
							</>
						) : (
							<>
								<Text inverse={current} dimColor>
									{(f.placeholder || copy.secret.placeholder)[0]}
								</Text>
								<Text dimColor>{trunc((f.placeholder || copy.secret.placeholder).slice(1), room - 1)}</Text>
							</>
						)}
					</Text>
				);
			})}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			<Text color={c.muted} wrap="truncate-end">{` ${copy.secret.kept}`}</Text>
			<Box marginTop={1}>
				<Text color={c.muted} wrap="truncate-end">{` ${n > 1 ? copy.secret.footerFields : copy.secret.footer}`}</Text>
			</Box>
		</Box>
	);
};

// ---------------------------------------------------------------- slash commands

// t3tui's own commands first, then the agent's (its built-ins and skills, as
// T3 lists them), without repeating a name t3tui handles itself.
export type SlashItem = {name: string; description: string; agent: boolean};

// `hidden` holds t3tui commands that don't apply right now (/unkick on a
// thread that isn't kicked, and so on).
export const slashMatches = (value: string, agent: AgentCommand[], hidden: Set<string>): SlashItem[] => {
	if (!value.startsWith('/') || value.includes(' ')) return [];
	const own = copy.slash.commands.filter(cmd => !hidden.has(cmd.name)).map(cmd => ({...cmd, agent: false}));
	const taken = new Set(own.map(cmd => cmd.name));
	const all: SlashItem[] = [...own, ...agent.map(a => ({name: `/${a.name}`, description: a.description, agent: true})).filter(a => !taken.has(a.name))];
	const q = value.slice(1).toLowerCase();
	if (!q) return all;
	const prefix = all.filter(cmd => cmd.name.slice(1).toLowerCase().startsWith(q));
	const inside = all.filter(cmd => !prefix.includes(cmd) && cmd.name.toLowerCase().includes(q));
	return [...prefix, ...inside];
};

// Rows the menu takes: each command is one line, or two when its description
// wraps, up to `max` rows.
const DESCRIPTION_LINES = 2;
const menuLayout = (items: SlashItem[], width: number) => {
	const nameWidth = Math.min(40, Math.max(16, ...items.slice(0, 40).map(i => i.name.length + 4)));
	const descWidth = Math.max(10, width - 4 - nameWidth);
	const lines = items.map(i => {
		const wrapped = wrapText(i.description.replace(/\s+/g, ' '), descWidth);
		if (wrapped.length <= DESCRIPTION_LINES) return wrapped;
		const kept = wrapped.slice(0, DESCRIPTION_LINES);
		kept[DESCRIPTION_LINES - 1] = trunc(kept[DESCRIPTION_LINES - 1]! + ' …', descWidth);
		return kept;
	});
	return {nameWidth, lines};
};

// The run of items that fits in `max` rows and keeps the selection in view.
const visibleItems = (lines: string[][], sel: number, max: number) => {
	const rows = (i: number) => Math.max(1, lines[i]!.length);
	let start = sel;
	let used = rows(sel);
	let end = sel + 1;
	while (end < lines.length && used + rows(end) <= max) used += rows(end++);
	while (start > 0 && used + rows(start - 1) <= max) used += rows(--start);
	return Array.from({length: end - start}, (_, k) => start + k);
};

// Above the input, as Claude Code draws its command menu: the selected command
// in the accent colour, the rest grey, descriptions in a second column.
export const SlashMenu = ({items, sel, width, max}: {items: SlashItem[]; sel: number; width: number; max: number}) => {
	const {nameWidth, lines} = menuLayout(items, width);
	return (
		<Box flexDirection="column" flexShrink={0} width={width}>
			{visibleItems(lines, sel, max).map(i => {
				const cmd = items[i]!;
				const colour = i === sel ? c.accent : c.muted;
				const desc = lines[i]!.length ? lines[i]! : [''];
				return (
					<Box key={cmd.name} flexDirection="column" flexShrink={0}>
						{desc.map((d, k) => (
							<Text key={k} color={colour} wrap="truncate-end">
								{k === 0 ? `  ${i === sel ? g.prompt : ' '} ${cmd.name.padEnd(nameWidth - 2)}` : ' '.repeat(nameWidth + 2)}
								{d}
							</Text>
						))}
					</Box>
				);
			})}
		</Box>
	);
};
