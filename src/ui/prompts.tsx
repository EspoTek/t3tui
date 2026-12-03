import {useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Approval, Question} from './model.ts';
import {useKeys} from './keys.tsx';
import {pad, trunc} from './ui.tsx';

const INLINE = 5;

// Keys a prompt doesn't use (⌘K, ⌘S, shift+arrows…) go back to the workspace
// through onOther, so a waiting thread never traps you.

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
	const options = copy.approval.options();
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			if (key.upArrow) return setSel(s => Math.max(0, s - 1));
			if (key.downArrow) return setSel(s => Math.min(options.length - 1, s + 1));
			if (/^[123]$/.test(input)) return onAnswer((Number(input) - 1) as 0 | 1 | 2);
			if (key.return) onAnswer(sel as 0 | 1 | 2);
		},
		INLINE,
		active,
	);
	return (
		<Box width={width} flexShrink={0} borderStyle="round" borderColor={active ? c.attention : c.rule} flexDirection="column" paddingX={1}>
			<Text color={c.attention} bold>
				{copy.approval.title}
			</Text>
			<Box paddingX={2} flexDirection="column" marginTop={1}>
				<Text bold wrap="truncate-end">
					{trunc(approval.command, width - 8)}
				</Text>
				{approval.reason ? <Text color={c.muted}>{trunc(approval.reason, width - 8)}</Text> : null}
				{approval.cwd ? <Text color={c.faint}>in {trunc(approval.cwd, width - 11)}</Text> : null}
			</Box>
			<Text> </Text>
			{options.map((o, i) => (
				<Text key={o} color={i === sel ? c.accent : c.text}>
					{i === sel ? `${g.arrow} ` : '  '}
					{i + 1}. {o}
				</Text>
			))}
		</Box>
	);
};
export const approvalHeight = (a: Approval) => 9 + (a.reason ? 1 : 0) + (a.cwd ? 1 : 0);

// A request can hold several questions: they're asked one after another and
// sent together. "Other" hands the answer to the composer.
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
		<Box width={width} flexShrink={0} borderStyle="round" borderColor={active ? c.attention : c.rule} flexDirection="column" paddingX={1}>
			<Text wrap="truncate-end">
				{item.header ? (
					<Text color={c.attention} inverse>
						{` ${item.header} `}
					</Text>
				) : null}
				<Text bold>
					{item.header ? '  ' : ''}
					{item.question}
				</Text>
				{question.items.length > 1 ? <Text color={c.faint}>{`  (${index + 1} of ${question.items.length})`}</Text> : null}
			</Text>
			<Text> </Text>
			{labels.map((label, i) => {
				const desc = item.options[i]?.description;
				return (
					<Box key={label} flexDirection="column" flexShrink={0}>
						<Text color={i === sel ? c.accent : c.text} bold={i === sel}>
							{i === sel ? `${g.arrow} ` : '  '}
							{i + 1}. {label}
						</Text>
						{desc ? <Text color={c.muted}>{'     ' + trunc(desc, width - 9)}</Text> : null}
					</Box>
				);
			})}
		</Box>
	);
};
export const questionHeight = (q: Question) => {
	const item = q.items[0]!;
	return 4 + item.options.length + item.options.filter(o => o.description).length + (item.allowCustom ? 1 : 0);
};

export type SlashCommand = (typeof copy.slash.commands)[number];

export const slashMatches = (value: string): SlashCommand[] => {
	if (!value.startsWith('/') || value.includes(' ')) return [];
	return copy.slash.commands.filter(cmd => cmd.name.startsWith(value) || (value.length > 1 && cmd.name.includes(value.slice(1))));
};

// Listed under the composer like Claude Code's command menu.
export const SlashMenu = ({items, sel, width, rows}: {items: SlashCommand[]; sel: number; width: number; rows: number}) => {
	const start = Math.max(0, Math.min(sel - rows + 1, items.length - rows));
	return (
		<Box flexDirection="column" flexShrink={0} width={width} paddingX={1}>
			{items.slice(start, start + rows).map((cmd, i) => {
				const selected = start + i === sel;
				return (
					<Text key={cmd.name} wrap="truncate-end">
						<Text color={selected ? c.accent : c.text} bold={selected}>
							{pad(cmd.name, 12)}
						</Text>
						<Text color={selected ? c.text : c.muted}>{cmd.description}</Text>
						{cmd.custom ? <Text color={c.faint}>{`  ${copy.slash.customTag}`}</Text> : null}
					</Text>
				);
			})}
		</Box>
	);
};
