import type {ReactElement} from 'react';
import {Text} from 'ink';
import {c} from './theme.ts';
import {trunc, wrapText} from './ui.tsx';

// Enough Markdown for agent replies, drawn the way Claude Code does: headings
// and **bold** in bold, `code` in the accent colour, fenced blocks unwrapped in
// grey, bullets as •, links as their text. Styling carries across wrapped
// lines, so a bold phrase split by the wrap stays bold.

type Span = {text: string; bold: boolean; code: boolean; link: boolean};

const inline = (line: string, state: {bold: boolean; code: boolean}): Span[] => {
	const spans: Span[] = [];
	let buf = '';
	const flush = (link = false) => {
		if (buf) spans.push({text: buf, bold: state.bold, code: state.code, link});
		buf = '';
	};
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		if (ch === '`') {
			flush();
			state.code = !state.code;
			continue;
		}
		if (!state.code && ch === '*' && line[i + 1] === '*') {
			flush();
			state.bold = !state.bold;
			i++;
			continue;
		}
		if (!state.code && ch === '[') {
			const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(line.slice(i));
			if (m) {
				flush();
				buf = m[1]!;
				flush(true);
				i += m[0].length - 1;
				continue;
			}
		}
		buf += ch;
	}
	flush();
	return spans;
};

const Line = ({spans, prefix, bold}: {spans: Span[]; prefix?: string; bold?: boolean}) => (
	<Text bold={bold}>
		{prefix ? <Text color={c.muted}>{prefix}</Text> : null}
		{spans.map((s, i) => (
			<Text key={i} bold={s.bold || bold} color={s.code ? c.accent : undefined} underline={s.link}>
				{s.text}
			</Text>
		))}
	</Text>
);

// Markdown links count only their text towards the width.
const visible = (line: string) => line.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1');

export const Markdown = ({text, width}: {text: string; width: number}) => {
	const out: ReactElement[] = [];
	let fence = false;
	let key = 0;
	for (const raw of text.split('\n')) {
		if (/^\s*```/.test(raw)) {
			fence = !fence;
			continue;
		}
		if (fence) {
			out.push(
				<Text key={key++} color={c.muted}>
					{'  ' + trunc(raw, width - 2)}
				</Text>,
			);
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
		const bullet = /^(\s*)[-*]\s+(.*)$/.exec(raw);
		const numbered = /^(\s*)(\d+\.)\s+(.*)$/.exec(raw);
		const quote = /^>\s?(.*)$/.exec(raw);
		const state = {bold: false, code: false};
		if (/^\s*(---|\*\*\*|___)\s*$/.test(raw)) {
			out.push(
				<Text key={key++} color={c.rule}>
					{'─'.repeat(Math.min(width, 40))}
				</Text>,
			);
		} else if (heading) {
			for (const l of wrapText(heading[2]!, width)) out.push(<Line key={key++} spans={inline(l, state)} bold />);
		} else if (bullet || numbered) {
			const indent = (bullet ? bullet[1]! : numbered![1]!).length;
			const marker = bullet ? '• ' : `${numbered![2]} `;
			const body = bullet ? bullet[2]! : numbered![3]!;
			const lead = ' '.repeat(indent) + marker;
			wrapText(body, Math.max(10, width - lead.length)).forEach((l, i) =>
				out.push(<Line key={key++} prefix={i === 0 ? lead : ' '.repeat(lead.length)} spans={inline(l, state)} />),
			);
		} else if (quote) {
			for (const l of wrapText(quote[1]!, width - 2)) out.push(<Line key={key++} prefix="│ " spans={inline(l, state).map(s => ({...s}))} />);
		} else if (raw.trim() === '') {
			out.push(<Text key={key++}> </Text>);
		} else {
			// Wrap on the visible text, then style each wrapped line.
			const wrapped = visible(raw) === raw ? wrapText(raw, width) : [raw];
			for (const l of wrapped) out.push(<Line key={key++} spans={inline(l, state)} />);
		}
	}
	return <>{out}</>;
};
