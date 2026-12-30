import {BEEKEEPERS_HAT, CAPTAINS_CAP, FLYING_CAP, SCARF} from './outfits.ts';
import {comingIn, going, leap, signingOff, wave} from './moves.ts';
import {LAIN, SHIFTY_W} from './shifty.ts';
import {LETTERS, LETTER_TOPS, WORDS_W, WORD_PIXELS, scene, through} from './stage.ts';
import {easeInOutCubic, easeOutCubic, lerp, type Celebration} from './types.ts';

// Things in the air or on the water that settle: dust, snow, leaves, waves, sparks, bees,
// and whoever comes down from the sky.

// ---------------------------------------------------------------- the dust settling

const DUST = ['#8a7453', '#a58d66', '#c0a87e'];
export const dust: Celebration = scene({
	name: 'let-the-dust-settle',
	description: 'Shifty tears across and back and kicks up a cloud that hides everything. The dust settles, and there are the words with him beside them',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const TURNS = 11;
		const STOPS = 22;
		const far = -14;
		const at = (when: number) => (when < TURNS ? going(when, st.right - 6, far, 0, TURNS, 'gallop') : going(when, far, st.home, TURNS, STOPS, 'gallop'));
		if (f >= STOPS - 5) st.words(() => ({color: '#ecca92'}));
		const him = at(f);
		st.shifty(him.x, {face: f >= TURNS && f < STOPS + 6 ? 'right' : 'left', legs: him.legs, eye: f < STOPS + 6 ? 'ahead' : signingOff(f, last)});
		// Puffs from under his feet, all the way there and back. Each swells and
		// drifts up, then comes down, thinning out until only specks are left.
		const PUFFS = 84;
		for (let i = 0; i < PUFFS; i++) {
			const born = (i / PUFFS) * STOPS;
			const [side, high, size, shade, rest] = [rng() * 16 - 8, 3 + rng() * 14, 2.5 + rng() * 3.2, Math.floor(rng() * DUST.length), rng()];
			if (f <= born) continue;
			const x = at(born).x + SHIFTY_W / 2 + side;
			const risen = easeOutCubic((f - born) / 9);
			const fallen = through(f, STOPS + 2 + rest * 8, STOPS + 15 + rest * 8);
			const y = st.floor - high * risen * (1 - easeInOutCubic(fallen));
			const r = size * Math.min(1, (f - born) / 5) * (1 - fallen);
			if (r > 0.6) {
				// Its edge is ragged, and more so the thinner it is.
				const ragged = 0.55 + 0.45 * fallen;
				st.disc(x, y, r, (dx, dy) => (Math.hypot(dx, dy) > r * (1.1 - ragged * 0.5) && Math.abs(Math.round(x + dx) + Math.round(y + dy)) % 2 ? DUST[0]! : DUST[shade]!));
			} else if (fallen > 0) st.dot(x, st.floor, DUST[shade]!);
		}
	},
});

// ---------------------------------------------------------------- the snow settling

export const snow: Celebration = scene({
	name: 'let-the-snow-settle',
	description: 'It is blowing a blizzard. Shifty comes in wrapped in a scarf and shakes himself off, the wind drops, and the snow settles on the words, on the ground and on him',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const CALM = 24;
		const wide = st.right - st.left;
		const flakes = Array.from({length: Math.round(wide * 0.9)}, () => ({x0: rng() * wide, y0: rng() * 20, speed: 2 + rng() * 2.5, fall: 0.35 + rng() * 0.5}));
		const {x, legs} = comingIn(st, f, 13);
		const shaking = f >= 17 && f < CALM;
		// The words are there under the frost, which comes through as it lands on them.
		st.words(() => {
			const order = rng();
			return {color: p => {
				const frosted = f - 14 - (((p.x * 7 + p.y * 13) % 17) / 17) * 20 - order * 8;
				return frosted < 0 ? '#2f4a66' : frosted < 2 ? '#ffffff' : '#9ad6ff';
			}};
		});
		st.shifty(x + (shaking ? (f % 2 ? 1 : -1) : 0), {legs, eye: shaking ? 'shut' : signingOff(f, last), wear: SCARF});
		const settling = through(f, CALM, last - 2);
		// What has come to rest: on the ground, on top of each letter, and along his back.
		const lies = (px: number, py: number) => {
			if (rng() < settling * 1.02) st.dot(px, py, '#f4faff');
		};
		for (let px = st.left; px < st.right; px++) lies(px, st.floor);
		for (const p of LETTER_TOPS) lies(p.x, p.y - 1);
		if (f >= CALM) for (let dx = 18; dx <= 22; dx++) lies(st.home + dx, st.stand - 1);
		// And what is still in the air: across, while the wind blows, and then straight down.
		for (const [i, {x0, y0, speed, fall}] of flakes.entries()) {
			const blown = Math.min(f, CALM) * speed + 6 * easeOutCubic(through(f, CALM, CALM + 8));
			const y = y0 + f * fall;
			if (f > CALM && y - CALM * fall > 20 + y0 * 0.2) continue;
			const wrapped = f <= CALM ? y % 20 : ((y0 + CALM * fall) % 20) + (f - CALM) * (fall + 0.5);
			if (wrapped < 20 && f < last) st.dot(st.left + ((((x0 - blown) % wide) + wide) % wide), wrapped, i % 3 ? '#dcebf7' : '#ffffff');
		}
	},
});

