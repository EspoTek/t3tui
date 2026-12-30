import {ANGEL_PALETTE, ANGEL_PIXELS, DEVIL_PALETTE, DEVIL_PIXELS} from '../tapir-pixels.ts';
import {DEERSTALKER, DEALERS_VISOR, HEADBAND, JUDGES_WIG} from './outfits.ts';
import {LETTER_COUNT, alongTheWords, comingIn, going, leap, signingOff, wave} from './moves.ts';
import {SHIFTY_H, SHIFTY_W} from './shifty.ts';
import {LETTERS, WORDS_W, scene, through} from './stage.ts';
import {easeInOutCubic, easeOutCubic, lerp, type Celebration} from './types.ts';

// Shifty settles what is open between people: a bill, an argument, a case, a score, a bet.

// ---------------------------------------------------------------- settling the bill

const PAPER = '#efe6d0';
const PRINT = '#c4b899';
const RED_INK = '#c8202c';
export const bill: Celebration = scene({
	name: 'settle-the-bill',
	description: 'A long bill is waiting. Shifty takes a run at it and stamps it with his feet, a word a landing, in red',
	frames: 48,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const FIRST = 16;
		const SECOND = 25;
		const BACK = 34;
		const over = Math.round((WORDS_W - SHIFTY_W) / 2);
		st.jolt = f === FIRST || f === SECOND ? 1 : 0;
		st.box(-3, 0, WORDS_W + 1, st.floor, PAPER);
		// The torn edges, and what is owed, line by line. A stamp blots out the lines under it.
		for (let y = 0; y <= st.floor; y += 2) for (const x of [-3, WORDS_W + 1]) st.dot(x, y, '#cfc3a4');
		for (let line = 0; line < 6; line++) {
			const y = 2 + line * 3;
			const item = 8 + Math.floor(rng() * 14);
			const sum = 3 + Math.floor(rng() * 4);
			if (f >= (line < 3 ? FIRST : SECOND)) continue;
			st.box(1, y, item, y, PRINT);
			st.box(WORDS_W - 2 - sum, y, WORDS_W - 3, y, PRINT);
		}
		st.words(({word}) => (f >= (word === 0 ? FIRST : SECOND) ? {color: RED_INK} : null));
		for (const landed of [FIRST, SECOND])
			for (let i = 0; i < 14; i++) {
				const [side, out, high] = [i % 2 ? 1 : -1, 6 + rng() * 20, 2 + rng() * 9];
				const t = (f - landed) / 7;
				if (t > 0 && t < 1) st.dot(WORDS_W / 2 + side * (12 + out * t), st.floor - high * wave(t), RED_INK);
			}
		st.jolt = 0;
		const run = comingIn(st, f, 9, st.home, 'gallop');
		if (f < 9) return st.shifty(run.x, {legs: {kind: 'gallop', step: Math.floor(f / 2)}});
		const at = f < FIRST ? leap(f, st.home, over, 8, FIRST, 9) : f < SECOND ? leap(f, over, over, FIRST + 2, SECOND, 10) : leap(f, over, st.home, SECOND + 2, BACK, 8);
		st.shifty(at.x, {legs: at.legs, eye: f > SECOND && f < BACK ? 'ahead' : signingOff(f, last)}, at.up);
	},
});

// ---------------------------------------------------------------- settling an argument

