// The spinners turn by their own cells alone (src/ui/spinners.ts): what a
// terminal shows for them, in the colours they were drawn in, without Ink
// drawing the screen again; and that one which is covered, gone or on a screen
// Ink doesn't fill is left alone.
//   FORCE_COLOR=3 npx tsx tests/spinners-test.tsx
import {PassThrough} from 'node:stream';
import {Box, Text} from 'ink';
import xterm from '@xterm/headless';
import {SPINNER, render} from '../src/ui/spinners.ts';
import {g} from '../src/ui/theme.ts';
import {until} from './until.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};

const W = 40;
const H = 8;
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
let raw = '';
out.on('data', (d: Buffer) => {
	raw += d.toString();
	term.write(d);
});
const cell = (row: number, column: number) => term.buffer.active.getLine(row)!.getCell(column)!;
const line = (row: number) => term.buffer.active.getLine(row)!.translateToString(true);

let frames = 0;
const Screen = ({cover = false, height = H, gone = false}: {cover?: boolean; height?: number; gone?: boolean}) => (
	<Box width={W} height={height} flexDirection="column">
		<Text>first</Text>
		<Text backgroundColor="#102030">
			{'界 '}
			<Text color="#ff8800">{gone ? '-' : SPINNER.list}</Text>
			{' a thread'}
		</Text>
		<Text>
			<Text color="#d77757">{SPINNER.star}</Text> Working…
		</Text>
		{cover ? (
			<Box position="absolute" marginTop={1}>
				<Text>{'covered by this  '}</Text>
			</Box>
		) : null}
	</Box>
);
const app = render(<Screen />, {
	stdout: out as unknown as NodeJS.WriteStream,
	stdin: source as unknown as NodeJS.ReadStream,
	patchConsole: false,
	exitOnCtrlC: false,
	alternateScreen: true,
	incrementalRendering: true,
	interactive: true,
	onRender: () => frames++,
});

// Turning: every glyph of the list's spinner comes by, where it was drawn.
const seen = new Set<string>();
await until(() => {
	seen.add(cell(1, 3).getChars());
	return g.spinner.every(f => seen.has(f));
});
check('every glyph of the spinner comes by, after a character two cells wide', [...seen].every(x => x === '' || g.spinner.includes(x)), JSON.stringify([...seen]));
const star = new Set<string>();
await until(() => {
	star.add(cell(2, 0).getChars());
	return g.star.every(f => star.has(f));
});
check('and every glyph of the star', [...star].every(x => g.star.includes(x)), JSON.stringify([...star]));
check('Ink drew the screen once for all of it', frames === 1, `${frames} frames`);
const c = cell(1, 3);
check('it keeps its colour and its row’s background', c.isFgRGB() && c.getFgColor() === 0xff8800 && c.isBgRGB() && c.getBgColor() === 0x102030, `${c.getFgColor().toString(16)} on ${c.getBgColor().toString(16)}`);
check('nothing else on the row changed', line(1).startsWith('界 ') && line(1).endsWith(' a thread') && line(0) === 'first', `${line(0)} / ${line(1)}`);
check('the characters that stand for spinners never reach the terminal', !Object.values(SPINNER).some(s => raw.includes(s)));

// Covered: the popup's own characters stay, and the star goes on turning.
app.rerender(<Screen cover />);
await until(() => line(1).startsWith('covered'));
const turned = cell(2, 0).getChars();
await until(() => cell(2, 0).getChars() !== turned);
await until(() => cell(2, 0).getChars() === turned);
check('a spinner under a popup is not drawn over it', line(1).startsWith('covered by this'), line(1));

// Uncovered, it turns again, though Ink drew nothing for each turn.
app.rerender(<Screen />);
await until(() => g.spinner.includes(cell(1, 3).getChars()));
const back = cell(1, 3).getChars();
await until(() => cell(1, 3).getChars() !== back);
check('and turns again once the popup has gone', g.spinner.includes(cell(1, 3).getChars()));

app.rerender(<Screen gone />);
await until(() => cell(1, 3).getChars() === '-');
const other = cell(2, 0).getChars();
await until(() => cell(2, 0).getChars() !== other);
check('one that has stopped is gone for good', cell(1, 3).getChars() === '-', line(1));

app.unmount();
await app.waitUntilExit();
const length = raw.length;
await new Promise(done => setTimeout(done, 400));
check('nothing is written once Ink has let go of the terminal', raw.length === length, JSON.stringify(raw.slice(length)));

if (failures) console.log(`${failures} FAILED`);
process.exit(failures ? 1 : 0);
