import type {ReactElement} from 'react';
import {Box, Text} from 'ink';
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

// ---- tables

const isRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const cellsOf = (line: string) =>
	line
		.trim()
		.replace(/^\|/, '')
		.replace(/\|$/, '')
		.split('|')
		.map(cell => cell.trim());
// What a cell shows once its **bold** and `code` markers are drawn as styles.
const shown = (cell: string) => visible(cell).replace(/\*\*|`/g, '');

// A Markdown table drawn with box lines, its header bold. Columns that don't
// fit are narrowed from the widest down, and their cells end in …
const Table = ({rows, width}: {rows: string[][]; width: number}) => {
	const cols = Math.max(...rows.map(r => r.length));
	const widths = Array.from({length: cols}, (_, i) => Math.max(1, ...rows.map(r => shown(r[i] ?? '').length)));
	const room = width - (cols * 3 + 1);
	while (widths.reduce((a, b) => a + b, 0) > room && Math.max(...widths) > 3) widths[widths.indexOf(Math.max(...widths))]!--;
	const line = (l: string, m: string, r: string) => (
		<Text color={c.muted}>{l + widths.map(w => '─'.repeat(w + 2)).join(m) + r}</Text>
	);
	const row = (r: string[], header: boolean, k: number) => (
		<Text key={k}>
			{widths.map((w, i) => {
				const cell = r[i] ?? '';
				const fits = shown(cell).length <= w;
				return (
					<Text key={i}>
						<Text color={c.muted}>{i === 0 ? '│ ' : ' │ '}</Text>
						{fits ? <Line spans={inline(cell, {bold: false, code: false})} bold={header} /> : <Text bold={header}>{trunc(shown(cell), w)}</Text>}
						<Text>{' '.repeat(Math.max(0, w - Math.min(w, shown(cell).length)))}</Text>
					</Text>
				);
			})}
			<Text color={c.muted}>{' │'}</Text>
		</Text>
	);
	return (
		<>
			{line('┌', '┬', '┐')}
			{row(rows[0]!, true, 0)}
			{line('├', '┼', '┤')}
			{rows.slice(1).map((r, k) => row(r, false, k + 1))}
			{line('└', '┴', '┘')}
		</>
	);
};

export const Markdown = ({text, width}: {text: string; width: number}) => {
	const out: ReactElement[] = [];
	let fence = false;
	let key = 0;
	const all = text.split('\n');
	for (let n = 0; n < all.length; n++) {
		const raw = all[n]!;
		// A header row followed by a |---| divider starts a table.
		if (!fence && isRow(raw) && isDivider(all[n + 1] ?? '')) {
			const rows = [cellsOf(raw)];
			n += 2;
			while (n < all.length && isRow(all[n]!)) rows.push(cellsOf(all[n++]!));
			n--;
			out.push(
				<Box key={key++} flexDirection="column" flexShrink={0}>
					<Table rows={rows} width={width} />
				</Box>,
			);
			continue;
		}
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
