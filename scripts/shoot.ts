// Drive a terminal program under a pseudo-terminal, press keys, and save what
// the screen looks like as text, HTML and (optionally) PNG.
//
//   npx tsx scripts/shoot.ts --cols 120 --rows 36 --out shots/01 \
//     --steps "wait:1500 snap:start key:ctrl+k wait:300 snap:switcher" \
//     -- npx tsx src/mockups/index.tsx 1
//
// Steps: wait:<ms>  key:<name>  type:<text, _ for space>  snap:<name>
//        paste:<text, _ for space, | for a new line>  (a bracketed paste)
//        exited:<ms>  (fail unless the program has quit within ms)
//        wheel:<up|down>@<col>,<row>[*<count>]  (SGR mouse wheel reports, cells from 1)
//        click:<col>,<row>[*<count>]  (a left-button press and release, cells from 1;
//                                      a count of 2 or 3 is a double or triple click)
//        drag:<col>,<row>-<col>,<row>  (press on the first cell, move to the second with
//                                      the button held, release there)
//        press:<col>,<row>  move:<col>,<row>  release:<col>,<row>  (the three parts of a
//                                      drag on their own, so one can be held while waiting)
//        Any mouse step may start with shift+ or alt+ (the modifier held throughout).
// Options: --profile homebrew|basic  Terminal.app profile colours (default homebrew)
// Keys:  ctrl+<letter> meta+<letter> cmd+<letter> cmd+shift+<letter> (cmd is the
//        "super" modifier the t3tui app sends) esc enter tab backspace delete
//        up down left right home end opt+left opt+right opt+backspace
//        opt+enter shift+up shift+down shift+tab pgup pgdn
//
// The child sees TERM_PROGRAM=Apple_Terminal and no COLORTERM, so colour
// output is limited to 256 colours exactly as in macOS Terminal.app.

import {spawn, execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import xterm from '@xterm/headless';
import {xterm256} from '../src/ui/theme.ts';

const args = process.argv.slice(2);
const dash = args.indexOf('--');
if (dash === -1) throw new Error('shoot: put the command to run after --');
const opts = Object.fromEntries(
	args
		.slice(0, dash)
		.join(' ')
		.split(/\s(?=--)/)
		.map(s => s.replace(/^--/, '').split(/\s(.*)/s).slice(0, 2)),
) as Record<string, string>;
const command = args.slice(dash + 1).join(' ');
const cols = Number(opts['cols'] ?? 120);
const rows = Number(opts['rows'] ?? 36);
const out = resolve(opts['out'] ?? 'shots/run');
const steps = (opts['steps'] ?? 'wait:1500 snap:screen').split(/\s+/).filter(Boolean);
const png = opts['png'] !== 'no';
mkdirSync(out, {recursive: true});

const keys: Record<string, string> = {
	esc: '\x1b',
	enter: '\r',
	tab: '\t',
	'shift+tab': '\x1b[Z',
	backspace: '\x7f',
	up: '\x1b[A',
	down: '\x1b[B',
	right: '\x1b[C',
	left: '\x1b[D',
	'shift+up': '\x1b[1;2A',
	'shift+down': '\x1b[1;2B',
	pgup: '\x1b[5~',
	pgdn: '\x1b[6~',
	space: ' ',
	delete: '\x1b[3~',
	home: '\x1b[H',
	end: '\x1b[F',
	'opt+left': '\x1b[1;3D',
	'opt+right': '\x1b[1;3C',
	'opt+backspace': '\x1b\x7f',
	'opt+enter': '\x1b\r',
};
const encodeKey = (name: string): string => {
	const meta = /^meta\+(.)$/.exec(name);
	if (meta) return '\x1b' + meta[1];
	const cmd = /^cmd\+(shift\+)?([a-z0-9])$/.exec(name);
	if (cmd) return `\x1b[${cmd[2]!.charCodeAt(0)};${cmd[1] ? 10 : 9}u`;
	const ctrl = /^ctrl\+([a-z\\\]_])$/.exec(name);
	if (ctrl) return String.fromCharCode(ctrl[1]!.charCodeAt(0) & 0x1f);
	const k = keys[name];
	if (k === undefined) throw new Error(`shoot: unknown key "${name}"`);
	return k;
};

