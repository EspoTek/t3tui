import {useEffect, useRef, useState} from 'react';
import {Box, type DOMElement} from 'ink';
import {onPointer} from './mouse.ts';
import {pixelRows} from './pixelRows.ts';
import {screenRect} from './selection.ts';
import {TAPIR_EYE, TAPIR_PALETTE, TAPIR_PIXELS} from './tapir-pixels.ts';
import {RowView} from './Transcript.tsx';

// Shifty on the new-thread screen.
//
// His eye follows the mouse pointer: the pupil moves to the front of the eye
// while the pointer is ahead of him (to the left, the way he faces, up to the
// eye's front pixel), and back to where the art has it while the pointer is
// further right. The eye is one pixel tall, so it looks only one way or the
// other. The terminal says nothing about the pointer until it first moves, and
// until then he looks as he is drawn.

const {x: EYE_X, y: EYE_Y} = TAPIR_EYE;
const drawnEye = TAPIR_PIXELS[EYE_Y]!.slice(EYE_X, EYE_X + 2);
if (drawnEye !== 'Ek') throw new Error(`TAPIR_EYE (${EYE_X}, ${EYE_Y}) should be a glint then a pupil ("Ek") in TAPIR_PIXELS, but it is "${drawnEye}"`);
const lookingBack = pixelRows(TAPIR_PIXELS, TAPIR_PALETTE);
const lookingAhead = pixelRows(TAPIR_PIXELS.map((row, y) => (y === EYE_Y ? row.slice(0, EYE_X) + 'kE' + row.slice(EYE_X + 2) : row)), TAPIR_PALETTE);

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
				<RowView key={i} row={row} />
			))}
		</Box>
	);
};
