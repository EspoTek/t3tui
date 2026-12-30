import {TAPIR_EYE, TAPIR_PALETTE, TAPIR_PIXELS} from '../tapir-pixels.ts';

// Shifty in motion, for the scenes that play when a thread is settled. Every
// pose is made from the one drawing of him (tapir-pixels.ts): his legs are cut
// out of it and swung, his body lowered onto the ground, his pupil moved to the
// front of the eye or the eye shut. It stays the narrow slit it is.

export type Dot = {x: number; y: number; color: string};
// Rows above and over him, '.' leaving what is there; `up` is how many of them are above him.
export type Outfit = {up: number; rows: string[]; palette: Record<string, string>};
export type Legs =
	| {kind: 'stand'}
	| {kind: 'walk'; step: number}
	| {kind: 'gallop'; step: number}
	| {kind: 'jump'}
	// How far down he is, 0 (standing) to LAIN.
	| {kind: 'lie'; down: number};
export type Pose = {
	face?: 'left' | 'right';
	legs?: Legs;
	// Over his shoulder, as he is drawn; the way he faces; or shut.
	eye?: 'back' | 'ahead' | 'shut';
	wear?: Outfit;
};

export const SHIFTY_W = TAPIR_PIXELS[0]!.length;
export const SHIFTY_H = TAPIR_PIXELS.length;

// His legs are the last four rows, and these columns of them. The far ones come
// first, so that the near ones are drawn over them.
const LEG_ROWS = 4;
const BODY_ROWS = SHIFTY_H - LEG_ROWS;
export const LAIN = LEG_ROWS;
const LEGS = {farFront: [13, 15], farHind: [18, 20], nearFront: [8, 11], nearHind: [22, 25]} as const;
type Leg = keyof typeof LEGS;
type Swing = {to: number; lifted?: boolean};

// A walk moves the legs in diagonal pairs, `a` and `b`: apart, one pair passing
// the other with its feet up, apart the other way, and passing again.
const pairs = (a: Swing, b: Swing): Record<Leg, Swing> => ({nearFront: a, farHind: a, farFront: b, nearHind: b});
const WALK: {down: number; legs: Record<Leg, Swing>}[] = [
	{down: 1, legs: pairs({to: -2}, {to: 2})},
	{down: 0, legs: pairs({to: 0}, {to: 0, lifted: true})},
	{down: 1, legs: pairs({to: 2}, {to: -2})},
	{down: 0, legs: pairs({to: 0, lifted: true}, {to: 0})},
];
// A gallop throws the front pair forward and the hind pair back, then gathers them.
const ends = (front: Swing, hind: Swing): Record<Leg, Swing> => ({nearFront: front, farFront: front, nearHind: hind, farHind: hind});
const GALLOP: {down: number; legs: Record<Leg, Swing>}[] = [
	{down: -1, legs: ends({to: -4}, {to: 4})},
	{down: 0, legs: ends({to: -2}, {to: 2})},
	{down: 1, legs: ends({to: 3}, {to: -3})},
	{down: 0, legs: ends({to: 1, lifted: true}, {to: -1})},
];
const STILL = pairs({to: 0}, {to: 0});

const eyed = (row: string, eye: NonNullable<Pose['eye']>): string => row.slice(0, TAPIR_EYE.x) + {back: 'Ek', ahead: 'kE', shut: 'kk'}[eye] + row.slice(TAPIR_EYE.x + 2);

// The pixels of a pose, in the order they are drawn, from the top left corner of
// where he would be standing.
export const shiftyDots = ({face = 'left', legs = {kind: 'stand'}, eye = 'back', wear}: Pose): Dot[] => {
	const dots: Dot[] = [];
	const dot = (x: number, y: number, p: string | undefined, palette: Record<string, string>) => {
		if (p === undefined || p === '.') return;
		const color = palette[p];
		if (!color) throw new Error(`No colour for the pixel "${p}" of Shifty`);
		dots.push({x: face === 'left' ? x : SHIFTY_W - 1 - x, y, color});
	};
	const step = legs.kind === 'walk' ? WALK[legs.step % WALK.length]! : legs.kind === 'gallop' ? GALLOP[legs.step % GALLOP.length]! : {down: legs.kind === 'lie' ? legs.down : 0, legs: STILL};
	// Off the ground his legs are short under him; on it they reach from his body to the floor.
	const long = legs.kind === 'jump' ? 2 : LEG_ROWS - Math.max(0, step.down);
	for (const leg of Object.keys(LEGS) as Leg[]) {
		const [from, to] = LEGS[leg];
		const swing = step.legs[leg];
		for (let r = 0; r < long; r++) {
			// From the foot up, so that whatever is cut off comes off the top.
			const row = TAPIR_PIXELS[SHIFTY_H - long + r]!;
			const y = SHIFTY_H - long + r - (swing.lifted ? 1 : 0) - (legs.kind === 'jump' ? 2 : 0);
			const over = Math.round((swing.to * (r + 1)) / long);
			for (let x = from; x <= to; x++) dot(x + over, y, row[x], TAPIR_PALETTE);
		}
	}
	for (let y = 0; y < BODY_ROWS; y++) {
		const row = y === TAPIR_EYE.y ? eyed(TAPIR_PIXELS[y]!, eye) : TAPIR_PIXELS[y]!;
		for (let x = 0; x < row.length; x++) dot(x, y + step.down, row[x], TAPIR_PALETTE);
	}
	if (wear) wear.rows.forEach((row, y) => [...row].forEach((p, x) => dot(x, y - wear.up + step.down, p, wear.palette)));
	return dots;
};
