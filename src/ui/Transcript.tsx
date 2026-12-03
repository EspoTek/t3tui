import {useEffect, useRef, useState, type ReactNode} from 'react';
import {readFileSync} from 'node:fs';
import {Box, Text, measureElement, type DOMElement} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Msg, Thread} from './model.ts';
import {Tapir, tapirWidth} from './Tapir.tsx';
import {Markdown} from './markdown.tsx';
import {shortPath, trunc, wrapText} from './ui.tsx';

// The conversation, drawn the way Claude Code 2.1 draws it.

type Tool = Extract<Msg, {kind: 'tool'}>;
type Diff = Extract<Msg, {kind: 'diff'}>;

// Tapir verbs for the spinner and the line that ends a run, picked from the
// run's id so a run keeps its verb.
export const verbFor = (seed: string): [string, string] => {
	let h = 0;
	for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return copy.verbs[h % copy.verbs.length]!;
};

export const duration = (seconds: number) => {
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
	return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

// "11:31 PM" today, "Saturday, Sep 19 at 4:16 PM" before that, as Claude Code writes it.
const doneAt = (at: number) => {
	const d = new Date(at);
	const time = d.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'});
	if (d.toDateString() === new Date().toDateString()) return time;
	return `${d.toLocaleDateString('en-US', {weekday: 'long', month: 'short', day: 'numeric'})} at ${time}`;
};

// Bold numbers inside grey text, as in "Searched for 1 pattern, read 2 files".
const Counted = ({text, color}: {text: string; color?: string}) => (
	<>
		{text.split(/(\d+)/).map((part, i) => (
			<Text key={i} color={color} bold={i % 2 === 1}>
				{part}
			</Text>
		))}
	</>
);

const Bullet = ({color, width, children}: {color?: string; width: number; children: ReactNode}) => (
	<Box flexShrink={0} flexDirection="row" width={width}>
		<Box width={2} flexShrink={0}>
			<Text color={color}>{g.bullet}</Text>
		</Box>
		<Box width={width - 2} flexDirection="column">
			{children}
		</Box>
	</Box>
);

// "  ⎿  first line", then the rest indented under it.
const Result = ({lines, width, color}: {lines: ReactNode[]; width: number; color?: string}) => (
	<Box flexDirection="column" flexShrink={0} width={width}>
		{lines.map((l, i) => (
			<Text key={i} wrap="truncate-end">
				<Text color={c.muted}>{i === 0 ? `  ${g.result}  ` : '     '}</Text>
				<Text color={color}>{l}</Text>
			</Text>
		))}
	</Box>
);

// ---------------------------------------------------------------- tools

const CATEGORY: [RegExp, keyof typeof copy.tools][] = [
	[/^(read|read_file|view|notebookread)$/i, 'read'],
	[/^(grep|glob|search|file_search|find|codebase_search)$/i, 'searched'],
	[/^(ls|list_dir|list_directory)$/i, 'listed'],
	[/^(bash|shell|command|exec)$/i, 'ran'],
	[/^(webfetch|fetch|web_fetch)$/i, 'fetched'],
	[/^(websearch|web_search)$/i, 'web'],
	[/^(agent|task|subagent)$/i, 'agents'],
];
const categoryOf = (name: string) => CATEGORY.find(([re]) => re.test(name))?.[1] ?? 'other';

// A run of tool calls that finished, in one grey line.
const summarise = (tools: Tool[]) => {
	const counts = new Map<keyof typeof copy.tools, number>();
	for (const t of tools) counts.set(categoryOf(t.name), (counts.get(categoryOf(t.name)) ?? 0) + 1);
	const text = [...counts].map(([k, n]) => (copy.tools[k] as (n: number) => string)(n)).join(', ');
	return text[0]!.toUpperCase() + text.slice(1);
};

const FOLDED_LINES = 3;
const toolColour = (status: Tool['status']) => (status === 'ok' ? c.ok : status === 'err' ? c.err : c.muted);

const ToolView = ({m, width, expanded}: {m: Tool; width: number; expanded: boolean}) => {
	// A running call shows only its grey bullet, as in Claude Code (it may be
	// waiting for your approval rather than running).
	const out = m.status === 'run' ? [] : m.out;
	const shown = expanded ? out : out.slice(0, FOLDED_LINES);
	const more = out.length - shown.length;
	return (
		<Box flexShrink={0} marginTop={1} flexDirection="column">
			<Bullet color={toolColour(m.status)} width={width}>
				<Text wrap="truncate-end">
					<Text bold>{m.name}</Text>
					<Text>({trunc(m.arg, Math.max(12, width - m.name.length - 6))})</Text>
				</Text>
			</Bullet>
			{shown.length ? <Result lines={[...shown, ...(more > 0 ? [<Text color={c.muted}>{copy.tools.more(more)}</Text>] : [])]} width={width} color={m.status === 'err' ? c.err : undefined} /> : null}
		</Box>
	);
};

const FOLDED_DIFF = 20;
const DiffView = ({m, width, expanded}: {m: Diff; width: number; expanded: boolean}) => {
	const summary =
		m.added !== null && m.removed !== null
			? `${copy.tools.added(m.added)}, ${copy.tools.removed(m.removed)}`
			: m.created
				? copy.tools.wrote
				: copy.tools.updated;
	const shown = expanded ? m.lines : m.lines.slice(0, FOLDED_DIFF);
	const more = m.lines.length - shown.length;
	const lineWidth = width - 5;
	return (
		<Box flexShrink={0} marginTop={1} flexDirection="column">
			<Bullet color={c.ok} width={width}>
				<Text wrap="truncate-end">
					<Text bold>{m.created ? 'Write' : 'Update'}</Text>
					<Text>({m.file})</Text>
				</Text>
			</Bullet>
			<Result lines={[<Counted text={summary} />]} width={width} />
			{shown.map((l, i) => {
				const num = l.n ? String(l.n).padStart(4) : '    ';
				const body = trunc(l.t.replace(/\t/g, '    '), lineWidth - 6);
				if (l.s === ' ')
					return (
						<Text key={i} wrap="truncate-end">
							{'     '}
							<Text dimColor>{`${num} `}</Text> {body}
						</Text>
					);
				const [fg, bg] = l.s === '+' ? [c.diffAdd, c.diffAddBg] : [c.diffDel, c.diffDelBg];
				return (
					<Text key={i} wrap="truncate-end">
						{'     '}
						<Text color={fg} backgroundColor={bg}>{`${num} ${l.s}`}</Text>
						<Text color={c.diffText} backgroundColor={bg}>
							{body.padEnd(lineWidth - 6)}
						</Text>
					</Text>
				);
			})}
			{more > 0 ? <Text color={c.muted}>{`     ${copy.tools.more(more)}`}</Text> : null}
		</Box>
	);
};

// ---------------------------------------------------------------- messages

// Finished tool calls next to each other fold into one summary line unless
// tool output is expanded (⌘O); a failed or running call is always shown.
type Block = {kind: 'msg'; m: Msg} | {kind: 'tools'; id: string; tools: Tool[]};
const blocksOf = (messages: Msg[], expanded: boolean): Block[] => {
	const out: Block[] = [];
	for (const m of messages) {
		const foldable = !expanded && m.kind === 'tool' && m.status === 'ok';
		const last = out.at(-1);
		if (foldable && last?.kind === 'tools') last.tools.push(m);
		else if (foldable) out.push({kind: 'tools', id: m.id, tools: [m]});
		else out.push({kind: 'msg', m});
	}
	return out;
};

export const MessageView = ({m, width, expanded}: {m: Msg; width: number; expanded: boolean}) => {
	switch (m.kind) {
		case 'user': {
			// Your message on a grey band across the whole width.
			const lines = wrapText(m.text, width - 2);
			return (
				<Box flexShrink={0} marginTop={1} width={width} flexDirection="column">
					{lines.map((l, i) => (
						<Text key={i}>
							<Text color={c.muted} backgroundColor={c.userBg}>
								{i === 0 ? `${g.prompt} ` : '  '}
							</Text>
							<Text color={c.userText} backgroundColor={c.userBg}>
								{l.padEnd(width - 2)}
							</Text>
						</Text>
					))}
				</Box>
			);
		}
		case 'assistant':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Bullet color={c.bullet} width={width}>
						<Markdown text={m.text} width={width - 2} />
					</Bullet>
				</Box>
			);
		case 'tool':
			return <ToolView m={m} width={width} expanded={expanded} />;
		case 'diff':
			return <DiffView m={m} width={width} expanded={expanded} />;
		case 'error':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Bullet color={c.err} width={width}>
						{wrapText(m.text, width - 2).map((l, i) => (
							<Text key={i} color={c.err}>
								{l}
							</Text>
						))}
					</Bullet>
				</Box>
			);
		case 'interrupted':
			return <Result lines={[copy.interrupted]} width={width} color={c.err} />;
		case 'turn':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Text color={c.muted}>{`${g.done} ${copy.turn(verbFor(m.id.replace(/^turn-/, ''))[1], duration(m.seconds), doneAt(m.at))}`}</Text>
				</Box>
			);
	}
};

