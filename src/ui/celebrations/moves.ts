import type {Legs, Pose} from './shifty.ts';
import {LETTERS, through, type Stage} from './stage.ts';
import {lerp} from './types.ts';

// How Shifty gets about in the scenes, and what several of them share.

export const LETTER_COUNT = LETTERS.length;
export const ROPE = '#e2c078';

// Up from 0 and back to 0 as t goes from 0 to 1: the path of anything thrown.
export const wave = (t: number): number => Math.sin(t * Math.PI);

export type Going = {x: number; legs: Legs};
type Gait = 'walk' | 'gallop';

// Getting from one place to another between two frames: where he is, and what his
// legs do. He slows down as he arrives, and stands there after.
export const going = (f: number, from: number, to: number, start: number, end: number, how: Gait = 'walk'): Going => {
	const t = through(f, start, end);
	const x = Math.round(lerp(from, to, 1 - (1 - t) ** 1.6));
	const step = Math.floor((f - start) / 2);
	return {x, legs: t <= 0 || t >= 1 ? {kind: 'stand'} : {kind: how, step}};
};
// Coming in from the right. His nose is in the picture from the first frame.
export const comingIn = (st: Stage, f: number, end: number, to = st.home, how: Gait = 'walk'): Going => going(f, st.right - 6, to, 0, end, how);

// In from the right with something held out in front of him, along the words to
// their far end by frame `turns`, and back to his place by frame `stops`.
export const alongTheWords = (st: Stage, f: number, turns: number, stops: number): Going & {face: 'left' | 'right'} =>
	f < turns ? {...going(f, st.right - 6, 6, 0, turns), face: 'left'} : {...going(f, 6, st.home, turns, stops), face: f < stops + 3 ? 'right' : 'left'};

// A leap from one place to another, `high` pixels up at its top.
export const leap = (f: number, from: number, to: number, start: number, end: number, high: number): {x: number; up: number; legs: Legs} => {
	const t = through(f, start, end);
	return {x: Math.round(lerp(from, to, t)), up: Math.round(high * wave(t)), legs: t > 0 && t < 1 ? {kind: 'jump'} : {kind: 'stand'}};
};

// How a scene ends: a slow blink, and he is glancing over his shoulder again.
export const signingOff = (f: number, last: number): Pose['eye'] => (f >= last - 4 && f < last ? 'shut' : 'back');
