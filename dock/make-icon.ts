// Render an app icon from the tapir in src/ui/tapir-pixels.ts: the sprite at
// square pixels, centred on a rounded tile. Needs Google Chrome (headless),
// sips and iconutil.
//
//   release  dock/t3tui.icns and dock/icon-preview.png: the installed t3tui.app,
//            on a dark green tile
//   dev      dock/t3tui-dev.icns and dock/icon-preview-dev.png: the "t3tui dev"
//            app (dock/build-app.sh dev), on an amber tile with a DEV band, so
//            the two are told apart at a glance in the Dock and the app switcher
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TAPIR_PALETTE, TAPIR_PIXELS} from '../src/ui/tapir-pixels.ts';

// `lift` raises the tapir (in px on the 1024 canvas) to keep it clear of the band.
type Variant = {icns: string; preview: string; tile: string; edge: string; lift: number; band: {background: string; color: string} | null};
const VARIANTS: Record<string, Variant> = {
	release: {icns: 't3tui.icns', preview: 'icon-preview.png', tile: 'linear-gradient(160deg,#0b1a0b,#000 60%)', edge: '#1d3a1d', lift: 0, band: null},
	dev: {icns: 't3tui-dev.icns', preview: 'icon-preview-dev.png', tile: 'linear-gradient(160deg,#2e1d00,#000 60%)', edge: '#8a5a00', lift: 60, band: {background: '#f2a516', color: '#1a1000'}},
};
const name = process.argv[2] ?? '';
const variant = VARIANTS[name];
if (!variant) throw new Error(`usage: dock/make-icon.sh ${Object.keys(VARIANTS).join('|')} (got ${JSON.stringify(name)})`);

const here = import.meta.dirname;
const work = mkdtempSync(join(tmpdir(), 't3tui-icon-'));
const tile = {x: 100, y: 100, size: 824};
const w = TAPIR_PIXELS[0]!.length;
const h = TAPIR_PIXELS.length;
const px = Math.floor(640 / w);
const left = tile.x + Math.round((tile.size - w * px) / 2);
const top = tile.y + Math.round((tile.size - h * px) / 2) + px - variant.lift; // a touch low: the ears add visual weight up top
const cells = TAPIR_PIXELS.flatMap((row, y) =>
	[...row].map((ch, x) =>
		ch === '.' ? '' : `<div style="position:absolute;left:${left + x * px}px;top:${top + y * px}px;width:${px}px;height:${px}px;background:${TAPIR_PALETTE[ch]}"></div>`,
	),
).join('');
// The band runs across the bottom 180 px of the tile, clipped to its rounded
// corners, below the tapir's feet; the tile's edge is drawn over it so it runs
// all the way round.
const band = variant.band
	? `<div style="position:absolute;left:${tile.x}px;top:${tile.y}px;width:${tile.size}px;height:${tile.size}px;border-radius:185px;overflow:hidden"><div style="position:absolute;left:0;right:0;bottom:0;height:180px;background:${variant.band.background};color:${variant.band.color};font:900 156px/180px Helvetica,Arial,sans-serif;letter-spacing:18px;text-align:center;text-indent:18px">DEV</div></div>`
	: '';
writeFileSync(
	join(work, 'icon.html'),
	`<!doctype html><style>html,body{margin:0;width:1024px;height:1024px;background:transparent}</style>
<div style="position:absolute;left:${tile.x}px;top:${tile.y}px;width:${tile.size}px;height:${tile.size}px;border-radius:185px;background:${variant.tile}"></div>${band}${cells}<div style="position:absolute;left:${tile.x}px;top:${tile.y}px;width:${tile.size}px;height:${tile.size}px;border-radius:185px;box-shadow:0 0 0 6px ${variant.edge} inset"></div>`,
);
console.log(`make-icon: rendering the ${name} icon`);
execFileSync(
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--user-data-dir=${join(work, 'chrome')}`, '--window-size=1024,1024', `--screenshot=${join(work, 'icon.png')}`, `file://${join(work, 'icon.html')}`],
	{stdio: 'ignore', timeout: 60_000},
);
const set = join(work, 'icon.iconset');
mkdirSync(set);
for (const s of [16, 32, 128, 256, 512]) {
	execFileSync('sips', ['-z', String(s), String(s), join(work, 'icon.png'), '--out', join(set, `icon_${s}x${s}.png`)], {stdio: 'ignore'});
	execFileSync('sips', ['-z', String(s * 2), String(s * 2), join(work, 'icon.png'), '--out', join(set, `icon_${s}x${s}@2x.png`)], {stdio: 'ignore'});
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', join(here, variant.icns)]);
copyFileSync(join(work, 'icon.png'), join(here, variant.preview));
rmSync(work, {recursive: true, force: true});
console.log(`make-icon: wrote dock/${variant.icns} and dock/${variant.preview}`);
