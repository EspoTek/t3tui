import {BERET, HARD_HAT, TOP_HAT} from './outfits.ts';
import {LETTER_COUNT, ROPE, alongTheWords, comingIn, going, signingOff, wave} from './moves.ts';
import {LETTERS, WORDS_W, WORD_PIXELS, scene, through} from './stage.ts';
import {easeInOutCubic, easeOutCubic, lerp, type Celebration} from './types.ts';

// Shifty puts his back into it: the words are hauled, unravelled, laid, painted, poured,
// conjured up or swept together.

// ---------------------------------------------------------------- the settler

export const settler: Celebration = scene({
	name: 'the-settler',
	description: 'Shifty hauls the words in on a cart, all the way from the left, with the letters rattling. He pulls up, they hop down, the cart rolls off, and there they settle',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const STOPS = 24;
		const OFF = 30;
		const him = going(f, st.left - 18, st.home, 0, STOPS);
		const towed = him.x - st.home;
		// Up on the cart they are this much off the ground.
		const UP = 2;
		const rolled = through(f, OFF + 3, OFF + 15);
		const cart = Math.round(towed + (st.left - WORDS_W - 4) * rolled ** 1.5);
		st.words(({i}) => {
			const rattle = f < STOPS ? Math.round(rng() + 0.5 * Math.sin(f * 1.9 + i * 2.1)) : 0;
			// Pulling up throws them forward, and they swing back.
			const lurch = f >= STOPS && f < OFF ? Math.round(3 * Math.exp(-(f - STOPS) / 2.5) * Math.cos((f - STOPS) * 1.2)) : 0;
			const hop = through(f, OFF - 3 + i * 0.35, OFF + 5 + i * 0.35);
			return {dx: towed + lurch, dy: Math.round(-UP * (1 - hop) - 4 * wave(hop)) + (f < STOPS ? rattle : 0), color: hop >= 1 ? '#a6dc62' : '#7fae4c'};
		});
		if (rolled < 1) {
			st.box(cart - 1, st.floor - 3, cart + WORDS_W, st.floor - 3, '#a06a3c');
			// Two spokes across each wheel, upright and then slanting as it turns.
			const spokes = Math.abs(Math.floor(cart / 3)) % 2;
			for (const w of [5, WORDS_W - 6])
				st.disc(cart + w, st.floor - 2, 2.3, (dx, dy) => (Math.hypot(dx, dy) > 1.5 ? '#d8a468' : (spokes ? dx === 0 || dy === 0 : Math.abs(dx) === Math.abs(dy)) ? '#a06a3c' : '#4a2f1a'));
		}
		// The rope from the cart to his collar, until he drops it.
		if (f < OFF) st.line(towed + WORDS_W, st.floor - 3, him.x + 12, st.stand + 8, ROPE);
		const facing = f < OFF + 6 ? 'right' : 'left';
		st.shifty(him.x, {face: facing, legs: f >= OFF + 4 && f < OFF + 8 ? {kind: 'walk', step: Math.floor(f / 2)} : him.legs, eye: f < STOPS ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- the tangle

const THREAD = '#ff86bd';
export const tangle: Celebration = scene({
	name: 'the-tangle',
	description: 'A thread has got itself into a terrible tangle. Shifty takes the loose end and pulls, and the ball rolls towards him, running out into the words',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const PULLS = 16;
		const OUT = 42;
		const {x, legs} = comingIn(st, f, 12);
		const run = through(f, PULLS, OUT);
		const ball = {x: lerp(6, WORDS_W + 1, run), r: lerp(8.4, 1, run)};
		const y = st.floor - ball.r;
		// It leaves the words behind it, still slack where they have only just run out.
		st.words(({x: lx, i}) => {
			const behind = ball.x - 3 - lx;
			if (run <= 0 || (behind < 0 && run < 1)) return null;
			const slack = run < 1 ? Math.max(0, 1 - behind / 12) : 0;
			return {dy: Math.round(2.4 * slack * Math.sin(f * 0.9 + i * 2)), color: slack > 0.5 ? '#c85a90' : THREAD};
		});
		const tugging = f >= PULLS && f < OUT;
		st.shifty(x + (tugging ? Math.floor(f / 3) % 2 : 0), {legs: tugging ? {kind: 'walk', step: Math.floor(f / 3)} : legs, eye: f >= 13 && f < OUT ? 'ahead' : signingOff(f, last)});
		if (run >= 1) return;
		// Strands wound two ways, turning as it rolls, with loops sticking out of it.
		const turn = f < PULLS ? 0.25 * Math.sin(f * 0.8) : (ball.x - 6) / 5;
		st.disc(ball.x, y, ball.r, (dx, dy) => {
			const u = dx * Math.cos(turn) + dy * Math.sin(turn);
			const v = dy * Math.cos(turn) - dx * Math.sin(turn);
			const strand = u + v > 0 ? Math.sin(u * 1.9 + v * 0.7) : Math.sin(v * 2 - u * 0.5);
			return strand > 0.35 ? '#ffb3d6' : strand > -0.45 ? THREAD : '#a83f74';
		});
		for (let i = 0; i < 5; i++) {
			const [a, size] = [rng() * 7 + turn, (1.5 + rng() * 2) * (1 - run)];
			if (size > 0.8) st.oval(ball.x + Math.cos(a) * ball.r, y + Math.sin(a) * ball.r, size, size, THREAD);
		}
		// The loose end lies on the ground until he has picked it up.
		const end = {x: x + 1, y: st.stand + 10};
		const lying = f < 13;
		const sag = lying ? 0 : 4 * (1 - through(f, 13, PULLS));
		const to = lying ? {x: WORDS_W - 4, y: st.floor} : end;
		const from = {x: ball.x + ball.r * 0.7, y: lying ? st.floor : y};
		for (let i = 0; i <= 60; i++) st.dot(lerp(from.x, to.x, i / 60), Math.min(st.floor, lerp(from.y, to.y, i / 60) + sag * wave(i / 60) - (lying ? Math.max(0, Math.sin(i / 4)) : 0)), THREAD);
	},
});

// ---------------------------------------------------------------- settling the foundations

export const bricks: Celebration = scene({
	name: 'settle-the-foundations',
	description: 'Foreman Shifty nods the bricks down, a course at a time from the ground up. When the last one is on, the whole thing settles with a bump',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const BUMP = 40;
		const {x, legs} = comingIn(st, f, 9);
		const lowest = Math.max(...WORD_PIXELS.map(p => p.y));
		const laid = (p: {x: number; y: number}) => 9 + (lowest - p.y) * 1.6 + ((p.x * 7) % 5) * 0.5;
		st.jolt = f === BUMP ? 1 : 0;
		const up = f < BUMP ? 1 : 0;
		for (const p of WORD_PIXELS) {
			const t = through(f, laid(p), laid(p) + 4);
			if (t <= 0) continue;
			st.dot(p.x, p.y - up - 14 * (1 - t ** 2), f >= BUMP + 2 ? '#f08050' : t < 1 ? '#ffb48a' : (p.x + (p.y % 2)) % 2 ? '#d8623a' : '#b84e2e');
		}
		// The dust it presses out from under it.
		const t = (f - BUMP) / 6;
		if (t > 0 && t < 1) for (let i = 0; i < 12; i++) st.dot(lerp(WORDS_W / 2, i % 2 ? -8 : WORDS_W + 6, 0.5 + (i / 12) * 0.4 + t * 0.2), st.floor - (1 + (i % 3)) * wave(t), '#a89a8a');
		st.jolt = 0;
		const nodding = f >= 10 && f < BUMP - 3 && f % 5 < 2;
		st.shifty(x, {legs: nodding ? {kind: 'lie', down: 1} : legs, eye: f < BUMP + 2 ? 'ahead' : signingOff(f, last), wear: HARD_HAT});
	},
});

// ---------------------------------------------------------------- letting the paint settle

const PAINTS = ['#ff5d6c', '#ffc43a', '#4fb3ff', '#5fd08a', '#c07bff'];
export const paint: Celebration = scene({
	name: 'let-the-paint-settle',
	description: 'Shifty, in a beret, flings paint at the wall, blob after blob. It runs, and drips, and when it has settled it turns out he knew what he was doing',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const {x, legs} = comingIn(st, f, 9);
		const BLOBS = 13;
		const blobs = Array.from({length: BLOBS}, (_, i) => ({i, at: 9 + i * 1.3, x: 2 + ((i * 16) % 38) + rng() * 3, y: 4 + ((i * 7) % 12) + rng() * 2, r: 5 + rng() * 1.8}));
		const RUNS = 29;
		// What is under the paint keeps the colour of the blob that hit it, until it has dried.
		const colorAt = new Map<string, string>();
		for (const b of blobs) {
			const hit = f - (b.at + 5);
			if (hit < 0) continue;
			const run = through(f, RUNS + (b.i % 5), RUNS + 12 + (b.i % 5));
			const color = PAINTS[b.i % PAINTS.length]!;
			const r = b.r * Math.min(1, 0.6 + hit * 0.2);
			for (const p of WORD_PIXELS) if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + 3) colorAt.set(`${p.x},${p.y}`, color);
			// It runs off the wall from the top down, leaving a drip or two behind.
			const top = b.y - r + run * (st.floor + 2 - (b.y - r));
			st.disc(b.x, b.y, r, (_dx, dy) => (b.y + dy >= top ? color : null));
			for (const drip of [-2, 1, 3]) {
				const from = b.y + r * 0.6;
				const to = from + (4 + ((drip + b.i) % 3) * 3) * through(f, b.at + 8, RUNS + 6);
				for (let y = Math.max(from, top); y <= Math.min(st.floor, to); y++) st.dot(b.x + drip, y, color);
			}
		}
		if (f >= RUNS) st.words(() => ({color: p => (f >= RUNS + 14 ? '#ff7f6a' : (colorAt.get(`${p.x},${p.y}`) ?? null))}));
		for (const b of blobs) {
			const t = (f - b.at) / 5;
			if (t > 0 && t < 1) st.disc(lerp(x - 1, b.x, t), lerp(st.stand + 10, b.y, t) - 5 * wave(t), 1.8, PAINTS[b.i % PAINTS.length]!);
		}
		const flinging = f >= 9 && f < 9 + BLOBS * 1.3;
		st.shifty(x + (flinging && f % 3 === 0 ? 1 : 0), {legs, eye: f < RUNS + 10 ? 'ahead' : signingOff(f, last), wear: BERET});
	},
});

