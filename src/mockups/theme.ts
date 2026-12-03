// Colours are the terminal's own: the default foreground for ordinary text
// and the 16 named ANSI colours for everything else, so whatever profile the
// terminal uses (Homebrew's green on black, Basic's black on white, any
// custom palette) recolours the whole UI. Nothing paints a background, which
// also keeps translucent windows translucent. Selection follows Claude Code's
// menus: a pointer and the accent colour, no highlight bar. Only the
// normal-intensity colours are used: the bright ones wash out on light profiles. The only fixed
// colours are the ones statusline.sh itself uses (its ▌ block, the hash
// colours and the band), so the native statusline matches the script.

export const c = {
	accent: 'cyan',
	text: undefined, // the terminal's default foreground
	muted: 'gray', // ANSI bright black, as statusline.sh uses for its labels
	faint: 'gray',
	rule: 'gray',
	attention: 'yellow',
	working: 'cyan',
	shelved: 'gray',
	settled: 'green',
	ok: 'green',
	err: 'red',
	warn: 'yellow',
	add: 'green',
	del: 'red',
	model: 'magenta', // statusline.sh: 35
	repo: 'cyan', // statusline.sh: bold 36
	branch: 'green', // statusline.sh: bold 32
	claude: 'yellow',
	codex: 'cyan',
	agy: 'green',
	highlight: 'yellow',
} as const;

// The statusline script's hash palette: a stable colour per session/worktree.
export const hashPalette = [
	39, 45, 51, 75, 81, 111, 117, 141, 147, 183, 203, 209, 215, 220, 226, 154, 120, 84, 48, 213, 207, 171,
	99, 165, 87, 190,
];

const cube = [0, 95, 135, 175, 215, 255];
export const xterm256 = (n: number): string => {
	if (n >= 232) {
		const v = 8 + (n - 232) * 10;
		return '#' + [v, v, v].map(x => x.toString(16).padStart(2, '0')).join('');
	}
	const i = n - 16;
	const rgb = [Math.floor(i / 36), Math.floor((i % 36) / 6), i % 6].map(k => cube[k]!);
	return '#' + rgb.map(x => x.toString(16).padStart(2, '0')).join('');
};

// cksum-like stable hash; the exact numbers differ from the shell script's
// cksum, but a given name always lands on the same colour.
export const hashColor = (s: string): string => {
	let h = 0;
	for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return xterm256(hashPalette[h % hashPalette.length]!);
};

export const g = {
	attention: '●',
	working: '◐',
	shelved: '◌',
	settled: '✓',
	bullet: '⏺',
	result: '⎿',
	prompt: '>',
	model: '◆',
	session: '✎',
	worktree: '⌂',
	block: '▌',
	fill: '▓',
	empty: '░',
	pr: '⇡',
	check: '✓',
	cross: '✗',
	pending: '◌',
	dot: '·',
	arrow: '›',
	spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
};
