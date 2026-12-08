import type {BannerCell, BannerLayout, BannerPixel} from './banner.ts';
import {DMD, PixelCanvas, clamp, putInt, type Grid} from './types.ts';

// Dot-matrix drawing toolkit for the celebrations. A real pinball display draws
// everything (text, explosions, the ball) in the same grid of dots at a handful
// of brightness levels, and these helpers do the same: a DotField holds a
// brightness per half-block pixel (two square pixels per terminal cell), effects
// add light into it with soft dots, lines and rings, and it is painted onto a
// PixelCanvas through a colour ramp, so effects share the banner's pixels and
// look like part of the same display.

// A ramp runs from the dimmest lit dot to the brightest. A handful of steps keeps
// neighbouring cells the same colour often enough for the player to merge them
// into one Text run, and each step stays distinct after the 256-colour rounding
// Terminal.app does.
export type Ramp = readonly string[];

export const RAMPS = {
	amber: ['#3a1400', '#6b2800', '#a03c00', DMD.deep, DMD.orange, DMD.amber, DMD.gold, DMD.bright],
	ember: ['#3a0a00', '#6b1500', '#a02000', '#d83000', '#ff5000', DMD.amber, DMD.gold],
	ice: ['#06203a', '#0a3a66', '#1060a0', '#1a8ad0', '#38c0f0', '#8ae6ff', '#e6fbff'],
	magenta: ['#2a0630', '#550a5e', '#8a1496', '#c020c8', '#ff4fd8', '#ff9cec', '#ffe6fa'],
	mint: ['#062a14', '#0a4a24', '#127a3a', '#1eb058', '#3ce07a', '#9cffbe', '#eafff0'],
	white: ['#303030', '#585858', '#808080', '#a8a8a8', '#d0d0d0', '#eeeeee', '#ffffff'],
} as const satisfies Record<string, Ramp>;

// Brightness per pixel, 0 (dark) to 1 (the ramp's brightest step); light adds up.
export class DotField {
	readonly width: number;
	readonly pxHeight: number;
	readonly v: Float32Array;

	constructor(cols: number, rows: number) {
		this.width = cols;
		this.pxHeight = rows * 2;
		this.v = new Float32Array(cols * rows * 2);
	}

	get(px: number, py: number): number {
		if (px < 0 || px >= this.width || py < 0 || py >= this.pxHeight) return 0;
		return this.v[py * this.width + px]!;
	}

	add(px: number, py: number, amount: number): void {
		const ix = Math.round(px);
		const iy = Math.round(py);
		if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.pxHeight) return;
		this.v[iy * this.width + ix]! += amount;
	}

	max(px: number, py: number, amount: number): void {
		const ix = Math.round(px);
		const iy = Math.round(py);
		if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.pxHeight) return;
		const i = iy * this.width + ix;
		if (amount > this.v[i]!) this.v[i] = amount;
	}

	// A soft round dot: full brightness at the centre falling to nothing at radius.
	splat(px: number, py: number, radius: number, amount: number): void {
		const r = Math.max(0.5, radius);
		const x0 = Math.floor(px - r);
		const x1 = Math.ceil(px + r);
		const y0 = Math.floor(py - r);
		const y1 = Math.ceil(py + r);
		for (let y = Math.max(0, y0); y <= Math.min(this.pxHeight - 1, y1); y++) {
			for (let x = Math.max(0, x0); x <= Math.min(this.width - 1, x1); x++) {
				const d = Math.hypot(x - px, y - py) / r;
				if (d < 1) this.v[y * this.width + x]! += amount * (1 - d * d);
			}
		}
	}

	// A straight stroke of the given brightness, one pixel wide unless told otherwise.
	line(x0: number, y0: number, x1: number, y1: number, amount: number, radius = 0): void {
		const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
		for (let i = 0; i <= steps; i++) {
			const t = i / steps;
			const x = x0 + (x1 - x0) * t;
			const y = y0 + (y1 - y0) * t;
			if (radius > 0) this.splat(x, y, radius, amount);
			else this.max(x, y, amount);
		}
	}

	// A circle outline (pixels are square, so this is round on screen) whose
	// brightness falls off over `thickness` pixels either side of the radius.
	ring(cx: number, cy: number, radius: number, thickness: number, amount: number): void {
		const reach = radius + thickness + 1;
		for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(this.pxHeight - 1, Math.ceil(cy + reach)); y++) {
			for (let x = Math.max(0, Math.floor(cx - reach)); x <= Math.min(this.width - 1, Math.ceil(cx + reach)); x++) {
				const d = Math.abs(Math.hypot(x - cx, y - cy) - radius) / Math.max(0.5, thickness);
				if (d < 1) this.v[y * this.width + x]! += amount * (1 - d);
			}
		}
	}

	// Sets every pixel from a function of its position.
	fill(fn: (px: number, py: number) => number): void {
		for (let y = 0; y < this.pxHeight; y++) for (let x = 0; x < this.width; x++) this.v[y * this.width + x] = fn(x, y);
	}

	// Paints every pixel brighter than `threshold` onto the canvas in the ramp's
	// colour for its brightness. Pixels at or below the threshold are left alone,
	// so several fields in different ramps can be layered on one canvas.
	paint(canvas: PixelCanvas, ramp: Ramp, threshold = 0.06): void {
		const n = ramp.length;
		for (let y = 0; y < this.pxHeight; y++) {
			for (let x = 0; x < this.width; x++) {
				const val = this.v[y * this.width + x]!;
				if (val <= threshold) continue;
				const t = clamp((val - threshold) / (1 - threshold), 0, 1);
				canvas.setInt(x, y, ramp[Math.min(n - 1, Math.floor(t * n))]!);
			}
		}
	}
}

