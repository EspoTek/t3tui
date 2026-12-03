import {Text} from 'ink';
import {TAPIR_PALETTE, TAPIR_PIXELS} from './tapir-pixels.ts';

// Each terminal cell shows two pixels stacked: the upper one as the colour of
// a ▀ and the lower one as the cell's background, so the 6-pixel-tall tapir
// takes three lines. Transparent pixels paint nothing.

const colour = (p: string | undefined) => (p && p !== '.' ? TAPIR_PALETTE[p] : undefined);

type Cell = {ch: string; fg?: string; bg?: string};
const rows: Cell[][] = [];
for (let y = 0; y < TAPIR_PIXELS.length; y += 2) {
	const top = TAPIR_PIXELS[y]!;
	const bottom = TAPIR_PIXELS[y + 1] ?? '';
	rows.push(
		[...top].map((t, x) => {
			const up = colour(t);
			const down = colour(bottom[x]);
			if (up && down) return up === down ? {ch: '█', fg: up} : {ch: '▀', fg: up, bg: down};
			if (up) return {ch: '▀', fg: up};
			if (down) return {ch: '▄', fg: down};
			return {ch: ' '};
		}),
	);
}

export const tapirWidth = TAPIR_PIXELS[0]!.length;
export const tapirHeight = rows.length;

export const Tapir = () => (
	<>
		{rows.map((row, i) => (
			<Text key={i}>
				{row.map((cell, x) => (
					<Text key={x} color={cell.fg} backgroundColor={cell.bg}>
						{cell.ch}
					</Text>
				))}
			</Text>
		))}
	</>
);
