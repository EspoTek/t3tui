import {bannerLayout, settledBanner, type BannerCell, type BannerLayout, type BannerPixel} from './banner.ts';
import {DotField, RAMPS, WHITE_HOT, cellPy, cooling, glint, memo, paintBanner, paintPlaque, plaqueColor, type Ramp} from './fx.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeOutCubic, makeGrid, putInt, seededRng, type Celebration, type Cell} from './types.ts';

// Sky and space on the dot-matrix display: a jump out of hyperspace, a star
// collapsing and blowing apart, meteors striking the letters, falling code,
// a downpour, and an aurora.

// The middle of the plaque in pixels, where the banner is centred.
const centreOf = (layout: BannerLayout, height: number) => ({cx: (layout.plaqueLeft + layout.plaqueRight) / 2, cy: height - 0.5});

// ---- starfield-warp (radial hyperspace streaks, then a drop out of warp onto the banner) ----

const WARP_LEN = 42;
const WARP_DROP = 24; // the frame the ship drops out of warp
const WARP_NEAR = 0.35;
const WARP_FAR = 3.2;

const warpSpeed = (f: number): number => (f < WARP_DROP ? 0.012 + 0.22 * (f / WARP_DROP) ** 2 : 0.002);
// How far the ship has travelled by frame f (the sum of its speed every frame before).
const warpTravel = (f: number): number => {
	let d = 0;
	for (let k = 0; k < f; k++) d += warpSpeed(k);
	return d;
};

