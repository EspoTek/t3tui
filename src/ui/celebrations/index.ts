import {bath, eggs, film, ghost, look, nap, nerves, orchestra, roundUp, sign, stomach} from './calm.ts';
import {argument, balance, bill, cards, court, mystery, score, tab, toss} from './disputes.ts';
import type {Celebration} from './types.ts';
import {campfire, dust, leaves, moon, parachutes, snow, swarm, visitors, waters} from './weather.ts';
import {bricks, fizz, magic, mess, paint, settler, tangle} from './work.ts';

export {CELEBRATION_ROWS, FRAME_MS, HOLD_FRAMES, type Celebration, type Cell, type Grid} from './types.ts';

// Every scene that can play when a thread is settled: Shifty comes and settles
// something, and ends up beside the words THREAD SETTLED.
export const CELEBRATIONS: readonly Celebration[] = [
	...[nap, look, roundUp, nerves, orchestra, sign, ghost, stomach, bath, eggs, film],
	...[bill, argument, court, tab, score, mystery, toss, balance, cards],
	...[dust, snow, leaves, waters, swarm, campfire, moon, visitors, parachutes],
	...[settler, tangle, bricks, paint, fizz, magic, mess],
];

// Picks one celebration at random, excluding the one that played just before so
// two consecutive settles never repeat the same animation.
export const pickCelebration = (previousName: string | null, rng: () => number = Math.random): Celebration => {
	const pool = previousName === null ? CELEBRATIONS : CELEBRATIONS.filter(c => c.name !== previousName);
	if (pool.length === 0) throw new Error(`No celebrations left after excluding "${previousName}"`);
	const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
	return pool[index]!;
};

export const celebrationByName = (name: string): Celebration => {
	const found = CELEBRATIONS.find(c => c.name === name);
	if (!found) throw new Error(`Unknown celebration "${name}"`);
	return found;
};
