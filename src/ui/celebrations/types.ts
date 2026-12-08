// Shared types, timing constants, deterministic PRNG and drawing helpers for
// the thread-settled celebrations. Every animation is a pure function of
// (frame, width, height, seed) that returns a height x width grid of
// single-cell glyphs.

export type Cell = {
	ch: string;
	color?: string;
	bg?: string;
	bold?: boolean;
};

export type Grid = (Cell | null)[][];

export type Celebration = {
	name: string;
	description: string;
	frameMs: number;
	length: (width: number, height: number, seed: string) => number;
	frame: (frame: number, width: number, height: number, seed: string) => Grid;
};

export const CELEBRATION_ROWS = 10;
export const FRAME_MS = 60;
// Eight frames at 60 ms holds the finished banner completely still for 480 ms.
export const HOLD_FRAMES = 8;

export const makeGrid = (width: number, height: number): Grid =>
	Array.from({length: height}, () => Array<Cell | null>(width).fill(null));

export const cloneGrid = (grid: Grid): Grid =>
	grid.map(row => row.map(cell => (cell ? {...cell} : null)));

export const put = (grid: Grid, x: number, y: number, cell: Cell | null): void => {
	const cx = Math.round(x);
	const cy = Math.round(y);
	if (cy >= 0 && cy < grid.length && cx >= 0 && cx < grid[cy]!.length) grid[cy]![cx] = cell;
};

export const putInt = (grid: Grid, x: number, y: number, cell: Cell | null): void => {
	if (y >= 0 && y < grid.length && x >= 0 && x < grid[y]!.length) grid[y]![x] = cell;
};

// Seeded PRNG (mulberry32 over an FNV-1a hash of the seed), matching the
// original Fireworks generator so a given seed always produces identical frames.
export const seededRng = (seed: string): (() => number) => {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
	let s = h >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInOutCubic = (t: number): number => {
	const u = clamp(t, 0, 1);
	return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};
export const easeOutBack = (t: number): number => {
	const u = clamp(t, 0, 1) - 1;
	const c1 = 1.70158;
	const c3 = c1 + 1;
	return 1 + c3 * u * u * u + c1 * u * u;
};

// Half-block pixel buffer: each terminal cell stacks two square pixels using
// ▀, ▄ and █ so 5x7 dot-matrix letters keep an authentic square aspect ratio.
export class PixelCanvas {
	readonly width: number;
	readonly height: number;
	readonly pxHeight: number;
	private readonly buf: (string | null)[];

	constructor(width: number, height: number) {
		this.width = width;
		this.height = height;
		this.pxHeight = height * 2;
		this.buf = Array<string | null>(width * this.pxHeight).fill(null);
	}

	set(px: number, py: number, color: string | null): void {
		const ix = Math.round(px);
		const iy = Math.round(py);
		if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.pxHeight) return;
		this.buf[iy * this.width + ix] = color;
	}

	setInt(px: number, py: number, color: string | null): void {
		if (px < 0 || px >= this.width || py < 0 || py >= this.pxHeight) return;
		this.buf[py * this.width + px] = color;
	}

	getInt(px: number, py: number): string | null {
		if (px < 0 || px >= this.width || py < 0 || py >= this.pxHeight) return null;
		return this.buf[py * this.width + px]!;
	}

	blitTo(grid: Grid, bold = false): void {
		for (let y = 0; y < this.height; y++) {
			const row = grid[y]!;
			const topOff = y * 2 * this.width;
			const botOff = (y * 2 + 1) * this.width;
			for (let x = 0; x < this.width; x++) {
				const top = this.buf[topOff + x];
				const bot = this.buf[botOff + x];
				if (top && bot) {
					row[x] = top === bot ? {ch: '█', color: top, bold} : {ch: '▀', color: top, bg: bot, bold};
				} else if (top) {
					row[x] = {ch: '▀', color: top, bold};
				} else if (bot) {
					row[x] = {ch: '▄', color: bot, bold};
				}
			}
		}
	}

	toGrid(bold = false): Grid {
		const grid = makeGrid(this.width, this.height);
		this.blitTo(grid, bold);
		return grid;
	}
}

// Pinball dot-matrix display palette: warm plasma-amber shades that also
// quantize cleanly in 256-colour terminals such as Terminal.app.
export const DMD = {
	bright: '#fff2a6',
	gold: '#ffd84d',
	amber: '#ffa800',
	orange: '#ff7000',
	deep: '#e04800',
	dim: '#8a3d00',
	dark: '#4d2200',
} as const;