// Terminal.app's built-in 16-colour palette (profiles that don't override it,
// Homebrew included), and the default text and background of two profiles:
// Homebrew (read from this Mac's Terminal preferences) and Basic.
const base16 = [
	'#000000', '#c23621', '#25bc24', '#adad27', '#492ee1', '#d338d3', '#33bbc8', '#cbcccd',
	'#818383', '#fc391f', '#31e722', '#eaec23', '#5833ff', '#f935f8', '#14f0f0', '#e9ebeb',
];
const profiles: Record<string, {fg: string; bg: string; bold: string}> = {
	homebrew: {fg: '#28fe14', bg: '#000000', bold: '#00ff00'},
	basic: {fg: '#000000', bg: '#ffffff', bold: '#000000'},
};
const profile = profiles[opts['profile'] ?? 'homebrew'];
if (!profile) throw new Error(`shoot: unknown --profile ${opts['profile']} (have ${Object.keys(profiles).join(', ')})`);
const palette = (n: number) => (n < 16 ? base16[n]! : xterm256(n));
const DEFAULT_FG = profile.fg;
const DEFAULT_BG = profile.bg;

const term = new xterm.Terminal({cols, rows, allowProposedApi: true});
// A small Python pty bridge gives the program a real terminal of the given
// size; Node's own pipes are sockets, which BSD script(1) refuses.
const bridge = resolve(import.meta.dirname, 'ptybridge.py');
const child = spawn('uv', ['run', '--no-project', 'python', '-I', bridge, String(cols), String(rows), 'sh', '-c', `exec ${command}`], {
	stdio: ['pipe', 'pipe', 'inherit'],
	// Own process group, so the whole tree (uv, python, npx, node) can be
	// stopped at the end even if the program ignores ^C.
	detached: true,
	env: {...process.env, TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal', COLORTERM: '', FORCE_COLOR: ''},
});
const send = (s: string) => child.stdin.write(s);
child.stdout.on('data', (d: Buffer) => term.write(d));
// The emulator answers the program's terminal queries (device attributes,
// cursor position), as a real terminal would; some programs wait for them.
term.onData(d => send(d));
let exited = false;
child.on('exit', () => {
	exited = true;
});

const flush = () => new Promise<void>(r => term.write('', () => r()));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const snap = async (name: string) => {
	await flush();
	const buf = term.buffer.active;
	const text: string[] = [];
	const html: string[] = [];
	const cell = buf.getNullCell();
	for (let y = 0; y < rows; y++) {
		const line = buf.getLine(buf.viewportY + y);
		if (!line) continue;
		text.push(line.translateToString(true));
		let row = '';
		for (let x = 0; x < cols; x++) {
			line.getCell(x, cell);
			const w = cell.getWidth();
			if (w === 0) continue;
			let fg = cell.isFgDefault() ? (cell.isBold() ? profile.bold : DEFAULT_FG) : cell.isFgRGB() ? '#' + cell.getFgColor().toString(16).padStart(6, '0') : palette(cell.getFgColor());
			let bg = cell.isBgDefault() ? DEFAULT_BG : cell.isBgRGB() ? '#' + cell.getBgColor().toString(16).padStart(6, '0') : palette(cell.getBgColor());
			if (cell.isInverse()) [fg, bg] = [bg, fg];
			const style = [`color:${fg}`, `background:${bg}`];
			if (cell.isBold()) style.push('font-weight:bold');
			if (cell.isDim()) style.push('opacity:0.6');
			if (cell.isItalic()) style.push('font-style:italic');
			if (cell.isUnderline()) style.push('text-decoration:underline');
			const ch = cell.getChars() || ' ';
			// Terminals draw block elements to fill the cell exactly; a font glyph
			// doesn't, so draw ▀ ▄ █ as coloured halves instead.
			const half = ch === '▀' ? `linear-gradient(${fg} 50%, ${bg} 50%)` : ch === '▄' ? `linear-gradient(${bg} 50%, ${fg} 50%)` : ch === '█' ? fg : null;
			row += half
				? `<span style="${style.join(';')};background:${half}"> </span>`
				: `<span style="${style.join(';')}${w === 2 ? ';width:2ch' : ''}">${esc(ch)}</span>`;
		}
		html.push(`<div class="r">${row}</div>`);
	}
	writeFileSync(`${out}/${name}.txt`, text.join('\n') + '\n');
	// The raw attributes of every run of text (fg/bg as d=default, pN=palette,
	// #rrggbb; b bold, d dim, i italic, u underline, v inverse), for copying
	// another program's styling exactly.
	const attrs: string[] = [];
	for (let y = 0; y < rows; y++) {
		const line = buf.getLine(buf.viewportY + y);
		if (!line) continue;
		const runs: string[] = [];
		let key = '';
		let textRun = '';
		const colour = (isDefault: boolean, isRgb: boolean, value: number) => (isDefault ? 'd' : isRgb ? '#' + value.toString(16).padStart(6, '0') : 'p' + value);
		for (let x = 0; x < cols; x++) {
			line.getCell(x, cell);
			if (cell.getWidth() === 0) continue;
			const k = [colour(cell.isFgDefault(), cell.isFgRGB(), cell.getFgColor()), colour(cell.isBgDefault(), cell.isBgRGB(), cell.getBgColor()), (cell.isBold() ? 'b' : '') + (cell.isDim() ? 'd' : '') + (cell.isItalic() ? 'i' : '') + (cell.isUnderline() ? 'u' : '') + (cell.isInverse() ? 'v' : '')].join('/');
			if (k !== key && textRun) {
				runs.push(`[${key}]${textRun}`);
				textRun = '';
			}
			key = k;
			textRun += cell.getChars() || ' ';
		}
		if (textRun.trim() || !key.startsWith('d/d/')) runs.push(`[${key}]${textRun.trimEnd()}`);
		attrs.push(`${String(y).padStart(2)} ${runs.join('')}`);
	}
	writeFileSync(`${out}/${name}.attrs.txt`, attrs.join('\n') + '\n');
	const page = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:${DEFAULT_BG}}
.t{font:15px/19px Menlo,monospace;white-space:pre;padding:8px;width:${cols}ch}
.r{height:19px;display:flex}
.r span{display:inline-block;width:1ch;height:19px;line-height:19px}
</style><div class="t">${html.join('')}</div>`;
	const htmlPath = `${out}/${name}.html`;
	writeFileSync(htmlPath, page);
	if (png) {
		const width = Math.ceil(cols * 9.03) + 16;
		const height = rows * 19 + 16;
		const shot = () =>
			execFileSync(
				'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
				[
					'--headless=new',
					'--disable-gpu',
					'--hide-scrollbars',
					`--user-data-dir=${out}/.chrome`,
					`--window-size=${width},${height}`,
					`--screenshot=${out}/${name}.png`,
					`file://${htmlPath}`,
				],
				{stdio: 'ignore', timeout: 30_000, killSignal: 'SIGKILL'},
			);
		// Headless Chrome occasionally hangs on start-up; one retry, then fail loudly.
		try {
			shot();
		} catch (error) {
			console.log(`shoot: screenshot ${name} failed (${(error as Error).message.split('\n')[0]}), retrying once`);
			shot();
		}
	}
	console.log(`shoot: saved ${name} (${out}/${name}.${png ? 'png' : 'txt'})`);
};

