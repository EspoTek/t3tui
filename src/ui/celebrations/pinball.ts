import {DotField, RAMPS, memo, paintBanner, paintPlaque, type Ramp} from './fx.ts';
import {FONT, FONT_GAP, FONT_H, FONT_W, WORD_BOT, WORD_TOP, bannerLayout, drawWord, letterColor, settledBanner, wordWidth, type BannerLayout, type BannerPixel} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeOutCubic, lerp, makeGrid, seededRng, type Celebration} from './types.ts';

// Pinball machine and arcade cabinet celebrations: fireworks, multiball,
// marquee lights, slot reels, a lamp-grid light show and a flip-dot board.

// ---- 1. fireworks (the original t3tui celebration, crowned with the banner) ----

// Shells go up across the whole width, more of them on a wider panel, and burst
// into sparks that slow, droop under gravity, leave short trails and crackle as
// they die. The last shell climbs the middle and bursts behind the plaque: its
// light spreads out from the centre and leaves the banner lit where it has been,
// and its sparks are still falling over the letters when the hold begins.

type Spark = {vx: number; vy: number; life: number; twinkle: number};
type Shell = {x: number; launch: number; burst: number; peakY: number; ramp: Ramp; sparks: Spark[]; finale: boolean};

const FW_LEN = 42;
const FW_FINALE = 20; // the frame the last, central shell bursts
const FW_GRAVITY = 0.07; // pixels per frame per frame
const FW_DRAG = 0.88;
const FW_FINALE_SPEED = 5.2;
const FW_RAMPS: Ramp[] = [RAMPS.ice, RAMPS.magenta, RAMPS.mint, RAMPS.ember, RAMPS.white, RAMPS.amber];

const fireworkShells = (seed: string, width: number, height: number): Shell[] => {
	const rng = seededRng(`${seed}:fireworks`);
	const pxH = height * 2;
	const count = Math.max(3, Math.round(width / 22));
	const burstOf = (speed: number, n: number, life: number): Spark[] =>
		Array.from({length: n}, (_, k) => {
			const angle = ((k + rng() * 0.6) / n) * Math.PI * 2;
			const s = speed * (0.75 + rng() * 0.4);
			return {vx: Math.cos(angle) * s, vy: Math.sin(angle) * s - 0.3, life: life + Math.floor(rng() * 4), twinkle: rng()};
		});
	const shells: Shell[] = [];
	const firstRamp = Math.floor(rng() * FW_RAMPS.length);
	for (let i = 0; i < count; i++) {
		const launch = i === 0 ? 0 : Math.floor((i / count) * 11 + rng() * 2);
		// Keep the side shells off the middle, where the finale goes up.
		const slot = (i + 0.5) / count;
		const x = Math.round(width * clamp(slot + (rng() - 0.5) * (0.6 / count), 0.04, 0.96));
		shells.push({
			x,
			launch,
			burst: launch + 5 + Math.floor(rng() * 3),
			peakY: 3 + rng() * pxH * 0.3,
			ramp: FW_RAMPS[(firstRamp + i) % FW_RAMPS.length]!,
			sparks: burstOf(1.9 + rng() * 0.6, 16 + Math.floor(rng() * 8), 9),
			finale: false,
		});
	}
	shells.push({x: Math.floor(width / 2), launch: FW_FINALE - 7, burst: FW_FINALE, peakY: pxH / 2 - 1, ramp: RAMPS.amber, sparks: burstOf(FW_FINALE_SPEED, 44, 10), finale: true});
	return shells;
};

// Where a spark is after `age` frames: drag slows it, gravity pulls it down.
const sparkAt = (s: Spark, age: number): {dx: number; dy: number} => {
	let dx = 0;
	let dy = 0;
	let vx = s.vx;
	let vy = s.vy;
	for (let a = 0; a < age; a++) {
		dx += vx;
		dy += vy;
		vx *= FW_DRAG;
		vy = vy * FW_DRAG + FW_GRAVITY;
	}
	return {dx, dy};
};

// How far the finale's light has spread from its centre, in pixels.
const finaleReach = (age: number): number => (age < 0 ? -1 : (FW_FINALE_SPEED * (1 - Math.pow(FW_DRAG, age + 1))) / (1 - FW_DRAG) + 2);

