import {bannerLayout, settledBanner, type BannerCell, type BannerLayout, type BannerPixel} from './banner.ts';
import {DotField, RAMPS, WHITE_HOT, cellPy, cooling, paintBanner, paintPlaque, plaqueColor, type Ramp} from './fx.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutCubic, lerp, makeGrid, seededRng, type Celebration} from './types.ts';

// High-energy light and electrical effects on the dot-matrix display: a laser
// engraver, a lightning storm, a monitor warming up, a radar scope, neon tubes
// striking up, and red, green and blue scan beams.

// Like WHITE_HOT (fx.ts), a lit pixel's colours as it cools, starting from an
// electric blue-white.
const ICE_HOT = ['#ffffff', '#e6fbff', '#8ae6ff', '#8ae6ff', DMD.bright, DMD.bright, DMD.gold];

const hexRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mixHex = (a: string, b: string, t: number): string => {
	const ca = hexRgb(a);
	const cb = hexRgb(b);
	return '#' + ca.map((v, i) => Math.round(lerp(v, cb[i]!, t)).toString(16).padStart(2, '0')).join('');
};

// ---- laser-etch (an engraver's beams burn the letters in, white hot, cooling to amber) ----

const LASER_LEN = 42;
const LASER_START = 3;
// The last pixel is burnt here, so it has just cooled to amber when the hold begins.
const LASER_END = LASER_LEN - HOLD_FRAMES - WHITE_HOT.length - 1;
const RUBY: Ramp = ['#2a0004', '#5c0008', '#94000e', '#cc0018', '#ff2434', '#ff8088', '#ffe4e6'];

// The engraving path for one word: letter by letter, column by column, down one
// column and up the next, so the hot spot moves like an engraver's head. The
// right-hand laser burns SETTLED from its last letter back to its first.
const etchPath = (layout: BannerLayout, line: 0 | 1): BannerPixel[] => {
	const dir = line === 0 ? 1 : -1;
	return layout.pixels
		.filter(p => p.line === line)
		.sort((a, b) => dir * (a.charIndex - b.charIndex) || dir * (a.glyphCol - b.glyphCol) || (a.glyphCol % 2 === 0 ? a.glyphRow - b.glyphRow : b.glyphRow - a.glyphRow));
};

