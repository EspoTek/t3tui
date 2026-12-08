import {cosmicCelebrations} from './cosmic.ts';
import {energyCelebrations} from './energy.ts';
import {kineticCelebrations} from './kinetic.ts';
import {pinballCelebrations} from './pinball.ts';
import {playfieldCelebrations} from './playfield.ts';
import {retroCelebrations} from './retro.ts';
import {wordplayCelebrations} from './wordplay.ts';
import type {Celebration} from './types.ts';

export {CELEBRATION_ROWS, DMD, FRAME_MS, HOLD_FRAMES, type Celebration, type Cell, type Grid} from './types.ts';
export {bannerLayout, settledBanner} from './banner.ts';

// Every celebration that can play when a thread is settled. Each entry has a
// unique name, a pure deterministic frame function, and ends on settledBanner.
export const CELEBRATIONS: readonly Celebration[] = [
	...pinballCelebrations,
	...kineticCelebrations,
	...energyCelebrations,
	...cosmicCelebrations,
	...retroCelebrations,
	...playfieldCelebrations,
	...wordplayCelebrations,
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
