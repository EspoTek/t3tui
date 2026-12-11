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

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// Captured on 2026-12-11 from Alacritty 0.17.0 (the release t3tui.app
// ships, from Arch's package) run with dock/alacritty.toml's key bindings in
// a headless sway on omarchy, with the kitty flags ESC [ > 27 u turns on
// (KITTY_KEYBOARD), keys typed by wtype: ⌘S once; ⌘S held for about two
// seconds; ⌘F held for about two seconds; Esc, Shift+Tab, ⌥⌫, ⌥←, Ctrl+C;
// ↓ held for about a second; ab; Shift held while typing a; space, Enter,
// Backspace, Tab; then the left ⌘ and the right ⌘ pressed on their own.
// (wtype's keymap has no shifted letters, so Shift+a still types a.) Linux
// Alacritty reports ⌘ as Super, which is what the Mac's sends for ⌘. Each
// string is one read from the terminal, as the logger wrote it: when it came,
// in milliseconds, then the bytes as a JSON string.
const LOG = String.raw`
  1891 ms  "\u001b[115;9;115u"
  1893 ms  "\u001b[115;9:3u"
  2299 ms  "\u001b[115;9;115u"
  2899 ms  "\u001b[115;9:2;115u"
  2940 ms  "\u001b[115;9:2;115u"
  2980 ms  "\u001b[115;9:2;115u"
  3020 ms  "\u001b[115;9:2;115u"
  3060 ms  "\u001b[115;9:2;115u"
  3101 ms  "\u001b[115;9:2;115u"
  3141 ms  "\u001b[115;9:2;115u"
  3181 ms  "\u001b[115;9:2;115u"
  3221 ms  "\u001b[115;9:2;115u"
  3261 ms  "\u001b[115;9:2;115u"
  3301 ms  "\u001b[115;9:2;115u"
  3341 ms  "\u001b[115;9:2;115u"
  3381 ms  "\u001b[115;9:2;115u"
  3421 ms  "\u001b[115;9:2;115u"
  3461 ms  "\u001b[115;9:2;115u"
  3501 ms  "\u001b[115;9:2;115u"
  3541 ms  "\u001b[115;9:2;115u"
  3581 ms  "\u001b[115;9:2;115u"
  3622 ms  "\u001b[115;9:2;115u"
  3662 ms  "\u001b[115;9:2;115u"
  3702 ms  "\u001b[115;9:2;115u"
  3742 ms  "\u001b[115;9:2;115u"
  3782 ms  "\u001b[115;9:2;115u"
  3822 ms  "\u001b[115;9:2;115u"
  3862 ms  "\u001b[115;9:2;115u"
  3902 ms  "\u001b[115;9:2;115u"
  3942 ms  "\u001b[115;9:2;115u"
  3982 ms  "\u001b[115;9:2;115u"
  4022 ms  "\u001b[115;9:2;115u"
  4063 ms  "\u001b[115;9:2;115u"
  4103 ms  "\u001b[115;9:2;115u"
  4143 ms  "\u001b[115;9:2;115u"
  4183 ms  "\u001b[115;9:2;115u"
  4224 ms  "\u001b[115;9:2;115u"
  4264 ms  "\u001b[115;9:2;115u"
  4300 ms  "\u001b[115;9:3u"
  4704 ms  "\u001b[102;9;102u"
  5304 ms  "\u001b[102;9:2;102u"
  5345 ms  "\u001b[102;9:2;102u"
  5385 ms  "\u001b[102;9:2;102u"
  5425 ms  "\u001b[102;9:2;102u"
  5465 ms  "\u001b[102;9:2;102u"
  5505 ms  "\u001b[102;9:2;102u"
  5545 ms  "\u001b[102;9:2;102u"
  5586 ms  "\u001b[102;9:2;102u"
  5626 ms  "\u001b[102;9:2;102u"
  5666 ms  "\u001b[102;9:2;102u"
  5706 ms  "\u001b[102;9:2;102u"
  5746 ms  "\u001b[102;9:2;102u"
  5786 ms  "\u001b[102;9:2;102u"
  5826 ms  "\u001b[102;9:2;102u"
  5866 ms  "\u001b[102;9:2;102u"
  5907 ms  "\u001b[102;9:2;102u"
  5947 ms  "\u001b[102;9:2;102u"
  5987 ms  "\u001b[102;9:2;102u"
  6027 ms  "\u001b[102;9:2;102u"
  6067 ms  "\u001b[102;9:2;102u"
  6107 ms  "\u001b[102;9:2;102u"
  6147 ms  "\u001b[102;9:2;102u"
  6187 ms  "\u001b[102;9:2;102u"
  6227 ms  "\u001b[102;9:2;102u"
  6267 ms  "\u001b[102;9:2;102u"
  6307 ms  "\u001b[102;9:2;102u"
  6347 ms  "\u001b[102;9:2;102u"
  6388 ms  "\u001b[102;9:2;102u"
  6428 ms  "\u001b[102;9:2;102u"
  6468 ms  "\u001b[102;9:2;102u"
  6509 ms  "\u001b[102;9:2;102u"
  6549 ms  "\u001b[102;9:2;102u"
  6589 ms  "\u001b[102;9:2;102u"
  6629 ms  "\u001b[102;9:2;102u"
  6670 ms  "\u001b[102;9:2;102u"
  6704 ms  "\u001b[102;9:3u"
  7109 ms  "\u001b[27u"
  7111 ms  "\u001b[27;1:3u"
  7517 ms  "\u001b[9;2u"
  7520 ms  "\u001b[9;2:3u"
  7926 ms  "\u001b[127;3u"
  7928 ms  "\u001b[127;3:3u"
  8334 ms  "\u001b[1;3D"
  8336 ms  "\u001b[1;3:3D"
  8742 ms  "\u001b[99;5u"
  8744 ms  "\u001b[99;5:3u"
  9151 ms  "\u001b[B"
  9751 ms  "\u001b[1;1:2B"
  9791 ms  "\u001b[1;1:2B"
  9832 ms  "\u001b[1;1:2B"
  9872 ms  "\u001b[1;1:2B"
  9912 ms  "\u001b[1;1:2B"
  9952 ms  "\u001b[1;1:2B"
  9993 ms  "\u001b[1;1:2B"
 10033 ms  "\u001b[1;1:2B"
 10073 ms  "\u001b[1;1:2B"
 10114 ms  "\u001b[1;1:2B"
 10151 ms  "\u001b[1;1:3B"
 10555 ms  "\u001b[97;1;97u"
 10558 ms  "\u001b[97;1:3u"
 10562 ms  "\u001b[98;1;98u"
 10565 ms  "\u001b[98;1:3u"
 10971 ms  "\u001b[57441;2u"
 11171 ms  "\u001b[97;2;97u"
 11174 ms  "\u001b[97;2:3u"
 11376 ms  "\u001b[57441;1:3u"
 11781 ms  "\u001b[32;1;32u"
 11783 ms  "\u001b[32;1:3u"
 12189 ms  "\u001b[13u"
 12191 ms  "\u001b[13;1:3u"
 12597 ms  "\u001b[127u"
 12599 ms  "\u001b[127;1:3u"
 13005 ms  "\u001b[9u"
 13007 ms  "\u001b[9;1:3u"
 13414 ms  "\u001b[57444;9u"
 13714 ms  "\u001b[57444;1:3u"
 14118 ms  "\u001b[57450;9u"
 14419 ms  "\u001b[57450;1:3u"
`;
const CAPTURED = LOG.trim()
	.split('\n')
	.map(line => {
		const m = /^\s*\d+ ms {2}(".*")$/.exec(line);
		if (!m) throw new Error(`not a line of the key log: ${line}`);
		return JSON.parse(m[1]!) as string;
	});

