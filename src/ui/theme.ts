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
	accent: '#b1b9f9', // 153: selection, dialog titles, links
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
	ready: '#28c840', // a thread you can settle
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
	// Finding in the conversation (⌘⇧F): every match on a dark amber, and the
	// one you are on in the full amber with dark text, as a browser marks them.
	found: '#5c4300',
	foundHere: '#ffc107',
	foundHereText: '#000000',
} as const;

// How an agent's reply is drawn (see markdown.tsx): the "Amber command deck",
// picked from a gallery of proposals drawn over real replies. Amber and gold
// mark the structure and anything waiting on you; code, bullets and the
// Insight aside recede, so a hash or a path never outshines the words.
export const reply = {
	heading: '#ffc107', // a Markdown heading, its bar, and a rule between sections
	label: '#ffd454', // a bold line or lead-in that starts a section, and a table's header
	leadText: '#d6ffd0', // the opening outcome, on a faint green band behind a green edge
	leadBg: '#0b1e0a',
	leadEdge: '#28fe14',
	leadStrong: '#ffffff',
	strong: '#f0fff0', // **bold** in a paragraph
	itemStrong: '#c2ffb8', // **bold** in a list item, usually the item's label
	code: '#82aec0', // `code`, and a fenced block with no language
	muted: '#778277', // bullets, numbers, a quote's bar, the … that ends a cut line
	tableLine: '#464d46',
	insightBg: '#0f1412', // the ★ Insight aside, on a recessed panel
	insightEdge: '#46574d',
	insightTitle: '#829c8b',
	insightText: '#62b55c',
	insightStrong: '#90d88b',
	insightCode: '#7298a8',
	questionBg: '#211800', // a paragraph that asks you something, on an amber card
	questionEdge: '#ffc107',
	questionBadgeText: '#000000',
	questionLabel: '#ffca28',
	question: '#ffe58f', // the question sentence itself
	questionText: '#c4e4a4',
	questionStrong: '#f4fff0',
} as const;

// The colours Claude Code gives code in a dark theme (Monokai Extended), by
// highlight.js scope, copied from the table in Claude Code 2.1.337's bundle.
// A scope that isn't listed takes the colour of the one around it. `storage`
// is the keyword colour for the words in `declares`, as Claude Code has it.
export const syntax = {
	text: '#f8f8f2',
	storage: '#66d9ef',
	declares: new Set(['const', 'let', 'var', 'function', 'class', 'type', 'interface', 'enum', 'namespace', 'module', 'def', 'fn', 'func', 'struct', 'trait', 'impl']),
	scopes: {
		keyword: '#f92672',
		operator: '#f92672',
		built_in: '#a6e22e',
		type: '#a6e22e',
		title: '#a6e22e',
		'title.function': '#a6e22e',
		'title.class': '#a6e22e',
		'title.class.inherited': '#a6e22e',
		attr: '#a6e22e',
		attribute: '#a6e22e',
		literal: '#be84ff',
		number: '#be84ff',
		symbol: '#be84ff',
		string: '#e6db74',
		regexp: '#e6db74',
		params: '#fd971f',
		comment: '#75715e',
		meta: '#75715e',
		variable: '#f8f8f2',
		'variable.language': '#f8f8f2',
		property: '#f8f8f2',
		punctuation: '#f8f8f2',
		subst: '#f8f8f2',
	} as Record<string, string>,
};

// Terminal.app's 16 colours, by the names Ink knows them by. The t3tui app's
// Alacritty carries the same palette (dock/alacritty.toml).
const PALETTE: Record<string, string> = {
	black: '#000000',
	red: '#c23621',
	green: '#25bc24',
	yellow: '#adad27',
	blue: '#492ee1',
	magenta: '#d338d3',
	cyan: '#33bbc8',
	white: '#cbcccd',
	gray: '#818383',
	redBright: '#fc391f',
	greenBright: '#31e722',
	yellowBright: '#eaec23',
	blueBright: '#5833ff',
	magentaBright: '#f935f8',
	cyanBright: '#14f0f0',
	whiteBright: '#e9ebeb',
};

// Selected text is drawn as Terminal.app draws it: the text keeps its colour,
// and the selection colour of the Homebrew profile (read from Terminal's
// preferences: this blue at 65% opacity) is laid over whatever is behind it,
// the window's black where nothing else is.
const SELECTION = {rgb: [12, 46, 238], alpha: 0.65};
const hexRgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const selectionOver = (background: string | undefined): string => {
	const hex = background === undefined ? '#000000' : background.startsWith('#') ? background : PALETTE[background];
	if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`selectionOver: no colour for background ${background}`);
	const under = hexRgb(hex);
	return '#' + SELECTION.rgb.map((v, i) => Math.round(v * SELECTION.alpha + under[i]! * (1 - SELECTION.alpha)).toString(16).padStart(2, '0')).join('');
};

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