export const argument: Celebration = scene({
	name: 'settle-the-argument',
	description: 'The angel and the devil are at it again. Shifty drops in between them, sends them both flying, gives each a look, and has the last word',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const LANDS = 18;
		const between = 11;
		const LEAVES = 27;
		st.jolt = f === LANDS || f === LANDS + 1 ? 1 : 0;
		// They lean in by turns, each with something to say.
		const turn = Math.floor(f / 4) % 2;
		const gone = through(f, LANDS, LANDS + 9);
		const up = Math.round(9 * wave(gone));
		const arguing = f < LANDS;
		const angel = {x: -10 + (arguing && turn === 0 ? 2 : 0), away: st.left - SHIFTY_W - 1};
		const devil = {x: 32 - (arguing && turn === 1 ? 2 : 0), away: st.right + 1};
		if (gone < 1) {
			st.sprite(ANGEL_PIXELS, ANGEL_PALETTE, Math.round(lerp(angel.x, angel.away, gone)), -up);
			st.sprite(DEVIL_PIXELS, DEVIL_PALETTE, Math.round(lerp(devil.x, devil.away, gone)), -up);
		}
		if (arguing && f < LANDS - 4)
			for (let i = 0; i <= Math.min(1, f % 4); i++) {
				// Exclamation marks, out of the mouth of whoever has the floor.
				const x = turn === 0 ? 22 + i * 3 : 29 - i * 3;
				const color = turn === 0 ? '#9fc3e6' : '#ff6b80';
				st.box(x, 1 + i, x + 1, 5 + i, color);
				st.box(x, 7 + i, x + 1, 8 + i, color);
			}
		// The last word comes up out of the floor where he stood, from the middle outwards.
		st.words(({x}) => {
			const t = through(f, LEAVES + 1 + Math.abs(x - WORDS_W / 2) / 4, LEAVES + 8 + Math.abs(x - WORDS_W / 2) / 4);
			return t <= 0 ? null : {dy: Math.round(18 * (1 - easeOutCubic(t)) - 2 * wave(t)), color: '#c9a2ff'};
		});
		if (f < LANDS - 5) return;
		if (f < LANDS) return st.shifty(between, {legs: {kind: 'jump'}}, Math.round((1 - through(f, LANDS - 6, LANDS) ** 2) * (st.stand + SHIFTY_H)));
		const at = leap(f, between, st.home, LEAVES, LEAVES + 8, 6);
		const glaring = f < LANDS + 5 ? 'ahead' : 'back';
		st.shifty(at.x, {legs: at.legs, eye: f < LEAVES ? glaring : signingOff(f, last)}, at.up);
	},
});

// ---------------------------------------------------------------- settled in court

export const court: Celebration = scene({
	name: 'settled-in-court',
	description: 'Shifty takes the bench in his wig and brings the letters to order: two raps of the gavel for the two words, and a third to close the case',
	frames: 50,
	watch: 'him',
	draw: (st, f, rng, last) => {
		const RAPS = [15, 22, 29];
		const bench = st.home + 13;
		const him = f < 32 ? comingIn(st, f, 9, bench) : going(f, bench, st.home, 32, 42);
		const rapped = RAPS.filter(r => f >= r).length;
		const sinceRap = rapped ? f - RAPS[rapped - 1]! : Infinity;
		st.jolt = sinceRap === 0 ? 1 : 0;
		st.words(({i, word}) => {
			const [dx, dy, beat] = [rng() * 8 - 4, rng() * 5 - 2.5, 0.8 + rng() * 0.8];
			if (rapped > word) return {color: rapped === 3 && sinceRap < 2 ? '#ffffff' : '#e6ad62'};
			return {dx: Math.round(dx + 1.5 * Math.sin(f * beat + i)), dy: Math.round(dy + 1.5 * Math.cos(f * beat * 1.3 + i)), color: '#8a6a44'};
		});
		// The block he raps on, and the gavel he leaves on it, go under when he comes down from the bench.
		const sunk = Math.round(6 * through(f, 32, 36));
		const block = {x0: bench - 13, x1: bench - 4, y: st.floor - 2 + sunk};
		if (sunk < 3) {
			st.box(block.x0, block.y, block.x1, st.floor, '#7a4a2a');
			st.box(block.x0 + 1, block.y, block.x1 - 1, block.y, '#a86a3e');
		}
		if (sinceRap > 0 && sinceRap < 4)
			for (const side of [-1, 1]) for (let i = 0; i < 3; i++) st.dot((block.x0 + block.x1) / 2 + side * (5 + sinceRap * 2 + i), block.y - 1 - i * 2 - sinceRap, '#ffe2ae');
		st.jolt = 0;
		st.shifty(him.x, {legs: him.legs, eye: f < 30 ? 'ahead' : signingOff(f, last), wear: JUDGES_WIG});
		if (sunk === 6) return;
		// The gavel, in his mouth: held up, and swung down onto the block and back.
		const UP = 122;
		const DOWN = 196;
		const next = RAPS.find(r => f < r);
		const falling = next === undefined ? 0 : through(f, next - 3, next);
		const rising = sinceRap < 2 || rapped === RAPS.length ? 0 : through(f, f - sinceRap + 1, f - sinceRap + 4);
		const angle = ((rapped && rising < 1 ? lerp(DOWN, UP, rising) : lerp(UP, DOWN, falling ** 2)) * Math.PI) / 180;
		const along = {x: Math.cos(angle), y: -Math.sin(angle)};
		const across = {x: along.y, y: -along.x};
		const hand = {x: (rapped === RAPS.length ? bench : him.x) + 1, y: st.stand + 10 + sunk};
		st.line(hand.x, hand.y, hand.x + along.x * 7, hand.y + along.y * 7, '#c08a52');
		for (let a = 6; a <= 9; a += 0.5)
			for (let b = -3; b <= 3; b += 0.5) st.dot(hand.x + along.x * a + across.x * b, hand.y + along.y * a + across.y * b, Math.abs(b) > 2 ? '#d8a468' : '#8a5230');
	},
});

