import {Box, Text} from 'ink';
import {useTick} from './keys.tsx';
import {FONT_H, drawWord, wordWidth} from './celebrations/font.ts';
import {PixelCanvas, makeGrid} from './celebrations/types.ts';

// A word in 5x7 dot-matrix letters with an amber gradient down them, and a white
// glint sweeping across it now and then. The all-done page shows Shifty's "Orphiny" this way when nothing needs you.

const FRAME_MS = 70;
// One sweep and the rest before the next, in frames: about four seconds in all.
const PERIOD = 56;
// The glint's slant, in columns per pixel row, so it reads as light catching the letters.
const SLANT = 0.6;
const GLINT = '#fffbea';
const GLOW = '#ffe9a8';
// The gradient, a colour for each pixel row. Rows sharing a terminal cell share a colour.
const AMBER = ['#ffd84d', '#ffd84d', '#ffa800', '#ffa800', '#ff7000', '#ff7000', '#e04800'];

export const bannerRows = Math.ceil(FONT_H / 2);
export const bannerWidth = (word: string) => wordWidth(word.toUpperCase());

export const DotBanner = ({word}: {word: string}) => {
	const text = word.toUpperCase();
	const width = wordWidth(text);
	const frame = useTick(FRAME_MS);
	// Where the glint is along the word, starting off its left edge and leaving
	// off its right; the rest of the period the letters sit still.
	const span = width + FONT_H * SLANT + 6;
	const at = (frame % PERIOD) - 3;
	const canvas = new PixelCanvas(width, bannerRows);
	drawWord(canvas, text, 0, 0, row => AMBER[row]!);
	if (at >= 0 && at <= span)
		for (let py = 0; py < FONT_H; py++)
			for (let px = 0; px < width; px++) {
				if (!canvas.getInt(px, py)) continue;
				const d = Math.abs(px + py * SLANT - (at - 3));
				if (d < 1) canvas.setInt(px, py, GLINT);
				else if (d < 2.5) canvas.setInt(px, py, GLOW);
			}
	const grid = makeGrid(width, bannerRows);
	canvas.blitTo(grid, true);
	return (
		<Box flexDirection="column" width={width} flexShrink={0}>
			{grid.map((row, y) => (
				<Text key={y}>
					{row.map((cell, x) => (
						<Text key={x} color={cell?.color} backgroundColor={cell?.bg} bold={cell?.bold}>
							{cell?.ch ?? ' '}
						</Text>
					))}
				</Text>
			))}
		</Box>
	);
};
