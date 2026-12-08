import {useEffect} from 'react';
import {Box, Text} from 'ink';
import {c} from './theme.ts';
import {useTick} from './keys.tsx';

// A few fireworks for a thread that has just been settled: rockets climb from
// the bottom of the panel, each bursts into a ring of sparks that spreads,
// droops and fades. Every frame is worked out from a seed (the thread's id),
// so a thread always gets the same show and a frame can be checked exactly.

export const FIREWORKS_ROWS = 8;
const FRAME_MS = 70;
// Sparks per burst, and how many frames a spark lasts.
const SPARKS = 14;
const LIFE = 9;
// The glyphs a spark wears as it fades, and the rocket's.
const SPARK = ['✶', '✳', '✳', '+', '+', '·', '·', '.', '.'];
const ROCKET = '│';
const TRAIL = '·';
const COLORS = [c.attention, c.acceptEdits, c.ok, c.accent, c.claude, c.err, 'cyanBright', 'magentaBright'];

export type Spark = {ch: string; color: string};

// A small seeded generator (mulberry32 over an FNV-1a hash of the seed).
const random = (seed: string) => {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
	let s = h >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

type Shell = {x: number; launch: number; peak: number; burst: number; color: string; turn: number};
const shells = (seed: string, width: number, height: number): Shell[] => {
	const next = random(seed);
	const count = Math.max(3, Math.min(7, Math.floor(width / 18)));
	const margin = Math.min(8, Math.floor(width / 6));
	return Array.from({length: count}, (_, i) => {
		const launch = i * 3 + Math.floor(next() * 3);
		const peak = 1 + Math.floor(next() * Math.max(1, Math.floor(height * 0.45)));
		// Spread across the width in slots, so bursts don't pile up in one place.
		const slot = (width - 2 * margin) / count;
		const x = Math.round(margin + slot * i + next() * slot);
		return {x, launch, peak, burst: launch + (height - 1 - peak), color: COLORS[Math.floor(next() * COLORS.length)]!, turn: next()};
	});
};

// How many frames the show lasts.
export const fireworksLength = (seed: string, width: number, height: number) => Math.max(...shells(seed, width, height).map(s => s.burst + LIFE));

// One frame: a grid of rows, each cell a spark or null for empty sky.
export const fireworksFrame = (seed: string, width: number, height: number, frame: number): (Spark | null)[][] => {
	const grid: (Spark | null)[][] = Array.from({length: height}, () => Array<Spark | null>(width).fill(null));
	const put = (x: number, y: number, s: Spark) => {
		const cx = Math.round(x);
		const cy = Math.round(y);
		if (cx >= 0 && cx < width && cy >= 0 && cy < height) grid[cy]![cx] = s;
	};
	for (const sh of shells(seed, width, height)) {
		if (frame >= sh.launch && frame < sh.burst) {
			const y = height - 1 - (frame - sh.launch);
			put(sh.x, y, {ch: ROCKET, color: sh.color});
			put(sh.x, y + 1, {ch: TRAIL, color: c.muted});
			continue;
		}
		const age = frame - sh.burst;
		if (age < 0 || age >= LIFE) continue;
		const color = age < LIFE - 3 ? sh.color : c.muted;
		if (age === 0) put(sh.x, sh.peak, {ch: '✻', color});
		for (let k = 0; k < SPARKS; k++) {
			const angle = ((k + sh.turn) / SPARKS) * 2 * Math.PI;
			// Cells are about twice as tall as they are wide, so sparks travel
			// twice as far across as up and down, and gravity pulls them down.
			put(sh.x + Math.cos(angle) * age * 1.6, sh.peak + Math.sin(angle) * age * 0.8 + 0.06 * age * age, {ch: SPARK[age]!, color});
		}
	}
	return grid;
};

// Plays the show once, `onDone` when it is over.
export const Fireworks = ({seed, width, onDone}: {seed: string; width: number; onDone: () => void}) => {
	const frame = useTick(FRAME_MS);
	const length = fireworksLength(seed, width, FIREWORKS_ROWS);
	useEffect(() => {
		// A beat on the last frame's empty sky, then done.
		if (frame >= length + 4) onDone();
	}, [frame, length]);
	const grid = fireworksFrame(seed, width, FIREWORKS_ROWS, frame);
	return (
		<Box flexDirection="column" width={width} flexShrink={0}>
			{grid.map((row, y) => {
				// Runs of the same colour, so a row is a handful of Text nodes.
				const runs: {text: string; color: string | undefined}[] = [];
				for (const cell of row) {
					const color = cell?.color;
					const last = runs.at(-1);
					if (last && last.color === color) last.text += cell?.ch ?? ' ';
					else runs.push({text: cell?.ch ?? ' ', color});
				}
				return (
					<Text key={y} wrap="truncate-end">
						{runs.map((r, i) => (
							<Text key={i} color={r.color}>
								{r.text}
							</Text>
						))}
					</Text>
				);
			})}
		</Box>
	);
};
