// Shifty's eye on the new-thread screen follows the mouse pointer: Tapir drawn
// through Ink at a known place, with SGR mouse reports fed in through
// mouseStdin as the terminal sends them, and the eye's two cells read back
// from a terminal. Also checks that moving with no button held is not taken
// for a drag, and that "Shifting" is one of the spinner's verbs.
//   npx tsx tests/tapir-test.tsx
import {PassThrough} from 'node:stream';
import {Box, render, type Instance} from 'ink';
import xterm from '@xterm/headless';
import {Tapir} from '../src/ui/Tapir.tsx';
import {TAPIR_EYE, TAPIR_PALETTE} from '../src/ui/tapir-pixels.ts';
import {mouseStdin, onButton, onPointer, type Button} from '../src/ui/mouse.ts';
import {copy} from '../src/ui/copy.ts';
import {acted} from './acted.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const W = 80;
const H = 20;
const TOP = 4;
const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
const chunks: string[] = [];
out.on('data', (d: Buffer) => chunks.push(d.toString()));
const at = (left: number) => (
	<Box paddingLeft={left} paddingTop={TOP}>
		<Tapir />
	</Box>
);
let left = 30;
// Each step waits for what it changed to be drawn (acted.mts).
let app!: Instance;
await acted(() => {
	app = render(at(left), {stdout: out as unknown as NodeJS.WriteStream, stdin: mouseStdin(source as unknown as NodeJS.ReadStream, out), patchConsole: false, exitOnCtrlC: false});
});
await app.waitUntilRenderFlush();

// The eye's two cells, front then back, as the colours of their lower halves
// (the eye is on the lower pixel row of its cell).
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const eye = async () => {
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	await new Promise<void>(done => term.write(chunks.join(''), done));
	const buffer = term.buffer.active;
	const line = buffer.getLine(buffer.length - H + TOP + Math.floor(TAPIR_EYE.y / 2))!;
	return [0, 1].map(i => {
		const cell = line.getCell(left + TAPIR_EYE.x + i)!;
		return cell.isBgRGB() ? hex(cell.getBgColor()) : `palette ${cell.getBgColor()}`;
	});
};
const GLINT = TAPIR_PALETTE['E']!;
const PUPIL = TAPIR_PALETTE['k']!;
const BACK = [GLINT, PUPIL];
const AHEAD = [PUPIL, GLINT];

// SGR reports count cells from 1; button 35 is moving with none held, 32
// moving with the left one held, 64 the wheel going up. A report reaches him
// through a stream a tick or two later, so the step lasts until it has (his
// listener comes before this one).
const report = async (button: number, col: number, row: number) => {
	const heard = new Promise<void>(done => {
		const stop = onPointer(() => {
			stop();
			done();
		});
	});
	await acted(async () => {
		source.write(`\u001b[<${button};${col + 1};${row + 1}M`);
		await heard;
	});
	await app.waitUntilRenderFlush();
};
const buttons: Button[] = [];
const stopButtons = onButton(b => buttons.push(b));

same('before the pointer moves, he looks as drawn, over his shoulder', await eye(), BACK);
await report(35, 2, 2);
same('pointer ahead of him (to the left): he looks ahead', await eye(), AHEAD);
await report(35, 75, 15);
same('pointer behind him (to the right): he looks back', await eye(), BACK);
await report(35, left + TAPIR_EYE.x, 0);
same('pointer over the front of his eye: ahead', await eye(), AHEAD);
await report(35, left + TAPIR_EYE.x + 1, 0);
same("pointer over the back of his eye: back", await eye(), BACK);
same('moving with no button held is not a click or a drag', buttons, []);
await report(64, 3, 10);
same('any report moves his eye, the wheel included', await eye(), AHEAD);
await report(32, 70, 3);
same('a drag moves it too', await eye(), BACK);
same('a drag is still reported as one', buttons.map(b => b.type), ['drag']);

// Moved (as a wider sidebar or window would move him), he judges the pointer
// from where he is now.
await report(35, 40, 3);
same('pointer at column 40 with him at 30: back', await eye(), BACK);
left = 45;
await acted(() => app.rerender(at(left)));
await app.waitUntilRenderFlush();
await report(35, 40, 3);
same('the same pointer with him moved to 45: ahead', await eye(), AHEAD);

stopButtons();
app.unmount();

check('"Shifting" is one of the verbs, and reads as "Shifted for …"', copy.verbs.some(([now, then]) => now === 'Shifting' && then === 'Shifted'));

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
process.exit(0);