// ---------------------------------------------------------------- settling the tab

export const tab: Celebration = scene({
	name: 'settle-the-tab',
	description: 'Thirteen letters are owed. Shifty tosses in thirteen coins, one after another, and each one that lands pays for a letter',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const FLIGHT = 8;
		const tossed = (i: number) => 11 + i * 2;
		st.words(({i}) => {
			const paid = f - tossed(i) - FLIGHT;
			return {color: paid < 0 ? '#5a5140' : paid < 2 ? '#ffffff' : '#ffd454'};
		});
		const {x, legs} = comingIn(st, f, 10);
		const tossing = f >= tossed(0) && f < tossed(LETTER_COUNT);
		st.shifty(x, {legs: tossing && (f - tossed(0)) % 2 === 0 ? {kind: 'lie', down: 1} : legs, eye: tossing ? 'ahead' : signingOff(f, last)});
		for (const l of LETTERS) {
			const t = (f - tossed(l.i)) / FLIGHT;
			if (t < 0 || t >= 1) continue;
			// It turns as it flies, so it is a disc one moment and an edge the next.
			const turned = Math.max(0.25, Math.abs(Math.cos(f * 0.9 + l.i)));
			st.disc(lerp(x, l.x, t), lerp(st.stand + 8, l.y, t) - 7 * wave(t), 2.3, (dx, dy) => (Math.hypot(dx / turned, dy) > 1.5 ? '#c98a1a' : '#ffe27a'), turned);
		}
	},
});

// ---------------------------------------------------------------- settling the score

export const score: Celebration = scene({
	name: 'settle-the-score',
	description: 'Nil all, and one kick left. Shifty dribbles up, shoots, and puts it in the top corner. The net bulges and the words light up from where it went in',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const KICKS = 13;
		const IN = 19;
		const corner = {x: 5, y: 4};
		const {x, legs} = comingIn(st, f, 12, st.home + 2);
		const hit = f - IN;
		// The net, pulled back round the ball for as long as that lasts, and the frame of the goal.
		const pull = hit < 0 ? 0 : 3 * Math.exp(-hit / 4) * Math.cos(hit * 0.9);
		for (let nx = 0; nx < WORDS_W; nx++)
			for (let ny = 1; ny <= st.floor; ny++) {
				if (nx % 4 && ny % 4) continue;
				const near = Math.max(0, 1 - Math.hypot(nx - corner.x, ny - corner.y) / 14);
				st.dot(nx - pull * near, ny - pull * near * 0.5, '#3c4650');
			}
		st.words(p => {
			const lit = hit - 2 - Math.hypot(p.x - corner.x, p.y - corner.y) / 3;
			return lit < 0 ? null : {color: lit < 2 ? '#ffffff' : '#74e08c'};
		});
		st.box(-2, 0, WORDS_W + 1, 0, '#e8e8e8');
		for (const post of [-2, WORDS_W + 1]) st.box(post, 0, post, st.floor, '#e8e8e8');
		// The ball: at his feet, in the air, down off the net, and rolling away behind him.
		const feet = {x: x - 3, y: st.floor - 2};
		const shot = through(f, KICKS, IN);
		const drop = through(f, IN + 2, IN + 9);
		const roll = easeInOutCubic(through(f, IN + 9, IN + 24));
		const ball = {
			x: f < IN ? lerp(feet.x + (f < 12 ? 2 * Math.sin(f) : 0), corner.x, shot) : lerp(corner.x, st.home + SHIFTY_W + 4, roll),
			y: f < IN ? lerp(feet.y, corner.y, easeOutCubic(shot)) : lerp(corner.y, feet.y, drop ** 2),
		};
		const spin = Math.round(ball.x / 2) % 2;
		st.disc(ball.x, ball.y, 2.3, (dx, dy) => ((Math.round(dx) + Math.round(dy) + spin) % 3 === 0 && Math.hypot(dx, dy) < 2 ? '#3a3a3a' : '#ffffff'));
		const kicking = f >= KICKS - 1 && f < KICKS + 2;
		const back = Math.round(2 * through(f, 38, 42));
		// He jumps for joy when it goes in.
		const joy = f > IN && f < IN + 12 ? Math.round(3 * Math.abs(Math.sin((f - IN) * 0.52))) : 0;
		st.shifty(x - back, {legs: kicking ? {kind: 'gallop', step: 0} : joy ? {kind: 'jump'} : legs, eye: f < IN ? 'ahead' : signingOff(f, last), wear: HEADBAND}, joy);
	},
});