// Paints the banner's letter pixels onto a canvas. `colorOf` gives each pixel's
// colour for this frame, or null to leave it unlit; the pixel's own colour is the
// finished banner's.
export const paintBanner = (canvas: PixelCanvas, layout: BannerLayout, colorOf: (p: BannerPixel) => string | null = p => p.color): void => {
	for (const p of layout.pixels) {
		const col = colorOf(p);
		if (col) canvas.setInt(p.px, p.py, col);
	}
};

// Puts the plaque's frame cells (the bezel around the text, not the text) onto
// a grid, those `keep` accepts, optionally recoloured.
export const paintPlaque = (grid: Grid, layout: BannerLayout, keep: (bc: BannerCell) => boolean = () => true, recolor?: (bc: BannerCell) => string): void => {
	for (const bc of layout.cells) {
		if (bc.kind !== 'frame' || !keep(bc)) continue;
		putInt(grid, bc.x, bc.y, recolor ? {...bc.cell, color: recolor(bc)} : bc.cell);
	}
};

// A highlight band sweeping across the lettering: the colour a banner pixel
// takes when a glint centred at `pos` (in pixel columns, slanted by `slant`
// columns per pixel row) passes over it, or its own colour outside the band.
export const glint = (p: BannerPixel, pos: number, halfWidth = 3, slant = 0.5): string => {
	const d = Math.abs(p.px + p.py * slant - pos);
	if (d < halfWidth * 0.45) return '#ffffff';
	if (d < halfWidth) return DMD.bright;
	return p.color;
};

// Keeps the last few results of an expensive computation that every frame of a
// show replays (a simulation worked out per seed and size), so one show works
// it out once. Only the result depends on the key, so keeping it changes no
// frame; the oldest goes once there are more than eight.
export const memo = <T,>(cache: Map<string, T>, key: string, make: () => T): T => {
	const hit = cache.get(key);
	if (hit !== undefined) return hit;
	const made = make();
	cache.set(key, made);
	if (cache.size > 8) cache.delete(cache.keys().next().value!);
	return made;
};

// A lit pixel's colours, one a frame, from white-hot through pale yellow and
// gold before it settles on its own colour.
export const WHITE_HOT = ['#ffffff', '#ffffff', DMD.bright, DMD.bright, DMD.gold, DMD.gold] as const;

// A pixel's colour `age` whole frames after it was lit, or null before then.
export const cooling = (steps: readonly string[], age: number, own: string): string | null => (age < 0 ? null : age < steps.length ? steps[age]! : own);

// The pixel row through the middle of a terminal row, for plaque cells.
export const cellPy = (y: number): number => y * 2 + 1;

// A plaque cell's colour; every bezel cell has one.
export const plaqueColor = (bc: BannerCell): string => {
	if (!bc.cell.color) throw new Error(`plaque cell at ${bc.x},${bc.y} has no colour`);
	return bc.cell.color;
};
