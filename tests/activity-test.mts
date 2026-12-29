// What t3tui tells T3 about you using it: the terminal's focus reports are
// taken out of stdin before Ink reads them, and they, keys and mouse reports
// set what activity() says, with a change told straight away. And the terminal
// is asked for those reports only while it is in raw mode.
//   npx tsx tests/activity-test.mts
import {PassThrough} from 'node:stream';
import {RECENT_MS, activity, onActivityChange} from '../src/ui/activity.ts';
import {DISABLE_REPORTS, ENABLE_REPORTS, mouseStdin} from '../src/ui/mouse.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

// What the terminal is told, in order: raw mode, and what is written to it.
const told: unknown[] = [];
const source = Object.assign(new PassThrough({encoding: 'utf8'}), {
	setRawMode: (on: boolean) => {
		told.push(on);
		return source;
	},
	isTTY: true,
});
const stdin = mouseStdin(source as unknown as NodeJS.ReadStream, {write: text => told.push(text)});
eq('nothing is asked of the terminal before raw mode', told, []);
stdin.setRawMode(true);
stdin.setRawMode(false);
eq('reports are on only inside raw mode, or they would be printed on the screen', told, [true, ENABLE_REPORTS, DISABLE_REPORTS, false]);
let read = '';
stdin.on('data', (chunk: string) => (read += chunk));
let changes = 0;
onActivityChange(() => changes++);
// Sends what the terminal would and returns what Ink was given.
const send = async (text: string) => {
	read = '';
	source.write(text);
	await new Promise(resolve => setImmediate(resolve));
	return read;
};

eq('t3tui starts focused and in use, as it was just opened', activity(Date.now()), {focused: true, recentlyInteracted: true});
eq('a focus report never reaches Ink', await send('\u001b[O'), '');
eq('losing focus is told', [activity(Date.now()).focused, changes], [false, 1]);
eq('the same report twice is told once', [await send('\u001b[O'), changes], ['', 1]);
eq('keys around a focus report get through whole', await send('ab\u001b[Icd'), 'abcd');
eq('gaining focus is told', [activity(Date.now()).focused, changes], [true, 2]);
eq('arrow keys are not taken for focus reports', await send('\u001b[A\u001b[B'), '\u001b[A\u001b[B');
eq('key presses while in use are not told one by one', changes, 2);
eq('in use until RECENT_MS after the last input', [activity(Date.now() + RECENT_MS - 1000).recentlyInteracted, activity(Date.now() + RECENT_MS + 1000).recentlyInteracted], [true, false]);
// After a quiet spell, a report alone (the pointer moving over the window)
// counts as using it again, and that is told at once.
const later = Date.now() + RECENT_MS + 1000;
const realNow = Date.now;
Date.now = () => later;
eq('a mouse report never reaches Ink', await send('\u001b[<35;10;5M'), '');
Date.now = realNow;
eq('but coming back with it is told', [activity(later).recentlyInteracted, changes], [true, 3]);

if (failures) {
	console.error(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