// ---------------------------------------------------------------- cracking the case

export const mystery: Celebration = scene({
	name: 'settle-the-mystery',
	description: 'It is too dark to read what is there. Shifty goes over it in a deerstalker, nose to his magnifying glass, and it is all clear by the time he is back',
	frames: 50,
	watch: 'words',
	draw: (st, f, _rng, last) => {
		const TURNS = 20;
		const him = alongTheWords(st, f, TURNS, 36);
		const ahead = him.face === 'left' ? -1 : 1;
		const nose = {x: him.x + (ahead < 0 ? 1 : SHIFTY_W - 2), y: st.stand + 10};
		const lens = {x: nose.x + ahead * 8, y: nose.y - 3 + Math.round(1.5 * Math.sin(f * 0.6))};
		const looking = f < 38;
		if (looking) st.disc(lens.x, lens.y, 5, '#26343f');
		st.words(() => ({
			color: p => {
				if (looking && Math.hypot(p.x - lens.x, p.y - lens.y) < 5) return '#ffffff';
				// What he has been over stays found. The case is closed when he is back.
				if (f >= 40) return f < 42 ? '#ffffff' : '#e8c878';
				return f >= TURNS || p.x > lens.x ? '#a08a54' : '#242424';
			},
		}));
		if (looking) {
			st.oval(lens.x, lens.y, 5.4, 5.4, '#d8dde6');
			st.line(lens.x - ahead * 5, lens.y + 2, nose.x, nose.y, '#a8703a');
			st.dot(lens.x - 2, lens.y - 3, '#ffffff');
		}
		st.shifty(him.x, {face: him.face, legs: him.legs, eye: f < 40 ? 'ahead' : signingOff(f, last), wear: DEERSTALKER});
	},
});

// ---------------------------------------------------------------- heads or tails

export const toss: Celebration = scene({
	name: 'settle-it-with-a-coin',
	description: 'Heads or tails? Shifty flips a big silver coin over the panel. It lands, spins, wobbles to a stop, and that settles it',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const FLIPS = 11;
		const LANDS = 24;
		const DOWN = 34;
		const middle = WORDS_W / 2;
		const {x, legs} = comingIn(st, f, 10);
		const shown = f - DOWN;
		st.words(({x: lx, y}) => {
			const lit = shown - Math.hypot(lx - middle, y - 9) / 3.4;
			return lit < 0 ? null : {color: lit < 1.5 ? '#ffffff' : '#c3d2e2'};
		});
		st.jolt = f === LANDS ? 1 : 0;
		const flight = through(f, FLIPS, LANDS);
		const r = f < FLIPS ? 3 : lerp(3, 7.5, flight);
		// Turning over in the air, and round and round on its edge once it is down, ever slower.
		const turning = f < LANDS ? f * 0.95 : LANDS * 0.95 + 7 * easeOutCubic(through(f, LANDS, DOWN));
		const narrow = f < FLIPS ? 1 : f >= DOWN ? 1 : Math.max(0.14, Math.abs(Math.cos(turning)));
		if (shown < 3) {
			const at = {x: lerp(x - 3, middle, flight), y: f < LANDS ? lerp(st.stand + 9, st.floor - r, flight) - 17 * wave(flight) : st.floor - r};
			st.disc(at.x, at.y, r * (1 - Math.max(0, shown) / 4), (dx, dy) => {
				const out = Math.hypot(dx / narrow, dy) / r;
				return out > 0.8 ? '#8fa3b5' : out > 0.45 && dx + dy < 0 ? '#f4f8fc' : '#c3d2e2';
			}, narrow);
		}
		if (shown >= 0 && shown < 9) st.oval(middle, 10, 6 + shown * 3.4, 6 + shown * 2, '#6f8496');
		st.jolt = 0;
		st.shifty(x, {legs: f >= FLIPS && f < FLIPS + 2 ? {kind: 'lie', down: 1} : legs, eye: f < DOWN + 4 ? 'ahead' : signingOff(f, last)});
	},
});

// ---------------------------------------------------------------- settling the balance

