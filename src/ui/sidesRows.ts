import type {Need} from '../desk/desk.ts';
import {plain} from '../desk/words.ts';
import {copy} from './copy.ts';
import {cut, deskLink, fit, linked, prose, SIDES, under, widthOf} from './pageRows.ts';
import {pixelRows} from './pixelRows.ts';
import type {Row, Span} from './rows.ts';
import {c} from './theme.ts';
import {ANGEL_PALETTE, ANGEL_PIXELS, DEVIL_PALETTE, DEVIL_PIXELS} from './tapir-pixels.ts';

// The question you are asked, argued over the top of the page: an angel Shifty says what
// speaks for the recommended answer, a devil one what speaks against it. A click on either
// goes to the question.

// The two of them, whole or as far as their shoulders, which is `w` pixels from the front.
const pair = (w: number) => {
	const drawn = (pixels: string[], palette: Record<string, string>) => pixelRows(pixels, palette).map((row): Row => row.map(s => ({...s, chrome: true})));
	return {w, angel: drawn(ANGEL_PIXELS.map(row => row.slice(-w)), ANGEL_PALETTE), devil: drawn(DEVIL_PIXELS.map(row => row.slice(0, w)), DEVIL_PALETTE)};
};
const PAIRS = [pair(DEVIL_PIXELS[0]!.length), pair(17)];
const ART_H = PAIRS[0]!.angel.length;
// How far up from their feet the mouths are, which is where what they say points to.
const MOUTH = 4;
// Between each of them and what it says, and between the two.
const TAIL = 2;
const APART = 1;
const LEAST = 32;
const EDGE = {for: '#9fc3e6', against: '#ff6b80'};

const bubble = (n: Need, side: 'for' | 'against', w: number, h: number): Row[] => {
	const color = EDGE[side];
	const edge = (text: string): Span => ({text, color, chrome: true});
	const lines = said(n, side, w);
	const name = ` ${copy.desk.sides[side].toUpperCase()} `;
	return [
		[edge('╭─'), {text: name, color, bold: true}, edge(`${'─'.repeat(w - name.length - 3)}╮`)],
		...Array.from({length: h - 2}, (_, i): Row => {
			const mouth = i + 1 === h - MOUTH;
			return [edge(mouth && side === 'for' ? '┤' : '│'), {text: ' ', chrome: true}, ...fit(lines[i] ?? [], w - 4), {text: ' ', chrome: true}, edge(mouth && side === 'against' ? '├' : '│')];
		}),
		[edge(`╰${'─'.repeat(w - 2)}╯`)],
	];
};
const said = (n: Need, side: 'for' | 'against', w: number): Row[] => {
	const points = n.sides![side];
	const [mark, color] = SIDES[side];
	return linked(points.length ? points.flatMap(x => under({text: `${mark} `, color}, prose(x, w - 6))) : [[{text: copy.desk.noArgument[side], color: c.muted, italic: true}]], deskLink('answer', n.key));
};

// They come in from the edges as far as leaves room for what they say between them. Null
// where that isn't even to their shoulders, and for a question nobody argued.
export const sidesRows = (n: Need, w: number): Row[] | null => {
	const eachBeside = (art: number) => Math.floor((w - 2 * (art + TAIL) - APART) / 2);
	const two = PAIRS.find(p => eachBeside(p.w) >= LEAST);
	if (!two || !n.sides || !(n.sides.for.length + n.sides.against.length)) return null;
	const each = eachBeside(two.w);
	const h = Math.max(ART_H - 1, 2 + said(n, 'for', each).length, 2 + said(n, 'against', each).length);
	const [angel, devil] = [bubble(n, 'for', each, h), bubble(n, 'against', each, h)];
	const between = 2 * each + APART;
	const about = cut(`“${plain(n.options[0]!.label)}”`, between);
	const left = Math.floor((between - widthOf([{text: about}])) / 2);
	const space = (k: number): Span => ({text: ' '.repeat(k), chrome: true});
	const stands = (art: Row[], i: number): Row => art[i - (h + 1 - ART_H)] ?? [space(two.w)];
	return Array.from({length: h + 1}, (_, i): Row => {
		const mouth = i - 1 === h - MOUTH;
		return [
			...stands(two.angel, i),
			{text: mouth ? ' ◂' : '  ', color: EDGE.for, chrome: true},
			...(i ? [...angel[i - 1]!, space(APART), ...devil[i - 1]!] : fit([space(left), {text: about, bold: true, link: deskLink('answer', n.key)}], between)),
			{text: mouth ? '▸ ' : '  ', color: EDGE.against, chrome: true},
			...stands(two.devil, i),
		];
	});
};