// ---------------------------------------------------------------- the leaves settling

const LEAVES = ['#e2582c', '#f0a030', '#c8402a', '#f4c84a', '#a8642a'];
export const leaves: Celebration = scene({
	name: 'let-the-leaves-settle',
	description: 'Autumn leaves are lying about everywhere. Shifty fills his cheeks and blows, they whirl up, and every one of them settles into a letter',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const BLOWS = 14;
		const wide = st.right - st.left;
		const flying = WORD_PIXELS.map(p => ({p, x: st.left + rng() * wide, y: st.floor - Math.floor(rng() ** 2 * 4), wait: rng() * 7, curl: rng() * 6.3, reach: 3 + rng() * 6, shade: Math.floor(rng() * LEAVES.length)}));
		const {x, legs} = comingIn(st, f, 11);
		const blowing = f >= BLOWS && f < BLOWS + 9;
		st.shifty(x + (blowing ? f % 2 : 0), {legs: blowing ? {kind: 'lie', down: 1} : legs, eye: blowing ? 'shut' : f < 38 ? 'ahead' : signingOff(f, last)});
		if (blowing)
			for (let i = 0; i < 4; i++) {
				const from = x - 3 - ((f * 5 + i * 9) % 34);
				st.line(from, st.stand + 9 + i * 2 - 2, from - 5, st.stand + 9 + i * 2 - 3, '#6f8590');
			}
		for (const l of flying) {
			const t = through(f, BLOWS + 1 + l.wait, BLOWS + 18 + l.wait);
			const spin = (1 - t) * t * 4 * l.reach;
			const px = lerp(l.x, l.p.x, easeInOutCubic(t)) + spin * Math.cos(l.curl + f * 0.45);
			const py = lerp(l.y, l.p.y, easeInOutCubic(t)) + spin * 0.7 * Math.sin(l.curl + f * 0.45) - 4 * wave(t);
			st.dot(px, Math.min(st.floor, py), t >= 1 && f > BLOWS + 20 + l.wait ? '#ff9d42' : LEAVES[l.shade]!);
		}
	},
});

// ---------------------------------------------------------------- the waters settling

export const waters: Celebration = scene({
	name: 'settle-the-waters',
	description: 'A storm at sea, and the letters are being thrown about in it. Captain Shifty rows in, and the waves go down until it is flat calm',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const rough = 1 - easeInOutCubic(through(f, 16, 42));
		const swell = (x: number) => rough * (3 * Math.sin(x * 0.17 + f * 0.42) + 1.6 * Math.sin(x * 0.31 - f * 0.3));
		// The tide goes out with the storm, as far as the panel's last row.
		const level = lerp(st.floor - 1, 13, rough);
		st.words(l => ({dy: Math.round(swell(l.x) - rough * (l.word ? 0 : 1)), dx: Math.round(rough * 1.5 * Math.sin(f * 0.3 + l.i)), color: rough > 0.15 ? '#4fa8a8' : '#74e6d8'}));
		const him = comingIn(st, f, 20);
		const bob = Math.round(swell(him.x + 14) * 0.7);
		st.shifty(him.x, {eye: f < 34 ? 'ahead' : signingOff(f, last), wear: CAPTAINS_CAP}, -bob);
		// The boat, round his legs, and an oar.
		const hull = st.floor - 6 + bob;
		for (let y = 0; y < 5; y++) st.box(him.x + 1 + y, hull + y, him.x + SHIFTY_W - 1 - y, hull + y, y === 0 ? '#e8d2a0' : y === 2 ? '#c0503a' : '#94603a');
		const stroke = f < 22 ? Math.round(4 * Math.sin(f * 0.6)) : 0;
		st.line(him.x + 15, hull - 2, him.x + 15 + stroke, hull + 6, '#d8b070');
		for (let x = st.left; x < st.right; x++) {
			const top = Math.round(level + swell(x));
			for (let y = Math.max(0, top); y <= st.floor; y++) st.dot(x, y, y === top ? (rough > 0.3 && swell(x) < -2.2 * rough ? '#e6f7ff' : '#5fb4e6') : (x + y * 2 + Math.floor(f / 3)) % 5 === 0 ? '#2f7fbe' : '#1f5f9a');
		}
	},
});