const fireworks: Celebration = {
	name: 'fireworks',
	description: 'Shells climb across the whole panel and burst into drooping, crackling sparks; the last one bursts behind the plaque and lights the banner',
	frameMs: FRAME_MS,
	length: () => FW_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= FW_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const shells = fireworkShells(seed, width, height);
		const finale = shells.at(-1)!;
		const pxH = height * 2;
		const cx = finale.x;
		const cy = finale.peakY;
		const reach = finaleReach(frame - finale.burst);

		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// The banner and plaque, lit where the finale's light has reached; a band
		// just inside the light's edge flares white.
		if (reach > 0) {
			paintPlaque(grid, layout, bc => Math.hypot(bc.x - cx, (bc.y * 2 + 1 - cy) * 1) <= reach);
			paintBanner(canvas, layout, p => {
				const d = Math.hypot(p.px - cx, p.py - cy);
				if (d > reach) return null;
				return d > reach - 3 ? '#ffffff' : d > reach - 7 ? DMD.bright : p.color;
			});
		}

		const fields = new Map<Ramp, DotField>();
		const fieldFor = (ramp: Ramp) => {
			let f = fields.get(ramp);
			if (!f) fields.set(ramp, (f = new DotField(width, height)));
			return f;
		};

		for (const sh of shells) {
			const f = fieldFor(sh.ramp);
			// The finale's sparks are silver so they read against the gold letters.
			const sparkField = sh.finale ? fieldFor(RAMPS.white) : f;
			if (frame >= sh.launch && frame < sh.burst) {
				// The rising shell: a bright head slowing as it climbs, with a fading tail.
				const rise = (t: number) => pxH - 1 + (sh.peakY - pxH + 1) * easeOutCubic((t - sh.launch) / (sh.burst - sh.launch));
				for (let k = 0; k < 4; k++) {
					const t = frame - k * 0.5;
					if (t < sh.launch) break;
					f.max(sh.x + (k > 0 ? Math.sin(frame * 3 + k) * 0.4 : 0), rise(t), [1, 0.62, 0.4, 0.22][k]!);
				}
				continue;
			}
			const age = frame - sh.burst;
			if (age < 0) continue;
			if (age < 2) f.splat(sh.x, sh.peakY, sh.finale ? 6 - age * 2 : 3.5 - age, 1.2);
			for (const [si, s] of sh.sparks.entries()) {
				if (age >= s.life) continue;
				const fade = Math.pow(1 - age / s.life, 0.8);
				// Sparks crackle in the last third of their life.
				const crackle = age > s.life * 0.6 && ((frame * 7 + si * 13 + Math.floor(s.twinkle * 10)) % 3 === 0) ? 0.25 : 1;
				for (let tr = 0; tr < 3; tr++) {
					if (age - tr < 0) break;
					const {dx, dy} = sparkAt(s, age - tr);
					sparkField.max(sh.x + dx, sh.peakY + dy, fade * crackle * [1, 0.45, 0.2][tr]!);
				}
			}
		}

		for (const [ramp, f] of fields) f.paint(canvas, ramp, 0.08);
		canvas.blitTo(grid);
		return grid;
	},
};

// Where each of the 13 letters sits: its 5x7 box in pixels, and its centre.
type LetterBox = {index: number; line: 0 | 1; x: number; py: number; cx: number; cy: number};
const letterBoxes = (layout: BannerLayout): LetterBox[] => [
	...[...WORD_TOP].map((_, ci) => ({index: ci, line: 0 as const, x: layout.topX + ci * (FONT_W + FONT_GAP), py: layout.topPy, cx: layout.topX + ci * (FONT_W + FONT_GAP) + 2.5, cy: layout.topPy + 3.5})),
	...[...WORD_BOT].map((_, ci) => ({index: WORD_TOP.length + ci, line: 1 as const, x: layout.botX + ci * (FONT_W + FONT_GAP), py: layout.botPy, cx: layout.botX + ci * (FONT_W + FONT_GAP) + 2.5, cy: layout.botPy + 3.5})),
];

// A colour for a letter that has just lit: white, then bright, then its own.
const litColor = (p: BannerPixel, age: number): string => (age === 0 ? '#ffffff' : age < 3 ? DMD.bright : p.color);

// ---- 2. multiball (steel balls bouncing off pop bumpers and lighting the letters they hit) ----

// The balls bounce around the whole panel under a little gravity and get
// kicked by pop bumpers. Each letter is a target that lights when a ball rolls
// through it. Once the lock is lit, the balls go straight for any letter still
// dark, then drain out of the bottom.

const MB_LEN = 44;
const MB_END = MB_LEN - HOLD_FRAMES;
const MB_LOCK = 25;
const MB_GRAVITY = 0.11;
const MB_BUMPER_R = 2.6;
const UNLIT_INSERT = '#3a1400';

