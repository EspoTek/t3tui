// The t3tui tapir, Shifty: a Malayan tapir (dark head, shoulders and legs, white
// saddle over the back and rump) facing left, as two-colour pixel art. Drawn
// from a generated reference (dock/tapir-reference.png), shrunk and finished by
// hand. Shared by the terminal (pixelRows.ts) and the Dock icon (dock/make-icon.ts).
//
// One character per pixel; '.' is transparent.
export const TAPIR_PIXELS = [
	'...........SS.....SSSS.......',
	'.......S..SppS...SSSSSSS.....',
	'......SpS.SppS.SSSSSSSSSSS...',
	'......hhhhhhhhhhSSSSSSSSSS...',
	'...hhhDDDDDDDDDDSSSSSSSSSSS..',
	'..hDDDDDDDDDDDDDhSSSSSSSSSS..',
	'.hDDDDDDDDDDDDhDDSSSSSSSSSSS.',
	'.DDDDDEkDDDDDDhDDSSSSSSSSSSSD',
	'hDDDDDDDDDDDDhDDDSSSSSSSSSSD.',
	'kDDDDDDDDDDDDDDDDSSSSSSSSSs..',
	'DDDdDDDDDDDDDDDDDSSSSSSSSsD..',
	'dDd.dddddDDDDDDDDSSSsSSssDD..',
	'.d.......DDDddddsssssssDDD...',
	'.........hDD.ddd..ddd.hDDD...',
	'.........hDD.ddd..ddd.hDD....',
	'........DhDD.ddd..ddd.hDD....',
	'........DDs..sss..sdd.Dsss...',
];

// Where the eye is: a glint and a pupil side by side on one row, at x and
// x + 1. As drawn, the pupil is at the back of the eye, so Shifty is glancing
// over his shoulder; on the new-thread screen it moves to the front while the
// mouse pointer is ahead of him (see Tapir.tsx).
export const TAPIR_EYE = {x: 6, y: 7};

// Fixed greys rather than theme colours: a mascot is artwork, and these read
// on both dark and light terminal profiles.
export const TAPIR_PALETTE: Record<string, string> = {
	D: '#585858', // body
	d: '#3a3a3a', // body in shadow (far legs, under the jaw)
	h: '#767676', // body highlight
	k: '#1c1c1c', // pupil, nostril
	S: '#e4e4e4', // saddle, ear rims
	s: '#b2b2b2', // saddle in shadow, toes
	p: '#d78787', // inner ear
	E: '#ffffff', // eye glint
};

// ------------------------------------------------------------- the angel and the devil

// The two of him that argue over a question (sidesRows.ts): himself in other colours,
// with what each has on drawn over him. These are as wide as he is and begin DRESSED rows
// above him; '.' leaves what is there. He keeps his eye as it is, and looks the way he is
// drawn: the angel is turned round, so that the two face each other.
const DRESSED = 3;
const HALO_AND_WING = [
	'....YYYYYYY..........WWWWWWW.',
	'...Y.......Y.......WWWWWWWWWW',
	'....yyyyyyy.......WWWwwwwwww.',
	'.................WWWWWWWWWWW.',
	'.................WWWwwwwwww..',
	'.................WWWWWWWWW...',
	'.................wWWwwwww....',
	'..................wWWWWW.....',
	'...................wwww......',
];
const HORNS_AND_TAIL = [
	'..........................R..',
	'..R.............R........RRR.',
	'..RR...........RR.......RRRRR',
	'...RR.........RRR.........R..',
	'...RRR........RR..........R..',
	'....RR........R............R.',
	'.....R.....................R.',
	'...........................R.',
	'............................R',
	'............................R',
];
const dressed = (on: string[]): string[] => {
	const his = [...Array.from({length: DRESSED}, () => '.'.repeat(TAPIR_PIXELS[0]!.length)), ...TAPIR_PIXELS];
	return his.map((row, y) => [...row].map((p, x) => (on[y] && on[y][x] !== '.' ? on[y][x] : p)).join(''));
};
export const ANGEL_PIXELS = dressed(HALO_AND_WING).map(row => [...row].reverse().join(''));
export const DEVIL_PIXELS = dressed(HORNS_AND_TAIL);
export const ANGEL_PALETTE: Record<string, string> = {
	...TAPIR_PALETTE,
	D: '#7d8794',
	d: '#59626e',
	h: '#a3adba',
	S: '#ffffff',
	s: '#cfdcea',
	p: '#f0a8a8',
	Y: '#ffd454', // halo
	y: '#d9a520', // its near side
	W: '#ffffff', // wing
	w: '#9fc3e6', // between its feathers
};
export const DEVIL_PALETTE: Record<string, string> = {
	...TAPIR_PALETTE,
	D: '#7a2020',
	d: '#4d1212',
	h: '#a83a3a',
	S: '#e06a5a',
	s: '#a8443a',
	p: '#ffb0a0',
	E: '#ffe45c', // eye glint
	R: '#ff4d4d', // horns and tail
};