// ---------------------------------------------------------------- settling the swarm

export const swarm: Celebration = scene({
	name: 'settle-the-swarm',
	description: 'A swarm of bees is out. Shifty comes in a beekeeper\'s hat and puffs some smoke at them, and they settle, one to every dot of the letters',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const SMOKES = 13;
		const bees = WORD_PIXELS.map(p => ({p, a: rng() * 6.3, b: rng() * 6.3, r: 1 + rng() * 9, fast: 0.25 + rng() * 0.35, wait: rng() * 12}));
		const puffs = Array.from({length: 16}, (_, i) => ({at: SMOKES + i * 0.7, dy: rng() * 10 - 5, r: 1.5 + rng() * 2}));
		const {x, legs} = comingIn(st, f, 11);
		const smoking = f >= SMOKES && f < SMOKES + 12;
		for (const s of puffs) {
			const t = (f - s.at) / 14;
			if (t > 0 && t < 1) st.disc(x - 2 - 38 * easeOutCubic(t), st.stand + 9 + s.dy * t - 3 * t, s.r * (0.6 + t) * (1 - t * 0.7), t < 0.5 ? '#8a8f96' : '#5c6066');
		}
		const swarmAt = {x: WORDS_W / 2 + 11 * Math.sin(f * 0.19), y: 9 + 3 * Math.sin(f * 0.31)};
		for (const [i, b] of bees.entries()) {
			const home = easeInOutCubic(through(f, SMOKES + 8 + b.wait, SMOKES + 17 + b.wait));
			const px = lerp(swarmAt.x + b.r * 1.7 * Math.cos(b.a + f * b.fast), b.p.x, home);
			const py = lerp(swarmAt.y + b.r * 0.8 * Math.sin(b.b + f * b.fast * 1.3), b.p.y, home);
			if (home < 1 && (i + f) % 3 === 0) st.dot(px, py - 1, '#cfd8e0');
			st.dot(px, py, home < 1 && i % 3 === 0 ? '#8a6414' : '#ffcc33');
		}
		st.shifty(x, {legs: smoking && Math.floor(f / 2) % 2 ? {kind: 'lie', down: 1} : legs, eye: f < 38 ? 'ahead' : signingOff(f, last), wear: BEEKEEPERS_HAT});
	},
});

// ---------------------------------------------------------------- settling round the fire

