import React from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import type {Msg} from './data.ts';
import {pad, wrapText} from './ui.tsx';

const Bullet = ({color, width, children}: {color?: string; width: number; children: React.ReactNode}) => (
	<Box flexShrink={0} flexDirection="row" width={width}>
		<Box width={2} flexShrink={0}>
			<Text color={color}>{g.bullet}</Text>
		</Box>
		<Box width={width - 2} flexDirection="column">
			{children}
		</Box>
	</Box>
);

const Result = ({lines, more, width, dim = true}: {lines: string[]; more?: number; width: number; dim?: boolean}) => (
	<Box flexDirection="column" flexShrink={0}>
		{lines.map((l, i) => (
			<Box key={i} flexDirection="row" width={width}>
				<Box width={5} flexShrink={0}>
					<Text color={c.faint}>{i === 0 ? `  ${g.result}  ` : ''}</Text>
				</Box>
				<Box width={width - 5}>
					<Text color={dim ? c.muted : c.text}>{l}</Text>
				</Box>
			</Box>
		))}
		{more ? (
			<Text color={c.faint}>
				{'     '}… +{more} lines (ctrl+o to expand)
			</Text>
		) : null}
	</Box>
);

export const MessageView = ({m, width, tick}: {m: Msg; width: number; tick: number}) => {
	switch (m.kind) {
		case 'user':
			return (
				<Box flexShrink={0} marginTop={1} width={width} paddingRight={1}>
					<Box width={2} flexShrink={0}>
						<Text color={c.muted}>{g.prompt} </Text>
					</Box>
					<Box width={width - 3} flexDirection="column">
						{wrapText(m.text, width - 3).map((l, i) => (
							<Text key={i} color={c.text} bold>
								{l}
							</Text>
						))}
					</Box>
				</Box>
			);
		case 'assistant':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Bullet color={c.text} width={width}>
						{wrapText(m.text, width - 2).map((l, i) => (
							<Text key={i} color={c.text}>
								{l}
							</Text>
						))}
					</Bullet>
				</Box>
			);
		case 'tool': {
			const color = m.status === 'ok' ? c.ok : m.status === 'err' ? c.err : tick % 2 ? c.muted : c.faint;
			return (
				<Box flexShrink={0} marginTop={1} flexDirection="column">
					<Bullet color={color} width={width}>
						<Text>
							<Text bold color={c.text}>
								{m.name}
							</Text>
							<Text color={c.muted}>({m.arg})</Text>
						</Text>
					</Bullet>
					<Result lines={m.status === 'run' ? ['Running…'] : (m.out ?? [])} more={m.more} width={width} />
				</Box>
			);
		}
		case 'diff':
			return (
				<Box flexShrink={0} marginTop={1} flexDirection="column">
					<Bullet color={c.ok} width={width}>
						<Text>
							<Text bold color={c.text}>
								Update
							</Text>
							<Text color={c.muted}>({m.file})</Text>
						</Text>
					</Bullet>
					<Result lines={[m.summary]} width={width} />
					{m.lines.map((l, i) => {
						const fg = l.s === '+' ? c.add : l.s === '-' ? c.del : c.muted;
						return (
							<Text key={i} wrap="truncate-end">
								<Text>{'     '}</Text>
								<Text color={fg}>
									{pad(`${String(l.n).padStart(4)} ${l.s} ${l.t}`, width - 6)}
								</Text>
							</Text>
						);
					})}
				</Box>
			);
		case 'error':
			return (
				<Box flexShrink={0} marginTop={1}>
					<Bullet color={c.err} width={width}>
						<Text color={c.err}>{m.text}</Text>
					</Bullet>
				</Box>
			);
	}
};

// Newest messages sit at the bottom; older ones are clipped off the top.
// `scroll` moves the view back by that many rows.
export const Transcript = ({
	messages,
	width,
	height,
	scroll,
	tick,
	children,
}: {
	messages: Msg[];
	width: number;
	height: number;
	scroll: number;
	tick: number;
	children?: React.ReactNode;
}) => (
	<Box height={height} width={width} flexDirection="column" overflow="hidden" justifyContent="flex-end" flexShrink={0}>
		<Box flexDirection="column" flexShrink={0} marginBottom={-scroll}>
			{messages.map((m, i) => (
				<MessageView key={i} m={m} width={width} tick={tick} />
			))}
			{children}
		</Box>
	</Box>
);