type MbBumper = {x: number; y: number; hits: number[]};
type MbSim = {pos: {x: number; y: number; on: boolean}[][]; litAt: number[]; bumpers: MbBumper[]; allLit: number};

const mbCache = new Map<string, MbSim>();

const multiballSim = (seed: string, width: number, height: number): MbSim =>
	memo(mbCache, `${seed}|${width}|${height}`, () => {
		const rng = seededRng(`${seed}:multiball`);
		const pxH = height * 2;
		const layout = bannerLayout(width, height);
		const boxes = letterBoxes(layout);
		// Bumpers go either side of the lettering, in the room left there; on
		// a panel too narrow for that they sit at its edges.
		const textLeft = layout.botX - 2;
		const perSide = Math.max(1, Math.round(textLeft / 30));
		const bumpers: MbBumper[] = [];
		for (let j = 0; j < perSide; j++) {
			const frac = (j + 0.5) / perSide;
			const room = Math.max(0, textLeft - 4);
			const y = pxH / 2 + (j % 2 === 0 ? -4 : 4) + (rng() - 0.5) * 2;
			bumpers.push({x: room > 0 ? 3 + room * frac : 3, y, hits: []});
			bumpers.push({x: room > 0 ? width - 4 - room * frac : width - 4, y: pxH - y, hits: []});
		}
		const n = Math.max(3, Math.round(width / 22));
		// Launched in turn from the two bottom corners, up and inwards.
		const balls = Array.from({length: n}, (_, i) => {
			const fromLeft = i % 2 === 0;
			return {
				x: fromLeft ? 2 + rng() * 3 : width - 3 - rng() * 3,
				y: pxH - 2,
				// Faster across a wide panel, so they reach the letters in time.
				vx: (fromLeft ? 1 : -1) * (1.4 + rng() * 1.8) * Math.max(1, width / 100),
				vy: -(1.8 + rng() * 0.7),
				launch: Math.floor((i / n) * 8),
			};
		});
		const litAt = boxes.map(() => -1);
		const pos: MbSim['pos'] = [];
		const inBox = (b: LetterBox, x: number, y: number) => x >= b.x && x <= b.x + FONT_W - 1 && y >= b.py && y <= b.py + FONT_H - 1;
		// Routes for the lock: each dark letter goes to the nearest ball, and a
		// ball with several visits them left to right, fast enough to finish
		// three frames before the end.
		let routes: {x: number; y: number; index: number}[][] = [];
		let speeds: number[] = [];
		for (let f = 0; f < MB_END; f++) {
			if (f === MB_LOCK) {
				routes = balls.map(() => []);
				for (const b of boxes) {
					if (litAt[b.index]! >= 0) continue;
					let best = 0;
					for (let i = 1; i < n; i++) if (Math.hypot(balls[i]!.x - b.cx, balls[i]!.y - b.cy) < Math.hypot(balls[best]!.x - b.cx, balls[best]!.y - b.cy)) best = i;
					routes[best]!.push({x: b.cx, y: b.cy, index: b.index});
				}
				speeds = balls.map((ball, i) => {
					const r = routes[i]!.sort((a, b) => (ball.vx >= 0 ? a.x - b.x : b.x - a.x));
					let len = 0;
					let px = ball.x;
					let py = ball.y;
					for (const p of r) {
						len += Math.hypot(p.x - px, p.y - py);
						px = p.x;
						py = p.y;
					}
					return Math.max(4.5, len / (MB_END - 3 - MB_LOCK));
				});
			}
			for (const [i, ball] of balls.entries()) {
				if (f < ball.launch) continue;
				if (f > ball.launch) {
					const route = f > MB_LOCK ? routes[i]! : null;
					if (route && route.length) {
						// Straight along the route, carrying on to the next letter
						// with whatever distance is left this frame.
						let step = speeds[i]!;
						while (route.length && step > 0) {
							const target = route[0]!;
							const d = Math.hypot(target.x - ball.x, target.y - ball.y);
							if (d <= step) {
								ball.x = target.x;
								ball.y = target.y;
								step -= d;
								route.shift();
								if (litAt[target.index]! < 0) litAt[target.index] = f;
								ball.vx = (ball.vx >= 0 ? 1 : -1) * 1.5;
								ball.vy = -0.5;
							} else {
								ball.x += ((target.x - ball.x) / d) * step;
								ball.y += ((target.y - ball.y) / d) * step;
								step = 0;
							}
						}
					} else {
						// Bouncing, or after the lock draining: no floor any more.
						ball.vy += f > MB_LOCK ? MB_GRAVITY * 3 : MB_GRAVITY;
						ball.x += ball.vx;
						ball.y += ball.vy;
						if (ball.x < 1) {
							ball.x = 2 - ball.x;
							ball.vx = Math.abs(ball.vx);
						} else if (ball.x > width - 2) {
							ball.x = 2 * (width - 2) - ball.x;
							ball.vx = -Math.abs(ball.vx);
						}
						if (ball.y < 0.5) {
							ball.y = 1 - ball.y;
							ball.vy = Math.abs(ball.vy);
						} else if (ball.y > pxH - 1.5 && f <= MB_LOCK) {
							ball.y = 2 * (pxH - 1.5) - ball.y;
							ball.vy = -Math.max(Math.abs(ball.vy), 2);
						}
						for (const bm of bumpers) {
							const dx = ball.x - bm.x;
							const dy = ball.y - bm.y;
							const d = Math.hypot(dx, dy);
							if (d < MB_BUMPER_R + 1.2 && f <= MB_LOCK) {
								// A kick straight away from the bumper's centre.
								const nx = d > 0 ? dx / d : 1;
								const ny = d > 0 ? dy / d : 0;
								ball.vx = nx * 3 + (nx >= 0 ? 0.6 : -0.6);
								ball.vy = ny * 3;
								ball.x = bm.x + nx * (MB_BUMPER_R + 1.3);
								ball.y = bm.y + ny * (MB_BUMPER_R + 1.3);
								bm.hits.push(f);
							}
						}
					}
				}
				for (const b of boxes) if (litAt[b.index]! < 0 && inBox(b, ball.x, ball.y)) litAt[b.index] = f;
			}
			pos.push(balls.map(b => ({x: b.x, y: b.y, on: f >= b.launch && b.y < pxH + 2})));
		}
		const missing = boxes.filter(b => litAt[b.index]! < 0);
		if (missing.length) throw new Error(`multiball: letters ${missing.map(b => b.index).join(', ')} never lit at width ${width}`);
		return {pos, litAt, bumpers, allLit: Math.max(...litAt)};
	});

