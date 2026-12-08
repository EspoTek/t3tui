import {WORD_BOT, bannerLayout, settledBanner, wordWidth, type BannerLayout, type BannerPixel} from './banner.ts';
import {DotField, RAMPS, glint, memo, paintBanner, paintPlaque, type Ramp} from './fx.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutCubic, lerp, makeGrid, putInt, seededRng, type Celebration} from './types.ts';

// Arcade, audio and demoscene celebrations: a spectrum analyser, two rockets,
// confetti cannons, sine plasma, a board of flipping tiles and a firefly swarm.

// A deterministic 0..1 noise value for a handful of integers, for flicker that
// has to look random but come out the same every time a frame is drawn.
const hash01 = (a: number, b: number, c = 0): number => {
	let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ---- 25. equalizer (a spectrum analyser whose drop leaves the banner standing) ----

// Bars bounce across the whole width to a beat, with peak-hold dots above them,
// and wherever a bar covers the banner its letters show as dark cut-outs. On the
// drop every bar shoots to the top and closes up into a solid wall with the whole
// banner carved out of it; then the bars fall away from the middle outwards and
// leave the letters and the plaque lit behind them, white-hot for a moment, while
// the last of them sink to the floor.

const EQ_LEN = 40;
const EQ_DROP = 19; // every bar starts its rush to the top
const EQ_FULL = 22; // every bar is at the top
const EQ_FALL = 23; // the middle bars start to fall, the outer ones a little later
const EQ_G = 1.1; // how fast the bars fall, in pixels per frame per frame
const EQ_PEAK_FALL = 2.2; // pixels a frame the peak dots sink, once they have hung for a frame

type EqBar = {x0: number; w: number; pitch: number; phase: number; phase2: number; bias: number; delay: number; bass: boolean};

const eqBars = (seed: string, width: number): EqBar[] => {
	const rng = seededRng(`${seed}:equalizer`);
	const w = width >= 140 ? 3 : 2;
	const pitch = w + 1;
	const count = Math.floor((width + 1) / pitch);
	const offset = Math.floor((width - (count * pitch - 1)) / 2);
	return Array.from({length: count}, (_, b) => {
		const x0 = offset + b * pitch;
		return {
			x0,
			w,
			pitch,
			phase: rng() * Math.PI * 2,
			phase2: rng() * Math.PI * 2,
			bias: 0.62 + 0.3 * (1 - b / count) + rng() * 0.12,
			delay: (1.6 * Math.abs(x0 + w / 2 - width / 2)) / (width / 2),
			bass: b < count * 0.35,
		};
	});
};

// A bar's height in pixels, from 0 to the panel's full height.
const eqHeight = (bar: EqBar, index: number, t: number, pxH: number): number => {
	const build = (s: number) => {
		const env = 0.5 + 0.5 * clamp(s / 8, 0, 1);
		const kick = Math.exp(-(s % 4) * 0.9) * (bar.bass ? 0.32 : 0.14);
		const wob = 0.5 + 0.3 * Math.sin(s * 0.9 + bar.phase) + 0.2 * Math.sin(s * 1.7 + bar.phase2 + index * 0.3);
		return pxH * clamp(env * bar.bias * wob + kick, 0.06, 0.92);
	};
	if (t < EQ_DROP) return build(t);
	if (t < EQ_FULL) return lerp(build(EQ_DROP), pxH, easeOutCubic((t - EQ_DROP) / (EQ_FULL - EQ_DROP)));
	const s = t - EQ_FALL - bar.delay;
	return s <= 0 ? pxH : Math.max(0, pxH - 0.5 * EQ_G * s * s);
};

// The peak-hold dot: the highest the bar has been, sinking steadily once it has
// hung for a frame.
const eqPeak = (bar: EqBar, index: number, t: number, pxH: number): number => {
	let peak = 0;
	for (let s = 0; s <= t; s++) {
		const d = t - s;
		peak = Math.max(peak, eqHeight(bar, index, s, pxH) - Math.max(0, d - 1) * EQ_PEAK_FALL);
	}
	return peak;
};

const equalizer: Celebration = {
	name: 'equalizer',
	description: 'Spectrum-analyser bars bounce across the panel with the banner cut out of them, until the drop sends them all to the top and they fall away leaving the banner lit',
	frameMs: FRAME_MS,
	length: () => EQ_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= EQ_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const bars = eqBars(seed, width);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);
		if (frame >= EQ_FULL - 1) paintPlaque(grid, layout);

		// Which bar a column belongs to; a gap column goes with the bar on its left.
		const barOf = (x: number): number => clamp(Math.floor((x - bars[0]!.x0) / bars[0]!.pitch), 0, bars.length - 1);
		const heights = bars.map((bar, i) => Math.round(eqHeight(bar, i, frame, pxH)));
		const covered = (x: number, py: number, t: number): boolean => {
			const i = barOf(x);
			return py >= pxH - Math.round(eqHeight(bars[i]!, i, t, pxH));
		};

		// The bars, coloured by height like an LED meter. While a bar is at the very
		// top it also fills its gap, so the drop closes up into one wall.
		const bandColor = (py: number) => {
			const k = pxH - 1 - py;
			return k < pxH * 0.45 ? RAMPS.mint[4] : k < pxH * 0.75 ? DMD.gold : RAMPS.ember[4];
		};
		for (const [i, bar] of bars.entries()) {
			const h = heights[i]!;
			const solid = frame >= EQ_FULL - 1 && frame - EQ_FALL - bar.delay <= 0;
			const w = solid ? bar.pitch : bar.w;
			for (let py = pxH - h; py < pxH; py++) for (let dx = 0; dx < w; dx++) canvas.setInt(bar.x0 + dx, py, bandColor(py));
		}

		// The banner: cut out of any bar that covers it, unlit elsewhere until the
		// bars have stood at the top, then lit as each bar falls past, white at first.
		paintBanner(canvas, layout, p => {
			if (covered(p.px, p.py, frame)) return null;
			if (frame < EQ_FULL) return null;
			if (covered(p.px, p.py, frame - 1)) return '#ffffff';
			if (covered(p.px, p.py, frame - 2)) return DMD.bright;
			return p.color;
		});
		// A cut-out letter is a hole in the bar, so clear it after the bars are drawn.
		for (const p of layout.pixels) if (covered(p.px, p.py, frame)) canvas.setInt(p.px, p.py, null);

		// Peak-hold dots, one pixel above where each bar last reached, until the drop
		// sends them off the top.
		for (const [i, bar] of bars.entries()) {
			if (frame >= EQ_DROP + 1) break;
			const peak = Math.round(eqPeak(bar, i, frame, pxH));
			if (peak < 1) continue;
			const py = pxH - 1 - peak;
			for (let dx = 0; dx < bar.w; dx++) canvas.setInt(bar.x0 + dx, py, RAMPS.white[4]);
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 26. rocket-flyby (two rockets whose exhaust burns each word in) ----

// A rocket crosses the top line left to right and another the bottom line right
// to left, slowing as they pass the middle. Each trails a flickering plume and
// a drift of grey smoke, and the letters behind it are burnt in by the exhaust:
// white-hot as the nozzle passes, cooling through cream and gold to the banner's
// own colours. The plaque's top half lights behind the first rocket and its
// bottom half behind the second.

const RK_LEN = 42;
const RK_SPRITE = [
	'..FF..........',
	'..FFBBBBBN....',
	'.ZBBBBWWBBNN..',
	'.ZBBBBWWBBBNNN',
	'.ZBBBBSSBBNN..',
	'..FFSSSSSN....',
	'..FF..........',
];
const RK_W = RK_SPRITE[0]!.length;
const RK_COLORS: Record<string, string> = {F: RAMPS.ember[2], B: '#d0d0d0', S: '#808080', W: RAMPS.ice[4], N: RAMPS.ember[4], Z: '#585858'};

type Rocket = {dir: 1 | -1; start: number; dur: number; cy: number; from: number; to: number};

// Fast at the edges and slower over the middle, where the words are.
const flybyEase = (u: number): number => u + (0.45 * Math.sin(2 * Math.PI * u)) / (2 * Math.PI);

const rocketsFor = (width: number, layout: BannerLayout, plume: number): Rocket[] => [
	{dir: 1, start: 0, dur: 25, cy: layout.topPy + 3, from: 3, to: width + RK_W + plume + 3},
	{dir: -1, start: 5, dur: 25, cy: layout.botPy + 3, from: width, to: -(RK_W + plume + 3)},
];

const noseAt = (r: Rocket, t: number): number => r.from + (r.to - r.from) * flybyEase(clamp((t - r.start) / r.dur, 0, 1));
const nozzleAt = (r: Rocket, t: number): number => noseAt(r, t) - r.dir * (RK_W - 2);

// The (fractional) frame the rocket's nozzle passes a column, or Infinity if it never does.
const passFrame = (r: Rocket, px: number): number => {
	const passed = (t: number) => (r.dir === 1 ? nozzleAt(r, t) >= px : nozzleAt(r, t) <= px);
	let lo = r.start;
	let hi = r.start + r.dur;
	if (!passed(hi)) return Infinity;
	if (passed(lo)) return lo;
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		if (passed(mid)) hi = mid;
		else lo = mid;
	}
	return hi;
};

// Freshly burnt pixels start white and cool to their own colour over four frames.
const cooled = (age: number, color: string): string => (age < 1 ? '#ffffff' : age < 2.5 ? DMD.bright : age < 4 ? DMD.gold : color);

const rocketFlyby: Celebration = {
	name: 'rocket-flyby',
	description: 'Two rockets cross the panel in opposite directions and their exhaust burns each word in white-hot, cooling to amber behind them',
	frameMs: FRAME_MS,
	length: () => RK_LEN,
	frame: (frame, width, height) => {
		if (frame >= RK_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const plume = clamp(Math.round(width / 9), 7, 22);
		const rockets = rocketsFor(width, layout, plume);
		const [top, bottom] = rockets as [Rocket, Rocket];
		const lastFrame = RK_LEN - HOLD_FRAMES - 1;
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		const midTop = Math.floor((height - 1) / 2);
		paintPlaque(
			grid,
			layout,
			bc => frame >= passFrame(bc.y <= midTop ? top : bottom, bc.x),
			bc => cooled(frame - passFrame(bc.y <= midTop ? top : bottom, bc.x), bc.cell.color!),
		);

		// Smoke left along the path, behind the plume: grey puffs that swell, rise a
		// little and thin out, and are all gone by the last frame.
		const smoke = new DotField(width, height);
		const endFade = clamp((lastFrame - frame) / 4, 0, 1);
		// Wider panels mean faster rockets, so puff more often to keep the trail whole.
		const puffEvery = width >= 140 ? 0.25 : 0.5;
		for (const r of rockets) {
			for (let s = r.start; s <= Math.min(frame, r.start + r.dur); s += puffEvery) {
				const age = frame - s;
				if (age >= 7) continue;
				const x = nozzleAt(r, s) - r.dir * plume * 0.8;
				const y = r.cy + (hash01(Math.round(s * 4), r.dir) - 0.5) * 2.5 - age * 0.25;
				smoke.splat(x, y, 1.2 + age * 0.45, 0.34 * (1 - age / 7) * endFade);
			}
		}
		smoke.paint(canvas, RAMPS.white, 0.05);

		// The words, burnt in behind each nozzle.
		paintBanner(canvas, layout, p => {
			const age = frame - passFrame(p.line === 0 ? top : bottom, p.px);
			return age >= 0 ? cooled(age, p.color) : null;
		});

		// The plume: a white-hot core at the nozzle widening into a flickering amber flame.
		const fire = new DotField(width, height);
		for (const [ri, r] of rockets.entries()) {
			if (frame < r.start || frame > r.start + r.dur) continue;
			const nozzle = nozzleAt(r, frame);
			for (let k = 1; k <= plume; k++) {
				const f = k / plume;
				const flicker = 0.7 + 0.3 * hash01(frame, k, ri);
				const y = r.cy + Math.sin(frame * 2.3 + k * 0.7) * 0.7 * f;
				fire.splat(nozzle - r.dir * k, y, 0.9 + 1.7 * f, 1.15 * Math.pow(1 - f, 1.4) * flicker);
			}
		}
		fire.paint(canvas, RAMPS.amber, 0.08);

		// The rockets themselves, mirrored for the one flying left.
		for (const r of rockets) {
			if (frame < r.start || frame > r.start + r.dur) continue;
			const nose = Math.round(noseAt(r, frame));
			const left = r.dir === 1 ? nose - (RK_W - 1) : nose;
			for (let row = 0; row < RK_SPRITE.length; row++) {
				const line = RK_SPRITE[row]!;
				for (let col = 0; col < RK_W; col++) {
					const ch = line[r.dir === 1 ? col : RK_W - 1 - col]!;
					if (ch !== '.') canvas.setInt(left + col, r.cy - 3 + row, RK_COLORS[ch]!);
				}
			}
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 27. confetti-cannon (cannons along the floor; the falling confetti sticks to the letters) ----

// Two cannons in the bottom corners, and more along the floor on wider panels,
// fire two volleys each. Every piece tumbles as it flies, flashing between its
// bright face and its dark one, then flutters down. A falling piece that brushes
// the banner leaves that pixel lit in its own colour, which warms to the banner's
// amber; whatever the confetti misses is lit by the last flecks as the cannons sink.

const CF_LEN = 42;
const CF_DRAG = 0.86;
const CF_G = 0.2;
const CF_LATE = 22; // from here the pixels the confetti missed light one by one
const CF_HUES: readonly (readonly [string, string])[] = [
	['#ff4d6d', '#8a1a30'],
	[DMD.gold, '#8a6a10'],
	[RAMPS.mint[4], RAMPS.mint[2]],
	[RAMPS.ice[4], RAMPS.ice[2]],
	[RAMPS.magenta[4], RAMPS.magenta[2]],
	['#ffffff', '#808080'],
];

type Cannon = {x: number; aimX: number; aimY: number; volleys: number[]};
type Piece = {hue: number; spin: number; phase: number; big: boolean; vanish: number; path: Float32Array};
type ConfettiShow = {cannons: Cannon[]; pieces: Piece[]; latch: Float32Array; latchHue: Int8Array; plaqueLatch: Float32Array; plaqueHue: Int8Array};

const confettiShows = new Map<string, ConfettiShow>();

const confettiShow = (seed: string, width: number, height: number): ConfettiShow =>
	memo(confettiShows, `${seed}|${width}|${height}`, () => {
		const rng = seededRng(`${seed}:confetti-cannon`);
		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const end = CF_LEN - HOLD_FRAMES;
		const reach = width * 0.063;

		const cannons: Cannon[] = [
			{x: 2, aimX: reach * 0.8, aimY: -3.75, volleys: [0, 8]},
			{x: width - 3, aimX: -reach * 0.8, aimY: -3.75, volleys: [0, 8]},
		];
		const inner = width >= 200 ? 3 : width >= 130 ? 2 : width >= 80 ? 1 : 0;
		for (let i = 0; i < inner; i++) cannons.push({x: Math.round((width * (i + 1)) / (inner + 1)), aimX: 0, aimY: -3.8, volleys: [3, 11]});

		const perVolley = clamp(Math.round(width / 4), 14, 32);
		const pieces: Piece[] = [];
		for (const can of cannons) {
			const corner = can.aimX !== 0;
			for (const launch of can.volleys) {
				for (let n = 0; n < perVolley; n++) {
					let vx = corner ? Math.sign(can.aimX) * reach * (0.4 + rng() * 0.8) : (rng() - 0.5) * width * 0.03;
					let vy = -(2.5 + rng() * 2.6);
					let x = can.x + Math.sign(can.aimX) * 2;
					let y = pxH - 3;
					const flutter = 0.25 + rng() * 0.3;
					const fphase = rng() * Math.PI * 2;
					const path = new Float32Array(end * 2).fill(Number.NaN);
					for (let t = launch; t < end; t++) {
						path[t * 2] = x;
						path[t * 2 + 1] = y;
						vx *= CF_DRAG;
						vy = vy * CF_DRAG + CF_G;
						x += vx + Math.sin(t * 0.7 + fphase) * flutter * clamp((t - launch) / 6, 0, 1);
						y += vy;
					}
					pieces.push({hue: Math.floor(rng() * CF_HUES.length), spin: 0.5 + rng() * 0.9, phase: rng() * Math.PI * 2, big: rng() < 0.4, vanish: rng(), path});
				}
			}
		}

		// Which banner pixel or plaque cell sits under each pixel of the panel.
		const target = new Int32Array(width * pxH).fill(-1);
		for (const [i, p] of layout.pixels.entries()) target[p.py * width + p.px] = i;
		const plaque = layout.cells.filter(bc => bc.kind === 'frame');
		const nb = layout.pixels.length;
		for (const [i, bc] of plaque.entries()) {
			target[bc.y * 2 * width + bc.x] = nb + i;
			target[(bc.y * 2 + 1) * width + bc.x] = nb + i;
		}

		const latch = new Float32Array(nb).fill(Infinity);
		const latchHue = new Int8Array(nb);
		const plaqueLatch = new Float32Array(plaque.length).fill(Infinity);
		const plaqueHue = new Int8Array(plaque.length);
		const touch = (px: number, py: number, t: number, hue: number) => {
			if (px < 0 || px >= width || py < 0 || py >= pxH) return;
			const i = target[py * width + px]!;
			if (i < 0) return;
			if (i < nb) {
				if (t < latch[i]!) {
					latch[i] = t;
					latchHue[i] = hue;
				}
			} else if (t < plaqueLatch[i - nb]!) {
				plaqueLatch[i - nb] = t;
				plaqueHue[i - nb] = hue;
			}
		};
		// Only falling confetti sticks, so the opening blast doesn't give the banner away.
		for (const pc of pieces) {
			for (let t = 1; t < end; t++) {
				const x0 = pc.path[(t - 1) * 2]!;
				const y0 = pc.path[(t - 1) * 2 + 1]!;
				const x1 = pc.path[t * 2]!;
				const y1 = pc.path[t * 2 + 1]!;
				if (Number.isNaN(x0) || y1 <= y0) continue;
				const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
				for (let k = 0; k <= steps; k++) {
					const x = Math.round(x0 + ((x1 - x0) * k) / steps);
					const y = Math.round(y0 + ((y1 - y0) * k) / steps);
					touch(x, y, t, pc.hue);
					touch(x + 1, y, t, pc.hue);
				}
			}
		}
		// Whatever the confetti missed lights one pixel at a time before the hold.
		const late = (arr: Float32Array, hues: Int8Array) => {
			for (let i = 0; i < arr.length; i++) {
				if (arr[i]! > CF_LATE + 6) {
					arr[i] = CF_LATE + rng() * 6;
					hues[i] = Math.floor(rng() * CF_HUES.length);
				}
			}
		};
		late(latch, latchHue);
		late(plaqueLatch, plaqueHue);
		return {cannons, pieces, latch, latchHue, plaqueLatch, plaqueHue};
	});

const confettiCannon: Celebration = {
	name: 'confetti-cannon',
	description: 'Cannons along the floor fire volleys of tumbling confetti, and every piece that flutters onto the banner leaves a letter pixel lit in its colour',
	frameMs: FRAME_MS,
	length: () => CF_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= CF_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const show = confettiShow(seed, width, height);
		const pxH = height * 2;
		const lastFrame = CF_LEN - HOLD_FRAMES - 1;
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// A stuck piece shows its own colour, then flares cream before settling to amber.
		const stuck = (age: number, hue: number, color: string): string => (age < 1.5 ? CF_HUES[hue]![0] : age < 3 ? DMD.bright : color);
		const plaque = layout.cells.filter(bc => bc.kind === 'frame');
		for (const [i, bc] of plaque.entries()) {
			const age = frame - show.plaqueLatch[i]!;
			if (age >= 0) putInt(grid, bc.x, bc.y, {...bc.cell, color: stuck(age, show.plaqueHue[i]!, bc.cell.color!)});
		}
		for (const [i, p] of layout.pixels.entries()) {
			const age = frame - show.latch[i]!;
			if (age >= 0) canvas.setInt(p.px, p.py, stuck(age, show.latchHue[i]!, p.color));
		}

		// The cannons: short grey barrels that kick back as they fire, with a muzzle
		// flash and a puff of smoke, sinking out of sight at the end.
		const metal = new DotField(width, height);
		const flash = new DotField(width, height);
		const sink = Math.max(0, frame - (lastFrame - 6));
		for (const can of show.cannons) {
			const len = Math.hypot(can.aimX, can.aimY);
			const ux = can.aimX / len;
			const uy = can.aimY / len;
			const kick = can.volleys.some(v => frame - v >= 0 && frame - v < 2) ? 1 : 0;
			const bx = can.x - ux * kick;
			const by = pxH - 1 + sink - uy * kick;
			metal.line(bx, by, bx + ux * 4, by + uy * 4, 0.5, 0.9);
			for (const v of can.volleys) {
				const age = frame - v;
				if (age >= 0 && age < 2) flash.splat(bx + ux * 5, by + uy * 5, 3 - age, 1.2);
				if (age >= 0 && age < 5) metal.splat(bx + ux * 6, by + uy * 6 - age * 0.6, 1.2 + age * 0.4, 0.2 * (1 - age / 5));
			}
		}
		metal.paint(canvas, RAMPS.white, 0.05);
		flash.paint(canvas, RAMPS.amber, 0.1);

		// The confetti, tumbling: a piece turned face-on shows its bright colour (two
		// pixels wide if it's a big one), half-turned its dark one, and edge-on it
		// almost disappears. The last few frames clear it away piece by piece.
		for (const [pi, pc] of show.pieces.entries()) {
			const x = pc.path[frame * 2]!;
			const y = pc.path[frame * 2 + 1]!;
			if (Number.isNaN(x) || y >= pxH) continue;
			if (pc.vanish < (frame - (lastFrame - 6)) / 6) continue;
			const face = Math.abs(Math.cos(frame * pc.spin + pc.phase));
			const [bright, dark] = CF_HUES[pc.hue]!;
			if (face < 0.2 && (frame + pi) % 2 === 0) continue;
			const color = face > 0.55 ? bright : dark;
			canvas.set(x, y, color);
			if (pc.big && face > 0.55) canvas.set(x + 1, y, color);
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 28. plasma-wave (demoscene plasma condensing into the letters) ----

// A sine plasma fills the panel, swirling through violet, rose and gold. Then it
// draws in: everything far from the banner fades first, the light closes on the
// lettering and leaves the plaque's bezel behind it as it passes, until only the
// letters are left with the plasma still swirling inside them, and those cool to
// the banner's amber, brightest swirls first.

const PL_LEN = 42;
const PL_CONDENSE = 10; // the plasma starts to draw in towards the letters
const PL_TIGHT = 25; // only the letters are left
const PL_COOL = 6; // frames the letters take to cool to amber
const PLASMA: Ramp = ['#1a0630', '#3a0a5e', '#6a1090', '#a0149a', '#e0207a', '#ff5040', DMD.orange, DMD.amber, DMD.gold, DMD.bright];

type PlasmaSet = {fx: number; fd: number; p1: number; p2: number; p3: number; p4: number; cx: number; ax: number};

// Distance, in pixels, from every pixel of the panel to the nearest letter pixel.
const letterDistances = new Map<string, {dist: Float32Array; max: number}>();
const letterDistance = (layout: BannerLayout): {dist: Float32Array; max: number} =>
	memo(letterDistances, `${layout.width}x${layout.height}`, () => {
		const w = layout.width;
		const h = layout.height * 2;
		const dist = new Float32Array(w * h).fill(1e9);
		for (const p of layout.pixels) dist[p.py * w + p.px] = 0;
		const D = Math.SQRT2;
		const relax = (i: number, j: number, cost: number) => {
			if (dist[j]! + cost < dist[i]!) dist[i] = dist[j]! + cost;
		};
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const i = y * w + x;
				if (x > 0) relax(i, i - 1, 1);
				if (y > 0) {
					relax(i, i - w, 1);
					if (x > 0) relax(i, i - w - 1, D);
					if (x < w - 1) relax(i, i - w + 1, D);
				}
			}
		}
		for (let y = h - 1; y >= 0; y--) {
			for (let x = w - 1; x >= 0; x--) {
				const i = y * w + x;
				if (x < w - 1) relax(i, i + 1, 1);
				if (y < h - 1) {
					relax(i, i + w, 1);
					if (x < w - 1) relax(i, i + w + 1, D);
					if (x > 0) relax(i, i + w - 1, D);
				}
			}
		}
		let max = 0;
		for (const d of dist) max = Math.max(max, d);
		return {dist, max};
	});

const plasmaValue = (px: number, py: number, t: number, k: PlasmaSet): number => {
	const v =
		Math.sin(px * k.fx + t * 0.3 + k.p1) +
		Math.sin(py * 0.27 - t * 0.22 + k.p2) +
		Math.sin((px * 0.6 + py) * k.fd + t * 0.17 + k.p3) +
		Math.sin(Math.hypot(px - k.cx - Math.sin(t * 0.11) * k.ax, py - 10 - Math.cos(t * 0.13) * 6) * 0.19 - t * 0.35 + k.p4);
	return (v + 4) / 8;
};

const plasmaWave: Celebration = {
	name: 'plasma-wave',
	description: 'A swirling demoscene plasma fills the panel, then draws in onto the lettering, leaving the bezel behind it, and cools to amber inside the letters',
	frameMs: FRAME_MS,
	length: () => PL_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= PL_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:plasma-wave`);
		const k: PlasmaSet = {
			fx: 0.09 + rng() * 0.05,
			fd: 0.08 + rng() * 0.05,
			p1: rng() * 6.28,
			p2: rng() * 6.28,
			p3: rng() * 6.28,
			p4: rng() * 6.28,
			cx: width * (0.3 + rng() * 0.4),
			ax: width * 0.25,
		};
		const layout = bannerLayout(width, height);
		const {dist, max} = letterDistance(layout);
		const pxH = height * 2;
		const reach = frame < PL_CONDENSE ? Infinity : (max + 5) * (1 - easeInOutCubic((frame - PL_CONDENSE) / (PL_TIGHT - PL_CONDENSE)));
		const fadeIn = 0.7 + 0.3 * clamp(frame / 4, 0, 1);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// A pixel of the letters has cooled once the cooling has passed its plasma
		// value: the brightest swirls go first.
		const cooledAt = (v: number) => PL_TIGHT + PL_COOL * (1 - v);
		const gather = easeInOutCubic(clamp((frame - PL_CONDENSE) / (PL_TIGHT - PL_CONDENSE), 0, 1));
		const plasmaColor = (level: number): string => PLASMA[clamp(Math.floor(((level - 0.08) / 0.92) * PLASMA.length), 0, PLASMA.length - 1)]!;
		// Until the plasma draws in, a letter is just more plasma; it brightens out
		// of it as the rest fades, and then cools.
		const inLetters = (v: number, color: string, floor: number): string | null => {
			if (frame >= cooledAt(v)) return frame - 1 >= cooledAt(v) ? color : DMD.bright;
			const level = Math.max(floor, lerp(Math.pow(v, 1.15) * fadeIn, 0.45 + 0.55 * v, gather));
			return level <= 0.08 ? null : plasmaColor(level);
		};

		// The bezel is left behind as the plasma's edge passes it.
		paintPlaque(
			grid,
			layout,
			bc => reach < dist[bc.y * 2 * width + bc.x]!,
			bc => inLetters(plasmaValue(bc.x, bc.y * 2, frame, k), bc.cell.color!, 0.35)!,
		);

		const field = new DotField(width, height);
		for (let py = 0; py < pxH; py++) {
			for (let px = 0; px < width; px++) {
				const d = dist[py * width + px]!;
				if (d === 0) continue;
				const m = reach === Infinity ? 1 : clamp((reach - d) / 5, 0, 1);
				if (m <= 0) continue;
				field.v[py * width + px] = Math.pow(plasmaValue(px, py, frame, k), 1.15) * m * fadeIn;
			}
		}
		field.paint(canvas, PLASMA, 0.08);
		paintBanner(canvas, layout, p => inLetters(plasmaValue(p.px, p.py, frame, k), p.color, 0));

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 29. tile-flip (a board of bevelled tiles turning over onto the banner) ----

// The panel starts covered in big bevelled gold and cobalt tiles with a glint
// running across them. Then they turn over one after another: each squeezes
// edge-on, flashes along its edge and opens out from the middle onto its back,
// which is the banner, dark where there is nothing and lettering where the letters
// are. The order they turn in depends on the thread: a sweep from either side, a
// parting from the middle, or a scatter. A glint crosses the finished lettering
// just before the hold.

const TF_LEN = 40;
const TF_TILE = 10; // pixels each way: ten columns by five rows, two rows of tiles
const TF_TURN = 5; // frames a tile takes to turn over
const TF_FIRST = 3;
const TF_SPREAD = 22; // frames between the first tile starting to turn and the last
const TF_GLINT = 28; // a glint crosses the finished lettering from here to the hold
// Each tile colour's light edge, face, dark edge, and a darker face for when it is turned away.
const TF_FACES = [
	[RAMPS.ice[5], RAMPS.ice[3], RAMPS.ice[1], RAMPS.ice[2]],
	[DMD.bright, DMD.amber, DMD.deep, DMD.orange],
] as const;

type Tile = {x0: number; y0: number; start: number; face: 0 | 1};
type Board = {tiles: Tile[]; cols: number; shift: number};

const tileBoard = (seed: string, width: number, height: number): Board => {
	const rng = seededRng(`${seed}:tile-flip`);
	const mode = Math.floor(rng() * 4);
	const cols = Math.ceil(width / TF_TILE) + 1;
	const rows = Math.ceil((height * 2) / TF_TILE);
	const shift = Math.floor((cols * TF_TILE - width) / 2);
	const tiles: Tile[] = [];
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const across = c / Math.max(1, cols - 1);
			const order = mode === 0 ? across : mode === 1 ? 1 - across : mode === 2 ? Math.abs(across - 0.5) * 2 : rng();
			const slant = mode === 3 ? 0 : r * 0.08;
			tiles.push({x0: c * TF_TILE - shift, y0: r * TF_TILE, start: TF_FIRST + (order * 0.88 + slant) * TF_SPREAD + rng(), face: ((r + c) % 2) as 0 | 1});
		}
	}
	return {tiles, cols, shift};
};

const tileFlip: Celebration = {
	name: 'tile-flip',
	description: 'A board of big bevelled gold and cobalt tiles turns over one tile at a time, each squeezing edge-on with a flash before opening onto its piece of the banner',
	frameMs: FRAME_MS,
	length: () => TF_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= TF_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const {tiles, cols, shift} = tileBoard(seed, width, height);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);
		const letterAt = new Map<number, BannerPixel>();
		for (const p of layout.pixels) letterAt.set(p.py * width + p.px, p);
		const half = TF_TILE / 2;
		const glintAt = (frame / 9) * (width + 30) - 15;
		const finish = layout.botX - 8 + ((frame - TF_GLINT) / (TF_LEN - HOLD_FRAMES - TF_GLINT)) * (wordWidth(WORD_BOT) + 16);

		const turnOf = (tile: Tile) => clamp((frame - tile.start) / TF_TURN, 0, 1);
		const tileAt = (px: number, py: number): Tile => {
			const t = tiles[Math.floor(py / TF_TILE) * cols + Math.floor((px + shift) / TF_TILE)];
			if (!t) throw new Error(`tile-flip: no tile covers pixel (${px}, ${py})`);
			return t;
		};

		// The bezel cells show once the tile over them has turned over.
		paintPlaque(grid, layout, bc => turnOf(tileAt(bc.x, bc.y * 2)) >= 0.8);

		for (const tile of tiles) {
			const u = turnOf(tile);
			const span = Math.abs(Math.cos(u * Math.PI)) * half;
			const shades = TF_FACES[tile.face];
			const glinted = frame < 10 && Math.abs(tile.x0 + half - glintAt + tile.y0 * 0.6) < half;
			const landed = frame - (tile.start + TF_TURN);
			for (let lx = 0; lx < TF_TILE; lx++) {
				const off = lx + 0.5 - half;
				if (Math.abs(off) > span) continue;
				const px = tile.x0 + lx;
				if (u < 0.5) {
					// The face squeezed into the visible width: which column of the face this is.
					const fx = Math.floor(((off + span) / (2 * span)) * TF_TILE);
					for (let ly = 0; ly < TF_TILE; ly++) {
						const edge = ly === 0 || fx === 0 ? 0 : ly === TF_TILE - 1 || fx === TF_TILE - 1 ? 2 : 1;
						const away = span < half * 0.6 && edge === 1 ? 3 : edge;
						canvas.setInt(px, tile.y0 + ly, glinted && edge === 1 ? shades[0] : shades[away]!);
					}
					continue;
				}
				// The back opens from the middle outwards, showing the banner as it is.
				for (let ly = 0; ly < TF_TILE; ly++) {
					const p = letterAt.get((tile.y0 + ly) * width + px);
					if (!p) continue;
					canvas.setInt(px, tile.y0 + ly, landed >= 0 && landed < 2 ? DMD.bright : frame >= TF_GLINT ? glint(p, finish, 4) : p.color);
				}
			}
			// Edge-on, the tile is a single bright line catching the light.
			if (span < 1 && u > 0 && u < 1) {
				for (let ly = 0; ly < TF_TILE; ly++) canvas.setInt(tile.x0 + half - (u < 0.5 ? 1 : 0), tile.y0 + ly, '#ffffff');
			}
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 30. pixel-assemble (fireflies that fly home to every pixel of the banner) ----

// The panel is dotted with fireflies blinking on and off. Letter by letter, from
// the left, they brighten and fly to their places in the banner along curving,
// easing paths, warming from green to amber with short streaks behind them, and
// land with a white flash that cools to the letter's colour. Two more fly to the
// middle of the plaque's top and bottom rails and light it like a fuse, burning
// outwards along the rails, round the corners and out along the wings.

const PA_LEN = 42;
const PA_FLIGHT = 6; // frames a firefly takes to fly home, give or take one
const PA_FUSE_SPEED = 3.4; // bezel cells per frame

type Firefly = {sx: number; sy: number; tx: number; ty: number; depart: number; dur: number; bend: number; w1: number; w2: number; ph: number};

// One firefly per banner pixel, then the two that light the fuse.
const fireflies = (seed: string, layout: BannerLayout): Firefly[] => {
	const rng = seededRng(`${seed}:pixel-assemble`);
	const {width, height} = layout;
	const pxH = height * 2;
	const fly = (tx: number, ty: number, depart: number): Firefly => ({
		sx: rng() * width,
		sy: rng() * pxH,
		tx,
		ty,
		depart,
		dur: PA_FLIGHT + rng() * 1.5,
		bend: (rng() - 0.5) * 0.7,
		w1: 0.25 + rng() * 0.25,
		w2: 0.2 + rng() * 0.25,
		ph: rng() * Math.PI * 2,
	});
	const out = layout.pixels.map(p => fly(p.px, p.py, 2.5 + p.letterIndex * 1.5 + rng() * 1.2));
	const mid = Math.round((layout.plaqueLeft + layout.plaqueRight) / 2);
	out.push(fly(mid, 0.5, 8), fly(mid, pxH - 1.5, 8));
	return out;
};

// Where a firefly is at time t: wandering in place before it leaves, then on a
// curved, eased path to its target.
const fireflyAt = (f: Firefly, t: number): {x: number; y: number} => {
	const wx = f.sx + Math.sin(Math.min(t, f.depart) * f.w1 + f.ph) * 1.6;
	const wy = f.sy + Math.sin(Math.min(t, f.depart) * f.w2 + f.ph * 1.7) * 1.1;
	if (t <= f.depart) return {x: wx, y: wy};
	const u = easeInOutCubic((t - f.depart) / f.dur);
	const mx = (wx + f.tx) / 2 - (f.ty - wy) * f.bend;
	const my = (wy + f.ty) / 2 + (f.tx - wx) * f.bend * 0.3;
	const a = (1 - u) * (1 - u);
	const b = 2 * (1 - u) * u;
	const c = u * u;
	return {x: a * wx + b * mx + c * f.tx, y: a * wy + b * my + c * f.ty};
};

// How far along the fuse a bezel cell is, burning outwards from the middle of
// the top and bottom rails: along the rail, round the corner, and out along a wing.
const fuseDistance = (layout: BannerLayout, x: number, y: number): number => {
	const {plaqueLeft, plaqueRight, height} = layout;
	const mid = Math.round((plaqueLeft + plaqueRight) / 2);
	const halfW = Math.max(mid - plaqueLeft, plaqueRight - mid);
	const midTop = Math.floor((height - 1) / 2);
	const outside = x < plaqueLeft ? plaqueLeft - x : x > plaqueRight ? x - plaqueRight : 0;
	if (y === 0 || y === height - 1) return outside > 0 ? halfW + outside : Math.abs(x - mid);
	const down = y <= midTop ? y : height - 1 - y;
	return halfW + down + outside;
};

const pixelAssemble: Celebration = {
	name: 'pixel-assemble',
	description: 'Fireflies blinking across the panel fly home letter by letter along curving paths and land as the banner, and two more light the bezel like a fuse',
	frameMs: FRAME_MS,
	length: () => PA_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= PA_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const flies = fireflies(seed, layout);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);
		const glow = new DotField(width, height);
		const flight = new DotField(width, height);
		const landedColor = (age: number, color: string) => (age < 1 ? '#ffffff' : age < 2.5 ? DMD.bright : age < 4 ? DMD.gold : color);

		// The fuse, lit when its two fireflies land. Each burning end is a single
		// spark on the leading cell of its branch, and the rail behind it stays lit,
		// cooling from white, which makes the spark's fading tail.
		const fuseFly = flies.at(-1)!;
		const burnt = (frame - (fuseFly.depart + fuseFly.dur)) * PA_FUSE_SPEED;
		for (const bc of layout.cells) {
			if (bc.kind !== 'frame') continue;
			const d = fuseDistance(layout, bc.x, bc.y);
			if (burnt < d) continue;
			const spark = burnt - d < 1;
			putInt(grid, bc.x, bc.y, spark ? {ch: '✦', color: '#ffffff', bold: true} : {...bc.cell, color: landedColor((burnt - d) / PA_FUSE_SPEED, bc.cell.color!)});
		}

		// Fireflies that have landed go on top of everything still flying, so the
		// streaks pass behind the letters that are already there.
		const landed: [number, number, string][] = [];
		for (const [i, f] of flies.entries()) {
			const age = frame - (f.depart + f.dur);
			const p = layout.pixels[i];
			if (age >= 0) {
				if (p) landed.push([p.px, p.py, landedColor(age, p.color)]);
				continue;
			}
			if (frame <= f.depart) {
				// Blinking in place, mostly dark, brightening for the two frames before it leaves.
				const blink = Math.pow(Math.max(0, Math.sin(frame * 0.7 + f.ph * 3)), 3) * 0.55;
				const charge = clamp(1 - (f.depart - frame) / 2, 0, 1);
				const {x, y} = fireflyAt(f, frame);
				glow.max(x, y, charge > 0 ? 0.3 + charge * 0.5 : blink);
				continue;
			}
			// In flight: a bright head with a short streak back along its path. As it
			// nears home the streak shortens and fades and the head dims, so the
			// letters forming round it stay readable.
			const near = clamp(((frame - f.depart) / f.dur - 0.45) / 0.45, 0, 1);
			const reach = 1 - near * 0.8;
			const head = fireflyAt(f, frame);
			const mid = fireflyAt(f, frame - 0.25 * reach);
			const tail = fireflyAt(f, frame - 0.5 * reach);
			flight.line(mid.x, mid.y, head.x, head.y, 0.42 * (1 - near * 0.7));
			flight.line(tail.x, tail.y, mid.x, mid.y, 0.16 * (1 - near));
			flight.max(head.x, head.y, 0.9 - near * 0.35);
		}

		glow.paint(canvas, RAMPS.mint, 0.06);
		flight.paint(canvas, RAMPS.amber, 0.08);
		for (const [px, py, color] of landed) canvas.setInt(px, py, color);
		canvas.blitTo(grid);
		return grid;
	},
};

export const retroCelebrations: Celebration[] = [equalizer, rocketFlyby, confettiCannon, plasmaWave, tileFlip, pixelAssemble];