check('the app turns on the kitty flags the capture was made with', JSON.stringify(KITTY_KEYBOARD) === JSON.stringify({mode: 'enabled', flags: ['disambiguateEscapeCodes', 'reportEventTypes', 'reportAssociatedText']}));

// A key as a short name: its modifiers, then the key.
const nameOf = (input: string, key: Key) => {
	const mods = [key.ctrl && 'ctrl', key.meta && 'meta', key.super && 'super', key.shift && 'shift'].filter(Boolean);
	// Enter's text, if any, would show after its name.
	if (key.return && input) return `enter(${JSON.stringify(input)})`;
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
	app = render(<Harness />, {stdout: out as unknown as NodeJS.WriteStream, stdin: mouseStdin(source as unknown as NodeJS.ReadStream), patchConsole: false, exitOnCtrlC: false, kittyKeyboard: KITTY_KEYBOARD});
});
check('it asks the terminal for them', written.join('').includes('\u001b[>27u'));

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
	...Array<string>(11).fill('down'),
	'a',
	'b',
	// Shift going down and coming up is no key of its own.
	'shift+a',
	' ',
	'enter',
	'backspace',
	'tab',
	// Nor is ⌘ on its own, left or right: mouse.ts takes those reports.
];
await until(() => got.length >= want.length);
same('each key arrives once per press, a held shortcut once, a held arrow every time it repeats, and no key coming up', got, want);
app.unmount();

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