const ToolsLine = ({tools}: {tools: Tool[]}) => (
	<Box flexShrink={0} marginTop={1}>
		<Text wrap="truncate-end">
			{'  '}
			<Counted text={summarise(tools)} color={c.muted} />
		</Text>
	</Box>
);

// While the agent works: Claude Code's growing star, a verb, and the time so far.
export const WorkingLine = ({seed, seconds, tick}: {seed: string; seconds: number; tick: number}) => (
	<Box flexShrink={0} marginTop={1}>
		<Text>
			<Text color={c.claude}>{g.star[tick % g.star.length]}</Text>
			<Text color={c.shimmer}>{` ${copy.working(verbFor(seed)[0])}`}</Text>
			<Text color={c.muted}>{` (${duration(seconds)})`}</Text>
		</Text>
	</Box>
);

// ---------------------------------------------------------------- header

// The top of every thread, laid out like Claude Code's: the tapir beside
// three grey lines (name and version, model and effort with the machine, the
// working folder). It scrolls away with the conversation.
const VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {version: string}).version;

export const Header = ({thread, width}: {thread: Thread; width: number}) => {
	const textW = Math.max(10, width - tapirWidth - 2);
	const model = thread.model + (thread.effort ? ` with ${thread.effort} effort` : '');
	return (
		<Box flexDirection="row" flexShrink={0} width={width}>
			<Box width={tapirWidth + 2} flexDirection="column">
				<Tapir />
			</Box>
			<Box width={textW} flexDirection="column" justifyContent="center">
				<Text wrap="truncate-end">
					<Text bold>t3tui</Text>
					<Text color={c.muted}> v{VERSION}</Text>
				</Text>
				<Text color={c.muted} wrap="truncate-end">
					{trunc(`${model} ${g.dot} ${thread.machineName}`, textW)}
				</Text>
				<Text color={c.muted} wrap="truncate-end">
					{shortPath(thread.cwd, textW)}
				</Text>
			</Box>
		</Box>
	);
};

