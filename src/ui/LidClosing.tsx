import {Box, Text} from 'ink';
import {c} from './theme.ts';
import {useTick} from './keys.tsx';
import {PixelCanvas, easeInOutCubic, easeOutCubic, makeGrid, type Grid} from './celebrations/types.ts';

// A laptop seen from the side, closing its lid, on the all-done page when
// nothing needs you: the lid, its screen glowing on the inside, swings down
// onto the base, a few z's float up while it sleeps, and it opens again.
// Drawn in half-block pixels, as the scenes that play when a thread is settled are, so the lid
// turns smoothly about its hinge.

export const LID_WIDTH = 22;
export const LID_ROWS = 8;
const FRAME_MS = 90;

// The hinge, at the left end of the base, and the lid's length, which is the
// base's: closed, the lid lies along the row above the base.
const HINGE = {x: 3, y: 13};
const LENGTH = 13;
// Fully open, the lid leans back a little past upright.
const OPEN = 100;

// Where the loop is up to, in frames: open, closing, asleep, opening.
const CLOSE_AT = 12;
const CLOSED_AT = 27;
const OPEN_AT = 52;
export const LID_PERIOD = 60;

const LID = '#cfcfcf';
const BASE = '#a0a0a0';
const UNDERSIDE = '#6c6c6c';

// The lid's angle from lying shut (0) to open (OPEN), in degrees.
export const lidAngle = (frame: number): number => {
	const f = frame % LID_PERIOD;
	if (f < CLOSE_AT) return OPEN;
	if (f < CLOSED_AT) return OPEN * (1 - easeInOutCubic((f - CLOSE_AT) / (CLOSED_AT - CLOSE_AT)));
	if (f < OPEN_AT) return 0;
	return OPEN * easeOutCubic((f - OPEN_AT) / (LID_PERIOD - OPEN_AT));
};

// The z's while it sleeps: each starts just above the closed lid's far end
// and drifts up and right, one after another.
const Z = ['z', 'z', 'Z'] as const;
const zs = (frame: number): {x: number; y: number; ch: string}[] => {
	const f = frame % LID_PERIOD;
	return Z.flatMap((ch, i) => {
		const age = f - (CLOSED_AT + 4 + i * 6);
		const y = 5 - Math.floor(age / 4);
		return age >= 0 && f < OPEN_AT && y >= 0 ? [{x: 16 + i + Math.floor(age / 8), y, ch}] : [];
	});
};

export const lidFrame = (frame: number): Grid => {
	const angle = (lidAngle(frame) * Math.PI) / 180;
	// Along the lid from the hinge, and across it towards the base (the screen's side).
	const along = {x: Math.cos(angle), y: -Math.sin(angle)};
	const across = {x: Math.sin(angle), y: Math.cos(angle)};
	const canvas = new PixelCanvas(LID_WIDTH, LID_ROWS);
	const line = (from: number, to: number, off: number, color: string) => {
		for (let t = from; t <= to; t += 0.25) canvas.set(HINGE.x + along.x * t + across.x * off, HINGE.y + along.y * t + across.y * off, color);
	};
	// The screen shows only while the lid is open far enough to see it.
	if (angle > 0.15) line(1.5, LENGTH - 1, 1, c.accent);
	line(0, LENGTH, 0, LID);
	for (let x = HINGE.x; x <= HINGE.x + LENGTH; x++) canvas.setInt(x, HINGE.y + 1, BASE);
	for (let x = HINGE.x + 1; x < HINGE.x + LENGTH; x++) canvas.setInt(x, HINGE.y + 2, UNDERSIDE);
	const grid = makeGrid(LID_WIDTH, LID_ROWS);
	canvas.blitTo(grid);
	for (const z of zs(frame)) if (z.x < LID_WIDTH) grid[z.y]![z.x] = {ch: z.ch, color: c.accent, bold: z.ch === 'Z'};
	return grid;
};

export const LidClosing = () => {
	const grid = lidFrame(useTick(FRAME_MS));
	return (
		<Box flexDirection="column" width={LID_WIDTH} flexShrink={0}>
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
