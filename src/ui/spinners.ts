import type {ReactNode} from 'react';
import {render as inkRender, type Instance, type RenderOptions} from 'ink';
import stringWidth from 'string-width';
// Ink's own list of what it is drawing on which stream; it exports no way to
// read the frame it last drew.
import instances from '../../node_modules/ink/build/instances.js';
import {g} from './theme.ts';

// The spinners, turned without drawing the screen again. Ink lays out and
// writes out the whole screen for any change, so spinners that were ordinary
// text drawn eight times a second took a quarter of a core for as long as
// anything worked. Instead a component draws SPINNER.x, a character that
// stands for the spinner and never changes, and this file puts the spinner's
// current glyph in its place: in everything Ink writes, and then on each turn
// by writing just those cells. Where they are is read from the finished frame,
// so a spinner that has scrolled away or is under a popup isn't in it and
// isn't drawn.

// Private-use characters, one cell wide like the glyphs they stand for.
export const SPINNER = {list: '\uF8E0', star: '\uF8E1', loading: '\uF8E2'} as const;
type Kind = keyof typeof SPINNER;
const TURNS: Record<Kind, {glyphs: string[]; ms: number}> = {
	list: {glyphs: g.spinner, ms: 120},
	star: {glyphs: g.star, ms: 120},
	loading: {glyphs: g.spinner, ms: 80},
};
const KINDS = Object.keys(SPINNER) as Kind[];
const kindOf = new Map<string, Kind>(KINDS.map(k => [SPINNER[k], k]));
const ANY = new RegExp(`[${KINDS.map(k => SPINNER[k]).join('')}]`, 'g');
const COLOURS = /\u001b\[[\d;:]*m/g;

// A spinner in the frame: its cell, counted from 1, and the colours it is in.
type Cell = {kind: Kind; row: number; column: number; colours: string};
const cellsOf = (frame: string[]): Cell[] =>
	frame.flatMap((line, row) =>
		[...line.matchAll(ANY)].map(m => {
			const before = line.slice(0, m.index);
			return {kind: kindOf.get(m[0])!, row: row + 1, column: stringWidth(before) + 1, colours: (before.match(COLOURS) ?? []).join('')};
		}),
	);

// Ink's render, with the spinners turning.
export const render = (node: ReactNode, options: RenderOptions = {}): Instance => {
	const stdout = (options.stdout ?? process.stdout) as NodeJS.WriteStream;
	const turn: Record<Kind, number> = {list: 0, star: 0, loading: 0};
	const glyph = (kind: Kind) => TURNS[kind].glyphs[turn[kind] % TURNS[kind].glyphs.length]!;

	const write = (chunk: unknown, ...rest: unknown[]) =>
		(stdout.write as (...args: unknown[]) => boolean).call(stdout, typeof chunk === 'string' ? chunk.replace(ANY, c => glyph(kindOf.get(c)!)) : chunk, ...rest);
	const out = new Proxy(stdout, {
		get: (target, key) => {
			if (key === 'write') return write;
			const value: unknown = Reflect.get(target, key, target);
			return typeof value === 'function' ? value.bind(target) : value;
		},
	});

	const timers = new Map<Kind, NodeJS.Timeout>();
	let frame = '';
	let cells: Cell[] = [];
	const find = () => {
		const ink = instances.get(out) as unknown as {lastOutput: string; isSuspended: boolean; isUnmounted: boolean} | undefined;
		// Nothing of Ink's is on screen while another program has the terminal.
		const now = !ink || ink.isSuspended || ink.isUnmounted ? '' : ink.lastOutput;
		if (now === frame) return;
		frame = now;
		const lines = frame.split('\n');
		// Only a frame that fills the screen has its first line on row 1.
		cells = lines.length === stdout.rows ? cellsOf(lines) : [];
	};
	const spin = (kind: Kind) => {
		turn[kind]++;
		find();
		const mine = cells.filter(c => c.kind === kind);
		if (!mine.length) return stop(kind);
		// One update to the terminal, with its cursor put back where Ink left it.
		stdout.write(`\u001b[?2026h\u001b7${mine.map(c => `\u001b[${c.row};${c.column}H\u001b[0m${c.colours}${glyph(kind)}`).join('')}\u001b[0m\u001b8\u001b[?2026l`);
	};
	const stop = (kind: Kind) => {
		clearInterval(timers.get(kind));
		timers.delete(kind);
	};
	const {onRender} = options;
	return inkRender(node, {
		...options,
		stdout: out,
		onRender: metrics => {
			onRender?.(metrics);
			find();
			for (const {kind} of cells) if (!timers.has(kind)) timers.set(kind, setInterval(() => spin(kind), TURNS[kind].ms).unref());
		},
	});
};
