import {FONT_H, wordPixels, wordWidth} from './font.ts';
import {SHIFTY_H, SHIFTY_W, shiftyDots, type Pose} from './shifty.ts';
import {FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, lerp, putInt, seededRng, type Celebration, type Grid} from './types.ts';

// Where Shifty settles things. A scene is drawn in the stage's own pixels: the
// words THREAD and SETTLED stand from x = 0, one over the other, and Shifty ends
// up at `home`, to the right of them and facing them. A panel wide enough for
// both has them in the middle. A narrower one looks at him or at the words
// (`watch`) while he works, and at the end at the words, with his nose in the
// picture.

export const WORDS_W = wordWidth('SETTLED');
const LINES = ['THREAD', 'SETTLED'] as const;
// Between the words, over the first of them, and between them and him.
const LINE_GAP = 2;
const TOP = 2;
const GAP = 3;
// The narrowest panel the words and the front of his nose are laid out for.
const NARROWEST = 49;
// How many frames a narrow panel takes to turn from him to the words.
const PAN = 8;

export type Word = 0 | 1;
export type WordPixel = {x: number; y: number; word: Word; letter: number};
// Every lit pixel of the words. Letters are numbered from 0 across both.
export const WORD_PIXELS: WordPixel[] = LINES.flatMap((text, word) =>
	wordPixels(text).map(p => ({
		x: Math.floor((WORDS_W - wordWidth(text)) / 2) + p.x,
		y: TOP + word * (FONT_H + LINE_GAP) + p.y,
		word: word as Word,
		letter: word * LINES[0].length + p.char,
	})),
);
// The tops of the letters' strokes: what falls on a letter from above lands there.
export const LETTER_TOPS: WordPixel[] = WORD_PIXELS.filter(p => p.y === (p.word === 0 ? TOP : TOP + FONT_H + LINE_GAP));
export type Letter = {i: number; word: Word; x: number; y: number};
// Each letter, by its middle.
export const LETTERS: Letter[] = [...LINES.join('')].map((_, i) => {
	const own = WORD_PIXELS.filter(p => p.letter === i);
	return {i, word: own[0]!.word, x: Math.min(...own.map(p => p.x)) + 2, y: Math.min(...own.map(p => p.y)) + 3};
});

export class Stage {
	readonly canvas: PixelCanvas;
	readonly home: number;
	// The edges of what is seen: the first column, and the one after the last.
	readonly left: number;
	readonly right: number;
	// The row his feet are on, and the one the top of him is on when they are.
	readonly floor: number;
	readonly stand: number;
	// Moves everything drawn after it, as a jolt does.
	jolt = 0;
	private readonly texts: {x: number; y: number; ch: string; color: string}[] = [];

	constructor(width: number, height: number, watch: 'him' | 'words', panned: number) {
		this.canvas = new PixelCanvas(width, height);
		this.home = WORDS_W + clamp(width - NARROWEST, 0, GAP);
		const whole = this.home + SHIFTY_W;
		const spare = width - whole;
		this.left = spare >= 0 ? -Math.floor(spare / 2) : watch === 'words' ? 0 : Math.round(lerp(-spare, 0, easeInOutCubic(panned)));
		this.right = this.left + width;
		this.floor = height * 2 - 1;
		this.stand = height * 2 - SHIFTY_H;
	}

	dot(x: number, y: number, color: string): void {
		this.canvas.set(Math.round(x) - this.left, Math.round(y) + this.jolt, color);
	}

	line(x0: number, y0: number, x1: number, y1: number, color: string): void {
		const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
		for (let i = 0; i <= steps; i++) this.dot(lerp(x0, x1, i / steps), lerp(y0, y1, i / steps), color);
	}

	box(x0: number, y0: number, x1: number, y1: number, color: string): void {
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.dot(x, y, color);
	}

	// A filled circle, or an oval `narrow` times as wide as it is tall. A function gives
	// each pixel's colour from where it is off the middle, or null to leave it out.
	disc(cx: number, cy: number, r: number, color: string | ((dx: number, dy: number) => string | null), narrow = 1): void {
		for (let y = Math.ceil(cy - r); y <= cy + r; y++)
			for (let x = Math.ceil(cx - r * narrow); x <= cx + r * narrow; x++) {
				const dx = x - cx;
				const dy = y - cy;
				if ((dx / narrow) ** 2 + dy ** 2 > r * r) continue;
				const own = typeof color === 'string' ? color : color(dx, dy);
				if (own) this.dot(x, y, own);
			}
	}

	oval(cx: number, cy: number, rx: number, ry: number, color: string): void {
		const steps = Math.ceil(7 * Math.max(rx, ry, 1));
		for (let i = 0; i < steps; i++) {
			const a = (i / steps) * Math.PI * 2;
			this.dot(cx + rx * Math.cos(a), cy + ry * Math.sin(a), color);
		}
	}

	// The words, a letter at a time: how far each is from its place and in what
	// colour, which can differ from pixel to pixel; null leaves it out.
	words(place: (l: Letter) => {dx?: number; dy?: number; color: string | ((p: WordPixel) => string | null)} | null): void {
		const at = LETTERS.map(place);
		for (const p of WORD_PIXELS) {
			const l = at[p.letter];
			if (!l) continue;
			const color = typeof l.color === 'string' ? l.color : l.color(p);
			if (color) this.dot(p.x + (l.dx ?? 0), p.y + (l.dy ?? 0), color);
		}
	}

	// Shifty, standing on the floor unless `up` pixels over it.
	shifty(x: number, pose: Pose = {}, up = 0): void {
		for (const d of shiftyDots(pose)) this.dot(x + d.x, this.stand - up + d.y, d.color);
	}

	sprite(pixels: string[], palette: Record<string, string>, x: number, y: number): void {
		pixels.forEach((row, dy) =>
			[...row].forEach((p, dx) => {
				if (p !== '.') this.dot(x + dx, y + dy, palette[p]!);
			}),
		);
	}

	// A character in the cell that has this pixel, over whatever is drawn there.
	text(x: number, y: number, ch: string, color: string): void {
		this.texts.push({x: Math.round(x) - this.left, y: Math.floor(y / 2), ch, color});
	}

	toGrid(): Grid {
		const grid = this.canvas.toGrid();
		for (const t of this.texts) putInt(grid, t.x, t.y, {ch: t.ch, color: t.color, bold: true});
		return grid;
	}
}

// How far through frames `from` to `to` frame `f` is, 0 before and 1 after them.
export const through = (f: number, from: number, to: number): number => clamp((f - from) / (to - from), 0, 1);

// A scene lasts `frames` frames, and its last one is held. `draw` gets the same
// random numbers in the same order in every frame of a show.
export const scene = ({name, description, frames, watch, draw}: {name: string; description: string; frames: number; watch: 'him' | 'words'; draw: (st: Stage, f: number, rng: () => number, last: number) => void}): Celebration => ({
	name,
	description,
	frameMs: FRAME_MS,
	length: () => frames + HOLD_FRAMES,
	frame: (frame, width, height, seed) => {
		const last = frames - 1;
		const f = Math.min(frame, last);
		const st = new Stage(width, height, watch, through(f, last - PAN, last));
		draw(st, f, seededRng(`${seed}:${name}`), last);
		return st.toGrid();
	},
});
