import {useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Approval, Question} from './data.ts';
import {useKeys} from './keys.tsx';
import {pad, trunc} from './ui.tsx';

const INLINE = 5;

// Shown in place of the composer, the way Claude Code asks for permission.
// Keys the prompt doesn't use (^K, ^S, shift+arrows…) go back to the workspace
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
	const tool = approval.command.split(' ')[0]!;
	const options = copy.approval.options(tool);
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
			<Text> </Text>
			<Box paddingX={2} flexDirection="column">
				<Text bold>
					{approval.command}
				</Text>
				<Text color={c.muted}>{approval.reason}</Text>
				<Text color={c.faint}>in {approval.cwd}</Text>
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
export const approvalHeight = 11;

export const QuestionPrompt = ({
	question,
	width,
	active,
	onAnswer,
	onOther,
}: {
	question: Question;
	width: number;
	active: boolean;
	onAnswer: (answer: string) => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
	const options = [...question.options.map(o => o.label), copy.question.other];
	const [sel, setSel] = useState(0);
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			if (key.upArrow) return setSel(s => Math.max(0, s - 1));
			if (key.downArrow) return setSel(s => Math.min(options.length - 1, s + 1));
			if (/^[1-9]$/.test(input) && Number(input) <= options.length) return onAnswer(options[Number(input) - 1]!);
			if (key.return) onAnswer(options[sel]!);
		},
		INLINE,
		active,
	);
	return (
		<Box width={width} flexShrink={0} borderStyle="round" borderColor={active ? c.attention : c.rule} flexDirection="column" paddingX={1}>
			<Text>
				<Text color={c.attention} inverse>
					{` ${question.header} `}
				</Text>
				<Text bold>
					{'  '}
					{question.question}
				</Text>
			</Text>
			<Text> </Text>
			{options.map((label, i) => {
				const desc = question.options[i]?.description;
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
export const questionHeight = (q: Question) => 4 + q.options.length * 2 + 1;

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
							{pad(cmd.name, 14)}
						</Text>
						<Text color={selected ? c.text : c.muted}>{cmd.description}</Text>
						{cmd.custom ? <Text color={c.faint}>{`  ${copy.slash.customTag}`}</Text> : null}
					</Text>
				);
			})}
		</Box>
	);
};
