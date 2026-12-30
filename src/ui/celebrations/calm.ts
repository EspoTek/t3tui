import {EGG_SITTERS_COMB, COWBOY_HAT, SHEET, SHOWER_CAP, TAILS} from './outfits.ts';
import {wordPixels} from './font.ts';
import {LETTER_COUNT, ROPE, comingIn, going, leap, signingOff, wave} from './moves.ts';
import {LAIN, SHIFTY_W} from './shifty.ts';
import {LETTERS, WORDS_W, WORD_PIXELS, scene, through} from './stage.ts';
import {easeInOutCubic, easeOutCubic, lerp, type Celebration} from './types.ts';

// Shifty calms the letters down: they are restless, rowdy, wild or nervous, and he
// settles them.

// ---------------------------------------------------------------- settling down

// The letters can't keep still. He turns round once, as animals do, lies down, and
// they drop off with him.
export const nap: Celebration = scene({
	name: 'settle-down',
	description: 'The letters bob about, too restless to sleep. Shifty turns round once, lies down and nods off, and they settle down with him',
	frames: 48,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		st.words(({i}) => {
			// Those nearest him nod off first.
			const calm = easeInOutCubic(through(f, 24 + (LETTER_COUNT - i) * 0.8, 34 + (LETTER_COUNT - i) * 0.8));
			return {dy: Math.round(2.4 * (1 - calm) * Math.sin(f * 0.55 + i * 1.3)), color: calm > 0.95 ? '#b8c4ff' : calm > 0.4 ? '#8d9ae0' : '#6572b4'};
		});
		const {x, legs} = comingIn(st, f, 14);
		const down = Math.round(LAIN * easeInOutCubic(through(f, 22, 29)));
		const turning = f >= 15 && f < 21;
		st.shifty(x + (turning ? 1 : 0), {
			face: turning ? 'right' : 'left',
			legs: down ? {kind: 'lie', down} : f >= 15 && f < 22 ? {kind: 'walk', step: Math.floor(f / 2)} : legs,
			eye: f >= 31 ? 'shut' : 'back',
		});
		[
			{at: 34, dx: 3, y: 7, ch: 'z'},
			{at: 39, dx: 5, y: 4, ch: 'z'},
			{at: last, dx: 8, y: 1, ch: 'Z'},
		].forEach(z => {
			if (f >= z.at) st.text(st.home + z.dx, z.y, z.ch, '#b8c4ff');
		});
	},
});

// ---------------------------------------------------------------- "settle down, you lot"