export const campfire: Celebration = scene({
	name: 'settle-round-the-fire',
	description: 'Shifty lies down by a campfire. The sparks fly up and stay up, one for every dot of the letters, and the fire burns down under them',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const sparks = WORD_PIXELS.map(p => ({p, at: 8 + rng() * 24, drift: rng() * 6.3, from: rng() * 8 - 4}));
		const middle = WORDS_W / 2;
		const burning = 1 - easeInOutCubic(through(f, 28, 43));
		const logs = Math.round(4 * through(f, 42, 46));
		if (logs < 4) {
			st.line(middle - 8, st.floor + logs, middle + 5, st.floor - 2 + logs, '#7a4a2a');
			st.line(middle + 8, st.floor + logs, middle - 5, st.floor - 2 + logs, '#94603a');
		}
		for (let dx = -7; dx <= 7; dx++) {
			const high = burning * (1 - (dx / 8) ** 2) * (10 + 3 * Math.sin(f * 0.9 + dx * 1.4) + 2 * Math.sin(f * 1.7 - dx * 2.3));
			for (let h = 0; h < high; h++) st.dot(middle + dx, st.floor - 2 - h, h < high * 0.35 ? '#ffe9a0' : h < high * 0.7 ? '#ffb03a' : '#e8542a');
		}
		for (const s of sparks) {
			const t = through(f, s.at, s.at + 12);
			if (t <= 0) continue;
			const wander = (1 - t) * 4 * Math.sin(f * 0.5 + s.drift);
			st.dot(lerp(middle + s.from, s.p.x, easeInOutCubic(t)) + wander, lerp(st.floor - 6, s.p.y, easeOutCubic(t)), t < 1 ? '#ffe9a0' : (f + s.p.x * 3) % 11 === 0 && f < last - 2 ? '#ffd08a' : '#ff8c3a');
		}
		const {x, legs} = comingIn(st, f, 13);
		const down = Math.round(LAIN * easeInOutCubic(through(f, 16, 23)));
		st.shifty(x, {legs: down ? {kind: 'lie', down} : legs, eye: f < 40 ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- settling the Moon

export const moon: Celebration = scene({
	name: 'settle-the-moon',
	description: 'One small step for a tapir. Shifty comes bounding over the Moon in a space helmet, and the weightless letters sink slowly down to it',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		for (let i = 0; i < (st.right - st.left) / 3; i++) {
			const [x, y, bright] = [st.left + rng() * (st.right - st.left), rng() * 17, rng()];
			st.dot(x, y, bright > 0.7 ? '#8a8aa0' : '#44445a');
		}
		// The Earth, where there is sky to spare for it beside the words.
		st.disc(-13, 6, 4.5, (dx, dy) => (dx + dy > 3.5 ? '#1c3a6a' : Math.sin(dx * 1.3 + 1) + Math.sin(dy * 1.7 + dx) > 0.7 ? '#4fae5a' : '#3f8ae0'));
		for (let x = st.left; x < st.right; x++) st.dot(x, st.floor, Math.sin(x * 0.7) + Math.sin(x * 0.23) > 0.6 ? '#7c7c86' : '#a6a6b0');
		const drifting = LETTERS.map(() => ({a: rng() * 6.3, dx: rng() * 14 - 7, dy: -rng() * 5, wait: rng() * 8}));
		st.words(l => {
			const d = drifting[l.i]!;
			const t = easeInOutCubic(through(f, 16 + d.wait, 34 + d.wait));
			return {dx: Math.round((1 - t) * (d.dx + 2 * Math.sin(f * 0.12 + d.a))), dy: Math.round((1 - t) * (d.dy + 3 * Math.cos(f * 0.15 + d.a))), color: t >= 1 ? '#e8e8f4' : '#9a9ab4'};
		});
		// Three long, slow bounds.
		const BOUNDS = [0, 9, 18, 28];
		const start = st.right - 6;
		const n = BOUNDS.findIndex((b, i) => i > 0 && f < b);
		const [from, to] = n > 0 ? [lerp(start, st.home, (n - 1) / 3), lerp(start, st.home, n / 3)] : [st.home, st.home];
		const at = n > 0 ? leap(f, from, to, BOUNDS[n - 1]!, BOUNDS[n]!, 5) : {x: st.home, up: 0, legs: {kind: 'stand'} as const};
		for (const b of BOUNDS.slice(1)) {
			const t = (f - b) / 9;
			if (t <= 0 || t >= 1) continue;
			const landed = lerp(start, st.home, BOUNDS.indexOf(b) / 3) + SHIFTY_W / 2;
			for (const side of [-1, 1]) for (let i = 0; i < 4; i++) st.dot(landed + side * (9 + (3 + i * 2) * t), st.floor - 1 - (2 + i) * wave(t), '#c8c8d2');
		}
		st.shifty(at.x, {legs: at.legs, eye: f < 34 ? 'ahead' : signingOff(f, last)}, at.up);
		// The helmet, a glass bowl over his head.
		const bowl = {x: at.x + 8.5, y: st.stand - at.up + 6.5};
		st.oval(bowl.x, bowl.y, 8.5, 9, '#cfe2f2');
		st.line(bowl.x - 6, bowl.y - 4, bowl.x - 4, bowl.y - 6, '#ffffff');
	},
});

// ---------------------------------------------------------------- settlers from space

export const visitors: Celebration = scene({
	name: 'settlers-from-space',
	description: 'A flying saucer hums in over the panel and beams the letters down, then stops a little further on to beam down one more settler: Shifty',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const HOVERS = 9;
		const MOVES = 25;
		const THERE = 30;
		const GOES = 40;
		const over = [WORDS_W / 2, st.home + SHIFTY_W / 2] as const;
		const x = f < MOVES ? lerp(st.left - 4, over[0], easeOutCubic(through(f, 0, HOVERS))) : f < GOES ? lerp(over[0], over[1], easeInOutCubic(through(f, MOVES, THERE))) : lerp(over[1], st.right + 16, through(f, GOES, GOES + 6) ** 2);
		const y = 3 + (f % 8 < 4 ? 0 : 1) - Math.round(8 * through(f, GOES, GOES + 6) ** 2);
		const beaming = (f >= HOVERS && f < MOVES) || (f >= THERE && f < GOES - 1);
		if (beaming)
			for (let by = y + 2; by <= st.floor; by++) {
				const half = f < MOVES ? 8 + (by - y) * 0.95 : 8 + (by - y) * 0.55;
				for (let bx = Math.ceil(x - half); bx <= x + half; bx++) if ((bx + by + f) % 2 === 0) st.dot(bx, by, (by + f * 2) % 6 < 2 ? '#2f6a58' : '#1d4438');
			}
		st.words(l => {
			const t = through(f, HOVERS + 2 + (l.word ? 0 : 5) + Math.abs(l.x - over[0]) * 0.1, HOVERS + 10 + (l.word ? 0 : 5) + Math.abs(l.x - over[0]) * 0.1);
			return t <= 0 ? null : {dx: Math.round((over[0] - l.x) * (1 - easeOutCubic(t)) * 0.7), dy: Math.round(-(l.y - 2) * (1 - t)), color: t < 1 ? '#e8fff4' : '#6fe8b4'};
		});
		if (f >= THERE) {
			const down = through(f, THERE, GOES - 2);
			st.shifty(st.home, {legs: down < 1 ? {kind: 'jump'} : {kind: 'stand'}, eye: f < GOES ? 'ahead' : signingOff(f, last)}, Math.round((st.stand + 14) * (1 - down)));
		}
		if (f < GOES + 7) {
			st.disc(x, y - 1, 3.4, (_dx, dy) => (dy > 0 ? '#5fa8c8' : '#a8e4f4'), 1.4);
			for (let dy = 0; dy < 3; dy++) st.box(Math.round(x) - 11 + dy * 2 + (dy ? 0 : 2), y + dy, Math.round(x) + 11 - dy * 2 - (dy ? 0 : 2), y + dy, dy === 1 ? '#d0d6e0' : '#8c94a6');
			for (let i = -3; i <= 3; i++) st.dot(Math.round(x) + i * 3, y + 1, (i + f) % 3 === 0 ? '#ff5d6c' : '#ffe45c');
		}
	},
});

// ---------------------------------------------------------------- settling to the ground

const SILK = ['#ff6b5c', '#ffd454', '#5fb4ff', '#8fe07a'];
export const parachutes: Celebration = scene({
	name: 'settle-to-the-ground',
	description: 'Out of the sky come thirteen letters and one tapir, each under a parachute, swinging as they sink and settle into place',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const drops = LETTERS.map(() => ({wait: rng() * 9, sway: rng() * 6.3}));
		const falling = drops.map((d, i) => {
			const l = LETTERS[i]!;
			// The lower word goes first, so that nothing falls through it.
			const t = through(f, d.wait + (l.word ? -6 : 8), d.wait + (l.word ? 20 : 30));
			return {t, dx: Math.round((1 - t) * 4 * Math.sin(f * 0.22 + d.sway)), dy: Math.round(-(l.y + 5) * (1 - t))};
		});
		for (const l of LETTERS) {
			const d = falling[l.i]!;
			if (d.t >= 1) continue;
			const top = l.y + d.dy - 7;
			const color = SILK[l.i % SILK.length]!;
			st.box(l.x + d.dx - 1, top, l.x + d.dx + 1, top, color);
			st.box(l.x + d.dx - 3, top + 1, l.x + d.dx + 3, top + 1, color);
			for (const side of [-1, 1]) st.line(l.x + d.dx + side * 3, top + 2, l.x + d.dx + side * 2, top + 3, '#8a8a8a');
		}
		st.words(({i}) => ({dx: falling[i]!.dx, dy: falling[i]!.dy, color: falling[i]!.t < 1 ? '#d8d0bc' : '#fff0c4'}));
		// His own is so big that it only comes into the picture once he is down, and it falls over him.
		const down = through(f, 2, 26);
		const up = Math.round((st.stand + SHIFTY_W / 2) * (1 - down));
		const fallen = through(f, 25, 42);
		const at = {x: st.home + 14 + 13 * fallen, y: lerp(st.stand - up - 4, st.floor + 1, easeInOutCubic(fallen))};
		if (fallen < 1) {
			const r = 14 - 9 * fallen ** 2;
			st.disc(at.x, at.y, r, (dx, dy) => (dy > 0 ? (Math.abs(dx) % 6 < 1 && down < 1 ? '#8a8a8a' : null) : Math.floor((dx + 13) / 5) % 2 ? '#ff6b5c' : '#fff4e0'), 1.2);
		}
		st.shifty(st.home + Math.round((1 - down) * 3 * Math.sin(f * 0.25)), {legs: down < 1 ? {kind: 'jump'} : {kind: 'stand'}, eye: down < 1 ? 'ahead' : signingOff(f, last), wear: FLYING_CAP}, up);
	},
});
