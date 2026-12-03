import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {useEffect, useState} from 'react';
import {Box, Text} from 'ink';
import {c} from './theme.ts';
import type {Thread, Usage} from './model.ts';

// The statusline is your own ~/.claude/statusline.sh, fed the same JSON Claude
// Code gives it. Only the current thread's agent's usage goes in, as the
// script's 5h and 7d windows (⌘U shows every agent). The script's third line,
// the full-width colour band, is left out.
export const STATUS_HEIGHT = 2;
const SCRIPT = join(homedir(), '.claude', 'statusline.sh');
const REFRESH_MS = 10_000;

const scriptInput = (thread: Thread, usage: Usage, local: boolean) => {
	const mine = usage.find(u => u.provider === thread.provider);
	const win = (label: string) => mine?.windows.find(w => w.label === label);
	const five = win('5h');
	const week = win('7d');
	return JSON.stringify({
		model: {display_name: thread.model},
		effort: thread.effort ? {level: thread.effort} : undefined,
		workspace: {
			current_dir: thread.cwd,
			repo: {name: thread.projectName},
			// The worktree of a thread on another machine isn't on this disk, so
			// the script can't ask git; the branch comes from T3 instead.
			...(local || !thread.branch ? {} : {git_branch: thread.branch}),
		},
		worktree: thread.worktree ? {path: thread.worktree} : undefined,
		session_name: thread.title,
		rate_limits: {
			...(five ? {five_hour: {used_percentage: five.usedPct}} : {}),
			...(week ? {seven_day: {used_percentage: week.usedPct}} : {}),
		},
		context_window:
			thread.ctxUsed !== null && thread.ctxMax !== null
				? {used_percentage: Math.round((thread.ctxUsed / thread.ctxMax) * 100), total_input_tokens: thread.ctxUsed, context_window_size: thread.ctxMax}
				: undefined,
	});
};

export const StatusLine = ({thread, usage, local, width}: {thread: Thread; usage: Usage; local: boolean; width: number}) => {
	const input = scriptInput(thread, usage, local);
	const [lines, setLines] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [tick, setTick] = useState(0);

	useEffect(() => {
		const id = setInterval(() => setTick(t => t + 1), REFRESH_MS);
		return () => clearInterval(id);
	}, []);

	useEffect(() => {
		if (!existsSync(SCRIPT)) {
			setError(`No statusline: ${SCRIPT} doesn't exist on this machine`);
			return;
		}
		let live = true;
		const child = execFile(SCRIPT, {timeout: 5000}, (err, stdout, stderr) => {
			if (!live) return;
			if (err) {
				setError(`statusline.sh failed: ${(stderr || err.message).trim().split('\n')[0]}`);
				return;
			}
			setError(null);
			setLines(stdout.replace(/\n$/, '').split('\n').slice(0, STATUS_HEIGHT));
		});
		child.stdin?.end(input);
		return () => {
			live = false;
		};
	}, [input, tick]);

	return (
		// Indented two columns, as Claude Code places it.
		<Box flexDirection="column" width={width} height={STATUS_HEIGHT} overflow="hidden" flexShrink={0} paddingLeft={2}>
			{error ? (
				<Text color={c.err} wrap="truncate-end">
					{error}
				</Text>
			) : (
				lines.map((l, i) => (
					<Text key={i} wrap="truncate-end">
						{l}
					</Text>
				))
			)}
		</Box>
	);
};