// ---------------------------------------------------------------- letting the fizz settle

const BOTTLE = {
	rows: ['.gg.', '.gg.', '.GG.', '.GG.', 'GGGG', 'GlGG', 'GwwG', 'GwwG', 'GlGG', 'GGGG'],
	palette: {g: '#e8c858', G: '#2f8a52', l: '#7fd09a', w: '#f4efdc'},
};
export const fizz: Celebration = scene({
	name: 'let-the-fizz-settle',
	description: 'Shifty gives a bottle a good shake and pops the cork. Foam fills the panel to the top, and when the fizz has settled the words are left',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const POPS = 17;
		const stood = st.home + 7;
		const foam = Array.from({length: 90}, () => ({x: -4 + rng() * (WORDS_W + 10), y: rng(), r: 1.4 + rng() * 2.4, shade: rng()}));
		const him = f < 38 ? comingIn(st, f, 9, stood) : going(f, stood, st.home, 38, 44);
		const full = easeOutCubic(through(f, POPS + 1, POPS + 8)) * (1 - easeInOutCubic(through(f, POPS + 12, POPS + 26)));
		if (f >= POPS + 6) st.words(() => ({color: '#f6e08c'}));
		const depth = full * (st.floor + 3);
		if (depth > 0.5) {
			for (let x = -4; x < WORDS_W + 3; x++) {
				const top = st.floor - depth + 1.2 * Math.sin(x * 0.6 + f * 0.4);
				for (let y = Math.max(0, Math.round(top + 2)); y <= st.floor; y++) if (full > 0.75 || (x * 3 + y * 5 + f) % 7 > 4 - full * 5) st.dot(x, y, '#f0e4bc');
			}
			for (const b of foam) if (b.x < WORDS_W + 3) st.disc(b.x, st.floor - b.y * depth, b.r * Math.min(1, 0.4 + full), b.shade > 0.6 ? '#ffffff' : b.shade > 0.3 ? '#fff6d8' : '#e2d09a');
		}
		// The last bubbles, on their way up through nothing much.
		for (const [i, b] of foam.entries()) if (i % 4 === 0 && f > POPS + 14 && f < last - 2) {
			const y = st.floor - ((f * (0.5 + b.shade * 0.5) + b.y * 20) % 20);
			if (y > st.floor - 20 * (1 - through(f, POPS + 20, last - 2))) st.dot(b.x, y, '#a8975a');
		}
		const shaking = f >= 9 && f < POPS;
		const sunk = Math.round(12 * through(f, 36, 40));
		const bottle = {x: (f < 38 ? him.x : stood) - 4, y: st.stand + 5 + (shaking ? Math.round(2 * Math.sin(f * 2.2)) : 0) + sunk};
		st.shifty(him.x, {legs: him.legs, eye: shaking ? 'shut' : f < 38 ? 'ahead' : signingOff(f, last)});
		if (sunk < 12) st.sprite(f < POPS ? BOTTLE.rows : ['....', ...BOTTLE.rows.slice(1)], BOTTLE.palette, bottle.x, bottle.y);
		// The jet, and the cork going the other way about it.
		if (f >= POPS && f < POPS + 11) for (let i = 0; i < 26; i++) {
			const t = i / 26;
			st.disc(bottle.x + 1.5 - 22 * t, bottle.y - 7 * wave(t * 0.7) + (i % 3) - 1 + t * 5, 0.8 + t * 1.6, i % 2 ? '#ffffff' : '#fff0c0');
		}
		const cork = (f - POPS) / 8;
		if (cork >= 0 && cork < 1) st.box(Math.round(bottle.x + 1 - 34 * cork), Math.round(bottle.y - 16 * wave(cork * 0.8)), Math.round(bottle.x + 2 - 34 * cork), Math.round(bottle.y - 16 * wave(cork * 0.8)) + 1, '#c8945a');
	},
});