const laserEtch: Celebration = {
	name: 'laser-etch',
	description: 'Two ruby lasers fire from the top corners and engrave the words pixel by pixel, the molten trail cooling from white to amber behind each hot spot',
	frameMs: FRAME_MS,
	length: () => LASER_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= LASER_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const scorch = new DotField(width, height);
		const beam = new DotField(width, height);
		const core = new DotField(width, height);
		const span = LASER_END - LASER_START;

		const burnAt = new Map<BannerPixel, number>();
		const lasers = ([0, 1] as const).map(line => {
			const path = etchPath(layout, line);
			path.forEach((p, i) => burnAt.set(p, LASER_START + (i / Math.max(1, path.length - 1)) * span));
			// Where the hot spot is at a (fractional) frame, gliding between path pixels.
			const headAt = (t: number) => {
				const idx = clamp((t - LASER_START) / span, 0, 1) * (path.length - 1);
				const a = path[Math.floor(idx)]!;
				const b = path[Math.min(path.length - 1, Math.ceil(idx))]!;
				const k = idx - Math.floor(idx);
				return {x: lerp(a.px, b.px, k), y: lerp(a.py, b.py, k)};
			};
			return {line, headAt, ex: line === 0 ? 1 : width - 2, ey: 1};
		});

		// The bezel heats up as the lasers pass over it: the top half follows the
		// left laser left to right, the bottom half the right laser back again.
		const frames = layout.cells.filter(bc => bc.kind === 'frame');
		const minX = Math.min(...frames.map(bc => bc.x));
		const maxX = Math.max(...frames.map(bc => bc.x));
		const plaqueAt = (bc: BannerCell) => {
			const frac = bc.y < height / 2 ? (bc.x - minX) / Math.max(1, maxX - minX) : (maxX - bc.x) / Math.max(1, maxX - minX);
			return LASER_START + frac * span;
		};
		paintPlaque(
			grid,
			layout,
			bc => plaqueAt(bc) <= frame,
			bc => (frame - plaqueAt(bc) < 2 ? DMD.bright : plaqueColor(bc)),
		);

		for (const l of lasers) {
			// The emitter housing, glowing as it charges and dimming once it's done.
			const power = frame < LASER_START ? 0.4 + frame * 0.2 : frame <= LASER_END ? 1 : Math.max(0, 1 - (frame - LASER_END) / 4);
			for (let dx = -1; dx <= 1; dx++) for (let dy = 0; dy <= 1; dy++) core.max(l.ex + dx, l.ey - 1 + dy, 0.35 * Math.max(0.4, power));
			core.max(l.ex, l.ey + 1, power);
			beam.splat(l.ex, l.ey + 1, 3, 0.4 * power);

			if (frame < LASER_START) {
				// Aiming: a faint flickering guide beam toward the first pixel.
				const h = l.headAt(LASER_START);
				beam.line(l.ex, l.ey + 1, h.x, h.y, frame % 2 === 0 ? 0.22 : 0.14);
				continue;
			}
			if (frame > LASER_END) continue;
			const h = l.headAt(frame);
			beam.line(l.ex, l.ey + 1, h.x, h.y, 0.5);
			beam.splat(h.x, h.y, 2.8, 0.8);
			core.splat(h.x, h.y, 1.3, 1.2);
			scorch.splat(h.x, h.y, 4.5, 0.35);
			// Sparks thrown up from the hot spot, each living three frames.
			for (let sf = frame - 2; sf <= frame; sf++) {
				if (sf < LASER_START) continue;
				const rng = seededRng(`${seed}:laser:${l.line}:${sf}`);
				const from = l.headAt(sf);
				const age = frame - sf;
				for (let k = 0; k < 4; k++) {
					const vx = (rng() - 0.5) * 3.2;
					const vy = -0.6 - rng() * 1.6;
					scorch.max(from.x + vx * age, from.y + vy * age + 0.4 * age * age, 1 - age * 0.3);
				}
			}
		}

		scorch.paint(canvas, RAMPS.ember, 0.08);
		beam.paint(canvas, RUBY, 0.08);
		paintBanner(canvas, layout, p => cooling(WHITE_HOT, Math.floor(frame - burnAt.get(p)!), p.color));
		core.paint(canvas, RAMPS.white, 0.1);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- lightning-strike (forked bolts strike the letters and the charge runs through them) ----

const STORM_LEN = 40;
const CHARGE_SPEED = 5; // pixels a frame the charge runs along the strokes
const BOLT_LIGHT = [1, 0.45, 0.95, 0.35, 0.12]; // a strike, a dim, a restrike, and the fade

type Point = {x: number; y: number};
type Strike = {at: number; trunk: Point[]; branches: Point[][]; target: BannerPixel | null};

// A jagged path from above the panel down to (x1, y1), wandering as it goes and
// pulled onto the target over the last few rows.
const boltPath = (rng: () => number, x0: number, x1: number, y1: number): Point[] => {
	const pts: Point[] = [{x: x0, y: -1}];
	let off = 0;
	for (let y = 0; y <= y1; y++) {
		const t = y / Math.max(1, y1);
		off = off * 0.7 + (rng() - 0.5) * 4.4;
		pts.push({x: lerp(x0, x1, t) + off * (1 - t * t), y});
	}
	return pts;
};

const boltBranches = (rng: () => number, trunk: Point[]): Point[][] => {
	const count = 1 + Math.floor(rng() * 3);
	return Array.from({length: count}, () => {
		const from = trunk[2 + Math.floor(rng() * Math.max(1, trunk.length - 5))]!;
		const dir = rng() < 0.5 ? -1 : 1;
		const pts: Point[] = [from];
		const len = 4 + Math.floor(rng() * 5);
		for (let i = 0; i < len; i++) {
			const last = pts.at(-1)!;
			pts.push({x: last.x + dir * (0.8 + rng() * 1.6), y: last.y + 0.6 + rng() * 0.6});
		}
		return pts;
	});
};

const storm = (seed: string, layout: BannerLayout, height: number): Strike[] => {
	const rng = seededRng(`${seed}:lightning`);
	const pxH = height * 2;
	const pick = (pred: (p: BannerPixel) => boolean): BannerPixel => {
		const pool = layout.pixels.filter(pred);
		if (pool.length === 0) throw new Error('lightning: no banner pixel matches the strike target');
		return pool[Math.floor(rng() * pool.length)]!;
	};
	const aimed = (at: number, target: BannerPixel): Strike => {
		const trunk = boltPath(rng, target.px + (rng() - 0.5) * 12, target.px, target.py);
		return {at, trunk, branches: boltBranches(rng, trunk), target};
	};
	// THREAD is struck low down so its bolt is long enough to read.
	const strikes: Strike[] = [
		aimed(0, pick(p => p.line === 0 && p.charIndex <= 2 && p.glyphRow >= 4)),
		aimed(6, pick(p => p.line === 1 && p.charIndex >= 4 && p.glyphRow <= 1)),
		aimed(12, pick(p => p.glyphRow >= 2 && p.glyphRow <= 5 && p.letterIndex >= 3 && p.letterIndex <= 9)),
	];
	// More bolts hit the ground either side of the plaque when there's room.
	const sideRoom = layout.plaqueLeft - 1;
	if (sideRoom >= 12) {
		const perSide = Math.max(1, Math.floor(sideRoom / 26));
		const times = [3, 9, 15, 18, 21, 5, 11];
		let n = 0;
		for (const side of [0, 1]) {
			for (let i = 0; i < perSide; i++) {
				const lo = side === 0 ? 2 : layout.plaqueRight + 3;
				const x = lo + ((i + 0.2 + rng() * 0.6) / perSide) * (sideRoom - 4);
				const trunk = boltPath(rng, x + (rng() - 0.5) * 14, x, pxH - 1);
				strikes.push({at: times[n++ % times.length]! + Math.floor(rng() * 2), trunk, branches: boltBranches(rng, trunk), target: null});
			}
		}
	}
	return strikes;
};

// Neighbours of each banner pixel within two pixels, which links the letters of
// a word (one empty column apart) but not the two words (two empty rows apart).
const strokeLinks = new Map<BannerLayout, number[][]>();
const linksOf = (layout: BannerLayout): number[][] => {
	const hit = strokeLinks.get(layout);
	if (hit) return hit;
	const px = layout.pixels;
	const links = px.map((a, i) => px.flatMap((b, j) => (j !== i && Math.abs(a.px - b.px) <= 2 && Math.abs(a.py - b.py) <= 2 ? [j] : [])));
	strokeLinks.set(layout, links);
	return links;
};

// When the charge reaches each banner pixel, running along the strokes from
// every source at CHARGE_SPEED (Dijkstra over the stroke links).
const chargeArrival = (layout: BannerLayout, sources: {p: BannerPixel; at: number}[]): number[] => {
	const px = layout.pixels;
	const links = linksOf(layout);
	const time = px.map(() => Infinity);
	const done = px.map(() => false);
	for (const s of sources) {
		const i = px.indexOf(s.p);
		if (i < 0) throw new Error('lightning: strike target is not a banner pixel');
		time[i] = Math.min(time[i]!, s.at);
	}
	for (;;) {
		let best = -1;
		for (let i = 0; i < px.length; i++) if (!done[i] && time[i]! < Infinity && (best < 0 || time[i]! < time[best]!)) best = i;
		if (best < 0) break;
		done[best] = true;
		const a = px[best]!;
		for (const j of links[best]!) {
			const b = px[j]!;
			const t = time[best]! + Math.hypot(a.px - b.px, a.py - b.py) / CHARGE_SPEED;
			if (t < time[j]!) time[j] = t;
		}
	}
	const missing = time.findIndex(t => t === Infinity);
	if (missing >= 0) throw new Error(`lightning: the charge never reaches banner pixel ${missing}`);
	return time;
};

const lightningStrike: Celebration = {
	name: 'lightning-strike',
	description: 'Forked bolts crack down out of the clouds onto the letters, the display flashes, and the charge runs along the strokes leaving them glowing blue-white as they cool to amber',
	frameMs: FRAME_MS,
	length: () => STORM_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = STORM_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const strikes = storm(seed, layout, height);
		const aimed = strikes.filter((s): s is Strike & {target: BannerPixel} => s.target !== null);
		const arrival = chargeArrival(
			layout,
			aimed.map(s => ({p: s.target, at: s.at})),
		);

		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const sky = new DotField(width, height);
		const flashField = new DotField(width, height);
		const glow = new DotField(width, height);
		const bolt = new DotField(width, height);

		// Flash: the whole display lights for each strike on the letters, in a
		// neutral grey that Terminal.app's 256 colours keep grey.
		let flash = 0;
		for (const s of aimed) if (frame === s.at) flash += 0.16;
		if (flash > 0) flashField.fill(() => flash);
		// Rolling cloud along the top, lit from inside by the flashes, clearing at the end.
		const cloudLevel = frame < 26 ? 1 : Math.max(0, 1 - (frame - 25) / (animEnd - 26));
		sky.fill((px, py) => (py < 4 ? (0.1 + 0.08 * Math.sin(px * 0.21 + frame * 0.15) * Math.sin(px * 0.07 - frame * 0.05 + py)) * (1 - py / 4) * cloudLevel * (1 + flash * 5) : 0));

		for (const s of strikes) {
			const age = frame - s.at;
			if (age < 0 || age >= BOLT_LIGHT.length) continue;
			const b = BOLT_LIGHT[age]!;
			// The trunk is two pixels wide, the branches one.
			const stroke = (pts: Point[], amount: number, wide: boolean) => {
				for (let i = 1; i < pts.length; i++) {
					const p = pts[i - 1]!;
					const q = pts[i]!;
					bolt.line(p.x, p.y, q.x, q.y, amount);
					if (wide) bolt.line(p.x + 1, p.y, q.x + 1, q.y, amount * 0.8);
					glow.splat(q.x + 0.5, q.y, wide ? 2.6 : 1.8, 0.32 * amount);
				}
			};
			stroke(s.trunk, b, true);
			for (const br of s.branches) stroke(br, b * 0.55, false);
			const end = s.trunk.at(-1)!;
			glow.splat(end.x, end.y, 2.6, 0.8 * b);
		}

		// The bezel: the current runs out along the rails from where each bolt struck.
		const plaqueAt = (bc: BannerCell) => Math.min(...aimed.map(s => s.at + 2 + Math.abs(bc.x - s.target.px) / 4));
		paintPlaque(
			grid,
			layout,
			bc => plaqueAt(bc) <= frame,
			bc => cooling(['#e6fbff', '#e6fbff', '#8ae6ff', '#8ae6ff'], Math.floor(frame - plaqueAt(bc)), plaqueColor(bc))!,
		);

		flashField.paint(canvas, RAMPS.white, 0.06);
		sky.paint(canvas, RAMPS.white, 0.06);
		glow.paint(canvas, RAMPS.ice, 0.08);
		// Static crackle: a few cooled pixels spark again near the end.
		const crackle = new Set<number>();
		if (frame >= 22) {
			const rng = seededRng(`${seed}:crackle:${frame}`);
			for (let k = 0; k < 3; k++) crackle.add(Math.floor(rng() * layout.pixels.length));
		}
		const indexOf = new Map(layout.pixels.map((p, i) => [p, i]));
		paintBanner(canvas, layout, p => {
			const i = indexOf.get(p)!;
			const age = Math.floor(frame - arrival[i]!);
			if (age >= ICE_HOT.length && crackle.has(i)) return '#e6fbff';
			return cooling(ICE_HOT, age, p.color);
		});
		bolt.paint(canvas, RAMPS.white, 0.08);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- crt-boot (an amber monitor warms up from a dot to a beam line to a full raster) ----

const CRT_LEN = 40;
const CRT_OPEN_AT = 4;
const CRT_OPEN_FRAMES = 8;
// Rolling scan bars: when each starts and ends its trip down the screen, and how bright it is.
const CRT_BARS = [
	{from: 11, to: 18, strength: 1},
	{from: 18, to: 25, strength: 0.8},
	{from: 25, to: 31, strength: 0.5},
];
const CRT_SETTLE = ['#ffffff', DMD.bright, DMD.bright, DMD.bright, DMD.gold, DMD.gold, DMD.gold];
// The phosphor glow, whose dimmest steps round to dark amber rather than maroon
// in Terminal.app's 256 colours.
const PHOSPHOR: Ramp = ['#4a2a00', '#7a4400', '#b06000', DMD.orange, DMD.amber, DMD.gold, DMD.bright];

const crtBoot: Celebration = {
	name: 'crt-boot',
	description: 'An amber monitor powers on from a white dot that stretches into a beam line, opens into a glowing raster with a scan bar rolling down it, and steadies on the banner',
	frameMs: FRAME_MS,
	length: () => CRT_LEN,
	frame: (frame, width, height) => {
		const animEnd = CRT_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const cx = (layout.plaqueLeft + layout.plaqueRight) / 2;
		const cy = pxH / 2 - 0.5;
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const phosphor = new DotField(width, height);
		const beam = new DotField(width, height);

		if (frame < CRT_OPEN_AT) {
			// The dot, then the dot stretching into a full-width beam line.
			if (frame === 0) {
				beam.splat(cx, cy, 1.8, 1.4);
				phosphor.splat(cx, cy, 5, 0.6);
			} else {
				const half = easeOutCubic(frame / CRT_OPEN_AT) * (width / 2 + 2);
				for (let x = Math.floor(cx - half); x <= Math.ceil(cx + half); x++) {
					const d = Math.abs(x - cx) / half;
					beam.max(x, Math.floor(cy), 1.15 - 0.45 * d);
					beam.max(x, Math.ceil(cy), 1.15 - 0.45 * d);
					phosphor.max(x, Math.floor(cy) - 1, 0.45 * (1 - d));
					phosphor.max(x, Math.ceil(cy) + 1, 0.45 * (1 - d));
				}
				beam.splat(cx, cy, 2.5, 0.8);
			}
			phosphor.paint(canvas, PHOSPHOR, 0.06);
			beam.paint(canvas, RAMPS.white, 0.08);
			canvas.blitTo(grid);
			return grid;
		}

		// The raster opens out from the beam line to the full height.
		const open = easeInOutCubic(clamp((frame - CRT_OPEN_AT) / CRT_OPEN_FRAMES, 0, 1));
		const half = Math.max(1, open * (pxH / 2));
		const top = Math.max(0, Math.floor(pxH / 2 - half));
		const bot = Math.min(pxH - 1, Math.ceil(pxH / 2 + half) - 1);
		const visible = (py: number) => py >= top && py <= bot;
		const opening = frame < CRT_OPEN_AT + CRT_OPEN_FRAMES;

		const bar = CRT_BARS.find(b => frame >= b.from && frame < b.to);
		const barY = bar ? lerp(-2, pxH + 1, (frame - bar.from) / (bar.to - bar.from)) : -99;
		const inBar = (py: number) => Math.abs(py - barY) < 1.5;
		// The faint raster behind the picture: every other pixel row glows, fading
		// out once the picture has steadied.
		const raster = frame < 25 ? 0.13 : 0.13 * Math.max(0, 1 - (frame - 24) / (animEnd - 25));

		phosphor.fill((_, py) => {
			if (!visible(py)) return 0;
			let v = py % 2 === 0 ? raster : 0;
			if (bar && Math.abs(py - barY) < 3) v += 0.3 * bar.strength * (1 - Math.abs(py - barY) / 3);
			return v;
		});
		if (opening) {
			// The band's edges are the beam itself, bright white with a glow.
			for (let x = 0; x < width; x++) {
				beam.max(x, top, 1);
				beam.max(x, bot, 1);
				phosphor.max(x, top + 1, 0.5);
				phosphor.max(x, bot - 1, 0.5);
			}
		}

		const lit = frame - (CRT_OPEN_AT + CRT_OPEN_FRAMES);
		phosphor.paint(canvas, PHOSPHOR, 0.06);
		paintBanner(canvas, layout, p => {
			if (!visible(p.py)) return null;
			if (inBar(p.py) && bar!.strength > 0.6) return '#ffffff';
			// Overdriven while the tube warms, then settling to its own colour.
			if (lit < 0) return frame % 2 === 0 ? '#ffffff' : DMD.bright;
			return cooling(CRT_SETTLE, lit, p.color);
		});
		beam.paint(canvas, RAMPS.white, 0.08);
		canvas.blitTo(grid);
		// The bezel is part of the picture, drawn over the raster behind it.
		paintPlaque(
			grid,
			layout,
			bc => visible(cellPy(bc.y) - 1) && visible(cellPy(bc.y)),
			bc => (inBar(cellPy(bc.y)) && bar!.strength > 0.6 ? '#ffffff' : lit < 3 ? DMD.bright : plaqueColor(bc)),
		);
		return grid;
	},
};

// ---- radar-sweep (a scope's rotating beam picks the letters out, then locks them on) ----

const RADAR_LEN = 44;
const RADAR_PERIOD = 13; // frames for one turn of the main scope
const MINT_TRACE = ['#eafff0', '#9cffbe', '#3ce07a', '#1eb058'];
const MINT_DIM = '#127a3a';

type Scope = {cx: number; cy: number; r: number; phase: number; period: number; blips: Point[]};

const radarScopes = (seed: string, layout: BannerLayout, width: number, height: number): Scope[] => {
	const rng = seededRng(`${seed}:radar`);
	const pxH = height * 2;
	const blipsFor = (cx: number, cy: number, r: number): Point[] =>
		Array.from({length: Math.max(2, Math.round(r / 7))}, () => {
			const a = rng() * Math.PI * 2;
			const d = 5 + rng() * (r - 7);
			return {x: cx + Math.cos(a) * d, y: clamp(cy + Math.sin(a) * d, 1, pxH - 2)};
		});
	const cx = (layout.plaqueLeft + layout.plaqueRight) / 2;
	const cy = pxH / 2 - 0.5;
	const scopes: Scope[] = [{cx, cy, r: 30, phase: -Math.PI / 2, period: RADAR_PERIOD, blips: blipsFor(cx, cy, 30)}];
	// Smaller scopes in the empty space either side, each turning at its own pace.
	const sideRoom = layout.plaqueLeft - 1;
	if (sideRoom >= 26) {
		const r = Math.min(22, Math.floor(sideRoom / 2) - 1);
		for (const x of [sideRoom / 2, width - 1 - sideRoom / 2]) {
			scopes.push({cx: x, cy, r, phase: rng() * Math.PI * 2, period: 10 + Math.floor(rng() * 5), blips: blipsFor(x, cy, r)});
		}
	}
	return scopes;
};

const TAU = Math.PI * 2;
const wrap = (a: number): number => ((a % TAU) + TAU) % TAU;

const radarSweep: Celebration = {
	name: 'radar-sweep',
	description: 'A radar scope sweeps its beam round, picking the letters out in green on the first turn and locking them on in amber on the second, with smaller scopes and blips either side',
	frameMs: FRAME_MS,
	length: () => RADAR_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = RADAR_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const scopes = radarScopes(seed, layout, width, height);
		const main = scopes[0]!;
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const marks = new DotField(width, height);
		const trail = new DotField(width, height);
		const beam = new DotField(width, height);
		// The scopes fade out over the last frames before the hold.
		const fade = frame < 27 ? 1 : Math.max(0, 1 - (frame - 26) / (animEnd - 26));

		for (const s of scopes) {
			const theta = s.phase + (TAU * frame) / s.period;
			// Range rings and crosshair.
			for (const rr of [s.r / 3, (2 * s.r) / 3, s.r]) marks.ring(s.cx, s.cy, rr, 0.6, 0.24 * fade);
			marks.line(s.cx - s.r, s.cy, s.cx + s.r, s.cy, 0.14 * fade);
			marks.line(s.cx, Math.max(0, s.cy - s.r), s.cx, Math.min(pxH - 1, s.cy + s.r), 0.14 * fade);
			// Phosphor behind the beam, fading with the angle since it passed.
			for (let py = 0; py < pxH; py++) {
				for (let px = Math.max(0, Math.floor(s.cx - s.r)); px <= Math.min(width - 1, Math.ceil(s.cx + s.r)); px++) {
					const dx = px - s.cx;
					const dy = py - s.cy;
					if (dx * dx + dy * dy > s.r * s.r) continue;
					const lag = wrap(theta - Math.atan2(dy, dx));
					if (lag < 1.8) trail.add(px, py, fade * 0.62 * Math.exp(-lag * 2.4));
				}
			}
			beam.line(s.cx, s.cy, s.cx + Math.cos(theta) * s.r, s.cy + Math.sin(theta) * s.r, fade);
			for (const b of s.blips) {
				const lag = wrap(theta - Math.atan2(b.y - s.cy, b.x - s.cx));
				trail.splat(b.x, b.y, 1.4, fade * 1.1 * Math.exp(-lag * 0.9));
			}
		}

		// When the main beam first crosses a point, and when it comes round again.
		const firstPass = (x: number, y: number) => (wrap(Math.atan2(y - main.cy, x - main.cx) - main.phase) / TAU) * main.period;
		marks.paint(canvas, RAMPS.mint, 0.06);
		trail.paint(canvas, RAMPS.mint, 0.06);
		beam.paint(canvas, RAMPS.mint, 0.08);
		paintBanner(canvas, layout, p => {
			const t1 = firstPass(p.px, p.py);
			const t2 = t1 + main.period;
			if (frame < t1) return null;
			if (frame < t2) return cooling(MINT_TRACE, Math.floor(frame - t1), MINT_DIM);
			return cooling(WHITE_HOT, Math.floor(frame - t2), p.color);
		});
		canvas.blitTo(grid);
		// The bezel is picked out by the beam too, drawn over the scope.
		paintPlaque(
			grid,
			layout,
			bc => firstPass(bc.x, cellPy(bc.y)) <= frame,
			bc => {
				const t1 = firstPass(bc.x, cellPy(bc.y));
				const t2 = t1 + main.period;
				if (frame < t2) return MINT_DIM;
				return frame - t2 < 2 ? DMD.bright : plaqueColor(bc);
			},
		);
		return grid;
	},
};

// ---- neon-flicker (neon tubes of one colour sputter on, then warm to amber) ----

const NEON_LEN = 42;
const NEON_WARM = 26; // the tubes start warming to amber here

type TubeState = {full: boolean; fromCol: number} | null;

const neonFlicker: Celebration = {
	name: 'neon-flicker',
	description: 'The letters are neon tubes in one colour that buzz and sputter on one at a time with dropouts, lighting the wall behind them, then warm through to amber',
	frameMs: FRAME_MS,
	length: () => NEON_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = NEON_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const rng = seededRng(`${seed}:neon`);
		const hue: Ramp = rng() < 0.5 ? RAMPS.magenta : RAMPS.ice;
		const letters = 13;
		// Each tube strikes at its own frame, in a seeded order; two are faulty and drop out again later.
		const order = Array.from({length: letters}, (_, i) => ({i, k: rng()})).sort((a, b) => a.k - b.k);
		const ignite = new Array<number>(letters);
		order.forEach(({i}, rank) => (ignite[i] = 3 + Math.round((rank * 17) / (letters - 1))));
		const faulty = new Set([order[Math.floor(rng() * letters)]!.i, order[Math.floor(rng() * letters)]!.i]);

		const tube = (i: number): TubeState => {
			const g = ignite[i]!;
			const r = seededRng(`${seed}:neon:${i}:${frame}`);
			if (frame >= g) {
				const dropped = faulty.has(i) && (frame === g + 4 || frame === g + 7 || frame === g + 8);
				return dropped ? (r() < 0.5 ? null : {full: false, fromCol: 2 + Math.floor(r() * 2)}) : {full: true, fromCol: 0};
			}
			if (frame < g - 6) return null;
			// Sputtering: more likely on the nearer it is to striking, often only partly lit.
			const chance = 0.25 + 0.6 * (1 - (g - frame) / 6);
			if (r() > chance) return null;
			return r() < 0.5 ? {full: true, fromCol: 0} : {full: false, fromCol: 1 + Math.floor(r() * 3)};
		};
		const states = Array.from({length: letters}, (_, i) => tube(i));
		const tubeLit = (p: BannerPixel) => {
			const s = states[p.letterIndex];
			return s !== null && s !== undefined && (s.full || p.glyphCol >= s.fromCol);
		};

		const warm = frame < NEON_WARM ? 0 : Math.min(1, Math.ceil(((frame - NEON_WARM + 1) / (animEnd - NEON_WARM)) * 4) / 4);
		const core = hue[5]!;
		const glass = hue[0]!;
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const halo = new DotField(width, height);
		const spark = new DotField(width, height);
		const flank = new DotField(width, height);
		// A soft glow round every lit tube.
		for (const p of layout.pixels) if (tubeLit(p)) halo.splat(p.px, p.py, 1.7, 0.13 * (1 - warm));

		// On a wide panel, pairs of neon bars flank the sign out to the edges, in
		// lengths that strike one after another toward the sign and switch off,
		// outermost first, as the sign warms to amber.
		const wingEnd = layout.plaqueLeft - 20;
		if (wingEnd >= 6) {
			const frng = seededRng(`${seed}:neon:flank`);
			const lengths: [number, number][] = [];
			for (let x = 2; x < wingEnd - 3; ) {
				const len = Math.min(wingEnd - x, 8 + Math.floor(frng() * 7));
				lengths.push([x, x + len - 1]);
				x += len + 2;
			}
			lengths.forEach(([x0, x1], k) => {
				const strike = 6 + k * 2 + Math.floor(frng() * 3);
				const off = NEON_WARM + Math.round((k * (animEnd - 1 - NEON_WARM)) / Math.max(1, lengths.length));
				if (frame >= off) return;
				const sputter = frame >= strike - 4 && frame < strike && seededRng(`${seed}:neon:flank:${k}:${frame}`)() < 0.4;
				const lit = frame >= strike || sputter;
				for (const side of [0, 1]) {
					for (let x = x0; x <= x1; x++) {
						const px = side === 0 ? x : width - 1 - x;
						for (const py of [8, 11]) {
							if (lit) {
								flank.max(px, py, 0.82);
								halo.splat(px, py, 1.7, 0.1);
							} else flank.max(px, py, 0.1);
						}
					}
				}
			});
		}
		for (let i = 0; i < letters; i++) {
			if (frame !== ignite[i]) continue;
			const first = layout.pixels.find(p => p.letterIndex === i);
			if (!first) throw new Error(`neon: letter ${i} has no pixels`);
			spark.splat(first.px, first.py, 1.6, 1.2);
		}

		// The bezel is a tube too, striking after most of the letters.
		const plaqueOn = frame >= 19 || (frame >= 15 && seededRng(`${seed}:neon:plaque:${frame}`)() < 0.45);
		paintPlaque(
			grid,
			layout,
			() => true,
			bc => (plaqueOn ? (warm > 0 ? mixHex(hue[4]!, plaqueColor(bc), warm) : hue[4]!) : hue[1]!),
		);
		halo.paint(canvas, hue, 0.05);
		flank.paint(canvas, hue, 0.05);
		paintBanner(canvas, layout, p => {
			if (!tubeLit(p)) return glass;
			return warm > 0 ? mixHex(core, p.color, warm) : core;
		});
		spark.paint(canvas, RAMPS.white, 0.1);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- rgb-scan (red, green and blue beams each lay down a colour channel) ----

const RGB_LEN = 40;
const RED: Ramp = ['#2a0006', '#5a000c', '#900018', '#c80024', '#ff2a40', '#ff8a96', '#ffe6ea'];
const BLUE: Ramp = ['#000a3a', '#001a66', '#0a30a0', '#1a50d8', '#3a7aff', '#9ab8ff', '#e6eeff'];
// The colour a letter shows for the channels it has so far: bit 1 red, 2 green, 4 blue.
const CHANNEL_COLOR = ['', '#ff3a4a', '#3cff78', '#ffe04a', '#4a7cff', '#ff4cf0', '#4af0ff', '#ffffff'] as const;
const RGB_R = {from: 0, to: 24};
const RGB_B = {from: 6, to: 31};
const RGB_G = {from: 15, to: 29};

const rgbScan: Celebration = {
	name: 'rgb-scan',
	description: 'A red beam sweeps in from the left, a blue one from the right and a green one down from the top, each adding its colour to the letters until they burn white and cool to amber',
	frameMs: FRAME_MS,
	length: () => RGB_LEN,
	frame: (frame, width, height) => {
		const animEnd = RGB_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const ease = (t: number, w: {from: number; to: number}) => easeInOutCubic(clamp((t - w.from) / (w.to - w.from), 0, 1));
		const rX = (t: number) => lerp(1, width + 3, ease(t, RGB_R));
		const bX = (t: number) => lerp(width - 2, -4, ease(t, RGB_B));
		const gY = (t: number) => lerp(0, pxH + 3, ease(t, RGB_G));
		// The first frame each beam has reached a column (or pixel row).
		const firstFrame = (reached: (t: number) => boolean) => {
			for (let t = 0; t < RGB_LEN; t++) if (reached(t)) return t;
			throw new Error('rgb-scan: a beam never reaches part of the display');
		};
		const tR = Array.from({length: width}, (_, x) => firstFrame(t => t >= RGB_R.from && rX(t) >= x));
		const tB = Array.from({length: width}, (_, x) => firstFrame(t => t >= RGB_B.from && bX(t) <= x));
		const tG = Array.from({length: pxH}, (_, y) => firstFrame(t => t >= RGB_G.from && gY(t) >= y));
		const channels = (x: number, py: number) => (frame >= tR[x]! ? 1 : 0) | (frame >= tG[py]! ? 2 : 0) | (frame >= tB[x]! ? 4 : 0);
		const colorAt = (x: number, py: number, own: string): string | null => {
			const mask = channels(x, py);
			if (mask === 0) return null;
			if (mask < 7) return CHANNEL_COLOR[mask]!;
			return cooling(WHITE_HOT, frame - Math.max(tR[x]!, tG[py]!, tB[x]!), own);
		};

		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const red = new DotField(width, height);
		const green = new DotField(width, height);
		const blue = new DotField(width, height);
		const cross = new DotField(width, height);

		// Each beam is a soft bar, smeared back to where it was a frame ago.
		const vBar = (f: DotField, x: number, prev: number) => {
			const lo = Math.min(x, prev);
			const hi = Math.max(x, prev);
			const smear = Math.max(1, hi - lo);
			for (let px = Math.floor(lo - 3); px <= Math.ceil(hi + 3); px++) {
				const d = px < lo ? lo - px : px > hi ? px - hi : 0;
				// Full brightness at the head, fading back along the smear.
				const head = Math.abs(px - x) < 1.5 ? 1 : 0.22 * (1 - Math.abs(px - x) / smear);
				const v = Math.max(0, 1 - d / 3) * head;
				for (let py = 0; py < pxH; py++) f.add(px, py, v);
			}
		};
		if (frame <= RGB_R.to) vBar(red, rX(frame), rX(Math.max(0, frame - 1)));
		if (frame >= RGB_B.from && frame <= RGB_B.to) vBar(blue, bX(frame), bX(Math.max(RGB_B.from, frame - 1)));
		if (frame >= RGB_G.from && frame <= RGB_G.to) {
			const y = gY(frame);
			for (let py = Math.floor(y - 3); py <= Math.ceil(y + 3); py++) {
				const v = Math.max(0, 1 - Math.abs(py - y) / 2.5);
				for (let px = 0; px < width; px++) green.add(px, py, v);
			}
		}
		// Where two beams cross, their light adds up to white.
		for (let i = 0; i < cross.v.length; i++) {
			const lit = (red.v[i]! > 0.5 ? 1 : 0) + (green.v[i]! > 0.5 ? 1 : 0) + (blue.v[i]! > 0.5 ? 1 : 0);
			if (lit >= 2) cross.v[i] = 1;
		}

		paintPlaque(
			grid,
			layout,
			bc => channels(bc.x, cellPy(bc.y)) !== 0,
			bc => colorAt(bc.x, cellPy(bc.y), plaqueColor(bc))!,
		);
		red.paint(canvas, RED, 0.1);
		green.paint(canvas, RAMPS.mint, 0.1);
		blue.paint(canvas, BLUE, 0.1);
		cross.paint(canvas, RAMPS.white, 0.1);
		paintBanner(canvas, layout, p => colorAt(p.px, p.py, p.color));
		canvas.blitTo(grid);
		return grid;
	},
};

export const energyCelebrations: Celebration[] = [laserEtch, lightningStrike, crtBoot, radarSweep, neonFlicker, rgbScan];
