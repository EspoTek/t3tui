// Claude Code's dark theme, copied from what Claude Code 2.1 draws (captured
// from the real thing in a terminal emulator). Ordinary text uses the
// terminal's default foreground, as Claude Code's does, so the terminal
// profile still sets the main text colour. Each colour here is the true colour
// Claude Code sends where the terminal supports it; in a 256-colour terminal
// such as Terminal.app it rounds to exactly the palette entry Claude Code uses
// there (noted beside each one).

export const c = {
	text: undefined, // the terminal's default foreground
	claude: '#d77757', // 174: the spinner
	shimmer: '#eb9f7f', // 216: the spinner's verb
	muted: '#999999', // 246: secondary text everywhere
	faint: '#999999',
	subtle: '#505050', // 239: dashed dividers in prompts
	rule: '#888888', // 244: the rules around the input
	accent: '#b1b9f9', // 153: selection, dialog titles, inline code
	userBg: '#373737', // 237: behind your messages
	userText: '#ffffff', // 231
	bullet: '#ffffff', // 231: the ⏺ before the agent's text
	ok: '#4eba65', // 114: a tool that finished
	err: '#ff6b80', // 204
	warn: '#ffc107', // 220: notices; auto mode
	attention: '#ffc107',
	working: '#d77757',
	shelved: '#999999',
	settled: '#4eba65',
	diffDel: '#dc5a5a', // 167: number and sign of a removed line
	diffDelBg: '#3d0100', // 52
	diffAdd: '#50c850', // 77
	diffAddBg: '#022800', // 22
	diffText: '#f8f8f2', // 231
	acceptEdits: '#af87ff', // 147
	plan: '#48968c', // 73
	bypass: '#ff6b80', // 204
	// statusline.sh's own ANSI colours, for the parts of t3tui that echo it.
	model: 'magenta',
	repo: 'cyan',
	branch: 'green',
	highlight: '#ffc107',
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
	prompt: '❯',
	edge: '▔',
	dash: '╌',
	model: '◆',
	session: '✎',
	worktree: '⌂',
	block: '▌',
	fill: '▓',
	empty: '░',
	pr: '⇡',
	check: '✓',
	tick: '✔',
	cross: '✗',
	pending: '◌',
	dot: '·',
	arrow: '›',
	play: '⏵⏵',
	pause: '⏸',
	search: '⌕',
	caret: '▲',
	// Claude Code's spinner: a star that grows and shrinks.
	star: ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'],
	done: '✻',
	// The thread list's spinner.
	spinner: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
};
