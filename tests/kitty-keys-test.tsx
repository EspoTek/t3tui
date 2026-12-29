// What reaches t3tui's key handlers in the app's own window, from the bytes
// its terminal really sends: a held ⌘ shortcut acts once, a key coming up
// does nothing, and every other key t3tui uses arrives as it did before the
// kitty keyboard protocol was turned on.
//   npx tsx tests/kitty-keys-test.tsx
import {PassThrough} from 'node:stream';
import {render, useInput, type Instance, type Key} from 'ink';
import {acted} from './acted.mts';
import {until} from './until.mts';

// As in the app's window (dock/alacritty.toml sets it), so ⌘ is the
// shortcut key. launch.ts reads it when it loads, so it is set first.
process.env['T3TUI_DOCK'] = '1';
const {KITTY_KEYBOARD, createBus} = await import('../src/ui/keys.tsx');
const {mouseStdin} = await import('../src/ui/mouse.ts');
const {createEditor, handleKey} = await import('../src/ui/editor.ts');

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// Captured on 2026-12-09 on the MacBook Air (macOS) from t3tui.app's own
// Alacritty 0.17.0, with dock/alacritty.toml's key bindings and the kitty
// flags ESC [ > 3 u turns on, by pressing: ⌘S once; ⌘S held for about two
// seconds; ⌘F held for about two seconds; Esc, Shift+Tab, ⌥⌫, ⌥←, Ctrl+C;
// ↓ held for about a second; then typing ab. Each string is one read from
// the terminal, as the logger wrote it: when it came, in milliseconds, then
// the bytes as a JSON string.
const LOG = String.raw`
  2874 ms  "\u001b[115;9u"
  2890 ms  "\u001b[115;9:3u"
  4310 ms  "\u001b[115;9u"
  4810 ms  "\u001b[115;9:2u"
  4894 ms  "\u001b[115;9:2u"
  4978 ms  "\u001b[115;9:2u"
  5067 ms  "\u001b[115;9:2u"
  5150 ms  "\u001b[115;9:2u"
  5234 ms  "\u001b[115;9:2u"
  5319 ms  "\u001b[115;9:2u"
  5401 ms  "\u001b[115;9:2u"
  5484 ms  "\u001b[115;9:2u"
  5567 ms  "\u001b[115;9:2u"
  5651 ms  "\u001b[115;9:2u"
  5734 ms  "\u001b[115;9:2u"
  5817 ms  "\u001b[115;9:2u"
  5901 ms  "\u001b[115;9:2u"
  5984 ms  "\u001b[115;9:2u"
  6069 ms  "\u001b[115;9:2u"
  6151 ms  "\u001b[115;9:2u"
  6234 ms  "\u001b[115;9:2u"
  6244 ms  "\u001b[115;9:3u"
  7354 ms  "\u001b[102;9u"
  7853 ms  "\u001b[102;9:2u"
  7935 ms  "\u001b[102;9:2u"
  8017 ms  "\u001b[102;9:2u"
  8103 ms  "\u001b[102;9:2u"
  8185 ms  "\u001b[102;9:2u"
  8270 ms  "\u001b[102;9:2u"
  8354 ms  "\u001b[102;9:2u"
  8436 ms  "\u001b[102;9:2u"
  8519 ms  "\u001b[102;9:2u"
  8601 ms  "\u001b[102;9:2u"
  8686 ms  "\u001b[102;9:2u"
  8769 ms  "\u001b[102;9:2u"
  8854 ms  "\u001b[102;9:2u"
  8934 ms  "\u001b[102;9:2u"
  9018 ms  "\u001b[102;9:2u"
  9105 ms  "\u001b[102;9:2u"
  9184 ms  "\u001b[102;9:2u"
  9260 ms  "\u001b[102;9:3u"
 13163 ms  "\u001b[27u"
 13235 ms  "\u001b[27;1:3u"
 14120 ms  "\u001b[9;2u"
 20689 ms  "\u001b[127;3u"
 21727 ms  "\u001b[1;3D"
 21826 ms  "\u001b[1;3:3D"
 23975 ms  "\u001b[99;5u"
 24040 ms  "\u001b[99;5:3u"
 25189 ms  "\u001b[B"
 25690 ms  "\u001b[1;1:2B"
 25774 ms  "\u001b[1;1:2B"
 25858 ms  "\u001b[1;1:2B"
 25941 ms  "\u001b[1;1:2B"
 26024 ms  "\u001b[1;1:2B"
 26108 ms  "\u001b[1;1:2B"
 26191 ms  "\u001b[1;1:2B"
 26275 ms  "\u001b[1;1:2B"
 26359 ms  "\u001b[1;1:2B"
 26444 ms  "\u001b[1;1:2B"
 26527 ms  "\u001b[1;1:2B"
 26606 ms  "\u001b[1;1:3B"
 27328 ms  "a"
 27370 ms  "b"
 27386 ms  "\u001b[97;1:3u"
 27418 ms  "\u001b[98;1:3u"
`;
const CAPTURED = LOG.trim()
	.split('\n')
	.map(line => {
		const m = /^\s*\d+ ms {2}(".*")$/.exec(line);
		if (!m) throw new Error(`not a line of the key log: ${line}`);
		return JSON.parse(m[1]!) as string;
	});

