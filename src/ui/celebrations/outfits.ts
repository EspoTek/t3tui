import {SHIFTY_W, type Outfit} from './shifty.ts';
import {TAPIR_EYE, TAPIR_PIXELS} from '../tapir-pixels.ts';

// What Shifty wears to settle things. The first row of each is `up` rows above the
// tips of his ears; his head is columns 0 to 16 and his eye is on row 7.

export const COWBOY_HAT: Outfit = {
	up: 3,
	rows: [
		'.......bb..bb....',
		'......bbbbbbbb...',
		'......bbbbbbbb...',
		'......bbbbbbbb...',
		'......rrrrrrrr...',
		'..bb..BBBBBBBB.bb',
		'...bbbbbbbbbbbbb.',
	],
	palette: {b: '#a8703a', B: '#7a4e26', r: '#d8b04c'},
};
export const JUDGES_WIG: Outfit = {
	up: 1,
	rows: [
		'.......wwwwwww...',
		'.....wwwwwwwwww..',
		'....wwWwwWwwWwww.',
		'....wWwwWwwWwwww.',
		'..........wwWwwww',
		'...........wwwWww',
		'............WWwww',
		'............wwwWW',
		'............WWwww',
		'............wwwWW',
		'.............www.',
	],
	palette: {w: '#f4efe2', W: '#c4baa2'},
};
export const SCARF: Outfit = {
	up: 0,
	rows: [
		'',
		'',
		'',
		'',
		'..............rr.',
		'.............rrrr',
		'.............rRrr',
		'............rrrR.',
		'............rRrr.',
		'............rrr..',
		'...........rRrr..',
		'..........rrrr...',
		'.............rr..',
		'.............rR..',
		'.............rr..',
		'.............R.R.',
	],
	palette: {r: '#e0443e', R: '#ffb4a8'},
};
export const DEERSTALKER: Outfit = {
	up: 2,
	rows: [
		'..........tt.....',
		'......tTttTttT...',
		'.....tttTttTttt..',
		'.....TttTttTttT..',
		'.....tttTttTttt..',
		'..TTTTTTTTTTTTTT.',
		'..............TTT',
	],
	palette: {t: '#b08a58', T: '#7c5c36'},
};
export const HEADBAND: Outfit = {
	up: 0,
	rows: ['', '', '', '', '...rrrrrrrrrrrrr.', '..wwwwwwwwwwwwww.'],
	palette: {r: '#e0443e', w: '#ffffff'},
};
export const DEALERS_VISOR: Outfit = {
	up: 0,
	rows: ['', '', '......gggggggggg.', '...GGGgggggggggg.', '.GGGGGG..........'],
	palette: {g: '#2f9e5a', G: '#7fe0a0'},
};
export const HARD_HAT: Outfit = {
	up: 1,
	rows: ['.......yyyyyy....', '......yyYyyyyy...', '.....yyYyyyyyyy..', '.....yyYyyyyyyy..', '..YYYYYYYYYYYYYY.'],
	palette: {y: '#ffc62e', Y: '#ffe58a'},
};
export const CAPTAINS_CAP: Outfit = {
	up: 1,
	rows: ['.....wwwwwwwwww..', '....wwwwwwwwwwww.', '.....wwwgggwwww..', '......nnngnnnnn..', '...nnnnnnnnnnnn..'],
	palette: {w: '#f2f2f2', n: '#2f4a86', g: '#ffd454'},
};
export const BERET: Outfit = {
	up: 1,
	rows: ['..........r......', '......rrrrrrrrr..', '....rrrrrrrrrrrr.', '....rRrrrrrrrrrr.', '......RRRRRRRRR..'],
	palette: {r: '#d8344a', R: '#8e1f30'},
};
export const TOP_HAT: Outfit = {
	up: 3,
	rows: ['......kkkkkkkk...', '......kKkkkkkk...', '......kKkkkkkk...', '......kKkkkkkk...', '......rrrrrrrr...', '......kKkkkkkk...', '...kkkkkkkkkkkkkk'],
	palette: {k: '#4b4a6e', K: '#7a79a6', r: '#d8344a'},
};
// A conductor's white bow tie, and the tails of the coat over his back.
export const TAILS: Outfit = {
	up: 0,
	rows: [
		'',
		'',
		'',
		'',
		'.................kkkkk.......',
		'................kkkkkkkkk....',
		'................kkkkkkkkkkk..',
		'...............kkkkkkkkkkkkk.',
		'...............kkkkkkkkkkkkkk',
		'............w.wkkkkkkkkkkkkkk',
		'............www..kkkkk.kkkkkk',
		'............w.w.........kkkkk',
		'.........................kkk.',
		'.........................kk..',
	],
	palette: {k: '#3b3a58', w: '#ffffff'},
};
export const SHOWER_CAP: Outfit = {
	up: 0,
	rows: ['.......pppppppp..', '.....ppPppPppPpp.', '....pppppppppppp.', '....PpPpPpPpPpPp.'],
	palette: {p: '#8fd0ff', P: '#e2f3ff'},
};
export const EGG_SITTERS_COMB: Outfit = {
	up: 2,
	rows: ['.......r..r..r...', '......rrr.rrrrr..', '......rrrrrrrrr..', '.......rrrrrrrr..', '.......rrrrrrr...'],
	palette: {r: '#ee3d3d'},
};
export const FLYING_CAP: Outfit = {
	up: 0,
	rows: ['', '', '......bbbbbbbbb..', '.....bbbbbbbbbbb.', '...ggGggGbbbbbbb.', '............bbbbb', '............bbbbb', '............bbBbb', '.............bbb.'],
	palette: {b: '#8a5a34', B: '#d8b04c', g: '#cfe6f2', G: '#5e7f92'},
};
// The brim is wide, and the veil hangs from it behind his cheek, clear of his eye.
export const BEEKEEPERS_HAT: Outfit = {
	up: 1,
	rows: [
		'.......yyyyyyy...',
		'......yyyyyyyyy..',
		'......yyyyyyyyy..',
		'......YYYYYYYYY..',
		'.yyyyyyyyyyyyyyyy',
		'...........v.v.v.',
		'..........v.v.v.v',
		'...........v.v.v.',
		'..........v.v.v.v',
		'...........v.v.v.',
		'..........v.v.v.v',
		'...........v.v.v.',
	],
	palette: {y: '#f0dc9a', Y: '#a8894a', v: '#c8c8c8'},
};
// A bed sheet, as a ghost wears one: over all of him but his feet, with a hole for his
// eye. `slipped` is how far it has slid off.
const SHEET_ROWS = 14;
export const SHEET = (slipped: number): Outfit => ({
	up: -slipped,
	rows: TAPIR_PIXELS.slice(0, SHEET_ROWS).map((row, y) => {
		const [from, to] = [row.search(/[^.]/), SHIFTY_W - 1 - [...row].reverse().join('').search(/[^.]/)];
		return [...row]
			.map((_, x) => {
				if (y > 9 && x < 4) return '.';
				const inside = x >= from - 1 && x <= to + 1;
				// Its hem hangs in points.
				if (y === SHEET_ROWS - 1 ? x < 5 || x > 26 || x % 4 > 1 : !inside) return '.';
				const hole = Math.abs(y - TAPIR_EYE.y) <= 1 && x >= TAPIR_EYE.x - 1 && x <= TAPIR_EYE.x + 2;
				return hole ? '.' : (x + y) % 9 === 0 ? 'W' : 'w';
			})
			.join('');
	}),
	palette: {w: '#f2f4fa', W: '#c3cade'},
});