const multiball: Celebration = {
	name: 'multiball',
	description: 'Steel balls bounce around the panel off flashing pop bumpers, lighting each letter they roll through, then home in on the last dark letters and drain',
	frameMs: FRAME_MS,
	length: () => MB_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= MB_END) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const sim = multiballSim(seed, width, height);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// Letters are dark inserts until a ball lights them.
		paintBanner(canvas, layout, p => {
			const at = sim.litAt[p.letterIndex]!;
			return at >= 0 && frame >= at ? litColor(p, frame - at) : UNLIT_INSERT;
		});
		if (frame >= sim.allLit) paintPlaque(grid, layout, () => true, frame < sim.allLit + 2 ? () => DMD.bright : undefined);

		// Pop bumpers: a ring that flashes solid and throws a wider ring when
		// kicked, fading away once the lock is lit.
		const bumpers = new DotField(width, height);
		const bumperFade = clamp(1 - (frame - MB_LOCK - 1) / 4, 0, 1);
		if (bumperFade > 0) {
			for (const bm of sim.bumpers) {
				const since = Math.min(...bm.hits.map(h => frame - h).filter(a => a >= 0), 99);
				bumpers.ring(bm.x, bm.y, MB_BUMPER_R, 0.9, 0.75 * bumperFade);
				bumpers.splat(bm.x, bm.y, 1.2, 0.4 * bumperFade);
				if (since < 2) {
					bumpers.splat(bm.x, bm.y, MB_BUMPER_R + 0.8, 1.3);
					bumpers.ring(bm.x, bm.y, MB_BUMPER_R + 2 + since * 2, 0.8, 0.7);
				}
			}
		}
		bumpers.paint(canvas, RAMPS.magenta, 0.08);

		// The balls, silver with a short fading trail.
		const balls = new DotField(width, height);
		for (let k = 4; k >= 0; k--) {
			const f = frame - k;
			if (f < 0) continue;
			for (const b of sim.pos[f]!) if (b.on) balls.splat(b.x, b.y, k === 0 ? 1.5 : 1, k === 0 ? 1.2 : [0, 0.55, 0.35, 0.2, 0.1][k]!);
		}
		balls.paint(canvas, RAMPS.white, 0.08);

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 3. marquee-chaser (chasing bulbs around the panel while the words slide in) ----