const starfieldWarp: Celebration = {
	name: 'starfield-warp',
	description: 'Stars stretch into radial hyperspace streaks as the warp speeds up, then the ship drops out with a flash and the letters streak in behind it',
	frameMs: FRAME_MS,
	length: () => WARP_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = WARP_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const {cx, cy} = centreOf(layout, height);
		const rng = seededRng(`${seed}:warp`);
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const streaks = new DotField(width, height);
		const flash = new DotField(width, height);

		const travel = warpTravel(frame);
		const step = warpTravel(frame) - warpTravel(Math.max(0, frame - 1));
		// After the drop the stars hang still and fade.
		const fade = frame <= WARP_DROP ? 1 : Math.max(0, 1 - (frame - WARP_DROP) / (animEnd - 1 - WARP_DROP));
		const count = Math.round(width * 1.1);
		const range = WARP_FAR - WARP_NEAR;
		for (let i = 0; i < count; i++) {
			const X = (rng() * 2 - 1) * width * 0.8;
			const Y = (rng() * 2 - 1) * 15;
			const z0 = WARP_NEAR + rng() * range;
			const z = WARP_NEAR + ((((z0 - WARP_NEAR - travel) % range) + range) % range);
			const zt = Math.min(WARP_FAR, z + step * 3.6);
			const b = clamp(1.25 - ((z - WARP_NEAR) / range) * 1.15, 0.14, 1) * fade;
			const hx = cx + X / z;
			const hy = cy + Y / z;
			streaks.line(cx + X / zt, cy + Y / zt, hx, hy, b * 0.55);
			streaks.max(hx, hy, b);
		}
		if (frame === WARP_DROP || frame === WARP_DROP + 1) {
			const age = frame - WARP_DROP;
			flash.fill(() => (age === 0 ? 0.1 : 0.05));
			flash.splat(cx, cy, age === 0 ? 6 : 3, age === 0 ? 1.3 : 0.7);
		}

		// The letters arrive with the drop, each trailing a streak back toward the
		// vanishing point that shrinks to nothing as they come to a stop.
		const arrive = WARP_DROP - 3;
		if (frame >= arrive && frame <= WARP_DROP + 3) {
			const len = (WARP_DROP + 3 - frame) * 2.5;
			for (const p of layout.pixels) {
				if ((p.px + p.py) % 3 !== 0) continue;
				const dx = cx - p.px;
				const dy = cy - p.py;
				const d = Math.hypot(dx, dy);
				if (d < 0.5) continue;
				const l = Math.min(d, len * (d / 24));
				streaks.line(p.px, p.py, p.px + (dx / d) * l, p.py + (dy / d) * l, 0.3);
			}
		}
		if (frame >= WARP_DROP) {
			paintPlaque(grid, layout, () => true, bc => (frame - WARP_DROP < 2 ? DMD.bright : plaqueColor(bc)));
		}

		streaks.paint(canvas, RAMPS.ice, 0.08);
		flash.paint(canvas, RAMPS.white, 0.06);
		// Once the letters have cooled, a glint runs across them.
		const glintFrom = WARP_DROP + 4;
		const glintPos = frame >= glintFrom ? -12 + ((frame - glintFrom) / (animEnd - 1 - glintFrom)) * (width + 24) : -99;
		paintBanner(canvas, layout, p => {
			if (frame < arrive) return null;
			const c = cooling(WHITE_HOT, frame - arrive, p.color)!;
			return frame >= glintFrom ? glint(p, glintPos, 4) : c;
		});
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- supernova (matter spirals into a star, it collapses, and the shock front lights the banner) ----

const NOVA_LEN = 42;
const NOVA_BLAST = 16; // the frame the star blows
const NOVA_SHOCK = 16; // frames for the shock front to reach its full size

const supernova: Celebration = {
	name: 'supernova',
	description: 'Matter from across the display spirals into a pulsing star, which collapses to a point and blows apart, and its shock front lights the banner white-hot as it passes',
	frameMs: FRAME_MS,
	length: () => NOVA_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = NOVA_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const {cx, cy} = centreOf(layout, height);
		const rng = seededRng(`${seed}:supernova`);
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const matter = new DotField(width, height);
		const glow = new DotField(width, height);
		const white = new DotField(width, height);

		// Infalling matter, spread over the whole panel, spiralling faster as it nears the star.
		const infall = Math.round(width * 0.75);
		const spin = rng() < 0.5 ? -1 : 1;
		for (let i = 0; i < infall; i++) {
			const x0 = rng() * width;
			const y0 = rng() * pxH;
			const r0 = Math.hypot(x0 - cx, y0 - cy);
			const a0 = Math.atan2(y0 - cy, x0 - cx);
			const start = -3 + rng() * 3;
			const end = NOVA_BLAST - 1 - rng() * 3;
			const turn = spin * (1 + rng() * 0.8);
			const at = (t: number) => {
				const u = clamp((t - start) / (end - start), 0, 1);
				const r = r0 * (1 - u ** 1.8);
				const a = a0 + turn * u * u * 1.6;
				return {x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, u};
			};
			const now = at(frame);
			if (now.u >= 1) continue;
			const b = 0.35 + 0.65 * now.u;
			matter.max(now.x, now.y, b);
			const back = at(frame - 0.5);
			matter.max(back.x, back.y, b * 0.5);
			const back2 = at(frame - 1);
			matter.max(back2.x, back2.y, b * 0.25);
		}

		if (frame < NOVA_BLAST - 2) {
			const r = 1.5 + 2 * (frame / NOVA_BLAST) + 0.6 * Math.sin(frame * 1.4);
			white.splat(cx, cy, r, 1.1);
			glow.splat(cx, cy, r * 2.6, 0.45);
		} else if (frame < NOVA_BLAST) {
			// Collapse: the star shrinks to a single point, everything else dark.
			white.splat(cx, cy, frame === NOVA_BLAST - 2 ? 1.3 : 0.7, 1.4);
		} else {
			const age = frame - NOVA_BLAST;
			if (age === 0) {
				white.fill(() => 0.2);
				white.splat(cx, cy, 9, 1.5);
				glow.splat(cx, cy, 16, 0.9);
			}
			// The shock front: a thin white edge with amber and ember light behind it.
			const rmax = Math.max(width / 2, 28) + 12;
			const r = rmax * easeOutCubic(age / NOVA_SHOCK);
			const k = Math.max(0, 1 - 0.55 * (age / NOVA_SHOCK));
			if (age > 0 && age <= NOVA_SHOCK) {
				white.ring(cx, cy, r, 1.6, k);
				glow.ring(cx, cy, r - 3, 3, 0.8 * k);
				matter.ring(cx, cy, r - 8, 5, 0.45 * k);
			}
			// Debris flung out with the blast.
			const drng = seededRng(`${seed}:supernova:debris`);
			const debris = Math.round(width * 0.35);
			const reach = clamp(width / 110, 0.45, 1);
			for (let i = 0; i < debris; i++) {
				const a = drng() * Math.PI * 2;
				const s = (3 + drng() * 4) * reach;
				const life = 10 + Math.floor(drng() * 8);
				if (age >= life) continue;
				const travel = (t: number) => (s * (1 - Math.pow(0.9, t))) / 0.1;
				for (let tr = 0; tr < 3; tr++) {
					if (age - tr < 0) break;
					const d = travel(age - tr);
					matter.max(cx + Math.cos(a) * d, cy + Math.sin(a) * d, (1 - age / life) * [1, 0.5, 0.25][tr]!);
				}
			}
		}

		// When the shock front passes a point at distance d from the centre.
		const rmax = Math.max(width / 2, 28) + 12;
		const passAt = (d: number) => NOVA_BLAST + (1 - Math.cbrt(1 - Math.min(0.999, (d + 1) / rmax))) * NOVA_SHOCK;
		// Embers scattered over the panel catch fire as the front passes them and
		// drift down, twinkling, until the hold.
		if (frame >= NOVA_BLAST) {
			const erng = seededRng(`${seed}:supernova:embers`);
			const fade = Math.max(0, 1 - (frame - 26) / (animEnd - 26));
			for (let i = 0; i < Math.round(width / 5); i++) {
				const x = erng() * width;
				const y = erng() * pxH;
				const tw = erng();
				const age = frame - passAt(Math.hypot(x - cx, y - cy));
				if (age < 0) continue;
				const twinkle = (Math.floor(age) + Math.floor(tw * 5)) % 4 === 0 ? 1 : 0.55;
				matter.max(x + Math.sin(age * 0.4 + tw * 6) * 0.8, y + age * 0.3, Math.min(1, 0.35 + 0.6 / (1 + age * 0.3)) * twinkle * fade);
			}
		}
		const lit = (x: number, y: number, own: string) => (frame < NOVA_BLAST ? null : cooling(WHITE_HOT, Math.floor(frame - passAt(Math.hypot(x - cx, y - cy))), own));
		paintPlaque(
			grid,
			layout,
			bc => lit(bc.x, cellPy(bc.y), '') !== null,
			bc => lit(bc.x, cellPy(bc.y), plaqueColor(bc))!,
		);
		matter.paint(canvas, RAMPS.ember, 0.08);
		glow.paint(canvas, RAMPS.amber, 0.08);
		paintBanner(canvas, layout, p => lit(p.px, p.py, p.color));
		white.paint(canvas, RAMPS.white, 0.08);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- meteor-shower (meteors streak across and each impact lights the letter it hits) ----

const METEOR_LEN = 42;

type Meteor = {hit: number; x: number; y: number; vx: number; vy: number; tail: number; bright: number; target: BannerPixel | null};

const meteorShower: Celebration = {
	name: 'meteor-shower',
	description: 'Meteors with glowing tails streak across the sky, and each one that strikes a letter bursts on impact and sets the whole letter glowing',
	frameMs: FRAME_MS,
	length: () => METEOR_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = METEOR_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const rng = seededRng(`${seed}:meteors`);
		const dir = rng() < 0.5 ? -1 : 1;
		const velocity = () => {
			const s = 5.5 + rng() * 2;
			const a = 0.3 + rng() * 0.16;
			return {vx: dir * s * Math.cos(a), vy: s * Math.sin(a)};
		};

		// One meteor for each letter, in a seeded order, aimed at a pixel near its top.
		const letters = Array.from({length: 13}, (_, i) => ({i, k: rng()})).sort((a, b) => a.k - b.k);
		const meteors: Meteor[] = letters.map(({i}, rank) => {
			const pool = layout.pixels.filter(p => p.letterIndex === i && p.glyphRow <= 2);
			if (pool.length === 0) throw new Error(`meteor-shower: letter ${i} has no top pixels`);
			const target = pool[Math.floor(rng() * pool.length)]!;
			return {hit: 2 + Math.round((rank * 20) / 12) + Math.floor(rng() * 2), x: target.px, y: target.py, ...velocity(), tail: 12 + rng() * 6, bright: 1, target};
		});
		// Two more strike the bezel, top left and bottom right, and light it from there.
		const bezel: Meteor[] = [
			{hit: 19, x: layout.plaqueLeft + 3, y: 1, ...velocity(), tail: 12, bright: 1, target: null},
			{hit: 23, x: layout.plaqueRight - 3, y: pxH - 2, ...velocity(), tail: 12, bright: 1, target: null},
		];
		// And the rest of the shower crosses the whole sky without hitting anything.
		// The first is already in the middle of the sky on frame 0.
		const passing: Meteor[] = Array.from({length: Math.round(width / 7)}, (_, i) => {
			const v = velocity();
			if (i === 0) return {hit: 0, x: width * (0.25 + rng() * 0.5), y: 3 + rng() * 3, ...v, tail: 12, bright: 0.85, target: null};
			const t0 = -6 + rng() * 32;
			const x = dir > 0 ? -10 + rng() * width * 0.9 : width + 10 - rng() * width * 0.9;
			return {hit: t0 + 12, x: x + v.vx * 12, y: -2 - rng() * 4 + v.vy * 12, ...v, tail: 6 + rng() * 8, bright: 0.45 + rng() * 0.4, target: null};
		});

		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const tails = new DotField(width, height);
		const heads = new DotField(width, height);
		const burst = new DotField(width, height);

		const drawMeteor = (m: Meteor, untilHit: boolean) => {
			const ahead = m.hit - frame; // frames until it reaches (x, y)
			if (untilHit && ahead < 0) return;
			if (ahead > 9) return;
			const hx = m.x - m.vx * ahead;
			const hy = m.y - m.vy * ahead;
			const s = Math.hypot(m.vx, m.vy);
			for (let k = 1; k <= m.tail; k++) tails.max(hx - (m.vx / s) * k, hy - (m.vy / s) * k, m.bright * 0.85 * (1 - k / m.tail));
			heads.splat(hx, hy, 1.1, m.bright * 1.1);
		};
		for (const m of passing) drawMeteor(m, false);
		for (const m of [...meteors, ...bezel]) {
			drawMeteor(m, true);
			const age = frame - m.hit;
			if (age < 0 || age > 4) continue;
			if (age < 3) burst.splat(m.x, m.y, [3.5, 2.5, 1.5][age]!, [1.4, 0.9, 0.5][age]!);
			// Debris kicked back up from the impact.
			const drng = seededRng(`${seed}:meteors:debris:${m.hit}:${m.x}`);
			for (let k = 0; k < 5; k++) {
				const vx = -m.vx * 0.15 + (drng() - 0.5) * 2.6;
				const vy = -1 - drng() * 1.8;
				tails.max(m.x + vx * age, m.y + vy * age + 0.35 * age * age, 1 - age * 0.2);
			}
		}

		const letterHit = new Map(meteors.map(m => [m.target!.letterIndex, m]));
		const plaqueAt = (bc: BannerCell) => Math.min(...bezel.map(m => m.hit + 1 + (Math.abs(bc.x - m.x) + Math.abs(cellPy(bc.y) - m.y) / 2) / 5));
		paintPlaque(
			grid,
			layout,
			bc => plaqueAt(bc) <= frame,
			bc => cooling(WHITE_HOT, Math.floor(frame - plaqueAt(bc)), plaqueColor(bc))!,
		);
		tails.paint(canvas, RAMPS.ember, 0.08);
		heads.paint(canvas, RAMPS.white, 0.1);
		paintBanner(canvas, layout, p => {
			const m = letterHit.get(p.letterIndex)!;
			return cooling(WHITE_HOT, Math.floor(frame - (m.hit + Math.hypot(p.px - m.x, p.py - m.y) / 4)), p.color);
		});
		burst.paint(canvas, RAMPS.white, 0.1);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- matrix-rain (falling code, with one drop per column writing the banner as it passes) ----

const RAIN_LEN = 44;
const RAIN_STOP = 23; // no new background drops start after this frame
const RAIN_GLYPHS = ['⣿', '⣷', '⣯', '⣟', '⡿', '⢿', '⣻', '⣽', '⠿', '⡷', '0', '1'];
const WRITER_SPEED = 1.6;
const WRITER_LEN = 4;
const LOCK_FLASH = ['#ffffff', '#9cffbe', DMD.bright];

const matrixRain: Celebration = {
	name: 'matrix-rain',
	description: 'Green code rains down the display, and a bright drop falls through each column of the plaque, crystallising the banner cell by cell as it passes',
	frameMs: FRAME_MS,
	length: () => RAIN_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = RAIN_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const rng = seededRng(`${seed}:matrix`);
		const grid = makeGrid(width, height);
		const glyph = (x: number, y: number) => RAIN_GLYPHS[(x * 7 + y * 13 + Math.floor(frame / 2) * 5 + x * x) % RAIN_GLYPHS.length]!;

		// The banner's cells by column, and a writer drop for every column that has any.
		const cellAt = new Map<number, Cell>();
		for (const bc of layout.cells) cellAt.set(bc.y * width + bc.x, bc.cell);
		// Writers start in a wave out from the middle, ragged so it reads as rain.
		const mid = (layout.plaqueLeft + layout.plaqueRight) / 2;
		const reach = Math.max(...layout.cells.map(bc => Math.abs(bc.x - mid)));
		const writerStart = new Map<number, number>();
		for (let x = 0; x < width; x++) {
			const start = 4 + Math.floor((Math.abs(x - mid) / reach) * 16) + Math.floor(rng() * 5);
			if (layout.cells.some(bc => bc.x === x)) writerStart.set(x, start);
		}

		for (let x = 0; x < width; x++) {
			const active = rng() < 0.33;
			const speed = 1.3 + rng() * 0.9;
			const len = 3 + Math.floor(rng() * 5);
			const period = height + len + 2 + Math.floor(rng() * 8);
			const phase = rng() * period;
			const w = writerStart.get(x);
			const writerHead = w === undefined ? -99 : (frame - w) * WRITER_SPEED - 1;
			for (let y = 0; y < height; y++) {
				const cell = cellAt.get(y * width + x);
				if (cell && w !== undefined) {
					const lockAt = w + (y + 1) / WRITER_SPEED;
					if (frame >= lockAt) {
						const age = Math.floor(frame - lockAt);
						if (age < LOCK_FLASH.length) {
							const c = LOCK_FLASH[age]!;
							putInt(grid, x, y, {...cell, color: c, ...(cell.bg ? {bg: c} : {})});
						} else putInt(grid, x, y, cell);
						continue;
					}
				}
				const behindW = writerHead - y;
				if (behindW >= 0 && behindW < WRITER_LEN) {
					putInt(grid, x, y, {ch: glyph(x, y), color: behindW < 1 ? '#ffffff' : behindW < 3 ? '#9cffbe' : '#3ce07a', bold: behindW < 1});
					continue;
				}
				if (!active) continue;
				// The background drop in this column (and the one before it, whose tail may still show).
				const pos = frame * speed + phase;
				for (const back of [0, 1]) {
					const k = Math.floor(pos / period) - back;
					const startedAt = (k * period - phase) / speed;
					if (startedAt > RAIN_STOP) continue;
					const head = pos - k * period - len;
					const behind = head - y;
					if (behind >= 0 && behind < len) {
						putInt(grid, x, y, {ch: glyph(x, y), color: behind < 1 ? '#eafff0' : behind < 3 ? '#3ce07a' : '#127a3a', bold: behind < 1});
						break;
					}
				}
			}
		}
		return grid;
	},
};

// ---- downpour (pixel rain; wherever a drop strikes a letter, water runs down its strokes and lights it) ----

const POUR_LEN = 42;
const WET = ['#ffffff', '#e6fbff', '#8ae6ff', '#8ae6ff', DMD.bright, DMD.gold];
const FLOW_SPEED = 2.2; // pixels a frame the water runs along the strokes

type Drop = {x: number; y: number; t0: number; vx: number; vy: number; endAt: number};
type Impact = {x: number; y: number; at: number; floor: boolean};
type Pour = {drops: Drop[]; impacts: Impact[]; wetAt: number[]; plaqueAt: Map<BannerCell, number>};

// Links between banner pixels that water runs along: neighbours within two
// pixels (which joins the letters of a word), and straight down a gap of up to
// four rows (water dripping off THREAD onto SETTLED).
const flowLinks = new Map<BannerLayout, number[][]>();
const flowOf = (layout: BannerLayout): number[][] => {
	const hit = flowLinks.get(layout);
	if (hit) return hit;
	const px = layout.pixels;
	const links = px.map((a, i) =>
		px.flatMap((b, j) => {
			if (j === i) return [];
			const dx = Math.abs(a.px - b.px);
			const dy = Math.abs(a.py - b.py);
			return (dx <= 2 && dy <= 2) || (dx === 0 && dy <= 4) ? [j] : [];
		}),
	);
	flowLinks.set(layout, links);
	return links;
};

// The whole shower for one thread, worked out once: every drop and where it
// lands, when the water reaches each banner pixel, and when the rain first
// runs over each bezel cell. A frame shows what has happened by then.
const pourCache = new Map<string, Pour>();
const pourOf = (seed: string, layout: BannerLayout, width: number, height: number): Pour =>
	memo(pourCache, `${width}x${height}:${seed}`, () => {
		const animEnd = POUR_LEN - HOLD_FRAMES;
		const pxH = height * 2;
		const rng = seededRng(`${seed}:downpour`);
		const wind = (rng() - 0.5) * 0.5;
		const occupied = new Map<number, number>();
		layout.pixels.forEach((p, i) => occupied.set(p.py * width + p.px, i));
		const frameCell = new Map<number, BannerCell>();
		for (const bc of layout.cells) if (bc.kind === 'frame') frameCell.set(bc.y * width + bc.x, bc);

		// A drop aimed at the top of each letter early on, then the downpour itself,
		// easing off before the hold. Nothing has landed before frame 0.
		const starts: Omit<Drop, 'endAt'>[] = [];
		for (let i = 0; i < 13; i++) {
			const pool = layout.pixels.filter(p => p.letterIndex === i && p.glyphRow === 0);
			if (pool.length === 0) throw new Error(`downpour: letter ${i} has no top row`);
			const p = pool[Math.floor(rng() * pool.length)]!;
			starts.push({x: p.px, y: -2, t0: Math.floor(rng() * 14), vx: 0, vy: 3});
		}
		const base = Math.max(4, Math.round(width / 12));
		for (let t0 = 0; t0 <= 28; t0++) {
			const n = t0 < 22 ? base : Math.round(base * Math.max(0, 1 - (t0 - 21) / 7));
			const r = seededRng(`${seed}:downpour:${t0}`);
			for (let k = 0; k < n; k++) {
				const vy = 2.6 + r() * 1.2;
				// The first drops are already showing along the top on frame 0.
				starts.push({x: r() * (width + 10) - 5, y: t0 === 0 ? r() * 1.5 : -1 - r() * 6, t0, vx: wind * vy, vy});
			}
		}

		// Follow each drop pixel by pixel to where it first strikes a letter or the floor.
		const drops: Drop[] = [];
		const impacts: Impact[] = [];
		const sources: {pixel: number; at: number}[] = [];
		const plaqueAt = new Map<BannerCell, number>();
		for (const d of starts) {
			const speed = Math.hypot(d.vx, d.vy);
			let endAt = Infinity;
			for (let s = 0; endAt === Infinity; s++) {
				const a = s / speed;
				const x = Math.round(d.x + d.vx * a);
				const y = Math.round(d.y + d.vy * a);
				const t = d.t0 + a;
				if (y >= pxH - 1) {
					endAt = t;
					impacts.push({x, y: pxH - 1, at: t, floor: true});
				} else if (y >= 0 && x >= 0 && x < width) {
					const pixel = occupied.get(y * width + x);
					if (pixel !== undefined) {
						endAt = t;
						impacts.push({x, y, at: t, floor: false});
						sources.push({pixel, at: t});
					}
					const bc = frameCell.get(Math.floor(y / 2) * width + x);
					if (bc && t >= 6 && !plaqueAt.has(bc)) plaqueAt.set(bc, t);
				}
			}
			drops.push({...d, endAt});
		}

		// Water runs from every strike along the strokes (Dijkstra over the flow
		// links). Any spot the rain has missed is wet by the time the shower ends.
		const latest = animEnd - 1 - WET.length;
		const px = layout.pixels;
		const links = flowOf(layout);
		const wetAt = px.map(() => Infinity);
		for (const src of sources) wetAt[src.pixel] = Math.min(wetAt[src.pixel]!, src.at);
		const done = px.map(() => false);
		for (;;) {
			let best = -1;
			for (let i = 0; i < px.length; i++) if (!done[i] && wetAt[i]! < Infinity && (best < 0 || wetAt[i]! < wetAt[best]!)) best = i;
			if (best < 0) break;
			done[best] = true;
			for (const j of links[best]!) {
				const t = wetAt[best]! + Math.hypot(px[best]!.px - px[j]!.px, px[best]!.py - px[j]!.py) / FLOW_SPEED;
				if (t < wetAt[j]!) wetAt[j] = t;
			}
		}
		for (let i = 0; i < wetAt.length; i++) wetAt[i] = Math.min(wetAt[i]!, latest);
		for (const bc of frameCell.values()) plaqueAt.set(bc, Math.min(plaqueAt.get(bc) ?? latest, latest));

		return {drops, impacts, wetAt, plaqueAt};
	});

const downpour: Celebration = {
	name: 'downpour',
	description: 'Pixel rain pours down the display, splashing off the floor, and wherever a drop strikes a letter the water runs down its strokes and lights them',
	frameMs: FRAME_MS,
	length: () => POUR_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = POUR_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const {drops, impacts, wetAt, plaqueAt} = pourOf(seed, layout, width, height);
		const streaks = new DotField(width, height);
		const splash = new DotField(width, height);

		for (const d of drops) {
			const age = frame - d.t0;
			if (age < 0 || frame >= d.endAt) continue;
			const hx = d.x + d.vx * age;
			const hy = d.y + d.vy * age;
			streaks.max(hx, hy, 0.85);
			streaks.max(hx - d.vx * 0.35, hy - d.vy * 0.35, 0.5);
			streaks.max(hx - d.vx * 0.7, hy - d.vy * 0.7, 0.25);
		}
		for (const im of impacts) {
			const age = frame - im.at;
			if (age < 0 || age >= 3) continue;
			const r = seededRng(`${seed}:splash:${Math.round(im.at * 10)}:${im.x}:${im.y}`);
			for (let k = 0; k < 3; k++) {
				const vx = (r() - 0.5) * 2.6;
				const vy = -0.8 - r() * 1.2;
				splash.max(im.x + vx * age, im.y - 1 + vy * age + 0.4 * age * age, 0.75 - age * 0.2);
			}
			if (im.floor) splash.line(im.x - age * 1.5, pxH - 1, im.x + age * 1.5, pxH - 1, 0.5 - age * 0.12);
		}

		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const indexOf = new Map(layout.pixels.map((p, i) => [p, i]));
		paintPlaque(
			grid,
			layout,
			bc => plaqueAt.get(bc)! <= frame,
			bc => cooling(WET, Math.floor(frame - plaqueAt.get(bc)!), plaqueColor(bc))!,
		);
		streaks.paint(canvas, RAMPS.ice, 0.08);
		paintBanner(canvas, layout, p => cooling(WET, Math.floor(frame - wetAt[indexOf.get(p)!]!), p.color));
		splash.paint(canvas, RAMPS.ice, 0.08);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- aurora-veil (soft rippling curtains of light, which light the letters as they wash over) ----

const AURORA_LEN = 44;
const AURORA_REVEAL_BY = 23; // every letter pixel has been lit by this frame
const AURORA_GLOW = ['#eafff0', '#9cffbe', DMD.bright, DMD.bright, DMD.gold];
// Short ramps for the curtain and its fringe: few colours keep the rays from
// breaking every row into dozens of differently coloured runs.
const AURORA_GREEN: Ramp = ['#0a4a24', '#1eb058', '#5cf090', '#d8ffe4'];
const AURORA_VIOLET: Ramp = ['#550a5e', '#a818b0', '#f070e0'];

// The aurora for one thread: a curtain hanging up from a wavy lower hem, made
// of thin vertical rays, folding and drifting sideways, with a thin violet
// fringe along its top and dark sky above.
type Sky = {
	curtain: (px: number, py: number, f: number) => number; // the green light
	fringe: (px: number, py: number, f: number) => number; // the violet along the curtain's top
	glow: (px: number, py: number, f: number) => number; // the smooth light over a point, which the reveal reads
	level: (f: number) => number;
};
const skyOf = (seed: string): Sky => {
	const rng = seededRng(`${seed}:aurora`);
	const ph = Array.from({length: 6}, () => rng() * 6.28);
	const drift = rng() < 0.5 ? -1 : 1;
	const animEnd = AURORA_LEN - HOLD_FRAMES;
	// How bright the aurora is overall: rising, holding, then fading out by the hold.
	const level = (f: number) => (f < 12 ? 0.45 + 0.55 * (f / 12) : f < 25 ? 1 : Math.max(0, 1 - (f - 24) / (animEnd - 1 - 24)));
	// The lower hem, rippling, and how far the curtain reaches up from it.
	const hem = (px: number, f: number) => 15.5 + 2.2 * Math.sin(px * 0.08 + drift * f * 0.14 + ph[0]!) + 1.2 * Math.sin(px * 0.21 - drift * f * 0.22 + ph[1]!);
	const reach = (px: number, f: number) => 8 + 3 * Math.sin(px * 0.06 - drift * f * 0.1 + ph[2]!);
	// Folds, where the curtain turns edge-on and looks brighter, drifting sideways.
	const fold = (px: number, f: number) => 0.4 + 0.6 * Math.abs(Math.sin(px * 0.045 + 1.3 * Math.sin(px * 0.021 + drift * f * 0.07 + ph[3]!) + drift * f * 0.1));
	// Thin bright rays a few pixels apart, sliding along the curtain.
	const rays = (px: number, f: number) => 0.2 + 0.8 * (0.5 + 0.5 * Math.sin(px * 0.72 + 1.4 * Math.sin(px * 0.13 + drift * f * 0.2 + ph[4]!) + drift * f * 0.55 + ph[5]!)) ** 6;
	const curtain = (px: number, py: number, f: number) => {
		const h = hem(px, f);
		const k = level(f) * fold(px, f);
		if (py > h) return k * 0.8 * Math.exp(-(py - h) * 1.8);
		const up = h - py;
		const top = reach(px, f);
		const hemBand = 0.5 * Math.exp(-up / 1.8);
		const ray = 0.9 * rays(px, f) * Math.exp(-up / 9) * (up > top ? Math.exp(-(up - top) * 0.9) : 1);
		return k * (hemBand + ray);
	};
	const fringe = (px: number, py: number, f: number) => {
		const top = hem(px, f) - reach(px, f);
		return level(f) * fold(px, f) * (0.35 + 0.4 * rays(px, f)) * Math.exp(-(((py - top) / 1.1) ** 2));
	};
	const glow = (px: number, py: number, f: number) => {
		const h = hem(px, f);
		return level(f) * fold(px, f) * (py <= h ? Math.exp(-(h - py) / 6) : Math.exp(-(py - h) * 1.2));
	};
	return {curtain, fringe, glow, level};
};

// The first frame the aurora was bright enough over each banner pixel and each
// bezel cell. The bar drops to nothing by AURORA_REVEAL_BY, so everything is
// lit by then.
type AuroraReveal = {pixels: number[]; cells: Map<BannerCell, number>};
const auroraCache = new Map<string, AuroraReveal>();
const auroraReveal = (seed: string, layout: BannerLayout, width: number, height: number): AuroraReveal =>
	memo(auroraCache, `${width}x${height}:${seed}`, () => {
		const {glow} = skyOf(seed);
		const litAt = (px: number, py: number): number => {
			for (let f = 0; f <= AURORA_REVEAL_BY; f++) {
				const bar = 0.55 * Math.max(0, 1 - (f - 3) / (AURORA_REVEAL_BY - 3));
				if (glow(px, py, f) >= bar) return f;
			}
			throw new Error(`aurora-veil: pixel ${px},${py} is never lit`);
		};
		return {
			pixels: layout.pixels.map(p => litAt(p.px, p.py)),
			cells: new Map(layout.cells.filter(bc => bc.kind === 'frame').map(bc => [bc, litAt(bc.x, cellPy(bc.y))])),
		};
	});

const auroraVeil: Celebration = {
	name: 'aurora-veil',
	description: 'Curtains of green light made of fine vertical rays hang from a rippling hem, fold and drift across a dark sky with a violet fringe along their tops, and the letters glow into view where the light over them is bright enough',
	frameMs: FRAME_MS,
	length: () => AURORA_LEN,
	frame: (frame, width, height, seed) => {
		const animEnd = AURORA_LEN - HOLD_FRAMES;
		if (frame >= animEnd) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const sky = skyOf(seed);
		const reveal = auroraReveal(seed, layout, width, height);
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const green = new DotField(width, height);
		const violet = new DotField(width, height);
		const stars = new DotField(width, height);
		// Sampled in pairs of columns: rays two pixels wide, and half as many
		// colour changes along each row for the player to draw.
		green.fill((px, py) => sky.curtain(px - (px % 2), py, frame));
		violet.fill((px, py) => sky.fringe(px - (px % 2), py, frame));
		const srng = seededRng(`${seed}:aurora:stars`);
		for (let i = 0; i < Math.round(width / 7); i++) {
			const x = srng() * width;
			const y = srng() * pxH * 0.45;
			const tw = (Math.floor(srng() * 7) + frame) % 7 === 0 ? 0.6 : 0.3;
			stars.max(x, y, tw * Math.max(0.3, sky.level(frame)));
		}

		stars.paint(canvas, RAMPS.white, 0.1);
		violet.paint(canvas, AURORA_VIOLET, 0.1);
		green.paint(canvas, AURORA_GREEN, 0.1);
		const indexOf = new Map(layout.pixels.map((p, i) => [p, i]));
		paintBanner(canvas, layout, p => cooling(AURORA_GLOW, frame - reveal.pixels[indexOf.get(p)!]!, p.color));
		canvas.blitTo(grid);
		// The bezel glows into view the same way, in front of the sky.
		paintPlaque(
			grid,
			layout,
			bc => reveal.cells.get(bc)! <= frame,
			bc => cooling(AURORA_GLOW, frame - reveal.cells.get(bc)!, plaqueColor(bc))!,
		);
		return grid;
	},
};

export const cosmicCelebrations: Celebration[] = [starfieldWarp, supernova, meteorShower, matrixRain, downpour, auroraVeil];
