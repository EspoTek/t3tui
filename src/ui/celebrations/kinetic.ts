import {FONT, FONT_H, WORD_BOT, WORD_TOP, bannerLayout, letterColor, settledBanner, wordWidth, type BannerLayout} from './banner.ts';
import {DotField, RAMPS, glint, paintBanner, paintPlaque, type Ramp} from './fx.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, lerp, makeGrid, seededRng, type Celebration} from './types.ts';

// Kinetic typography and stage machinery: the lettering rushing in, slamming
// down or spinning on signs, and curtains, blinds and an iris uncovering it.

// The lettering as a colour per pixel (null where unlit), for the effects that
// sample it at a scale or angle instead of drawing it pixel by pixel.
const bannerMaps = new WeakMap<BannerLayout, (string | null)[]>();
const bannerMap = (layout: BannerLayout): (string | null)[] => {
	let map = bannerMaps.get(layout);
	if (!map) {
		map = Array<string | null>(layout.width * layout.height * 2).fill(null);
		for (const p of layout.pixels) map[p.py * layout.width + p.px] = p.color;
		bannerMaps.set(layout, map);
	}
	return map;
};

// A glint sweeping left to right across the lettering over `span` frames from
// `start`, or the plain colour outside that window.
const sweepGlint = (layout: BannerLayout, frame: number, start: number, span: number) => {
	const k = frame - start;
	if (k < 0 || k >= span) return undefined;
	const pos = layout.botX - 8 + (k / (span - 1)) * (wordWidth(WORD_BOT) + 16);
	return (p: Parameters<typeof glint>[0]) => glint(p, pos, 3.5, 0.6);
};

// Whether the cell at (x, y) is clear of anything drawn on the canvas, so a
// plaque cell there isn't hidden behind it.
const cellClear = (canvas: PixelCanvas, x: number, y: number): boolean => !canvas.getInt(x, y * 2) && !canvas.getInt(x, y * 2 + 1);

// ---- 7. dmd-zoom (the banner rushing out of a glowing point down a tunnel of speed lines) ----

const ZOOM_LEN = 42;
const ZOOM_ARRIVE = 22;

// How big the lettering is drawn: it comes on like something approaching at a
// steady speed, small for a long time then rushing in, overshoots a little and
// springs back to exactly full size four frames after it arrives.
const zoomScale = (frame: number): number => {
	if (frame <= ZOOM_ARRIVE) return 1 / lerp(5.5, 0.87, Math.pow(frame / ZOOM_ARRIVE, 1.1));
	const k = frame - ZOOM_ARRIVE;
	return k >= 4 ? 1 : 1 + 0.15 * Math.cos(k * 1.9) * Math.exp(-k * 0.9);
};

type Streak = {angle: number; r0: number; speed: number};

