import type {ReactNode} from 'react';
import {Box, Text} from 'ink';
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

// The box at the top of every thread, in the spirit of Claude Code's welcome
// box: the tapir, and what this thread is. It scrolls away with the transcript.
export const Welcome = ({thread, width}: {thread: Thread; width: number}) => {
	const inner = width - 4;
	const label = ' t3tui ';
	const textW = Math.max(10, inner - tapirWidth - 3);
	const lines = [
		{text: thread.title, bold: true, color: undefined as string | undefined},
		{text: `${thread.projectName} ${g.dot} ${thread.machineName}`, bold: false, color: c.repo},
		{
			text: [thread.model + (thread.effort ? `·${thread.effort}` : ''), thread.branch].filter(Boolean).join(`  ${g.dot}  `),
			bold: false,
			color: c.muted,
		},
	];
	return (
		<Box flexDirection="column" flexShrink={0} width={width}>
			<Text color={c.accent}>
				{'╭───'}
				<Text bold>{label}</Text>
				{'─'.repeat(Math.max(0, width - 5 - label.length)) + '╮'}
			</Text>
			<Box borderStyle="round" borderTop={false} borderColor={c.accent} width={width} paddingX={1} flexDirection="row">
				<Box width={tapirWidth + 2} flexDirection="column" paddingTop={1} paddingBottom={1}>
					<Tapir />
				</Box>
				<Box width={textW} flexDirection="column" paddingTop={1} paddingLeft={1}>
					{lines.map((l, i) => (
						<Text key={i} color={l.color} bold={l.bold} wrap="truncate-end">
							{trunc(l.text, textW - 1)}
						</Text>
					))}
				</Box>
			</Box>
		</Box>
	);
};

// Newest messages sit at the bottom; older ones are clipped off the top.
// `scroll` moves the view back by that many rows.
export const Transcript = ({
	thread,
	messages,
	width,
	height,
	scroll,
	tick,
	expanded,
	children,
}: {
	thread: Thread;
	messages: Msg[] | null;
	width: number;
	height: number;
	scroll: number;
	tick: number;
	expanded: boolean;
	children?: ReactNode;
}) => (
	<Box height={height} width={width} flexDirection="column" overflow="hidden" justifyContent="flex-end" flexShrink={0}>
		<Box flexDirection="column" flexShrink={0} marginBottom={-scroll}>
			<Welcome thread={thread} width={width} />
			{messages === null ? (
				<Text color={c.muted}>{'\n  Loading…'}</Text>
			) : (
				messages.map(m => <MessageView key={m.id} m={m} width={width} tick={tick} expanded={expanded} />)
			)}
			{children}
		</Box>
	</Box>
);
