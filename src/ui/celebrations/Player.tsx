import {useEffect, useRef} from 'react';
import {Box, Text} from 'ink';
import {useTick} from '../keys.tsx';
import {CELEBRATION_ROWS, type Celebration} from './types.ts';

// Plays any registered celebration once inside a fixed-height Ink box, merging
// runs of identically styled cells so each row stays a small handful of Text
// nodes, and invokes onDone once the final hold frames have finished.
export const CelebrationPlayer = ({
	celebration,
	seed,
	width,
	height = CELEBRATION_ROWS,
	onDone,
}: {
	celebration: Celebration;
	seed: string;
	width: number;
	height?: number;
	onDone: () => void;
}) => {
	const frame = useTick(celebration.frameMs);
	const length = celebration.length(width, height, seed);
	const doneRef = useRef(false);
	const onDoneRef = useRef(onDone);
	onDoneRef.current = onDone;
	useEffect(() => {
		doneRef.current = false;
	}, [celebration.name, seed]);
	useEffect(() => {
		if (frame >= length && !doneRef.current) {
			doneRef.current = true;
			onDoneRef.current();
		}
	}, [frame, length]);
	const grid = celebration.frame(Math.min(frame, length - 1), width, height, seed);
	return (
		<Box flexDirection="column" width={width} flexShrink={0}>
			{grid.map((row, y) => {
				const runs: {text: string; color: string | undefined; bg: string | undefined; bold: boolean}[] = [];
				for (const cell of row) {
					const color = cell?.color;
					const bg = cell?.bg;
					const bold = Boolean(cell?.bold);
					const ch = cell?.ch ?? ' ';
					const last = runs.at(-1);
					if (last && last.color === color && last.bg === bg && last.bold === bold) last.text += ch;
					else runs.push({text: ch, color, bg, bold});
				}
				return (
					<Text key={y} wrap="truncate-end">
						{runs.map((r, i) => (
							<Text key={i} color={r.color} backgroundColor={r.bg} bold={r.bold}>
								{r.text}
							</Text>
						))}
					</Text>
				);
			})}
		</Box>
	);
};