// ---------------------------------------------------------------- settled by magic

export const magic: Celebration = scene({
	name: 'settled-by-magic',
	description: 'Nothing in front of him, nothing up his sleeves. Shifty tips his top hat, and thirteen letters come sparkling out of it and find their places',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const {x, legs} = comingIn(st, f, 11);
		const out = (i: number) => 14 + i * 1.5;
		const hat = {x: x + 9, y: st.stand - 3};
		st.words(l => {
			const t = through(f, out(l.i), out(l.i) + 10);
			if (t <= 0) return null;
			const e = easeInOutCubic(t);
			return {
				dx: Math.round((hat.x - l.x) * (1 - e)),
				dy: Math.round((hat.y - l.y) * (1 - e) - 3 * wave(t)),
				// It grows out of a spark.
				color: p => (Math.max(Math.abs(p.x - l.x), Math.abs(p.y - l.y)) <= 0.5 + t * 8 ? (t < 1 ? '#ffffff' : f < out(l.i) + 13 ? '#ffe45c' : '#ff9df0') : null),
			};
		});
		// Stardust along the way each of them went.
		for (const l of LETTERS)
			for (let i = 0; i < 7; i++) {
				const then = i / 7;
				const age = f - out(l.i) - then * 10;
				if (age < 0 || age > 7) continue;
				const e = easeInOutCubic(then);
				st.dot(lerp(hat.x, l.x, e) + ((i * 5 + l.i) % 5) - 2, lerp(hat.y, l.y, e) - 3 * wave(then) + age * 0.5 + (i % 3), age % 2 < 1 ? '#ffe45c' : '#a05fd8');
			}
		const pouring = f >= out(0) - 1 && f < out(LETTER_COUNT);
		st.shifty(x, {legs: pouring && Math.floor(f / 2) % 2 ? {kind: 'lie', down: 1} : legs, eye: pouring ? 'ahead' : signingOff(f, last), wear: TOP_HAT});
	},
});