const MQ_LEN = 42;
const MQ_END = MQ_LEN - HOLD_FRAMES;
const MQ_LAND = 17; // the frame both words reach their places
const MQ_CHASE = 25; // the frame a light starts running round the plaque

// An ease out with a small, fixed overshoot, so a long slide doesn't fling a
// word far past its spot.
const easeOutGentle = (t: number): number => {
	const u = clamp(t, 0, 1) - 1;
	const c1 = 0.55;
	return 1 + (c1 + 1) * u * u * u + c1 * u * u;
};

const marqueeChaser: Celebration = {
	name: 'marquee-chaser',
	description: 'Bulbs chase round the edge of the panel while THREAD and SETTLED slide in from opposite sides, the marquee flashes as they land and a light runs round the plaque',
	frameMs: FRAME_MS,
	length: () => MQ_LEN,
	frame: (frame, width, height) => {
		if (frame >= MQ_END) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// The bulbs: every third pixel along the top and bottom, every third
		// along the sides, chasing clockwise; all flash together as the words
		// land, then dim out while the plaque lights.
		const bulbs = new DotField(width, height);
		const perimeter: [number, number, number][] = [];
		for (let x = 1; x < width - 1; x += 3) perimeter.push([x, 0, 2]);
		for (let y = 2; y < pxH - 2; y += 3) perimeter.push([width - 1, y, 1]);
		for (let x = width - 2 - ((width - 3) % 3); x >= 1; x -= 3) perimeter.push([x, pxH - 1, 2]);
		for (let y = pxH - 3; y >= 2; y -= 3) perimeter.push([0, y, 1]);
		const flashing = frame >= MQ_LAND && frame < MQ_LAND + 6;
		const dim = clamp(1 - (frame - MQ_CHASE) / 8, 0, 1);
		for (const [i, [x, y, w]] of perimeter.entries()) {
			const phase = (((i - Math.floor(frame * 1.5)) % 4) + 4) % 4;
			const v = flashing ? ((frame - MQ_LAND) % 2 === 0 ? 1.1 : 0.18) : [1.05, 0.55, 0.28, 0.14][phase]!;
			for (let k = 0; k < w; k++) bulbs.max(x + (w === 2 ? k : 0), y + (w === 1 ? k : 0), v * dim);
		}
		bulbs.paint(canvas, RAMPS.amber, 0.06);

		// The words: THREAD in from the left and SETTLED from the right, each
		// showing a sliver on the first frame, with a dark smear behind while fast.
		const slide = (target: number, start: number, f: number) => Math.round(start + (target - start) * easeOutGentle(f / MQ_LAND));
		const words = [
			{word: WORD_TOP, line: 0 as const, target: layout.topX, start: -wordWidth(WORD_TOP) + 5, py: layout.topPy},
			{word: WORD_BOT, line: 1 as const, target: layout.botX, start: width - 5, py: layout.botPy},
		];
		const landed = frame >= MQ_LAND;
		for (const w of words) {
			const x = slide(w.target, w.start, frame);
			const prev = slide(w.target, w.start, frame - 1);
			if (Math.abs(x - prev) > 3) drawWord(canvas, w.word, Math.round((x + prev) / 2), w.py, () => DMD.dark);
			drawWord(canvas, w.word, x, w.py, r => (landed && frame < MQ_LAND + 2 ? DMD.bright : letterColor(w.line, r)));
		}

		// A light running once round the plaque from the top left, lighting it.
		if (frame >= MQ_CHASE) {
			const t = clamp((frame - MQ_CHASE + 1) / 8, 0, 1);
			const midX = (layout.plaqueLeft + layout.plaqueRight) / 2;
			const midY = (height - 1) / 2;
			const order = (x: number, y: number) => {
				const a = Math.atan2((y - midY) * 4, x - midX) - Math.atan2(-midY * 4, layout.plaqueLeft - midX);
				return (((a / (Math.PI * 2)) % 1) + 1) % 1;
			};
			paintPlaque(grid, layout, bc => order(bc.x, bc.y) <= t, bc => (t - order(bc.x, bc.y) < 0.12 && t < 1 ? DMD.bright : bc.cell.color!));
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 4. slot-reels (letter reels spinning down through their windows and locking in turn) ----

const REEL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const SR_LEN = 44;
const SR_END = SR_LEN - HOLD_FRAMES;
const SR_FIRST_LOCK = 9;
const SR_LOCK_GAP = 1.5;
const SR_PITCH = FONT_H + 2; // a glyph and the gap above it on the reel strip
const DRUM: Ramp = ['#0c0c0c', '#121212', '#1a1a1a', '#222222'];

type Reel = {box: LetterBox; ch: string; lock: number; turns: number; strip: string[]};

const slotReels: Celebration = {
	name: 'slot-reels',
	description: 'Thirteen letter reels spin down through their windows in a blur, slow and lock one after another with a little bounce, and the win sprays coins across the panel',
	frameMs: FRAME_MS,
	length: () => SR_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= SR_END) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const rng = seededRng(`${seed}:slot-reels`);
		const word = WORD_TOP + WORD_BOT;
		// Reels lock left to right across both lines.
		const reels: Reel[] = letterBoxes(layout)
			.sort((a, b) => a.x - b.x || b.line - a.line)
			.map((box, order) => {
				const turns = 12 + order + Math.floor(rng() * 4);
				const offset = Math.floor(rng() * REEL_ALPHABET.length);
				const strip = Array.from({length: turns + 2}, (_, j) => (j === 0 ? word[box.index]! : REEL_ALPHABET[(offset + j) % REEL_ALPHABET.length]!));
				return {box, ch: word[box.index]!, lock: Math.round(SR_FIRST_LOCK + order * SR_LOCK_GAP), turns, strip};
			});
		const lastLock = Math.max(...reels.map(r => r.lock));

		const canvas = new PixelCanvas(width, height);
		const drum = new DotField(width, height);
		const blur = new DotField(width, height);

		// The strip position (in pixels; the target letter sits at 0): it
		// slows to a stop on the lock frame, dips two pixels past and springs back.
		const stripPos = (r: Reel, f: number): number => {
			if (f >= r.lock) return [0, -2, -1, 0][Math.min(3, f - r.lock)]!;
			return r.turns * SR_PITCH * Math.pow(1 - f / r.lock, 2.2);
		};
		const lit = (r: Reel, row: number, col: number): boolean => {
			const j = Math.floor(row / SR_PITCH);
			const gy = row - j * SR_PITCH - 1;
			if (j < 0 || j >= r.strip.length || gy < 0 || gy >= FONT_H) return false;
			return FONT[r.strip[j]!]![gy]![col] === '1';
		};

		// The reel windows: a dark drum one pixel taller than the letter either
		// side, shaded darker towards its curved top and bottom, gone a few
		// frames after the reel locks.
		for (const r of reels) {
			const drumFade = clamp(1 - (frame - r.lock - 3) / 3, 0, 1);
			for (let py = r.box.py - 1; py <= r.box.py + FONT_H; py++) {
				const edge = py === r.box.py - 1 || py === r.box.py + FONT_H ? 0.35 : 1;
				for (let col = 0; col < FONT_W; col++) drum.max(r.box.x + col, py, 0.9 * edge * drumFade);
			}
		}
		drum.paint(canvas, DRUM, 0.05);

		for (const r of reels) {
			const s = stripPos(r, frame);
			const speed = Math.abs(s - stripPos(r, frame - 1));
			const settledFor = frame - r.lock;
			if (settledFor >= 0) {
				// Locked: the letter itself, white as it lands.
				// A locked reel dips two pixels past its stop and springs back.
				const dip = s < 0 ? -s : 0;
				for (let gy = 0; gy < FONT_H; gy++) {
					const y = r.box.py + gy + dip;
					for (let col = 0; col < FONT_W; col++) {
						if (FONT[r.ch]![gy]![col] !== '1' || y > r.box.py + FONT_H) continue;
						canvas.setInt(r.box.x + col, y, settledFor === 0 ? '#ffffff' : settledFor < 3 ? DMD.bright : letterColor(r.box.line, gy));
					}
				}
				continue;
			}
			// Spinning: each window pixel shows the share of the strip that
			// passed it this frame, so fast reels blur into vertical streaks.
			const span = Math.max(1, Math.min(SR_PITCH, Math.round(speed)));
			for (let gy = -1; gy <= FONT_H; gy++) {
				for (let col = 0; col < FONT_W; col++) {
					let hits = 0;
					for (let k = 0; k < span; k++) if (lit(r, Math.floor(s) + gy + 1 + k, col)) hits++;
					if (hits) blur.v[(r.box.py + gy) * width + r.box.x + col] = Math.min(1, (hits / span) * (span > 3 ? 1.6 : 1)) * (gy < 0 || gy === FONT_H ? 0.5 : 1);
				}
			}
		}
		blur.paint(canvas, RAMPS.amber, 0.12);

		// Cabinet light bars either side of the reels chase outwards while the
		// reels spin, and go dark as they lock.
		const lights = new DotField(width, height);
		const left = layout.plaqueLeft - 2;
		const right = layout.plaqueRight + 2;
		const spinning = reels.filter(r => frame < r.lock).length / reels.length;
		if (spinning > 0) {
			for (let k = 0; k * 4 < Math.max(left, width - right); k++) {
				const v = ((k - frame) % 3 === 0 ? 1 : 0.22) * spinning;
				for (let py = 2; py < pxH - 2; py++) {
					if (py % 3 === 2) continue;
					lights.max(left - k * 4, py, v);
					lights.max(right + k * 4, py, v);
				}
			}
		}
		lights.paint(canvas, RAMPS.magenta, 0.08);

		// The win: coins spray out of the reels and tumble off the panel, more
		// of them on a wider panel, turning edge-on and back as they spin.
		const coins = new DotField(width, height);
		const age = frame - lastLock;
		if (age >= 0) {
			const count = Math.max(10, Math.round(width / 5));
			const crng = seededRng(`${seed}:slot-reels:coins`);
			for (let i = 0; i < count; i++) {
				const dir = crng() < 0.5 ? -1 : 1;
				const vx = dir * (1 + crng() * Math.max(3, width / 22));
				const vy = -(1.5 + crng() * 1.8);
				const delay = Math.floor(crng() * 3);
				const a = age - delay;
				if (a < 0) continue;
				const x = width / 2 + vx * a;
				const y = pxH / 2 + vy * a + 0.35 * a * a;
				if (y > pxH + 1) continue;
				coins.splat(x, y, 1.1, 1.1);
				if ((a + i) % 3 !== 0) coins.splat(x + 1, y, 1.1, 1.1);
			}
		}
		coins.paint(canvas, [DMD.deep, DMD.amber, DMD.gold, DMD.bright], 0.15);

		const grid = makeGrid(width, height);
		if (frame >= lastLock) paintPlaque(grid, layout, () => true, frame < lastLock + 2 ? () => DMD.bright : undefined);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 5. lamp-show (the playfield lamp grid running an attract-mode light show) ----

// A grid of lamps covers the panel, faintly lit. Bands of light sweep across it
// as a pinball machine's attract mode does: right, back left as a chevron, then
// two chevrons closing in from both sides. The first two light the letters as
// they pass; the last leaves them lit, and the grid flashes and goes dark.

const LS_LEN = 42;
const LS_END = LS_LEN - HOLD_FRAMES;
const LS_PITCH = 4;

const lampShow: Celebration = {
	name: 'lamp-show',
	description: 'A grid of playfield lamps runs an attract-mode light show, a sweep, a chevron back and two chevrons closing in, and the letters stay lit where the last one passed',
	frameMs: FRAME_MS,
	length: () => LS_LEN,
	frame: (frame, width, height) => {
		if (frame >= LS_END) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const bw = Math.max(8, width * 0.08);
		const midY = pxH / 2;
		const half = width / 2;
		// Each pattern's brightness at a pixel, and how far the closing
		// chevrons have come (pixels at or beyond it have been passed).
		const sweep = (x: number, t: number) => Math.exp(-(((x - (-2 * bw + (width + 4 * bw) * t)) / bw) ** 2));
		const chevron = (x: number, y: number, t: number) => Math.exp(-(((x - (width + 2 * bw - (width + 4 * bw) * t) + Math.abs(y - midY) * 1.2) / bw) ** 2));
		// The front closes from beyond the edges to past the middle, far enough
		// that the chevron's arms have swept the top and bottom rows too.
		const closeFront = (t: number) => lerp(half + bw * 0.5, -midY * 1.2 - bw, t);
		const closeDist = (x: number, y: number) => Math.abs(x - half) - Math.abs(y - midY) * 1.1;
		const closing = (x: number, y: number, t: number) => Math.exp(-(((closeDist(x, y) - closeFront(t)) / bw) ** 2));

		type Phase = {ramp: Ramp; at: (x: number, y: number) => number};
		const phase: Phase | null =
			frame < 9
				? {ramp: RAMPS.amber, at: x => sweep(x, frame / 8)}
				: frame < 18
					? {ramp: RAMPS.ice, at: (x, y) => chevron(x, y, (frame - 9) / 8)}
					: frame < 28
						? {ramp: RAMPS.magenta, at: (x, y) => closing(x, y, (frame - 18) / 9)}
						: null;
		const closeT = clamp((frame - 18) / 9, 0, 1);
		const passed = (x: number, y: number) => frame >= 18 && closeDist(x, y) >= closeFront(closeT) - bw * 0.3;
		// After the chevrons meet: two full flashes, then the lamps go dark.
		const flash = frame >= 28 ? [1, 0.15, 1, 0.12, 0.06, 0][frame - 28]! : 0;

		const lamps = new DotField(width, height);
		for (let ly = 0; ly < pxH; ly += LS_PITCH) {
			for (let lx = 1; lx < width; lx += LS_PITCH) {
				const v = phase ? 0.13 + 0.95 * phase.at(lx + 0.5, ly + 1) : flash;
				for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) lamps.max(lx + dx, ly + dy, v);
			}
		}
		const canvas = new PixelCanvas(width, height);
		lamps.paint(canvas, phase ? phase.ramp : RAMPS.amber, 0.08);

		// The letters: lit for as long as a band is over them, and for good once
		// the closing chevrons have passed.
		paintBanner(canvas, layout, p => {
			if (passed(p.px, p.py)) {
				const since = closeDist(p.px, p.py) - closeFront(closeT);
				return frame >= 28 && frame < 30 ? '#ffffff' : since < bw * 0.6 ? DMD.bright : p.color;
			}
			const v = phase ? phase.at(p.px + 0.5, p.py + 0.5) : 0;
			return v > 0.55 ? DMD.bright : v > 0.3 ? DMD.deep : null;
		});

		const grid = makeGrid(width, height);
		canvas.blitTo(grid);
		paintPlaque(grid, layout, bc => passed(bc.x, bc.y * 2 + 1));
		return grid;
	},
};

// ---- 6. flip-dot (every disc of a flip-dot board flipping over in rippling cascades) ----

// Every pixel is a disc, dark on one side and fluorescent yellow on the other.
// A cascade flips the whole board yellow from left to right, showing each
// disc's edge for a frame as it turns; a second one flips it back from the
// right, leaving the letters up; then the board powers down to the banner.

const FD_LEN = 42;
const FD_END = FD_LEN - HOLD_FRAMES;
const FD_DARK = '#1e1e1e';
const FD_EDGE = '#6a6a5a';
const FD_LIT = '#f0e040';

// A fixed jitter per disc, so the cascade front is ragged like a real board.
const discJitter = (x: number, y: number): number => {
	let h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
	h ^= h >>> 13;
	return ((h >>> 0) % 1000) / 1000;
};

const flipDot: Celebration = {
	name: 'flip-dot',
	description: 'Every disc on a flip-dot board flips over in a rippling cascade, edge-on for a moment as it turns, then a second cascade flips them back leaving the letters up',
	frameMs: FRAME_MS,
	length: () => FD_LEN,
	frame: (frame, width, height) => {
		if (frame >= FD_END) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const isLetter: boolean[] = Array(width * pxH).fill(false);
		for (const p of layout.pixels) isLetter[p.py * width + p.px] = true;
		const ripple = (y: number) => 1.3 * Math.sin(y * 0.55);
		// After frame 27 the board powers down: the dark discs fade out and
		// the letters warm from flip-dot yellow to the banner's amber.
		const power = clamp((frame - 27) / 4, 0, 1);
		const darkFade = power < 0.34 ? FD_DARK : power < 0.67 ? '#141414' : power < 1 ? '#0a0a0a' : null;

		const canvas = new PixelCanvas(width, height);
		for (let y = 0; y < pxH; y++) {
			for (let x = 0; x < width; x++) {
				const j = discJitter(x, y);
				const t1 = 11 * (x / width) + ripple(y) + j * 1.6;
				const t2 = 14 + 11 * (1 - x / width) + ripple(y + 3) + j * 1.6;
				const letter = isLetter[y * width + x]!;
				let col: string | null;
				if (frame < t1) col = FD_DARK;
				else if (frame < t1 + 1) col = FD_EDGE;
				else if (letter || frame < t2) col = FD_LIT;
				else if (frame < t2 + 1) col = FD_EDGE;
				else col = darkFade;
				if (letter && power > 0) col = power < 0.5 ? DMD.gold : null;
				if (col) canvas.setInt(x, y, col);
			}
		}
		if (power >= 0.5) paintBanner(canvas, layout);

		const grid = makeGrid(width, height);
		canvas.blitTo(grid);
		if (power >= 0.75) paintPlaque(grid, layout, () => true, power < 1 ? () => DMD.bright : undefined);
		return grid;
	},
};

export const pinballCelebrations: Celebration[] = [fireworks, multiball, marqueeChaser, slotReels, lampShow, flipDot];