const RIOT = ['#ff5d6c', '#ffb03a', '#ffe45c', '#5fd06a', '#4fb3ff', '#c07bff'];
export const look: Celebration = scene({
	name: 'settle-down-you-lot',
	description: 'The letters are jumping about like a class with no teacher. Shifty walks in, stamps his foot and leans in to look at them. They freeze, and one by one go back to their places',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const LOOKS = 17;
		const YIELDS = 24;
		const when = Math.min(f, LOOKS);
		st.jolt = f === LOOKS || f === LOOKS + 1 ? 1 : 0;
		st.words(({i}) => {
			const [hop, beat, start, sway] = [4 + rng() * 5, 0.32 + rng() * 0.25, rng() * 6, rng() * 6 - 3];
			const sat = through(f, YIELDS + i * 1.3, YIELDS + 4 + i * 1.3);
			const out = 1 - easeInOutCubic(sat);
			return {
				dx: Math.round(out * (sway + 2 * Math.sin(when * beat * 0.7 + start))),
				dy: Math.round(out * (3 - hop * Math.abs(Math.sin(when * beat + start)))),
				color: sat >= 1 ? '#8fe0b0' : f >= LOOKS ? '#8a9a90' : RIOT[(i + Math.floor(f / 3)) % RIOT.length]!,
			};
		});
		const {x, legs} = comingIn(st, f, 13);
		// He leans in at them until they start to give way.
		const leaning = Math.round(4 * (easeOutCubic(through(f, LOOKS - 2, LOOKS)) - easeInOutCubic(through(f, YIELDS + 4, YIELDS + 14))));
		st.jolt = 0;
		st.shifty(x - leaning, {legs: f >= LOOKS - 2 && f < LOOKS ? {kind: 'walk', step: 3} : legs, eye: f >= LOOKS - 2 && f < last - 5 ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- settling the wild ones

export const roundUp: Celebration = scene({
	name: 'settle-the-wild-ones',
	description: 'The letters are running wild. Shifty strolls in under a cowboy hat, whirls a lasso, throws it round the lot of them and pulls them into line',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const THROWN = 23;
		const ROUND = 28;
		const TIGHT = 37;
		const caught = easeInOutCubic(through(f, ROUND, TIGHT));
		st.words(({i}) => {
			const [roam, beat, start] = [6 + rng() * 9, 0.09 + rng() * 0.08, rng() * 7];
			const wild = 1 - caught;
			return {
				dx: Math.round(wild * roam * Math.sin(f * beat + start)),
				dy: Math.round(wild * (2 - 6 * Math.abs(Math.sin(f * 0.42 + i * 1.7)))),
				color: caught > 0.9 ? '#ffab4a' : '#b97a3a',
			};
		});
		const {x, legs} = comingIn(st, f, 11);
		const heaving = f >= ROUND && f < TIGHT;
		st.shifty(x + (heaving ? 1 + (f % 2) : 0), {legs, eye: f >= 12 && f < TIGHT ? 'ahead' : signingOff(f, last), wear: COWBOY_HAT});
		if (f < 11 || f > TIGHT + 5) return;
		// The loop: whirled over his nose, thrown out wide, drawn in, and taken back.
		const hand = {x: x + 1, y: st.stand + 10};
		const out = easeOutCubic(through(f, THROWN, ROUND));
		const back = through(f, TIGHT, TIGHT + 5);
		const whirl = f < THROWN ? f * 1.3 : 0;
		const loop = {
			x: lerp(lerp(hand.x - 6 + 2 * Math.cos(whirl), WORDS_W / 2, out), hand.x, back),
			y: lerp(lerp(hand.y - 7 + Math.sin(whirl), 9.5, out), hand.y, back),
			rx: lerp(lerp(lerp(6 + Math.cos(whirl), 34, out), WORDS_W / 2 + 1, caught), 0, back),
			ry: lerp(lerp(2 + Math.sin(whirl), 9.4, out), 0, back),
		};
		st.oval(loop.x, loop.y, loop.rx, loop.ry, ROPE);
		st.line(hand.x, hand.y, loop.x + loop.rx, loop.y, ROPE);
	},
});

// ---------------------------------------------------------------- settling the nerves

const CUP = {
	rows: ['wwwwwww..', 'wttttwwww', 'wwwwwww.w', 'bbbbbbbww', '.wwwww...', 'sssssssss'],
	palette: {w: '#f4f0e8', t: '#b8743a', b: '#5f8fd0', s: '#c8c2b4'},
};
export const nerves: Celebration = scene({
	name: 'settle-the-nerves',
	description: 'The letters are shaking with nerves. Shifty brings them a nice cup of tea, and as the steam drifts over them they stop, one after another',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const PUT = 12;
		const table = st.home + 11;
		st.words(({i, x}) => {
			// The steam gets to those nearest the cup first.
			const calm = through(f, PUT + 5 + (WORDS_W - x) * 0.42, PUT + 11 + (WORDS_W - x) * 0.42);
			const shake = (n: number) => (calm >= 1 ? 0 : Math.round((1 - calm * 0.6) * 1.4 * Math.sin(f * 2.3 + i * n)));
			return {dx: shake(2.1), dy: shake(3.7), color: calm >= 1 ? '#f0b888' : '#9aa0ac'};
		});
		const him = f < 36 ? comingIn(st, f, PUT - 1, table) : going(f, table, st.home, 36, 44);
		const sunk = Math.round(6 * through(f, 34, 38));
		const cup = {x: him.x - 9, y: st.stand + 9 + Math.round(2 * through(f, PUT - 1, PUT + 1)) + sunk};
		if (sunk < 6) {
			st.sprite(CUP.rows, CUP.palette, f >= 36 ? table - 9 : cup.x, cup.y);
			// Steam, curling up out of it and away over the words.
			if (f >= PUT)
				for (let i = 0; i < 44; i++) {
					const age = i / 44;
					if (age * 22 > f - PUT) break;
					const px = table - 6 - age * 48;
					const py = cup.y - 2 - 9 * easeOutCubic(age * 3) + 2.2 * Math.sin(i * 0.5 - f * 0.5);
					if ((i + f) % 4) st.dot(px, py, age < 0.4 ? '#a8adb6' : '#686c74');
				}
		}
		st.shifty(him.x, {legs: him.legs, eye: f < 36 ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- settling the orchestra

const NOTES = ['#ff7a8a', '#ffc04a', '#7fd6ff', '#b99aff', '#8fe08a'];
export const orchestra: Celebration = scene({
	name: 'settle-the-orchestra',
	description: 'The letters are all tuning up at once. Shifty, in tails, taps his baton twice, conducts them through a few bars in perfect time, and brings them to a close',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const TAPS = [14, 18];
		const PLAYS = 21;
		const ENDS = 40;
		const {x, legs} = comingIn(st, f, 11);
		st.words(({i}) => {
			const [beat, start] = [0.5 + rng() * 0.9, rng() * 6.3];
			if (f < TAPS[0]!) return {dy: Math.round(2.6 * Math.sin(f * beat + start)), dx: Math.round(Math.cos(f * beat * 0.7 + start)), color: NOTES[(i * 3 + Math.floor(f / 2)) % NOTES.length]!};
			// In time, a wave runs along them, and dies away at the end.
			const loud = through(f, PLAYS, PLAYS + 4) * (1 - easeInOutCubic(through(f, ENDS - 6, ENDS)));
			const swing = Math.sin(f * 0.6 - LETTERS[i]!.x * 0.16);
			return {dy: Math.round(-2.2 * loud * swing), color: f < PLAYS ? '#8a8494' : loud > 0 && swing > 0.4 ? '#ffffff' : '#ffd6a0'};
		});
		const conducting = f >= PLAYS && f < ENDS;
		st.shifty(x, {legs, eye: f < ENDS ? 'ahead' : signingOff(f, last), wear: TAILS});
		const tapping = TAPS.some(t => f >= t && f < t + 2);
		const angle = ((conducting ? 128 + 34 * Math.sin(f * 0.6) : tapping ? 178 : f >= ENDS ? 100 : 130) * Math.PI) / 180;
		const hand = {x: x + 1, y: st.stand + 10};
		st.line(hand.x, hand.y, hand.x + 8 * Math.cos(angle), hand.y - 8 * Math.sin(angle), '#f4f0e4');
		// The notes that come of it, a head and a stem each.
		if (conducting)
			for (let i = 0; i < 4; i++) {
				const age = (f - PLAYS + i * 5) % 20;
				const [nx, ny] = [x + 6 + i * 7 + 2 * Math.sin(age * 0.5), st.stand - 1 - age * 0.25 + (i % 2) * 2];
				st.box(Math.round(nx), Math.round(ny), Math.round(nx) + 1, Math.round(ny), NOTES[i]!);
				st.line(nx + 1, ny, nx + 1, ny - 3, NOTES[i]!);
			}
	},
});

// ---------------------------------------------------------------- steadying the sign

export const sign: Celebration = scene({
	name: 'steady-the-sign',
	description: 'The sign is swinging wildly on its chains. Shifty walks up, puts his nose to it, and holds it there until it hangs still',
	frames: 48,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const HOLDS = 21;
		const {x, legs} = comingIn(st, f, 16, st.home + 4);
		const loose = f < HOLDS ? 1 : Math.exp(-(f - HOLDS) / 5);
		const angle = loose < 0.03 ? 0 : 0.2 * loose * Math.sin(f * 0.42);
		// It turns about the hook it hangs from, over the panel.
		const hook = {x: WORDS_W / 2 - 0.5, y: -16};
		const turned = (px: number, py: number) => ({
			x: hook.x + (px - hook.x) * Math.cos(angle) - (py - hook.y) * Math.sin(angle),
			y: hook.y + (px - hook.x) * Math.sin(angle) + (py - hook.y) * Math.cos(angle),
		});
		const bar = (x0: number, y0: number, x1: number, y1: number, color: string) => {
			const [a, b] = [turned(x0, y0), turned(x1, y1)];
			st.line(a.x, a.y, b.x, b.y, color);
		};
		for (let y = 0; y <= st.floor; y += 0.5) for (let px = -2; px <= WORDS_W; px += 0.5) {
			const at = turned(px, y);
			st.dot(at.x, at.y, Math.round(y) % 5 === 4 ? '#4a2f1c' : '#5a3a24');
		}
		for (const y of [0, st.floor]) bar(-2, y, WORDS_W, y, '#a8703a');
		for (const px of [-2, WORDS_W]) bar(px, 0, px, st.floor, '#a8703a');
		for (const p of WORD_PIXELS) {
			const at = turned(p.x, p.y);
			st.dot(at.x, at.y, '#ffe0a0');
		}
		const step = Math.round(4 * through(f, HOLDS - 3, HOLDS));
		const pushed = f >= HOLDS ? Math.round(3 * loose * Math.max(0, -Math.sin(f * 0.42))) : 0;
		st.shifty(x - step + pushed, {legs: f > 17 && f < HOLDS ? {kind: 'walk', step: Math.floor(f / 2)} : legs, eye: f < 38 ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- scared straight

export const ghost: Celebration = scene({
	name: 'scare-them-into-line',
	description: 'The letters are lounging about all over the place. A ghost tiptoes up and jumps at them, they fly into line, and the sheet slides off: it was Shifty',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const BOO = 17;
		const SLIPS = 34;
		const {x, legs} = comingIn(st, f, 14);
		const lounging = LETTERS.map(() => ({dx: rng() * 12 - 6, dy: rng() * 6 - 2, a: rng() * 6.3}));
		st.words(l => {
			const at = lounging[l.i]!;
			const lazy = {dx: at.dx + 1.5 * Math.sin(f * 0.13 + at.a), dy: at.dy + Math.cos(f * 0.16 + at.a)};
			if (f < BOO) return {dx: Math.round(lazy.dx), dy: Math.round(lazy.dy), color: '#7f9a6a'};
			// Up to the ceiling, white as a sheet, and down into line, still trembling.
			const t = through(f, BOO, BOO + 10);
			const fright = f < BOO + 18 ? Math.round(1.2 * (1 - (f - BOO) / 18) * Math.sin(f * 2.4 + l.i * 2)) : 0;
			return {dx: Math.round(lazy.dx * (1 - t)) + fright, dy: Math.round(lazy.dy * (1 - t) - 9 * wave(t)), color: f < BOO + 14 ? '#ffffff' : '#b8e08a'};
		});
		const jumping = f >= BOO && f < BOO + 7;
		const up = jumping ? Math.round(3 * wave((f - BOO) / 7)) : 0;
		const at = x - (jumping ? 4 : f >= BOO + 7 && f < BOO + 11 ? BOO + 11 - f : 0);
		const slipped = Math.round(20 * through(f, SLIPS, SLIPS + 8) ** 1.5);
		if (jumping) for (let i = 0; i < 3; i++) st.line(at - 2, st.stand + 6 + i * 3 - up, at - 6, st.stand + 3 + i * 5 - up, '#ffffff');
		st.shifty(at, {legs: jumping ? {kind: 'jump'} : legs, eye: f < SLIPS + 2 ? 'ahead' : signingOff(f, last), ...(slipped < 20 ? {wear: SHEET(slipped)} : {})}, up);
	},
});

// ---------------------------------------------------------------- settling his stomach

export const stomach: Celebration = scene({
	name: 'settle-his-stomach',
	description: 'Shifty finds letters lying about and hoovers up every one of them. They don\'t agree with him. One big burp, and out they come, in the right order',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const EATS = 10;
		const BURPS = 31;
		const {x, legs} = comingIn(st, f, 9);
		const mouth = {x: x - 1, y: st.stand + 11};
		const strewn = LETTERS.map(() => ({dx: rng() * 10 - 5, dy: rng() * 8 - 4}));
		const queue = (l: {x: number}) => EATS + (WORDS_W - l.x) * 0.3;
		const full = LETTERS.filter(l => f >= queue(l) + 4).length / LETTER_COUNT;
		const queasy = f >= 27 && f < BURPS;
		const belly = f < BURPS ? full : 1 - through(f, BURPS, BURPS + 5);
		if (belly > 0) st.disc(x + 20, st.stand + 7, 7 + 3 * belly + (queasy ? Math.sin(f * 2) * 0.8 : 0), '#e4e4e4', 1.1);
		st.jolt = f === BURPS ? 1 : 0;
		st.shifty(x + (queasy ? f % 2 : 0), {legs, eye: queasy || (f >= BURPS && f < BURPS + 4) ? 'shut' : f < BURPS ? 'ahead' : signingOff(f, last)});
		st.jolt = 0;
		st.words(l => {
			const s = strewn[l.i]!;
			if (f < BURPS) {
				const t = through(f, queue(l), queue(l) + 4) ** 2;
				if (t >= 1) return null;
				const near = 1 - t;
				return {
					dx: Math.round(lerp(s.dx, mouth.x - l.x, t)),
					dy: Math.round(lerp(s.dy, mouth.y - l.y, t)),
					// It is squeezed small on its way in: only what is near its middle is still there.
					color: p => (Math.abs(p.x - l.x) <= 2.5 * near && Math.abs(p.y - l.y) <= 3.5 * near ? '#d8b05a' : null),
				};
			}
			const t = through(f, BURPS + (WORDS_W - l.x) * -0.02 + 1, BURPS + 9 + (WORDS_W - l.x) * 0.06);
			if (t <= 0) return null;
			const out = easeOutCubic(t);
			return {dx: Math.round((mouth.x - 4 - l.x) * (1 - out)), dy: Math.round((mouth.y - l.y) * (1 - out) + 1.5 * (1 - t) * Math.sin(f * 1.5 + l.i)), color: t < 1 ? '#e4f59a' : '#bfe25a'};
		});
		// The burp itself, in rings.
		for (let i = 0; i < 3; i++) {
			const r = (f - BURPS) * 3 - i * 4;
			if (f > BURPS && r > 0 && r < 22) for (let a = -0.6; a <= 0.6; a += 0.06) st.dot(mouth.x - r * Math.cos(a), mouth.y + r * Math.sin(a), '#6f8a3a');
		}
	},
});

// ---------------------------------------------------------------- settling into the bath

export const bath: Celebration = scene({
	name: 'settle-into-the-bath',
	description: 'Shifty jumps into the tub in his shower cap. Out of the splash come thirteen bubbles with a letter in each, which float over and pop in their places',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const IN = 12;
		const rim = st.stand + 11;
		const jump = leap(f, st.right - 6, st.home, 0, IN, 9);
		const floats = LETTERS.map(l => ({l, at: IN + 1 + rng() * 14, sway: rng() * 6.3, from: 13 + rng() * 12}));
		st.words(({i}) => {
			const b = floats[i]!;
			const popped = f - (b.at + 13);
			return popped < 0 ? null : {color: popped < 2 ? '#ffffff' : '#ffb0d8', dy: popped < 1 ? -1 : 0};
		});
		st.shifty(jump.x, {legs: jump.legs, eye: f >= IN && f < 30 ? 'shut' : signingOff(f, last), wear: SHOWER_CAP}, jump.up);
		// The tub, up to his chest, with foam along its rim and two feet.
		for (let y = rim; y < st.floor; y++) {
			const inset = Math.round(((y - rim) / 6) ** 2 * 3);
			st.box(st.home + 2 + inset, y, st.home + SHIFTY_W - inset, y, y === rim ? '#d6fff4' : y > st.floor - 3 ? '#3f9488' : '#5fc0b0');
		}
		for (const foot of [8, SHIFTY_W - 8]) st.box(st.home + foot, st.floor, st.home + foot + 2, st.floor, '#d8b04c');
		if (f >= IN - 1)
			for (let i = 0; i < 9; i++) st.disc(st.home + 10 + i * 2.1, rim - 0.5 + 0.6 * Math.sin(i * 2.2 + Math.min(f, last - 3) * 0.3), 1.4 + (i % 3) * 0.5, i % 2 ? '#ffffff' : '#a8d8ff');
		for (let i = 0; i < 14; i++) {
			const t = (f - IN) / 8;
			if (t > 0 && t < 1) st.dot(st.home + 15 + (i - 7) * 3 * (0.4 + t), rim - (4 + (i % 4) * 2.5) * wave(t), '#8fd0ff');
		}
		for (const b of floats) {
			const t = through(f, b.at, b.at + 13);
			if (t <= 0 || t >= 1) continue;
			const px = lerp(st.home + b.from, b.l.x, easeInOutCubic(t)) + (1 - t) * 2 * Math.sin(f * 0.5 + b.sway);
			const py = lerp(rim - 3, b.l.y, easeInOutCubic(t)) - 5 * wave(t);
			const r = lerp(1.5, 4.4, Math.min(1, t * 2));
			st.oval(px, py, r, r, '#8fd0ff');
			st.dot(px - r / 2, py - r / 2, '#ffffff');
			if (t > 0.4) for (const p of WORD_PIXELS) if (p.letter === b.l.i && Math.abs(p.x - b.l.x) < 2 && Math.abs(p.y - b.l.y) < 3) st.dot(px + p.x - b.l.x, py + p.y - b.l.y, '#d88ab4');
		}
	},
});

// ---------------------------------------------------------------- settling on the eggs

export const eggs: Celebration = scene({
	name: 'settle-on-the-eggs',
	description: 'Thirteen eggs are getting cold. Shifty puts on a comb, settles down on them and keeps them warm until they rock, crack and hatch into letters',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const SITS = 15;
		const LEAVES = 27;
		const over = Math.round((WORDS_W - SHIFTY_W) / 2);
		const hatches = (i: number) => 34 + ((i * 5) % LETTER_COUNT) * 0.6;
		st.words(({i}) => {
			const age = f - hatches(i);
			return age < 0 ? null : {dy: Math.round(-2 * wave(through(age, 0, 5))), color: age < 2 ? '#ffffff' : '#ffe14f'};
		});
		for (const l of LETTERS) {
			const age = f - hatches(l.i);
			// They rock from when he sits down on them, and more the nearer they are to hatching.
			const rock = f < SITS + 4 ? 0 : Math.round(0.9 * Math.sin(f * 1.4 + l.i * 2));
			const shell = (dx: number, dy: number) => (Math.round(dx * 3 + dy * 5 + l.i) % 7 === 0 ? '#c8a27a' : dx + dy < -1.5 ? '#fffaf0' : '#ecdcc0');
			if (age < 0) {
				st.disc(l.x + rock, l.y, 3.4, shell, 0.74);
				if (age > -5) for (let dx = -2; dx <= 2; dx++) st.dot(l.x + rock + dx, l.y + (Math.abs(dx) % 2), '#6a4a30');
			} else if (age < 5) {
				// The two halves of the shell come apart.
				for (const half of [-1, 1]) st.disc(l.x + half * age, l.y + half * age * 0.9, 3.4 - age * 0.5, (dx, dy) => (Math.sign(dy) === half ? shell(dx, dy) : null), 0.74);
			}
		}
		const run = comingIn(st, f, 7);
		if (f < 7) return st.shifty(run.x, {legs: run.legs, eye: 'ahead', wear: EGG_SITTERS_COMB});
		const at = f < SITS ? leap(f, st.home, over, 7, SITS, 7) : leap(f, over, st.home, LEAVES, LEAVES + 8, 7);
		const down = f >= SITS && f < LEAVES ? Math.min(LAIN, f - SITS + 1) : 0;
		st.shifty(at.x, {legs: down ? {kind: 'lie', down} : at.legs, eye: down > 2 && f < LEAVES - 3 ? 'shut' : f < 44 ? 'ahead' : signingOff(f, last), wear: EGG_SITTERS_COMB}, at.up);
	},
});

// ---------------------------------------------------------------- settling in for the film

const POPCORN = {
	rows: ['.y.yy.y.', 'yyYyyYyy', 'yYyyYyyy', 'rwrwrwrw', 'rwrwrwrw', 'rwrwrwrw', '.wrwrwr.', '.wrwrwr.'],
	palette: {y: '#fff0b8', Y: '#e8c46a', r: '#e0443e', w: '#ffffff'},
};
export const film: Celebration = scene({
	name: 'settle-in-for-the-film',
	description: 'The film is about to start. Shifty settles down in front of the screen with a box of popcorn, the leader counts down from three, and there is the title',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const COUNT = [12, 20, 28, 36];
		const [middle, half] = [WORDS_W / 2, st.floor / 2];
		const lit = f >= COUNT[0]!;
		st.box(-2, 0, WORDS_W + 1, st.floor, lit ? (f % 5 === 0 && f < last - 3 ? '#d2d8dc' : '#dce2e6') : '#3a3f46');
		for (const [i, digit] of ['3', '2', '1'].entries()) {
			const from = COUNT[i]!;
			if (f < from || f >= COUNT[i + 1]!) continue;
			// The hand sweeps round once for each number, and darkens what it has passed.
			const swept = ((f - from + 1) / 8) * Math.PI * 2;
			st.disc(middle, half, 9, (dx, dy) => ((Math.atan2(dx, -dy) + Math.PI * 2) % (Math.PI * 2) < swept ? '#aab4bc' : null));
			st.oval(middle, half, 9, 9, '#6a747c');
			for (const p of wordPixels(digit)) st.box(Math.round(middle) - 5 + p.x * 2, 3 + p.y * 2, Math.round(middle) - 4 + p.x * 2, 4 + p.y * 2, '#2a2f36');
		}
		if (f >= COUNT[3]!) st.words(() => ({color: f < COUNT[3]! + 2 ? '#ffffff' : '#a82a3e'}));
		// Dust and scratches on the print.
		if (lit && f < last - 3) st.line(((f * 17) % WORDS_W), 0, (f * 17) % WORDS_W, st.floor, '#c0c8ce');
		const {x, legs} = comingIn(st, f, 11);
		const down = Math.round(LAIN * easeInOutCubic(through(f, 13, 18)));
		const munching = f > 20 && f < 40 && f % 6 < 2;
		st.shifty(x, {legs: down ? {kind: 'lie', down: down - (munching ? 1 : 0)} : legs, eye: f < 42 ? 'ahead' : signingOff(f, last)});
		st.sprite(POPCORN.rows, POPCORN.palette, x + 9, st.floor - 7);
		if (f > 20 && f < 40) st.dot(x + 11 - (f % 6), st.floor - 8 - 3 * wave((f % 6) / 6), '#fff0b8');
	},
});