check('the app turns on the kitty flags the capture was made with', JSON.stringify(KITTY_KEYBOARD) === JSON.stringify({mode: 'enabled', flags: ['disambiguateEscapeCodes', 'reportEventTypes']}));

// A key as a short name: its modifiers, then the key.
const nameOf = (input: string, key: Key) => {
	const mods = [key.ctrl && 'ctrl', key.meta && 'meta', key.super && 'super', key.shift && 'shift'].filter(Boolean);
	const name = key.escape ? 'esc' : key.tab ? 'tab' : key.backspace ? 'backspace' : key.leftArrow ? 'left' : key.rightArrow ? 'right' : key.upArrow ? 'up' : key.downArrow ? 'down' : key.return ? 'enter' : input;
	return [...mods, name].join('+');
};

// The app's harness (main.tsx): one useInput, reading through mouseStdin,
// handing every key to the bus. The workspace's handler records what it gets.
const {bus, dispatch} = createBus();
const got: string[] = [];
bus.register((input, key) => got.push(nameOf(input, key)), 0, false, null);
bus.onInterrupt(() => got.push('ctrl+c (quit asked)'));
const Harness = () => {
	useInput((input, key) => dispatch(input, key, () => {}));
	return null;
};
const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
const out = Object.assign(new PassThrough(), {columns: 80, rows: 20, isTTY: true});
const written: string[] = [];
out.on('data', (d: Buffer) => written.push(d.toString()));
let app!: Instance;
await acted(() => {
	app = render(<Harness />, {stdout: out as unknown as NodeJS.WriteStream, stdin: mouseStdin(source as unknown as NodeJS.ReadStream, out), patchConsole: false, exitOnCtrlC: false, kittyKeyboard: KITTY_KEYBOARD});
});
check('it asks the terminal for them', written.join('').includes('\u001b[>3u'));

for (const bytes of CAPTURED) await acted(() => source.write(bytes));
const want = [
	// ⌘S pressed once, and ⌘S held: one ⌘S each.
	'super+s',
	'super+s',
	// ⌘F held: Search opens once.
	'super+f',
	'esc',
	'shift+tab',
	'meta+backspace',
	'meta+left',
	'ctrl+c (quit asked)',
	// A held arrow repeats, as it should.
	...Array<string>(12).fill('down'),
	'a',
	'b',
];
await until(() => got.length >= want.length);
same('each key arrives once per press, a held shortcut once, a held arrow every time it repeats, and no key coming up', got, want);

// Alacritty 0.17.0 with the app's bindings under Xvfb, typing ab, then
// Super+Z and Super+Shift+Z (the Command modifier in the Mac app).
let editor = createEditor();
const values: string[] = [];
bus.register((input, key) => {
	editor = handleKey(editor, input, key, 80, values.length * 10).state;
	values.push(editor.value);
}, 0, false, null);
for (const bytes of ['a', '\x1b[97;1:3u', 'b', '\x1b[98;1:3u', '\x1f', '\x1b[122;1:3u', '\x1b[122;10u', '\x1b[122;1:3u']) await acted(() => source.write(bytes));
same('⌘Z undoes the typing and ⌘⇧Z redoes it', values, ['a', 'ab', '', 'ab']);
app.unmount();

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