// ---------------------------------------------------------------- settling the mess

export const mess: Celebration = scene({
	name: 'settle-the-mess',
	description: 'Somebody has left bits of letters all over the floor. Shifty goes over it with a broom, there and back, and they fly up into place as he sweeps',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const TURNS = 18;
		const STOPS = 34;
		const him = alongTheWords(st, f, TURNS, STOPS);
		const ahead = him.face === 'left' ? -1 : 1;
		const mouth = {x: him.x + (ahead < 0 ? 1 : 27), y: st.stand + 10};
		const brush = {x: mouth.x + ahead * (6 + Math.round(1.5 * Math.sin(f * 0.9))), y: st.floor - 2};
		// When the brush gets to a place on the way there, by looking along its way.
		const reached = (x: number): number => {
			for (let g = 0; g < TURNS; g++) if (alongTheWords(st, g, TURNS, STOPS).x - 5 <= x) return g;
			return TURNS;
		};
		const when = Array.from({length: WORDS_W + 8}, (_, i) => reached(i - 2));
		for (const p of WORD_PIXELS) {
			const [from, high, wait] = [Math.floor(rng() * (WORDS_W + 4)), Math.floor(rng() ** 2 * 4), rng() * 14];
			const swept = when[from]! + wait;
			const t = through(f, swept, swept + 10);
			const e = easeInOutCubic(t);
			st.dot(lerp(from - 2, p.x, e), lerp(st.floor - high, p.y, e) - 5 * wave(t), t >= 1 ? '#8fc8ff' : t > 0 ? '#dcecff' : ['#5a7490', '#7290ae', '#486078'][Math.floor(high) % 3]!);
		}
		st.shifty(him.x, {face: him.face, legs: him.legs, eye: f < STOPS + 3 ? 'ahead' : signingOff(f, last)});
		// The broom, until he turns round with it and it is out of sight behind him.
		if (f < STOPS) {
			st.line(mouth.x - ahead * 3, mouth.y - 4, brush.x, brush.y - 1, '#a8703a');
			st.box(brush.x - 2, brush.y, brush.x + 2, brush.y, '#c0503a');
			for (let dx = -2; dx <= 2; dx++) st.line(brush.x + dx, brush.y + 1, brush.x + dx - ahead * (dx % 2), st.floor, '#f0d070');
			for (let i = 0; i < 3; i++) st.dot(brush.x + ahead * (4 + ((f + i * 3) % 5)), st.floor - ((f + i * 2) % 4), '#6a6a6a');
		}
	},
});
