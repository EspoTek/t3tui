// The t3tui tapir: a Malayan tapir (dark head, shoulders and legs, white
// saddle over the back and rump) facing left, as two-colour pixel art. Drawn
// from a generated reference (dock/tapir-reference.png), shrunk and finished by
// hand. Shared by the terminal (Tapir.tsx) and the Dock icon (dock/make-icon.ts).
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
