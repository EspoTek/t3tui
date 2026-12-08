import {DMD, PixelCanvas, makeGrid, putInt, type Cell, type Grid} from './types.ts';

// Classic 5x7 pinball dot-matrix pixel font. Every glyph is 5 columns wide by
// 7 pixels tall, rendered in half-block characters so each pixel is roughly
// square. "THREAD" is 35 columns wide and "SETTLED" is 41 columns wide, so the
// stacked banner fits comfortably inside 47 columns and reads clearly at every
// width from 49 up to 220.

export const FONT_W = 5;
export const FONT_H = 7;
export const FONT_GAP = 1;

export const FONT: Record<string, readonly string[]> = {
	A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
	B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
	C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
	D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
	E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
	F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
	G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
	H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
	I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
	J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
	K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
	L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
	M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
	N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
	O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
	P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
	Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
	R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
	S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
	T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
	U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
	V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
	W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
	X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
	Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
	Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
	'0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
	'1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
	'2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
	'3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
	'4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
	'5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
	'6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
	'7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
	'8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
	'9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
	'!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
	'+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
	'-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
	' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export const WORD_TOP = 'THREAD';
export const WORD_BOT = 'SETTLED';

export const wordWidth = (word: string): number => (word.length === 0 ? 0 : word.length * FONT_W + (word.length - 1) * FONT_GAP);

// Vertical amber gradient aligned to terminal rows so paired upper/lower pixels
// inside each character share one colour and draw cleanly with █, ▀ and ▄.
const TOP_BANDS = [DMD.gold, DMD.gold, DMD.amber, DMD.amber, DMD.orange, DMD.orange, DMD.deep] as const;
const BOT_BANDS = [DMD.gold, DMD.amber, DMD.amber, DMD.orange, DMD.orange, DMD.deep, DMD.deep] as const;

export const letterColor = (line: 0 | 1, glyphRow: number): string => (line === 0 ? TOP_BANDS[glyphRow]! : BOT_BANDS[glyphRow]!);

export type BannerPixel = {
	px: number;
	py: number;
	line: 0 | 1;
	charIndex: number;
	letterIndex: number; // 0..12 across THREAD + SETTLED
	glyphCol: number;
	glyphRow: number;
	color: string;
};

export type BannerCell = {
	x: number;
	y: number;
	cell: Cell;
	kind: 'text' | 'frame';
};

export type BannerLayout = {
	width: number;
	height: number;
	topX: number;
	topPy: number;
	botX: number;
	botPy: number;
	plaqueLeft: number;
	plaqueRight: number;
	pixels: BannerPixel[];
	cells: BannerCell[];
	grid: Grid;
};

// Draws any word from the 5x7 font onto a PixelCanvas at (x, py).
export const drawWord = (canvas: PixelCanvas, word: string, x: number, py: number, colorOf: (glyphRow: number, charIndex: number, glyphCol: number) => string): void => {
	for (let ci = 0; ci < word.length; ci++) {
		const ch = word[ci]!;
		const glyph = FONT[ch];
		if (!glyph) throw new Error(`Missing 5x7 font glyph for "${ch}"`);
		const gx = x + ci * (FONT_W + FONT_GAP);
		for (let gy = 0; gy < FONT_H; gy++) {
			const row = glyph[gy]!;
			for (let col = 0; col < FONT_W; col++) {
				if (row[col] === '1') canvas.set(gx + col, py + gy, colorOf(gy, ci, col));
			}
		}
	}
};

// Draws the decorative pinball DMD bezel around the centered banner text.
const paintFrame = (grid: Grid, height: number, plaqueLeft: number, plaqueRight: number): void => {
	const topY = 0;
	const botY = height - 1;
	// Top and bottom marquee rails with warm amber bulb pips and gold corner stars.
	for (let x = plaqueLeft; x <= plaqueRight; x++) {
		const edge = x === plaqueLeft || x === plaqueRight;
		const dist = Math.min(x - plaqueLeft, plaqueRight - x);
		const cell: Cell = edge ? {ch: '✦', color: DMD.gold, bold: true} : dist % 4 === 0 ? {ch: '•', color: DMD.amber} : {ch: '─', color: DMD.dim};
		putInt(grid, x, topY, cell);
		putInt(grid, x, botY, cell);
	}
	// Vertical side LED dots framing the plaque.
	const midTop = Math.floor((height - 1) / 2);
	const midBot = Math.ceil((height - 1) / 2);
	for (let y = 1; y < height - 1; y++) {
		const mid = y === midTop || y === midBot;
		const cell: Cell = mid ? {ch: '✦', color: DMD.gold} : y % 2 === 1 ? {ch: '·', color: DMD.dim} : {ch: '•', color: DMD.amber};
		putInt(grid, plaqueLeft, y, cell);
		putInt(grid, plaqueRight, y, cell);
	}
	// On wider windows, add symmetric pinball side-wing rays flanking the plaque.
	const wingRoom = plaqueLeft - 1;
	if (wingRoom >= 4) {
		const wingLen = Math.min(18, wingRoom - 1);
		for (let i = 1; i <= wingLen; i++) {
			const ratio = i / wingLen;
			const ch = i === 1 ? '◈' : i === wingLen ? '·' : ratio < 0.45 ? '═' : ratio < 0.78 ? '─' : '·';
			const color = i === 1 ? DMD.gold : ratio < 0.45 ? DMD.amber : ratio < 0.78 ? DMD.dim : DMD.dark;
			const cell: Cell = {ch, color};
			putInt(grid, plaqueLeft - 1 - i, midTop, cell);
			putInt(grid, plaqueRight + 1 + i, midTop, cell);
			if (midBot !== midTop) {
				putInt(grid, plaqueLeft - 1 - i, midBot, cell);
				putInt(grid, plaqueRight + 1 + i, midBot, cell);
			}
		}
		// Short accent pips aligned with the top and bottom corners.
		const cornerWing = Math.min(6, wingRoom - 1);
		for (let i = 1; i <= cornerWing; i++) {
			const cell: Cell = {ch: i % 2 === 1 ? '·' : '•', color: i <= 2 ? DMD.dim : DMD.dark};
			putInt(grid, plaqueLeft - 1 - i, topY, cell);
			putInt(grid, plaqueRight + 1 + i, topY, cell);
			putInt(grid, plaqueLeft - 1 - i, botY, cell);
			putInt(grid, plaqueRight + 1 + i, botY, cell);
		}
	}
};

// Computes the exact banner layout, pixel list, cell list and canonical end-state
// grid for a given panel size. Cached per (width, height) because every frame
// of every celebration can query it cheaply.
const layoutCache = new Map<string, BannerLayout>();

export const bannerLayout = (width: number, height: number): BannerLayout => {
	const key = `${width}x${height}`;
	const hit = layoutCache.get(key);
	if (hit) return hit;

	const topW = wordWidth(WORD_TOP);
	const botW = wordWidth(WORD_BOT);
	const topX = Math.floor((width - topW) / 2);
	const botX = Math.floor((width - botW) / 2);
	const totalPxH = FONT_H * 2 + 2; // 7 + 2 gap + 7 = 16 px
	const topPy = Math.max(0, Math.floor((height * 2 - totalPxH) / 2));
	const botPy = topPy + FONT_H + 2;

	const plaqueW = width >= 53 ? 53 : Math.min(width, 49);
	const plaqueLeft = Math.floor((width - plaqueW) / 2);
	const plaqueRight = plaqueLeft + plaqueW - 1;

	const pixels: BannerPixel[] = [];
	const canvas = new PixelCanvas(width, height);

	const collect = (word: string, startX: number, startPy: number, line: 0 | 1, letterOffset: number) => {
		for (let ci = 0; ci < word.length; ci++) {
			const glyph = FONT[word[ci]!]!;
			const gx = startX + ci * (FONT_W + FONT_GAP);
			for (let gy = 0; gy < FONT_H; gy++) {
				const row = glyph[gy]!;
				const color = letterColor(line, gy);
				for (let col = 0; col < FONT_W; col++) {
					if (row[col] === '1') {
						const px = gx + col;
						const py = startPy + gy;
						canvas.setInt(px, py, color);
						pixels.push({px, py, line, charIndex: ci, letterIndex: letterOffset + ci, glyphCol: col, glyphRow: gy, color});
					}
				}
			}
		}
	};

	collect(WORD_TOP, topX, topPy, 0, 0);
	collect(WORD_BOT, botX, botPy, 1, WORD_TOP.length);

	const textGrid = canvas.toGrid();
	const grid = makeGrid(width, height);
	paintFrame(grid, height, plaqueLeft, plaqueRight);

	const cells: BannerCell[] = [];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const tc = textGrid[y]![x];
			if (tc) {
				grid[y]![x] = tc;
				cells.push({x, y, cell: tc, kind: 'text'});
			} else {
				const fc = grid[y]![x];
				if (fc) cells.push({x, y, cell: fc, kind: 'frame'});
			}
		}
	}

	const layout: BannerLayout = {width, height, topX, topPy, botX, botPy, plaqueLeft, plaqueRight, pixels, cells, grid};
	layoutCache.set(key, layout);
	return layout;
};

// The single shared banner renderer every celebration finishes on.
export const settledBanner = (width: number, height: number): Grid => {
	const {grid} = bannerLayout(width, height);
	return grid.map(row => row.map(cell => (cell ? {...cell} : null)));
};
