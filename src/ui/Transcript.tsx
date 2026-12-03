import {useEffect, useRef, useState, type ReactNode} from 'react';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {Box, Text, measureElement, type DOMElement} from 'ink';
import {c, g} from './theme.ts';
import type {Msg, Thread} from './model.ts';
import {Tapir, tapirWidth} from './Tapir.tsx';
import {Markdown} from './markdown.tsx';
import {pad, trunc, wrapText} from './ui.tsx';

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

const Result = ({lines, width}: {lines: string[]; width: number}) => (
	<Box flexDirection="column" flexShrink={0}>
		{lines.map((l, i) => (
			<Box key={i} flexDirection="row" width={width}>
				<Box width={5} flexShrink={0}>
					<Text color={c.faint}>{i === 0 ? `  ${g.result}  ` : ''}</Text>
				</Box>
				<Box width={width - 5}>
					<Text color={c.muted}>{l}</Text>
				</Box>
			</Box>
		))}
	</Box>
);

const toolColor = (status: 'ok' | 'err' | 'run', tick: number) => (status === 'ok' ? c.ok : status === 'err' ? c.err : tick % 2 ? c.muted : c.faint);

// Folded (the default), a tool call is one line: the call, then the first line
// of its output. ⌘O unfolds every call to show its full output.
export const MessageView = ({m, width, tick, expanded}: {m: Msg; width: number; tick: number; expanded: boolean}) => {
	switch (m.kind) {
		case 'user':
			return (
				<Box flexShrink={0} marginTop={1} width={width}>
					<Box width={2} flexShrink={0}>
						<Text color={c.muted}>{g.prompt} </Text>
					</Box>
					<Box width={width - 2} flexDirection="column">
						{wrapText(m.text, width - 2).map((l, i) => (
							<Text key={i} bold>
								{l}
							</Text>
						))}
					</Box>
				</Box>
			);
		case 'assistant':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Bullet width={width}>
						<Markdown text={m.text} width={width - 2} />
					</Bullet>
				</Box>
			);
		case 'tool': {
			const head = (
				<Text>
					<Text bold>{m.name}</Text>
					<Text color={c.muted}>({m.arg})</Text>
				</Text>
			);
			if (!expanded) {
				const first = m.status === 'run' ? 'Running…' : (m.out[0] ?? '');
				const more = m.out.length > 1 ? ` +${m.out.length - 1}` : '';
				const room = width - 2 - m.name.length - m.arg.length - 2 - 4;
				return (
					<Box flexShrink={0} marginTop={1}>
						<Bullet color={toolColor(m.status, tick)} width={width}>
							<Text wrap="truncate-end">
								<Text bold>{m.name}</Text>
								<Text color={c.muted}>({trunc(m.arg, Math.max(12, width - m.name.length - 6))})</Text>
								{first && room > 8 ? <Text color={c.faint}>{`  ${g.result} ${trunc(first, room - more.length)}${more}`}</Text> : null}
							</Text>
						</Bullet>
					</Box>
				);
			}
			return (
				<Box flexShrink={0} marginTop={1} flexDirection="column">
					<Bullet color={toolColor(m.status, tick)} width={width}>
						{head}
					</Bullet>
					<Result lines={m.status === 'run' ? ['Running…'] : m.out} width={width} />
				</Box>
			);
		}
		case 'diff':
			return (
				<Box flexShrink={0} marginTop={1} flexDirection="column">
					<Bullet color={c.ok} width={width}>
						<Text wrap="truncate-end">
							<Text bold>Update</Text>
							<Text color={c.muted}>({m.file})</Text>
							{expanded ? null : <Text color={c.faint}>{`  ${g.result} ${m.summary}`}</Text>}
						</Text>
					</Bullet>
					{expanded ? (
						<>
							<Result lines={[m.summary]} width={width} />
							{m.lines.map((l, i) => (
								<Text key={i} wrap="truncate-end">
									<Text>{'     '}</Text>
									<Text color={l.s === '+' ? c.add : l.s === '-' ? c.del : c.muted}>{pad(`${String(l.n).padStart(4)} ${l.s} ${l.t}`, width - 6)}</Text>
								</Text>
							))}
						</>
					) : null}
				</Box>
			);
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
	}
};

// The top of every thread, laid out like Claude Code's: the tapir beside
// three lines (name and version, model and effort with the machine, the
// working folder), then the thread's title. It scrolls away with the
// conversation, as Claude Code's does.
const VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {version: string}).version;

export const Header = ({thread, width}: {thread: Thread; width: number}) => {
	const textW = Math.max(10, width - tapirWidth - 2);
	const model = thread.model + (thread.effort ? ` with ${thread.effort} effort` : '');
	return (
		<Box flexDirection="column" flexShrink={0} width={width}>
			<Box flexDirection="row">
				<Box width={tapirWidth + 2} flexDirection="column">
					<Tapir />
				</Box>
				<Box width={textW} flexDirection="column" justifyContent="center">
					<Text wrap="truncate-end">
						<Text bold>t3tui</Text>
						<Text color={c.faint}> v{VERSION}</Text>
					</Text>
					<Text wrap="truncate-end">{trunc(`${model} ${g.dot} ${thread.machineName}`, textW)}</Text>
					<Text wrap="truncate-end">{trunc(thread.cwd.replace(homedir(), '~'), textW)}</Text>
				</Box>
			</Box>
			<Box marginTop={1}>
				<Text wrap="truncate-end">
					<Text color={c.accent}>{'│ '}</Text>
					<Text>{trunc(thread.title, width - thread.projectName.length - 6)}</Text>
					<Text color={c.faint}>{`  ${thread.projectName}`}</Text>
				</Text>
			</Box>
		</Box>
	);
};

// A short conversation sits at the top, under the header, like Claude Code;
// once it outgrows the view the newest lines stay at the bottom and older ones
// are clipped off the top. Scrolled back, `scroll` is the row of the
// conversation at the top of the view, counted from its first row, so new
// lines arriving at the bottom don't move what you're reading. Null follows
// the newest lines. `onOverflow` reports how many rows don't fit.
export const Transcript = ({
	thread,
	messages,
	width,
	height,
	scroll,
	onOverflow,
	tick,
	expanded,
	children,
}: {
	thread: Thread;
	messages: Msg[] | null;
	width: number;
	height: number;
	scroll: number | null;
	onOverflow: (rows: number) => void;
	tick: number;
	expanded: boolean;
	children?: ReactNode;
}) => {
	const inner = useRef<DOMElement>(null);
	const [contentHeight, setContentHeight] = useState(0);
	useEffect(() => {
		if (!inner.current) return;
		const h = measureElement(inner.current).height;
		if (h !== contentHeight) setContentHeight(h);
	});
	const overflow = Math.max(0, contentHeight - height);
	useEffect(() => onOverflow(overflow), [overflow]);
	const top = -(scroll === null ? overflow : Math.min(scroll, overflow));
	return (
		<Box height={height} width={width} flexDirection="column" overflow="hidden" flexShrink={0}>
			<Box ref={inner} flexDirection="column" flexShrink={0} marginTop={top}>
				<Header thread={thread} width={width} />
				{messages === null ? (
					<Text color={c.muted}>{'\n  Loading…'}</Text>
				) : (
					messages.map(m => <MessageView key={m.id} m={m} width={width} tick={tick} expanded={expanded} />)
				)}
				{children}
			</Box>
		</Box>
	);
};
