import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {useEffect, useState} from 'react';
import {Box, Text} from 'ink';
import stringWidth from 'string-width';
import {c} from './theme.ts';
import {counts, windowName, type Thread, type ThreadDetail, type Usage, type UsageWindow} from './model.ts';
import {bar, pctColor} from './ui.tsx';

// The statusline is your own ~/.claude/statusline.sh, fed the same JSON Claude
// Code gives it: the model and effort, the folder, repo and worktree, the
// session name, how full the context window is, and the usage windows. It also
// gets the machine the thread works on, which Claude Code doesn't send. Only
// the windows that count the current thread's model go in (⌘U shows every
// agent's), as the script's 5h and 7d windows; a window T3 doesn't report is
// left out, as Claude Code leaves it out. An Antigravity thread's are its
// model group's (Gemini, or Claude and GPT). The script's third line, the
// full-width colour band, is left out.
//
// Claude Code's JSON has no place for a model's own weekly limit (Fable has
// one, separate from the limit across all models), so the script can't show
// it. When the thread's model has one, t3tui draws it after the script's
// second line, in the script's own style: "7d Fable ▓░░░░░░░░░ 14%".
//
// The statusline sits under the conversation, beside the thread list, so it
// is often narrower than the window. The thread's title is the one part of
// the second line that can be any length, so when that line doesn't fit, the
// script is run again with the title shortened by what was over, which keeps
// the context and usage figures after it on screen.
export const STATUS_HEIGHT = 2;
const SCRIPT = join(homedir(), '.claude', 'statusline.sh');
const REFRESH_MS = 10_000;
// A shortened title keeps at least this many columns of itself.
const MIN_TITLE = 4;

// A text cut to a number of terminal columns, ending in … when anything was
// cut. Counted in columns and cut between whole characters, since a title can
// hold wide characters (CJK, emoji) that take two columns each.
const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const fitColumns = (text: string, columns: number) => {
	if (stringWidth(text) <= columns) return text;
	let out = '';
	let used = 1; // the …
	for (const {segment} of graphemes.segment(text)) {
		const w = stringWidth(segment);
		if (used + w > columns) break;
		out += segment;
		used += w;
	}
	return `${out}…`;
};

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const shownWidth = (line: string) => stringWidth(line.replace(ANSI, ''));

// The thread's windows, each only when T3 reports one that counts its model:
// its agent's 5-hour one, its 7-day one (the one for every model, or else its
// model group's), and a 7-day one for its model alone beside that.
export const windowsOf = (thread: Pick<Thread, 'provider' | 'modelId'>, usage: Usage) => {
	const mine = (usage.find(u => u.provider === thread.provider)?.windows ?? []).filter(w => counts(w, thread.modelId));
	const five = mine.find(w => w.label === '5h');
	const week = mine.find(w => w.label === '7d' && w.model === null) ?? mine.find(w => w.label === '7d');
	const own = mine.find(w => w.label === '7d' && w !== week);
	return {five, week, own};
};

const scriptInput = (thread: Thread, title: string, context: ThreadDetail['context'], five: UsageWindow | undefined, week: UsageWindow | undefined, local: boolean) => {
	return JSON.stringify({
		model: {display_name: thread.model},
		effort: thread.effort ? {level: thread.effort} : undefined,
		workspace: {
			current_dir: thread.cwd,
			repo: {name: thread.projectName},
			// Not in Claude Code's JSON: the machine the thread works on, as T3
			// names it. The script shows a machine only when this gives one,
			// since the machine it runs on is often not the thread's.
			machine: thread.machineName,
			// The worktree of a thread on another machine isn't on this disk, so
			// the script can't ask git; the branch comes from T3 instead.
			...(local || !thread.branch ? {} : {git_branch: thread.branch}),
		},
		worktree: thread.worktree ? {path: thread.worktree} : undefined,
		session_name: title,
		rate_limits: {
			...(five ? {five_hour: {used_percentage: five.usedPct}} : {}),
			...(week ? {seven_day: {used_percentage: week.usedPct}} : {}),
		},
		// The script shows the tokens in use against the window's size, so it
		// gets this only when T3 knows both.
		context_window:
			context && context.max ? {used_percentage: Math.round((context.used / context.max) * 100), total_input_tokens: context.used, context_window_size: context.max} : undefined,
	});
};

const runScript = (input: string): Promise<string[]> =>
	new Promise((resolve, reject) => {
		const child = execFile(SCRIPT, {timeout: 5000}, (err, stdout, stderr) => {
			if (err) return reject(new Error(`statusline.sh failed: ${(stderr || err.message).trim().split('\n')[0]}`));
			resolve(stdout.replace(/\n$/, '').split('\n').slice(0, STATUS_HEIGHT));
		});
		child.stdin?.end(input);
	});

export const StatusLine = ({thread, context, usage, local, width}: {thread: Thread; context: ThreadDetail['context']; usage: Usage; local: boolean; width: number}) => {
	const {five, week, own} = windowsOf(thread, usage);
	// What t3tui adds after the script's second line.
	const ownText = own ? `  ${windowName(own)} ${bar(own.usedPct)} ${own.usedPct}%` : '';
	// Two columns of indent, as Claude Code places it.
	const room = width - 2 - ownText.length;
	const input = scriptInput(thread, thread.title, context, five, week, local);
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
		runScript(input)
			.then(out => {
				const over = shownWidth(out[STATUS_HEIGHT - 1] ?? '') - room;
				const titleWidth = stringWidth(thread.title);
				if (over <= 0 || titleWidth <= MIN_TITLE) return out;
				return runScript(scriptInput(thread, fitColumns(thread.title, Math.max(MIN_TITLE, titleWidth - over)), context, five, week, local));
			})
			.then(
				out => {
					if (!live) return;
					setError(null);
					setLines(out);
				},
				(e: Error) => live && setError(e.message),
			);
		return () => {
			live = false;
		};
	}, [input, room, tick]);

	return (
		<Box flexDirection="column" width={width} height={STATUS_HEIGHT} overflow="hidden" flexShrink={0} paddingLeft={2}>
			{error ? (
				<Text color={c.err} wrap="truncate-end">
					{error}
				</Text>
			) : (
				lines.map((l, i) => (
					<Text key={i} wrap="truncate-end">
						{l}
						{own && i === STATUS_HEIGHT - 1 ? (
							<>
								{'  '}
								<Text color="gray">{windowName(own)}</Text> <Text color={pctColor(own.usedPct)}>{`${bar(own.usedPct)} ${own.usedPct}%`}</Text>
							</>
						) : null}
					</Text>
				))
			)}
		</Box>
	);
};
