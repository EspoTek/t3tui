// Render dock/t3tui.icns from the tapir in src/ui/tapir-pixels.ts: the sprite
// at square pixels, centred on a dark rounded tile. Needs Google Chrome
// (headless), sips and iconutil.
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TAPIR_PALETTE, TAPIR_PIXELS} from '../src/ui/tapir-pixels.ts';

const here = import.meta.dirname;
const work = mkdtempSync(join(tmpdir(), 't3tui-icon-'));
const tile = {x: 100, y: 100, size: 824};
const w = TAPIR_PIXELS[0]!.length;
const h = TAPIR_PIXELS.length;
const px = Math.floor(640 / w);
const left = tile.x + Math.round((tile.size - w * px) / 2);
const top = tile.y + Math.round((tile.size - h * px) / 2) + px; // a touch low: the ears add visual weight up top
const cells = TAPIR_PIXELS.flatMap((row, y) =>
	[...row].map((ch, x) =>
		ch === '.' ? '' : `<div style="position:absolute;left:${left + x * px}px;top:${top + y * px}px;width:${px}px;height:${px}px;background:${TAPIR_PALETTE[ch]}"></div>`,
	),
).join('');
writeFileSync(
	join(work, 'icon.html'),
	`<!doctype html><style>html,body{margin:0;width:1024px;height:1024px;background:transparent}</style>
<div style="position:absolute;left:${tile.x}px;top:${tile.y}px;width:${tile.size}px;height:${tile.size}px;border-radius:185px;background:linear-gradient(160deg,#0b1a0b,#000 60%);box-shadow:0 0 0 6px #1d3a1d inset"></div>${cells}`,
);
console.log('make-icon: rendering');
execFileSync(
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--user-data-dir=${join(work, 'chrome')}`, '--window-size=1024,1024', `--screenshot=${join(work, 'icon.png')}`, `file://${join(work, 'icon.html')}`],
	{stdio: 'ignore', timeout: 60_000},
);
const set = join(work, 't3tui.iconset');
mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) {
	execFileSync('sips', ['-z', String(s), String(s), join(work, 'icon.png'), '--out', join(set, `icon_${s}x${s}.png`)], {stdio: 'ignore'});
	execFileSync('sips', ['-z', String(s * 2), String(s * 2), join(work, 'icon.png'), '--out', join(set, `icon_${s}x${s}@2x.png`)], {stdio: 'ignore'});
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', join(here, 't3tui.icns')]);
copyFileSync(join(work, 'icon.png'), join(here, 'icon-preview.png'));
rmSync(work, {recursive: true, force: true});
console.log('make-icon: wrote dock/t3tui.icns and dock/icon-preview.png');
