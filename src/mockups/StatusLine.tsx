import {useMemo} from 'react';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {Box, Text} from 'ink';
import {c, g, hashColor, xterm256} from './theme.ts';
import {projectById, usage, type Thread} from './data.ts';
import {bar, fmtTokens, pctColor} from './ui.tsx';

// Variants:
//   inline  what was decided: the statusline.sh layout, with Codex and agy
//           usage (passed in by the TUI) appended to line 2
//   line    the same, with all usage moved to a line of its own
//   compact one line plus the colour band
//   script  exactly what statusline.sh prints today (Claude usage only)
//   live    runs the real ~/.claude/statusline.sh on fake JSON
export type StatusVariant = 'inline' | 'line' | 'compact' | 'script' | 'live';
export const statusHeight = (v: StatusVariant) => (v === 'compact' ? 2 : v === 'line' ? 4 : 3);

type Seg = {text: string; color?: string; bold?: boolean};

const usageSeg = (label: string, pct: number, width = 10): Seg[] => [
	{text: `${label} `, color: c.muted},
	{text: bar(pct, width), color: pctColor(pct)},
	{text: ` ${pct}%`, color: pctColor(pct)},
];

const Row = ({segs, width}: {segs: Seg[]; width: number}) => (
	<Box width={width} flexShrink={0}>
		<Text wrap="truncate-end">
			{segs.map((s, i) => (
				<Text key={i} color={s.color} bold={s.bold}>
					{s.text}
				</Text>
			))}
		</Text>
	</Box>
);

const Band = ({thread, width}: {thread: Thread; width: number}) => (
	<Box width={width} flexShrink={0}>
		<Text backgroundColor={hashColor(thread.title)}>{' '.repeat(width)}</Text>
	</Box>
);

const LiveScript = ({thread, width}: {thread: Thread; width: number}) => {
	const lines = useMemo(() => {
		const script = join(homedir(), '.claude', 'statusline.sh');
		if (!existsSync(script)) return [`statusline.sh not found at ${script}`];
		const project = projectById(thread.projectId);
		const json = {
			model: {display_name: thread.model},
			effort: {level: thread.effort},
			workspace: {current_dir: `/mockup/${project.name}`, repo: {name: project.name}},
			worktree: thread.worktree ? {path: thread.worktree} : undefined,
			session_name: thread.title,
			rate_limits: {five_hour: {used_percentage: usage.claude.fiveHour}, seven_day: {used_percentage: usage.claude.week}},
			context_window: {
				used_percentage: Math.round((thread.ctxUsed / thread.ctxMax) * 100),
				total_input_tokens: thread.ctxUsed,
				context_window_size: thread.ctxMax,
			},
		};
		const out = execFileSync(script, {input: JSON.stringify(json), encoding: 'utf8'});
		// The band line ends in "erase to end of line", which Ink can't colour; pad it instead.
		return out
			.replace(/\n$/, '')
			.split('\n')
			.map(l => l.replace('\u001b[K', ' '.repeat(width)));
	}, [thread, width]);
	return (
		<Box flexDirection="column" width={width} height={3} overflow="hidden" flexShrink={0}>
			{lines.map((l, i) => (
				<Text key={i} wrap="truncate-end">
					{l}
				</Text>
			))}
		</Box>
	);
};

export const StatusLine = ({thread, width, variant}: {thread: Thread; width: number; variant: StatusVariant}) => {
	if (variant === 'live') return <LiveScript thread={thread} width={width} />;
	const project = projectById(thread.projectId);
	const dirty = thread.status !== 'settled';
	const ctxPct = Math.round((thread.ctxUsed / thread.ctxMax) * 100);
	const line1: Seg[] = [
		{text: g.block, color: xterm256(39)}, // statusline.sh: 38;5;39
		{text: ` ${project.name}`, color: c.repo, bold: true},
		{text: ' on ', color: c.faint},
		{text: thread.branch, color: c.branch, bold: true},
		...(dirty ? [{text: ' ●', color: c.warn}] : []),
		...(thread.worktree
			? [
					{text: `   ${g.worktree} `, color: c.faint},
					{text: thread.worktree, color: hashColor(thread.worktree)},
				]
			: []),
		{text: `   ${project.machine}`, color: c.muted},
	];
	const model: Seg[] = [{text: `${g.model} ${thread.model}·${thread.effort}`, color: c.model}];
	const session: Seg[] = [
		{text: `  ${g.session} `, color: c.faint},
		{text: thread.title.length > 30 ? thread.title.slice(0, 29) + '…' : thread.title, color: hashColor(thread.title)},
	];
	const ctx: Seg[] = [
		{text: '  ctx ', color: c.muted},
		{text: `${fmtTokens(thread.ctxUsed)}/${fmtTokens(thread.ctxMax)}`, color: pctColor(ctxPct)},
	];
	const claude: Seg[] = [{text: '  '}, ...usageSeg('5h', usage.claude.fiveHour), {text: '  '}, ...usageSeg('7d', usage.claude.week)];
	const others: Seg[] = [
		{text: '  │ ', color: c.faint},
		...usageSeg('codex 7d', usage.codex.week, 5),
		{text: '  '},
		...usageSeg('agy 5h', usage.agy.fiveHour, 5),
		{text: '  '},
		...usageSeg('7d', usage.agy.week, 5),
	];

	if (variant === 'compact') {
		const n = (label: string, v: string, color: string): Seg[] => [
			{text: `  ${label} `, color: c.muted},
			{text: v, color},
		];
		return (
			<Box flexDirection="column" flexShrink={0}>
				<Row
					width={width}
					segs={[
						// The thread header already shows the model and effort, so the
						// compact line leaves them out to fit 100 columns.
						...line1.slice(0, dirty ? 5 : 4),
						...ctx,
						...n('claude', `${usage.claude.fiveHour}/${usage.claude.week}%`, pctColor(usage.claude.week)),
						...n('codex', `${usage.codex.week}%`, pctColor(usage.codex.week)),
						...n('agy', `${usage.agy.fiveHour}/${usage.agy.week}%`, pctColor(usage.agy.week)),
					]}
				/>
				<Band thread={thread} width={width} />
			</Box>
		);
	}
	if (variant === 'line') {
		return (
			<Box flexDirection="column" flexShrink={0}>
				<Row width={width} segs={line1} />
				<Row width={width} segs={[...model, ...ctx]} />
				<Row
					width={width}
					segs={[
						{text: 'claude ', color: c.claude},
						...usageSeg('5h', usage.claude.fiveHour),
						{text: '  '},
						...usageSeg('7d', usage.claude.week),
						{text: '    codex ', color: c.codex},
						...usageSeg('7d', usage.codex.week),
						{text: '    agy ', color: c.agy},
						...usageSeg('5h', usage.agy.fiveHour),
						{text: '  '},
						...usageSeg('7d', usage.agy.week),
					]}
				/>
				<Band thread={thread} width={width} />
			</Box>
		);
	}
	return (
		<Box flexDirection="column" flexShrink={0}>
			<Row width={width} segs={variant === 'script' ? line1.slice(0, -1) : line1} />
			<Row width={width} segs={variant === 'script' ? [...model, ...session, ...ctx, ...claude] : [...model, ...ctx, ...claude, ...others]} />
			<Band thread={thread} width={width} />
		</Box>
	);
};
