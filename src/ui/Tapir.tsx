import {useEffect, useRef, useState} from 'react';
import {Box, Text, type DOMElement} from 'ink';
import {onPointer} from './mouse.ts';
import {screenRect} from './selection.ts';
import {TAPIR_EYE, TAPIR_PALETTE, TAPIR_PIXELS} from './tapir-pixels.ts';

// Shifty on the new-thread screen. Each terminal cell shows two pixels
// stacked: the upper one as the colour of a ▀ and the lower one as the cell's
// background, so the 17-pixel-tall tapir takes nine lines. Transparent pixels
// paint nothing.
//
// His eye follows the mouse pointer: the pupil moves to the front of the eye
// while the pointer is ahead of him (to the left, the way he faces, up to the
// eye's front pixel), and back to where the art has it while the pointer is
// further right. The eye is one pixel tall, so it looks only one way or the
// other. The terminal says nothing about the pointer until it first moves, and
// until then he looks as he is drawn.

const colour = (p: string | undefined) => (p && p !== '.' ? TAPIR_PALETTE[p] : undefined);

type Cell = {ch: string; fg?: string; bg?: string};
const cellsOf = (pixels: string[]): Cell[][] => {
	const rows: Cell[][] = [];
	for (let y = 0; y < pixels.length; y += 2) {
		const top = pixels[y]!;
		const bottom = pixels[y + 1] ?? '';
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
	return rows;
};

const {x: EYE_X, y: EYE_Y} = TAPIR_EYE;
const drawnEye = TAPIR_PIXELS[EYE_Y]!.slice(EYE_X, EYE_X + 2);
if (drawnEye !== 'Ek') throw new Error(`TAPIR_EYE (${EYE_X}, ${EYE_Y}) should be a glint then a pupil ("Ek") in TAPIR_PIXELS, but it is "${drawnEye}"`);
const lookingBack = cellsOf(TAPIR_PIXELS);
const lookingAhead = cellsOf(TAPIR_PIXELS.map((row, y) => (y === EYE_Y ? row.slice(0, EYE_X) + 'kE' + row.slice(EYE_X + 2) : row)));

export const tapirWidth = TAPIR_PIXELS[0]!.length;
export const tapirHeight = lookingBack.length;

export const Tapir = () => {
	const box = useRef<DOMElement>(null);
	const [ahead, setAhead] = useState(false);
	useEffect(
		() =>
			onPointer(p => {
				// Where he is now, since the window or the sidebar may have
				// moved him since the last report.
				const at = screenRect(box.current!);
				// Up to the front pixel of the eye counts as ahead.
				setAhead(p.x <= at.x + EYE_X);
			}),
		[],
	);
	return (
		<Box ref={box} flexDirection="column">
			{(ahead ? lookingAhead : lookingBack).map((row, i) => (
				<Text key={i}>
					{row.map((cell, x) => (
						<Text key={x} color={cell.fg} backgroundColor={cell.bg}>
							{cell.ch}
						</Text>
					))}
				</Text>
			))}
		</Box>
	);
};