export const balance: Celebration = scene({
	name: 'settle-the-balance',
	description: 'All the letters are in a heap on one end of a seesaw. Shifty takes a running jump onto the other, and they come down where they belong',
	frames: 50,
	watch: 'words',
	draw: (st, f, rng, last) => {
		const LANDS = 17;
		const LEAVES = 25;
		const middle = WORDS_W / 2;
		const heap = LETTERS.map(({i}) => ({x: 1 + (i % 4) * 5 + rng() * 2, y: 9 - Math.floor(i / 4) * 4 + rng() * 2, wait: rng() * 4}));
		// The end the letters are on is down until he lands on the other.
		const tilt = lerp(-4, 4, easeOutCubic(through(f, LANDS, LANDS + 2)));
		const sunk = Math.round(9 * easeInOutCubic(through(f, LEAVES + 6, LEAVES + 12)));
		st.jolt = f === LANDS || f === LANDS + 1 ? 1 : 0;
		if (sunk < 9) {
			for (let h = 0; h < 5; h++) st.box(Math.round(middle) - h, st.floor - 4 + h + sunk, Math.round(middle) + h, st.floor - 4 + h + sunk, '#5f7fb8');
			for (const thick of [0, 1]) st.line(-3, st.floor - 5 - tilt + thick + sunk, WORDS_W + 3, st.floor - 5 + tilt + thick + sunk, thick ? '#a8433a' : '#e06a5a');
		}
		st.words(l => {
			const h = heap[l.i]!;
			if (f < LANDS) return {dx: h.x - l.x, dy: h.y - l.y + (f % 3 === l.i % 3 ? -1 : 0), color: '#c08f3e'};
			const up = through(f, LANDS, LANDS + 5);
			if (up < 1) return {dx: lerp(h.x, l.x, up * 0.5) - l.x, dy: h.y - l.y - 26 * up, color: '#ffd98a'};
			// Down out of the top of the panel, with a small bounce.
			const down = through(f, LEAVES + 2 + h.wait * 2, LEAVES + 9 + h.wait * 2);
			return down <= 0 ? null : {dx: 0, dy: down < 0.7 ? -(l.y + 6) * (1 - (down / 0.7) ** 2) : -2 * wave((down - 0.7) / 0.3), color: down < 1 ? '#ffd98a' : '#ffbf5e'};
		});
		st.jolt = 0;
		const end = 15;
		const run = comingIn(st, f, 8, st.home, 'gallop');
		if (f < 8) return st.shifty(run.x, {legs: {kind: 'gallop', step: Math.floor(f / 2)}, eye: 'ahead'});
		const at = f < LANDS ? leap(f, st.home, end, 8, LANDS, 13) : leap(f, end, st.home, LEAVES, LEAVES + 8, 8);
		// Standing on the plank, he is that much off the ground.
		const plank = f >= LANDS && f < LEAVES ? 3 : 0;
		st.shifty(at.x, {legs: at.legs, eye: f < LEAVES + 8 ? 'ahead' : signingOff(f, last)}, at.up + plank);
	},
});

// ---------------------------------------------------------------- settling the bet

export const cards: Celebration = scene({
	name: 'settle-the-bet',
	description: 'Shifty deals thirteen cards face down from under a green visor, lets that sink in, and turns them over: a winning hand',
	frames: 50,
	watch: 'him',
	draw: (st, f, _rng, last) => {
		const {x, legs} = comingIn(st, f, 9);
		const dealt = (i: number) => 9 + i * 1.4;
		const turned = (i: number) => 34 + i * 0.7;
		st.words(({i}) => (f < turned(i) + 2 ? null : {color: f < turned(i) + 4 ? '#ffffff' : '#ff8f7a'}));
		for (const l of LETTERS) {
			const t = through(f, dealt(l.i), dealt(l.i) + 5);
			if (t <= 0 || f >= turned(l.i) + 4) continue;
			const out = easeOutCubic(t);
			const at = {x: Math.round(lerp(x - 2, l.x, out)), y: Math.round(lerp(st.stand + 9, l.y, out))};
			// Turning over it is narrow, then wide again with its face up.
			const side = f - turned(l.i);
			const half = side >= 0 && side < 2 ? 0 : 2;
			for (let dy = -3; dy <= 3; dy++)
				for (let dx = -half; dx <= half; dx++) {
					if (side >= 2) continue;
					const edge = Math.abs(dy) === 3 || Math.abs(dx) === 2;
					st.dot(at.x + dx, at.y + dy, half === 0 || edge ? '#f4efe6' : (dx + dy) % 2 ? '#b02a3a' : '#e0606a');
				}
		}
		const dealing = f >= dealt(0) && f < dealt(LETTER_COUNT);
		st.shifty(x, {legs: dealing && Math.floor(f / 2) % 2 ? {kind: 'lie', down: 1} : legs, eye: dealing ? 'ahead' : signingOff(f, last), wear: DEALERS_VISOR});
	},
});