const started = Date.now();
const stopTree = () => {
	if (!exited) process.kill(-child.pid!, 'SIGTERM');
};
try {
	for (const step of steps) {
		const [kind, ...rest] = step.split(':');
		const arg = rest.join(':');
		if (kind === 'exited') {
			await sleep(Number(arg || 1500));
			if (!exited) throw new Error('shoot: expected the program to have quit, but it is still running');
			console.log('shoot: program quit as expected');
			continue;
		}
		// After the program quits, the last screen can still be waited on and saved.
		if (exited && kind !== 'snap' && kind !== 'wait') throw new Error(`shoot: program exited before step "${step}"`);
		if (kind === 'wait') await sleep(Number(arg));
		else if (kind === 'key') {
			send(arg.length === 1 ? arg : encodeKey(arg));
			await sleep(120);
		} else if (kind === 'type') {
			send(arg.replace(/_/g, ' '));
			await sleep(150);
		} else if (kind === 'paste') {
			send(`\x1b[200~${arg.replace(/_/g, ' ').replace(/\|/g, '\n')}\x1b[201~`);
			await sleep(150);
		} else if (kind === 'wheel') {
			const m = /^(up|down)@(\d+),(\d+)(?:\*(\d+))?$/.exec(arg);
			if (!m) throw new Error(`shoot: bad wheel step "${step}" (want wheel:up@col,row*count)`);
			const report = `\x1b[<${m[1] === 'up' ? 64 : 65};${m[2]};${m[3]}M`;
			// Sent one report per write, as a terminal does for each notch.
			for (let i = 0; i < Number(m[4] ?? 1); i++) {
				send(report);
				await sleep(15);
			}
			await sleep(150);
		} else if (kind === 'click' || kind === 'drag' || kind === 'press' || kind === 'move' || kind === 'release') {
			// Shift and Meta (⌥) add 4 and 8 to the button number.
			const mods = /^((?:shift\+|alt\+)*)(.*)$/.exec(arg)!;
			const b = (mods[1]!.includes('shift+') ? 4 : 0) + (mods[1]!.includes('alt+') ? 8 : 0);
			const cells = mods[2]!;
			if (kind === 'drag') {
				const m = /^(\d+),(\d+)-(\d+),(\d+)$/.exec(cells);
				if (!m) throw new Error(`shoot: bad drag step "${step}" (want drag:col,row-col,row)`);
				const [x0, y0, x1, y1] = m.slice(1).map(Number) as [number, number, number, number];
				send(`\x1b[<${b};${x0};${y0}M`);
				// Movement with the button held is reported as button 32, a few cells at a time.
				for (let i = 1; i <= 4; i++) {
					send(`\x1b[<${32 + b};${Math.round(x0 + ((x1 - x0) * i) / 4)};${Math.round(y0 + ((y1 - y0) * i) / 4)}M`);
					await sleep(30);
				}
				send(`\x1b[<${b};${x1};${y1}m`);
			} else {
				const m = /^(\d+),(\d+)(?:\*(\d+))?$/.exec(cells);
				if (!m || (m[3] && kind !== 'click')) throw new Error(`shoot: bad ${kind} step "${step}" (want ${kind}:col,row${kind === 'click' ? '[*count]' : ''})`);
				const [x, y] = [m[1], m[2]];
				if (kind === 'press') send(`\x1b[<${b};${x};${y}M`);
				else if (kind === 'move') send(`\x1b[<${32 + b};${x};${y}M`);
				else if (kind === 'release') send(`\x1b[<${b};${x};${y}m`);
				else
					for (let i = 0; i < Number(m[3] ?? 1); i++) {
						send(`\x1b[<${b};${x};${y}M`);
						send(`\x1b[<${b};${x};${y}m`);
						await sleep(60);
					}
			}
			await sleep(150);
		} else if (kind === 'snap') await snap(arg);
		else throw new Error(`shoot: unknown step "${step}"`);
	}
} finally {
	// The program's own children hold our stderr open, so always stop the tree.
	stopTree();
}
console.log(`shoot: done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(0);