const dmdZoom: Celebration = {
	name: 'dmd-zoom',
	description: 'The banner rushes out of a glowing point down a tunnel of amber speed lines, overshoots a touch and springs back into its plaque',
	frameMs: FRAME_MS,
	length: () => ZOOM_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= ZOOM_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const map = bannerMap(layout);
		const pxH = height * 2;
		const cx = layout.botX + wordWidth(WORD_BOT) / 2;
		const cy = (layout.topPy + layout.botPy + FONT_H) / 2;
		const s = zoomScale(frame);
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// Speed lines streaming out from the centre, faster and longer as the
		// banner closes in, gone a few frames after it arrives.
		const rMax = Math.hypot(width / 2, pxH / 2) + 4;
		const fade = frame <= ZOOM_ARRIVE ? 1 : clamp(1 - (frame - ZOOM_ARRIVE) / 3, 0, 1);
		if (fade > 0) {
			const rng = seededRng(`${seed}:dmd-zoom`);
			const count = Math.max(12, Math.round(width / 3.5));
			// Mostly shallow angles, since the panel is far wider than it is tall.
			const streaks: Streak[] = Array.from({length: count}, () => ({angle: (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 1.5, r0: rng() * rMax, speed: 0.6 + rng() * 0.8}));
			const lines = new DotField(width, height);
			const t = Math.min(frame, ZOOM_ARRIVE) / ZOOM_ARRIVE;
			for (const st of streaks) {
				const travel = st.speed * (frame * 1.2 + rMax * 1.4 * t * t);
				const r = (st.r0 + travel) % rMax;
				const len = 3 + st.speed * 22 * t * t;
				const ca = Math.cos(st.angle);
				const sa = Math.sin(st.angle);
				for (let d = 0; d < len; d += 0.7) {
					const rr = r - d;
					const lx = cx + ca * rr;
					const ly = cy + sa * rr;
					// Lines start from behind the banner, not across it.
					if (Math.abs(lx - cx) < (wordWidth(WORD_BOT) / 2 + 2) * s && Math.abs(ly - cy) < (FONT_H + 3) * s) break;
					lines.max(lx, ly, fade * (1 - d / len) * (0.35 + 0.65 * t));
				}
			}
			// The glowing point the banner comes out of.
			if (s < 0.6) lines.splat(cx, cy, 2 + s * 6, 1.1 * (1 - s / 0.6));
			lines.paint(canvas, RAMPS.amber, 0.08);
		}

		if (s < 0.97) {
			// Far away: each screen pixel takes the share of the lettering it
			// covers, so the banner reads as a small glowing smudge that sharpens.
			const field = new DotField(width, height);
			const k = Math.min(4, Math.ceil(1 / s));
			const x0 = Math.floor(cx - (cx - layout.botX + 1) * s) - 1;
			const x1 = Math.ceil(cx + (layout.botX + wordWidth(WORD_BOT) - cx + 1) * s) + 1;
			const y0 = Math.max(0, Math.floor(cy - (cy - layout.topPy + 1) * s) - 1);
			const y1 = Math.min(pxH - 1, Math.ceil(cy + (layout.botPy + FONT_H - cy + 1) * s) + 1);
			const bright = 0.45 + 0.55 * s;
			for (let y = y0; y <= y1; y++) {
				for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
					let lit = 0;
					for (let i = 0; i < k; i++) {
						for (let j = 0; j < k; j++) {
							const sx = Math.floor(cx + (x + (i + 0.5) / k - cx) / s);
							const sy = Math.floor(cy + (y + (j + 0.5) / k - cy) / s);
							if (sx >= 0 && sx < width && sy >= 0 && sy < pxH && map[sy * width + sx]) lit++;
						}
					}
					if (lit) field.v[y * width + x] = (lit / (k * k)) * bright * 1.6;
				}
			}
			field.paint(canvas, RAMPS.amber, 0.1);
		} else if (s !== 1) {
			// Close to full size, overshooting: nearest pixel of the lettering,
			// which stays legible because every screen pixel looks one up.
			for (let y = 0; y < pxH; y++) {
				const sy = Math.floor(cy + (y + 0.5 - cy) / s);
				if (sy < 0 || sy >= pxH) continue;
				for (let x = 0; x < width; x++) {
					const sx = Math.floor(cx + (x + 0.5 - cx) / s);
					const col = sx >= 0 && sx < width ? map[sy * width + sx] : null;
					if (col) canvas.setInt(x, y, frame === ZOOM_ARRIVE ? DMD.bright : col);
				}
			}
		} else {
			const shine = sweepGlint(layout, frame, ZOOM_ARRIVE + 4, 6);
			paintBanner(canvas, layout, shine ?? (p => p.color));
		}

		if (frame >= ZOOM_ARRIVE) paintPlaque(grid, layout, bc => cellClear(canvas, bc.x, bc.y), frame < ZOOM_ARRIVE + 2 ? () => DMD.bright : undefined);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 8. curtain-wipe (velvet stage curtains drawn apart to either side) ----

const CURTAIN_LEN = 42;
const VELVET: Ramp = ['#1e0006', '#3a000c', '#5c0014', '#80101e', '#a8182c', '#d02c40', '#f05c6a'];

const curtainWipe: Celebration = {
	name: 'curtain-wipe',
	description: 'Crimson velvet stage curtains with gold-trimmed edges and hems rustle, draw apart to either side to uncover the lit banner, then fly up out of sight',
	frameMs: FRAME_MS,
	length: () => CURTAIN_LEN,
	frame: (frame, width, height) => {
		if (frame >= CURTAIN_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const half = width / 2;
		// The curtains part over frames 3 to 24 and gather at the sides, outside
		// the plaque, then fly up out of sight over frames 25 to 33.
		const p = easeInOutCubic(clamp((frame - 3) / 21, 0, 1));
		const lift = Math.pow(clamp((frame - 25) / 8, 0, 1), 2) * (pxH + 2);
		const gather = Math.max(3, (width - (layout.plaqueRight - layout.plaqueLeft + 1)) / 2 - 1);
		const travel = half - gather;
		// Folds are wider on a wider panel, and each is four flat bands of shade
		// (crease, body, light, sheen), so neighbouring cells share a colour
		// often enough to keep the terminal output small.
		const foldW = Math.max(10, width / 12) - 3 * p;
		// They hang from a rail, so the hem swings and the top hardly moves; the
		// swing is largest mid-draw.
		const sway = 0.7 + 2.2 * Math.sin(Math.PI * p) + 1.2 * Math.sin(Math.PI * clamp((frame - 25) / 8, 0, 1));
		const velvet = new DotField(width, height);
		const trim = new DotField(width, height);

		// Draws one pixel row of a curtain; `sy` is the row of cloth shown there,
		// which runs ahead of `py` once the curtain is flying up.
		const drape = (py: number, sy: number, edge: number, fromLeft: boolean) => {
			const shade = sy < 2 ? 0.8 : 1;
			for (let x = 0; x < width; x++) {
				// Distance into the cloth from its leading edge; the folds are
				// fixed to the cloth, so they travel with it.
				const u = fromLeft ? edge - (x + 0.5) : x + 0.5 - edge;
				if (u < 0) continue;
				const i = py * width + x;
				if (u < 1.6) {
					trim.v[i] = 0.95;
					continue;
				}
				if (sy === pxH - 1) {
					trim.v[i] = 0.7;
					continue;
				}
				const phase = ((u - 1.6) / foldW) % 1;
				velvet.v[i] = (phase < 0.35 ? 0.3 : phase < 0.62 ? 0.55 : phase < 0.86 ? 0.8 : 1) * shade;
			}
		};
		for (let py = 0; py < pxH; py++) {
			const sy = Math.round(py + lift);
			if (sy > pxH - 1) continue;
			// The sway is worked out per terminal row, so both pixels of a cell
			// break at the same place and the cell stays one solid colour.
			const cy = Math.floor(sy / 2) * 2 + 1;
			const hang = cy / (pxH - 1);
			const left = half + 0.6 - p * travel + sway * hang * Math.sin(cy * 0.3 + frame * 0.75);
			const right = half - 0.6 + p * travel + sway * hang * Math.sin(cy * 0.3 + frame * 0.75 + 1.4);
			drape(py, sy, left, true);
			drape(py, sy, right, false);
		}

		const canvas = new PixelCanvas(width, height);
		const shine = sweepGlint(layout, frame, 29, 5);
		paintBanner(canvas, layout, shine ?? (p => p.color));
		velvet.paint(canvas, VELVET, 0.02);
		trim.paint(canvas, RAMPS.amber, 0.05);

		const grid = makeGrid(width, height);
		canvas.blitTo(grid);
		paintPlaque(grid, layout, bc => !covered(velvet, bc.x, bc.y) && !covered(trim, bc.x, bc.y));
		return grid;
	},
};

// Whether anything in a field lights the cell at (x, y).
const covered = (field: DotField, x: number, y: number): boolean => field.get(x, y * 2) > 0 || field.get(x, y * 2 + 1) > 0;

// ---- 9. venetian-blinds (slats tilting open on sunlight, then the blind pulled up) ----

const BLINDS_LEN = 42;
const SLAT_PX = 4;
const CREAM: Ramp = ['#1c1a16', '#36322a', '#544e42', '#76705e', '#9a927c', '#bdb49c', '#ddd4bc'];

const venetianBlinds: Celebration = {
	name: 'venetian-blinds',
	description: 'A closed venetian blind tilts its slats open from the top down to show the banner between them, then is pulled up out of sight',
	frameMs: FRAME_MS,
	length: () => BLINDS_LEN,
	frame: (frame, width, height) => {
		if (frame >= BLINDS_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const slats = Math.ceil(pxH / SLAT_PX);
		// The blind is drawn up over frames 21 to 31, the slats closing flat
		// again as they bunch together at the top.
		const raise = easeInOutCubic(clamp((frame - 21) / 10, 0, 1));
		const blind = new DotField(width, height);
		for (let i = 0; i < slats; i++) {
			const start = 1 + i * 1.6;
			const tt = clamp((frame - start) / 11, 0, 1);
			const after = frame - start - 11;
			// Tilted near edge-on, with a little rattle once the rod stops.
			let theta = 1.38 * easeInOutCubic(tt) + (after > 0 ? 0.16 * Math.sin(after * 1.7) * Math.exp(-after * 0.55) : 0);
			theta *= 1 - raise;
			const axis = lerp(i * SLAT_PX + SLAT_PX / 2, -7 + i * 1.1, raise);
			const h = Math.max(1, SLAT_PX * Math.abs(Math.cos(theta)));
			const top = axis - h / 2;
			const first = Math.round(top);
			const end = Math.max(first + 1, Math.round(top + h));
			for (let py = Math.max(0, first); py < Math.min(pxH, end); py++) {
				// Lit from above: a tilted slat is bright on its upper face and
				// shades towards the lower edge, which is always a darker line.
				const s = clamp((py + 0.5 - top) / h, 0, 1);
				const edge = py === end - 1 && end - first >= 2;
				const v = edge ? 0.28 : 0.74 - 0.38 * s * Math.sin(theta) - 0.1 * (1 - Math.sin(theta)) * s;
				for (let x = 0; x < width; x++) blind.v[py * width + x] = v;
			}
		}

		const canvas = new PixelCanvas(width, height);
		const shine = sweepGlint(layout, frame, 29, 5);
		paintBanner(canvas, layout, shine ?? (p => p.color));
		blind.paint(canvas, CREAM, 0.02);

		const grid = makeGrid(width, height);
		canvas.blitTo(grid);
		paintPlaque(grid, layout, bc => !covered(blind, bc.x, bc.y));
		return grid;
	},
};

// ---- 10. camera-iris (six steel shutter blades swivelling open) ----

const IRIS_LEN = 42;
const IRIS_BLADES = 6;
const STEEL: Ramp = ['#161616', '#222222', '#303030', '#404040', '#565656', '#7c7c7c', '#b8b8b8', '#f0f0f0'];
const BLADE_TONE = [0.42, 0.5, 0.38, 0.47, 0.4, 0.53];

const cameraIris: Celebration = {
	name: 'camera-iris',
	description: 'Six steel shutter blades swivel open from a pinhole of warm light, turning as they go, and uncover the lit banner behind them',
	frameMs: FRAME_MS,
	length: () => IRIS_LEN,
	frame: (frame, width, height) => {
		if (frame >= IRIS_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const pxH = height * 2;
		const cx = width / 2;
		const cy = height;
		// A pinhole for three frames, then open over 27 frames to a hexagon
		// bigger than the whole panel, the blades turning as they retract.
		const open = easeInOutCubic(clamp((frame - 3) / 27, 0, 1));
		const apothem = 1.3 + open * Math.hypot(width / 2, height);
		const phi = 0.25 + open * 1.6;
		const edge = Array.from({length: IRIS_BLADES}, (_, k) => phi + (2 * Math.PI * k) / IRIS_BLADES);
		// Blades overlap like a pinwheel: each covers the slice turned a little
		// ahead of its own edge.
		const split = edge.map(a => a + 0.55);

		const blades = new DotField(width, height);
		const inside: boolean[] = Array(width * pxH).fill(false);
		for (let y = 0; y < pxH; y++) {
			for (let x = 0; x < width; x++) {
				const dx = x + 0.5 - cx;
				const dy = y + 0.5 - cy;
				let out = -Infinity;
				for (const a of edge) out = Math.max(out, dx * Math.cos(a) + dy * Math.sin(a) - apothem);
				if (out < 0) {
					inside[y * width + x] = true;
					continue;
				}
				let best = -Infinity;
				let second = -Infinity;
				let k = 0;
				for (let b = 0; b < IRIS_BLADES; b++) {
					const sc = dx * Math.cos(split[b]!) + dy * Math.sin(split[b]!);
					if (sc > best) {
						second = best;
						best = sc;
						k = b;
					} else if (sc > second) second = sc;
				}
				let v = BLADE_TONE[k]! + 0.16 * clamp(1 - out / 22, 0, 1);
				if (best - second < 0.9) v = 0.2; // the seam between two blades
				if (out < 1.1) v = 0.9; // the bright rim of the aperture
				blades.v[y * width + x] = v;
			}
		}

		const canvas = new PixelCanvas(width, height);
		// Warm light pouring through the pinhole, fading as the iris opens.
		const warm = new DotField(width, height);
		const pour = clamp(1 - open / 0.15, 0, 1);
		if (pour > 0) {
			warm.splat(cx, cy, Math.min(apothem + 3, 9), 1.3 * pour);
			for (let i = 0; i < warm.v.length; i++) if (!inside[i]) warm.v[i] = 0;
			warm.paint(canvas, RAMPS.amber, 0.08);
		}
		const shine = sweepGlint(layout, frame, 29, 5);
		paintBanner(canvas, layout, p => (inside[p.py * width + p.px] ? (shine ? shine(p) : p.color) : null));
		blades.paint(canvas, STEEL, 0.02);

		const grid = makeGrid(width, height);
		paintPlaque(grid, layout, bc => inside[bc.y * 2 * width + bc.x]! && inside[(bc.y * 2 + 1) * width + bc.x]!);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 11. typewriter-slam (letters slamming in from above and below to meet in the middle) ----

const SLAM_LEN = 42;
const SLAM_FIRST = 3; // the frame the first letter lands
const SLAM_GAP = 2; // frames between landings
const SLAM_FALL = 4; // frames a letter is in flight
const SLAM_DROP = 8; // pixels it travels

type Slam = {ch: string; line: 0 | 1; x: number; py: number; land: number};

const slamOrder = (layout: BannerLayout): Slam[] => {
	const letters: Slam[] = [];
	for (let ci = 0; ci < WORD_TOP.length; ci++) letters.push({ch: WORD_TOP[ci]!, line: 0, x: layout.topX + ci * 6, py: layout.topPy, land: 0});
	for (let ci = 0; ci < WORD_BOT.length; ci++) letters.push({ch: WORD_BOT[ci]!, line: 1, x: layout.botX + ci * 6, py: layout.botPy, land: 0});
	// Left to right across both lines, so the rhythm alternates top and bottom.
	letters.sort((a, b) => a.x - b.x || b.line - a.line);
	letters.forEach((l, i) => (l.land = SLAM_FIRST + i * SLAM_GAP));
	return letters;
};

// Draws a 5x7 glyph with each of its rows placed by `rowY` (null skips the row).
const drawGlyph = (canvas: PixelCanvas, ch: string, x: number, rowY: (gy: number) => number | null, color: (gy: number) => string) => {
	const glyph = FONT[ch];
	if (!glyph) throw new Error(`Missing 5x7 font glyph for "${ch}"`);
	for (let gy = 0; gy < FONT_H; gy++) {
		const y = rowY(gy);
		if (y === null) continue;
		for (let col = 0; col < 5; col++) if (glyph[gy]![col] === '1') canvas.set(x + col, y, color(gy));
	}
};

const typewriterSlam: Celebration = {
	name: 'typewriter-slam',
	description: 'Letters slam in turn down from above and up from below to meet in the middle, each landing with a squash, a jolt through its word and sparks and a crack of light along the seam',
	frameMs: FRAME_MS,
	length: () => SLAM_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= SLAM_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const letters = slamOrder(layout);
		const last = letters.at(-1)!.land;
		const canvas = new PixelCanvas(width, height);
		const sparks = new DotField(width, height);
		const crack = new DotField(width, height);
		const gapTop = layout.topPy + FONT_H; // the two pixel rows between the words
		const gapBot = layout.botPy - 1;
		const rng = seededRng(`${seed}:typewriter-slam`);
		const landingNow = letters.filter(l => l.land === frame);

		for (const l of letters) {
			const dir = l.line === 0 ? 1 : -1; // the top word comes down, the bottom word comes up
			const age = frame - l.land;
			// Sparks thrown out along the seam, and a crack of light racing away
			// from the impact along it, made with the same random draws every
			// frame so each burst keeps its shape.
			const row = l.line === 0 ? gapTop : gapBot;
			const burst = Array.from({length: 8}, () => ({vx: (rng() < 0.5 ? -1 : 1) * (0.8 + rng() * 2.4), vy: (rng() - 0.5) * 1.2, life: 4 + Math.floor(rng() * 3)}));
			if (age >= 0) {
				for (const b of burst) {
					if (age >= b.life) continue;
					const a = age + 1;
					sparks.max(l.x + 2.5 + b.vx * a, row + b.vy * a + 0.15 * a * a * -dir, 1 - age / b.life);
				}
				const final = l.land === last;
				const life = final ? 7 : 6;
				if (age < life) {
					const reach = (age + 1) * (final ? Math.max(9, width / 8) : Math.max(5, width / 22));
					for (const side of [-1, 1]) {
						for (let k = 0; k < 6; k++) {
							const fadeK = (1 - age / life) * (1 - k / 6) * (final ? 1 : 0.7);
							crack.max(l.x + 2.5 + side * (reach - k), row, fadeK);
							if (final) crack.max(l.x + 2.5 + side * (reach - k), row === gapTop ? gapBot : gapTop, fadeK);
						}
					}
				}
			}
			if (frame < l.land - SLAM_FALL) continue;
			if (age < 0) {
				// In flight, accelerating, with a faint streak where it just was.
				const t = (frame - (l.land - SLAM_FALL)) / SLAM_FALL;
				const off = SLAM_DROP * (1 - t * t);
				const prev = SLAM_DROP * (1 - Math.max(0, t - 1 / SLAM_FALL) ** 2);
				drawGlyph(canvas, l.ch, l.x, gy => l.py + gy - dir * prev, () => DMD.dark);
				drawGlyph(canvas, l.ch, l.x, gy => l.py + gy - dir * off, gy => letterColor(l.line, gy));
			} else if (age === 0) {
				// The impact: squashed against the gap by dropping its middle row, white hot.
				drawGlyph(canvas, l.ch, l.x, gy => (gy === 3 ? null : dir > 0 ? l.py + gy + (gy < 3 ? 1 : 0) : l.py + gy - (gy > 3 ? 1 : 0)), () => '#ffffff');
			} else {
				// Landed: the word jolts towards the gap whenever another of its letters lands.
				const jolt = landingNow.some(n => n.line === l.line && n !== l) ? dir : 0;
				drawGlyph(canvas, l.ch, l.x, gy => l.py + gy + jolt, gy => (age === 1 ? DMD.bright : letterColor(l.line, gy)));
			}
		}
		crack.paint(canvas, RAMPS.amber, 0.1);
		sparks.paint(canvas, RAMPS.amber, 0.1);

		const grid = makeGrid(width, height);
		if (frame >= last) paintPlaque(grid, layout, () => true, frame < last + 2 ? () => DMD.bright : undefined);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 12. sign-spin (each word on a sign spinning on its post until it faces front) ----

const SPIN_LEN = 42;
const SPIN_STOP: Record<0 | 1, number> = {0: 23, 1: 27};
const SPIN_TURNS: Record<0 | 1, number> = {0: 3, 1: -3.5};
const SIGN_BACK: Ramp = ['#0a3a66', '#1060a0', '#38c0f0'];
const SIGN_FRONT: Ramp = [DMD.dark, DMD.dim, DMD.deep];

// The sign's angle: it starts spinning hard and slows to a stop facing front.
// Half-turn counts end on the back, so every stop is a whole number of turns
// plus the half the starting angle makes up.
const spinAngle = (line: 0 | 1, frame: number): number => {
	const stop = SPIN_STOP[line];
	const t = clamp(frame / stop, 0, 1);
	const total = SPIN_TURNS[line] * Math.PI * 2;
	const start = Math.abs(SPIN_TURNS[line] % 1) === 0.5 ? Math.PI : 0;
	return start + total * (1 - Math.pow(1 - t, 3));
};

const signSpin: Celebration = {
	name: 'sign-spin',
	description: 'THREAD and SETTLED spin on two signs in opposite directions, flashing their mirrored backs and throwing glare across the panel, until both stop facing front',
	frameMs: FRAME_MS,
	length: () => SPIN_LEN,
	frame: (frame, width, height) => {
		if (frame >= SPIN_LEN - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const map = bannerMap(layout);
		const canvas = new PixelCanvas(width, height);
		const glare = new DotField(width, height);
		const plates = new DotField(width, height);
		const stopped = (line: 0 | 1) => frame >= SPIN_STOP[line];

		const words: {line: 0 | 1; x0: number; py: number; w: number}[] = [
			{line: 0, x0: layout.topX, py: layout.topPy, w: wordWidth(WORD_TOP)},
			{line: 1, x0: layout.botX, py: layout.botPy, w: wordWidth(WORD_BOT)},
		];
		// The sign boards (a dark plate behind each word, with a bright edge
		// when it turns side-on) go down first, the letters over them.
		const spins = words.filter(wd => !stopped(wd.line)).map(wd => ({...wd, c: Math.cos(spinAngle(wd.line, frame)), mid: wd.x0 + wd.w / 2}));
		for (const sp of spins) {
			const half = (sp.w / 2 + 1) * Math.abs(sp.c);
			for (let py = sp.py - 1; py <= sp.py + FONT_H; py++) {
				for (let x = Math.floor(sp.mid - half); x < Math.ceil(sp.mid + half); x++) plates.max(x, py, 0.16);
				if (Math.abs(sp.c) < 0.2) plates.max(sp.mid - 0.5, py, 1);
			}
			// Each time the face swings past the front it throws a streak of
			// glare along the panel at the sign's height.
			if (sp.c > 0.9) {
				const strength = (sp.c - 0.9) * 10 * (1 - frame / SPIN_STOP[sp.line]);
				const gy = sp.py + 3;
				for (let x = 0; x < width; x++) {
					const d = Math.abs(x + 0.5 - sp.mid) / (width / 2);
					glare.max(x, gy, strength * (1 - d) * 0.9);
					glare.max(x, gy + (sp.line === 0 ? -4 : 4), strength * (1 - d) * 0.35);
				}
			}
		}
		plates.paint(canvas, RAMPS.white, 0.1);
		for (const sp of spins) {
			if (Math.abs(sp.c) < 0.12) continue;
			const half = (sp.w / 2 + 1) * Math.abs(sp.c);
			const ramp = sp.c > 0 ? SIGN_FRONT : SIGN_BACK;
			const step = Math.abs(sp.c) > 0.8 ? 2 : Math.abs(sp.c) > 0.45 ? 1 : 0;
			for (let x = Math.floor(sp.mid - half); x < Math.ceil(sp.mid + half); x++) {
				// Which column of the word this screen column shows; on the back
				// (c < 0) the sign reads mirrored.
				const sx = Math.floor(sp.mid + (x + 0.5 - sp.mid) / sp.c);
				if (sx < sp.x0 || sx >= sp.x0 + sp.w) continue;
				for (let gy = 0; gy < FONT_H; gy++) {
					const col = map[(sp.py + gy) * width + sx];
					if (col) canvas.setInt(x, sp.py + gy, sp.c > 0 && step === 2 ? col : ramp[step]!);
				}
			}
		}

		const lastStop = Math.max(SPIN_STOP[0], SPIN_STOP[1]);
		const shine = sweepGlint(layout, frame, lastStop + 1, 5);
		paintBanner(canvas, layout, p => {
			if (!stopped(p.line)) return null;
			if (frame === SPIN_STOP[p.line]) return DMD.bright;
			return shine ? shine(p) : p.color;
		});
		glare.paint(canvas, RAMPS.white, 0.12);

		const grid = makeGrid(width, height);
		if (frame >= lastStop) paintPlaque(grid, layout, bc => cellClear(canvas, bc.x, bc.y), frame < lastStop + 2 ? () => DMD.bright : undefined);
		canvas.blitTo(grid);
		return grid;
	},
};

export const kineticCelebrations: Celebration[] = [dmdZoom, curtainWipe, venetianBlinds, cameraIris, typewriterSlam, signSpin];