// ---------------------------------------------------------------- the view

// A short conversation sits at the top, under the header, like Claude Code;
// once it outgrows the view the newest lines stay at the bottom and older ones
// are clipped off the top. The view takes whatever height the input and
// dialogs below it leave, and measures it. Scrolled back, `scroll` is the row
// of the conversation at the top of the view, counted from its first row, so
// new lines arriving at the bottom don't move what you're reading; null
// follows the newest lines. `onOverflow` reports how many rows don't fit.
export const Transcript = ({
	thread,
	messages,
	width,
	scroll,
	onOverflow,
	expanded,
	children,
}: {
	thread: Thread;
	messages: Msg[] | null;
	width: number;
	scroll: number | null;
	onOverflow: (rows: number) => void;
	expanded: boolean;
	children?: ReactNode;
}) => {
	const outer = useRef<DOMElement>(null);
	const inner = useRef<DOMElement>(null);
	const [size, setSize] = useState({view: 0, content: 0});
	useEffect(() => {
		if (!outer.current || !inner.current) return;
		const view = measureElement(outer.current).height;
		const content = measureElement(inner.current).height;
		if (view !== size.view || content !== size.content) setSize({view, content});
	});
	const overflow = Math.max(0, size.content - size.view);
	useEffect(() => {
		onOverflow(overflow);
	}, [overflow]);
	const top = -(scroll === null ? overflow : Math.min(scroll, overflow));
	return (
		<Box ref={outer} flexGrow={1} flexShrink={1} flexBasis={0} width={width} flexDirection="column" overflow="hidden">
			<Box ref={inner} flexDirection="column" flexShrink={0} marginTop={top}>
				<Header thread={thread} width={width} />
				{messages === null ? (
					<Text color={c.muted}>{'\n  Loading…'}</Text>
				) : (
					blocksOf(messages, expanded).map(b => (b.kind === 'tools' ? <ToolsLine key={b.id} tools={b.tools} /> : <MessageView key={b.m.id} m={b.m} width={width} expanded={expanded} />))
				)}
				{children}
			</Box>
		</Box>
	);
};
