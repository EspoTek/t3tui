import {DotField, RAMPS, glint, memo, paintPlaque, type Ramp} from './fx.ts';
import {FONT_H, WORD_BOT, bannerLayout, settledBanner, wordWidth, type BannerLayout} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutCubic, lerp, seededRng, type Celebration, type Cell, type Grid} from './types.ts';

// Celebrations that play on the words: a thread being stitched, woven or strung, and things settling.

// ---- shared helpers ----

// SETTLED is the wider word, so its columns bound the lettering; `mid` is its centre column.
const bannerSpan = (layout: BannerLayout) => {
	const w = wordWidth(WORD_BOT);
	return {left: layout.botX, right: layout.botX + w - 1, mid: layout.botX + Math.floor(w / 2)};
};

// Index of the banner pixel at each canvas pixel (row-major, -1 where there is none).
const maskCache = new WeakMap<BannerLayout, Int32Array>();
const letterMask = (layout: BannerLayout): Int32Array => {
	const hit = maskCache.get(layout);
	if (hit) return hit;
	const mask = new Int32Array(layout.width * layout.height * 2).fill(-1);
	layout.pixels.forEach((p, i) => {
		mask[p.py * layout.width + p.px] = i;
	});
	maskCache.set(layout, mask);
	return mask;
};

// The player merges neighbouring cells of the same style into one Text run, so
// a row of dots with gaps between them costs a run per dot. Filling each gap
// with a blank cell in the style of the dot before it changes nothing on screen
// and lets a row of same-coloured dots (warp threads, snowflakes) go out as one
// run. Only cells without a background colour can lend their style to a blank.
const mergeGaps = (grid: Grid): Grid => {
	for (const row of grid) {
		let style: Cell | null = null;
		for (let x = 0; x < row.length; x++) {
			const cell = row[x];
			if (cell) style = cell.bg ? null : cell;
			else if (style) row[x] = {ch: ' ', color: style.color, bold: style.bold};
		}
	}
	return grid;
};

// ---- 1. loom (a shuttle weaves the cloth row by row and the letters come out of the weave) ----

// The warp runs down the whole panel between two beams. Each pick the shuttle
// is thrown across the full width (fast off the picker, slowing into the far
// box) and lays a weft row behind it, and the reed beats the row up into the
// cloth. Where the weft crosses a letter it is gold, so the banner is woven in
// from the top a row at a time. When the last row is in, the cloth is cut free
// and unravels from both selvedges in to the middle, uncovering the plaque, and
// a glint runs across the lettering.

const LOOM_LEN = 44;
const LOOM_LEAD = 0.8; // the first pick was thrown this long before frame 0, so the shuttle is already in flight
const LOOM_PICK = 3.4; // frames per pick: the flight and the beat
const LOOM_FLIGHT = 2.6;
const SHUTTLE_HALF = 4;
// Cloth colours: the dark rib, the light rib and open warp, loose weft ends, the
// frayed edge and fresh weft, and the weft right behind the shuttle. The darks
// stay dark after Terminal.app rounds them to 256 colours.
const LOOM_CLOTHS: Ramp[] = [
	['#160416', '#3c0a46', '#5a1066', '#8a1496', '#c020c8'],
	['#040c16', '#0a144a', '#123070', '#1a60b0', '#38c0f0'],
];
const shuttleEase = (u: number): number => 1 - Math.pow(1 - clamp(u, 0, 1), 1.7);
const shuttleEaseInv = (x: number): number => 1 - Math.pow(1 - clamp(x, 0, 1), 1 / 1.7);

const loom: Celebration = {
	name: 'loom',
	description: 'A shuttle flies back and forth across the warp weaving the cloth a row at a time, the letters come out of the weave in gold thread, and the cloth unravels away from them',
	frameMs: FRAME_MS,
	length: () => LOOM_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= LOOM_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const layout = bannerLayout(width, height);
		const mask = letterMask(layout);
		const rng = seededRng(`${seed}:loom`);
		const firstDir = rng() < 0.5 ? 1 : -1;
		const cloth = LOOM_CLOTHS[Math.floor(rng() * LOOM_CLOTHS.length)]!;
		const pxH = height * 2;
		const top = layout.topPy;
		const bands = Math.ceil((layout.botPy + FONT_H - top) / 2);
		const bottom = top + bands * 2; // the first row below the cloth
		const t = frame + LOOM_LEAD; // time on the loom's clock
		const tail = t - bands * LOOM_PICK; // frames since the last row was beaten in
		const cx = (layout.plaqueLeft + layout.plaqueRight) / 2;
		// How far either side of the middle the cut cloth still reaches; each
		// row is cut a little differently so the edge is ragged.
		const unravel = tail <= 0 ? width : (width / 2 + 5) * (1 - easeInOutCubic(tail / 5.5));
		const rag = (y: number) => (tail <= 0 ? 0 : ((y * 7) % 5) - 2);
		// The last of the cloth darkens as the cut closes on the lettering, so it is
		// gone before it can clutter the letters.
		const dim = unravel > 30 ? 0 : unravel > 16 ? 1 : unravel > 6 ? 2 : 4;
		const shade = (i: number) => (i - dim >= 0 ? cloth[i - dim]! : null);
		const glintPos = tail >= 2 ? lerp(layout.botX - 10, layout.botX + 56, (tail - 2) / 5) : -99;

		const from = (k: number) => ((k % 2 === 0 ? firstDir : -firstDir) > 0 ? -SHUTTLE_HALF - 2 : width + SHUTTLE_HALF + 1);
		const kNow = Math.min(bands - 1, Math.floor(t / LOOM_PICK));
		const phNow = t - kNow * LOOM_PICK;
		const flying = tail < 0 && phNow < LOOM_FLIGHT;
		const shuttleAt = Math.round(from(kNow) + (width - 1 - 2 * from(kNow)) * shuttleEase(phNow / LOOM_FLIGHT));
		// The weft just laid glows for a short way behind the shuttle.
		const streak = Math.max(8, width * 0.12);
		const canvas = new PixelCanvas(width, height);

		for (let k = 0; k < bands; k++) {
			const a = from(k);
			const b = width - 1 - a;
			for (let r = 0; r < 2; r++) {
				const y = top + 2 * k + r;
				if (y >= pxH) continue;
				const cut = unravel + rag(y);
				for (let x = 0; x < width; x++) {
					const wovenAt = k * LOOM_PICK + LOOM_FLIGHT * shuttleEaseInv((x - a) / (b - a));
					const li = mask[y * width + x]!;
					if (t < wovenAt) {
						if (x % 2 === 0) canvas.setInt(x, y, cloth[1]!); // the warp, still open
						continue;
					}
					if (li >= 0) {
						const age = t - wovenAt;
						canvas.setInt(x, y, age < 1 ? '#ffffff' : age < 2.5 ? DMD.bright : glint(layout.pixels[li]!, glintPos, 4));
						continue;
					}
					const off = Math.abs(x - cx);
					if (off > cut) {
						// Loose weft ends hang off the ragged edge on every other row.
						if (off < cut + 3 && r === 0) canvas.setInt(x, y, shade(2));
						continue;
					}
					const behind = flying && k === kNow ? Math.abs(shuttleAt - x) : Infinity;
					if (off > cut - 1.5) canvas.setInt(x, y, shade(3));
					else if (behind < streak) canvas.setInt(x, y, cloth[behind < streak / 3 ? 4 : 3]!);
					else canvas.setInt(x, y, shade(r === 0 ? 1 : 0));
				}
			}
		}

		// The beams the warp is stretched between, cut back with the cloth.
		for (let x = 0; x < width; x++) {
			if (Math.abs(x - cx) > unravel) continue;
			const col = x % 8 === 0 ? RAMPS.amber[3]! : RAMPS.amber[1]!;
			canvas.setInt(x, top - 1, col);
			canvas.setInt(x, bottom, col);
		}

		if (tail < 0) {
			const y0 = top + 2 * kNow;
			// The reed: pulled back while the shuttle flies, then beating the row in.
			// The warp beside it in the same terminal row is hidden, so the row is
			// one even bar.
			const reedY = y0 + (flying ? 4 : 2);
			if (reedY < bottom) {
				const reedCol = flying ? RAMPS.white[2]! : RAMPS.white[4]!;
				for (let x = 0; x < width; x++) {
					canvas.setInt(x, reedY, reedCol);
					canvas.setInt(x, reedY ^ 1, null);
				}
			}
			// The shuttle, a pointed boat two pixels tall.
			if (flying) {
				for (let i = -SHUTTLE_HALF; i <= SHUTTLE_HALF; i++) {
					const tip = Math.abs(i) === SHUTTLE_HALF;
					const col = Math.abs(i) <= 1 ? RAMPS.white[6]! : RAMPS.white[4]!;
					if (!tip) canvas.setInt(shuttleAt + i, y0, col);
					canvas.setInt(shuttleAt + i, y0 + 1, tip ? RAMPS.white[3]! : col);
				}
			}
		}

		const grid = canvas.toGrid();
		if (tail >= 0) paintPlaque(grid, layout, bc => Math.abs(bc.x - cx) >= unravel - 1);
		return mergeGaps(grid);
	},
};

// ---- 2. stitch (two needles sew in from the edges, tie off in the middle and pull tight) ----

// A needle comes in from each edge running a zigzag stitch across the open
// panel, then satin-stitches the lettering column by column, every pass sewing
// the letter pixels in that column. Light runs along the thread towards each
// needle as it is drawn through. The two needles meet in the middle and tie a
// knot; pulling it tight makes the zigzags twang straight and draw in to the
// plaque's wings, while the light of the pull runs out from the knot and turns
// the coloured thread of the letters to the banner's gold.

const ST_LEN = 44;
const ST_MEET = 24; // the frame the needles meet
const ST_RAMPS: Ramp[] = [RAMPS.magenta, RAMPS.ice, RAMPS.mint];
const ST_TOP = 1;
const ST_BOT = 18;

const stitch: Celebration = {
	name: 'stitch',
	description: 'Two needles zigzag in from the edges and satin-stitch the letters in coloured thread, then tie off in the middle and pull the thread tight into gold',
	frameMs: FRAME_MS,
	length: () => ST_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= ST_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const layout = bannerLayout(width, height);
		const rng = seededRng(`${seed}:stitch`);
		const thread = ST_RAMPS[Math.floor(rng() * ST_RAMPS.length)]!;
		const zig = 5 + Math.floor(rng() * 4);
		const zigPhase = rng() * zig * 2;
		const {left, right, mid} = bannerSpan(layout);
		const flanks = [left, width - 1 - right];
		const flankTime = clamp(Math.max(...flanks) / 9, 0.6, 9);
		const satin = ST_MEET - flankTime;
		const colsL = mid - left + 1;
		const colsR = right - mid;
		const step = (c: number) => (c <= mid ? c - left : right - c);
		const colTime = (c: number) => (c <= mid ? satin / colsL : satin / colsR);
		const colStart = (c: number) => flankTime + step(c) * colTime(c);
		const down = (c: number) => step(c) % 2 === 0;
		const sewnAt = (c: number, y: number) => colStart(c) + colTime(c) * (down(c) ? (y - ST_TOP) / (ST_BOT - ST_TOP) : (ST_BOT - y) / (ST_BOT - ST_TOP));
		// The zigzag's height at a distance from the panel edge.
		const zy = (d: number) => {
			const u = (d + zigPhase) / (zig * 2);
			return ST_TOP + (ST_BOT - ST_TOP) * (1 - Math.abs(2 * (u - Math.floor(u)) - 1));
		};
		const tau = frame - ST_MEET;
		const midY = 9;
		const amp = tau < 0 ? 1 : Math.exp(-0.8 * tau) * Math.cos(2 * tau);
		const pullX = mid + 0.5;
		// The pull's light reaches the furthest bezel cell (a wing tip on a wide
		// panel) about seven frames after the knot.
		const extent = layout.cells.reduce((m, bc) => (bc.kind === 'frame' ? Math.max(m, Math.abs(bc.x - pullX)) : m), 26);
		const reach = tau < 0 ? -1 : Math.max(0, tau - 0.5) * ((extent + 6) / 7);

		const threadField = new DotField(width, height);
		const steel = new DotField(width, height);

		// The zigzag runs in from each edge, then straightens and draws in once pulled.
		const sewn = tau < 0 ? clamp((frame + 1) / (flankTime + 1), 0, 1) : 1; // already a stitch or two in on frame 0
		for (const [side, flankLen] of flanks.entries()) {
			const toX = (d: number) => (side === 0 ? d : width - 1 - d);
			const upTo = sewn * flankLen;
			const retract = tau < 2.5 ? 0 : easeOutCubic((tau - 2.5) / 3) * flankLen;
			for (let d = Math.floor(retract); d < upTo; d++) {
				const y0 = midY + (zy(d) - midY) * amp;
				const y1 = midY + (zy(d + 1) - midY) * amp;
				const drawn = 0.58 + 0.2 * Math.sin(0.5 * d - 1.6 * frame);
				const v = tau < 0 && upTo - d < 6 ? 0.95 : drawn;
				threadField.line(toX(d), y0, toX(d + 1), y1, v);
			}
		}

		// The needles: sewing machine needles pointing down, with a faint streak
		// over the stroke they make this frame.
		if (tau < 0) {
			for (const [side, flankLen] of flanks.entries()) {
				let nx: number;
				let ny: number;
				let streakFrom: number;
				if (frame < flankTime) {
					const d = sewn * flankLen;
					nx = side === 0 ? d : width - 1 - d;
					ny = zy(d);
					streakFrom = ny;
				} else {
					const cols = side === 0 ? colsL : colsR;
					const k = clamp(Math.floor((frame - flankTime) / (satin / cols)), 0, cols - 1);
					const c = side === 0 ? left + k : right - k;
					const ph = clamp((frame - colStart(c)) / colTime(c), 0, 1);
					nx = c;
					ny = down(c) ? lerp(ST_TOP, ST_BOT, ph) : lerp(ST_BOT, ST_TOP, ph);
					streakFrom = down(c) ? ST_TOP : ST_BOT;
				}
				steel.line(nx, streakFrom, nx, ny, 0.3);
				steel.line(nx, ny - 5, nx, ny - 1, 0.6);
				steel.max(nx, ny, 1);
			}
		}

		// The knot, pulled tight.
		if (tau >= 0 && tau < 5) {
			threadField.splat(pullX, midY + 0.5, 3.4 - tau * 0.45, 1.3 * (1 - tau / 5));
			if (tau < 2) steel.splat(pullX, midY + 0.5, 1.8, 1 - tau / 2);
		}

		const canvas = new PixelCanvas(width, height);
		threadField.paint(canvas, thread, 0.08);
		steel.paint(canvas, RAMPS.white, 0.08);

		// The lettering: thread colour once sewn, turning gold as the pull's light passes.
		for (const p of layout.pixels) {
			const t = sewnAt(p.px, p.py);
			if (frame < t) continue;
			const age = frame - t;
			const d = Math.abs(p.px - pullX) + Math.abs(p.py - midY - 0.5) * 0.5;
			let col: string;
			if (d < reach - 4) col = p.color;
			else if (d < reach) col = d < reach - 2 ? DMD.bright : '#ffffff';
			else col = age < 1 ? '#ffffff' : age < 2.5 ? thread[5]! : thread[4]!;
			canvas.setInt(p.px, p.py, col);
		}

		const grid = canvas.toGrid();
		if (reach > 0) paintPlaque(grid, layout, bc => Math.abs(bc.x - pullX) <= reach - 2);
		return mergeGaps(grid);
	},
};

// ---- 3. sandfall (sand pours, heaps and buries the letters, then the floor drops away) ----

// Spouts across the top pour sand onto the floor, where it heaps at its angle
// of repose, the heaps spreading and merging until the sand stands over the
// whole banner. Wherever sand comes to rest on a letter pixel it is cast there.
// Then the trapdoor floor drops open: the loose sand falls out of the panel
// under gravity and the cast letters are left standing in the plaque.

const SF_LEN = 44;
const SF_DROP = 25; // the frame the floor drops open
const SF_BURY = 19; // the frame the pour is sized to have buried the banner by
const SF_PRE = 5; // frames of pouring before the first frame, so streams are already falling
const SF_SUB = 6; // sand steps per frame (grains fall six pixels a frame)
const FILL_DEPTH = 18; // rows of sand over the floor that bury the top of THREAD
const SF_SWAY = 0.35; // radians per frame of the banner spouts' sway
// Sand by depth: the body, the layer under the surface, the surface, and grains
// on the move. Each stays a sand colour after Terminal.app rounds it to 256.
const SAND = {deep: '#7a4a10', below: '#a87a4a', surface: '#d0a868', moving: '#f0d8a8'} as const;
const UNCAST = 0x7fff; // castAt for a letter pixel no sand has rested on yet (the pre-roll frames are negative)

type SandShow = {states: Uint8Array[]; castAt: Int16Array};
const sandCache = new Map<string, SandShow>();

// Runs the falling-sand automaton from SF_PRE frames before the show up to the
// drop and records each frame: 0 empty, 1 resting sand, 2 sand that moved.
const simulateSand = (seed: string, width: number, height: number): SandShow => {
	const layout = bannerLayout(width, height);
	const mask = letterMask(layout);
	const rng = seededRng(`${seed}:sandfall`);
	const pxH = height * 2;
	const grid = new Uint8Array(width * pxH);
	const moved = new Uint8Array(width * pxH);
	const castAt = new Int16Array(layout.pixels.length).fill(UNCAST);
	const {left, right} = bannerSpan(layout);

	// Fixed spouts over the flanks, one every 16 to 22 columns, build cones there.
	type Spout = {x: number; sway: number; phase: number; start: number; rate: number};
	const spouts: Spout[] = [];
	const gap = 16 + Math.floor(rng() * 6);
	const flankSpout = (x: number) => spouts.push({x: Math.round(x), sway: 0, phase: 0, start: -SF_PRE + 1 + Math.floor(rng() * 7), rate: 0.55 + rng() * 0.3});
	for (let x = left - gap * 0.7; x > 2; x -= gap * (0.8 + rng() * 0.4)) flankSpout(x);
	const leftSpouts = spouts.length;
	for (let x = right + gap * 0.7; x < width - 3; x += gap * (0.8 + rng() * 0.4)) flankSpout(x);
	const leftFed = leftSpouts > 0;
	const rightFed = spouts.length > leftSpouts;

	// Five spouts over the banner, nine columns apart, each swaying across its
	// own nine columns so every column of the lettering is poured on and no
	// valley is left between heaps. Together they pour just enough to bury it by
	// about SF_BURY: the sand it takes to stand FILL_DEPTH deep over the
	// lettering and two rows over its top, plus the 45 degree slope on each side
	// (less of it where a flank spout is helping build it). They keep pouring
	// after that, which is the margin.
	// The end spouts feed those slopes, so they pour more.
	let volume = (right - left + 1) * (FILL_DEPTH + 2);
	for (let x = 0; x < width; x++) {
		const out = Math.max(0, left - x, x - right);
		if (out > 0) volume += Math.max(0, FILL_DEPTH - out) * ((x < left ? leftFed : rightFed) ? 0.75 : 1.25);
	}
	const share = [1.6, 1, 1, 1, 1.6];
	const perShare = volume / (share.reduce((s, v) => s + v, 0) * 2.2 * (SF_BURY + SF_PRE) * SF_SUB);
	for (let k = 0; k < 5; k++) spouts.push({x: left + 2 + 9 * k, sway: 4.5, phase: rng() * Math.PI * 2, start: -SF_PRE + Math.floor(rng() * 2), rate: perShare * share[k]!});

	const spawn = (x: number) => {
		// A grain poured onto a heap that already reaches the top rolls off
		// along the surface to the nearest open spot.
		for (let d = 0; d <= 14; d++) {
			for (const s of d === 0 ? [0] : rng() < 0.5 ? [-d, d] : [d, -d]) {
				const nx = x + s;
				if (nx >= 0 && nx < width && grid[nx] === 0) {
					grid[nx] = 1;
					moved[nx] = 1;
					return;
				}
			}
		}
	};

	const states: Uint8Array[] = [];
	for (let f = -SF_PRE; f < SF_DROP; f++) {
		moved.fill(0);
		for (let s = 0; s < SF_SUB; s++) {
			// The spouts pour until just before the floor drops; once the banner is
			// buried the extra sand runs off down the slopes.
			if (f < SF_DROP - 1) {
				for (const sp of spouts) {
					if (f < sp.start) continue;
					const x = Math.round(sp.x + sp.sway * Math.sin(SF_SWAY * (f + s / SF_SUB) + sp.phase));
					for (const dx of [-1, 0, 1]) if (rng() < sp.rate * (dx === 0 ? 1 : 0.6)) spawn(x + dx);
				}
			}
			// Bottom-up, so a grain moves at most one step per pass; alternate
			// the scan direction so heaps don't lean one way.
			const ltr = (f * SF_SUB + s) % 2 === 0;
			for (let y = pxH - 2; y >= 0; y--) {
				for (let i = 0; i < width; i++) {
					const x = ltr ? i : width - 1 - i;
					const idx = y * width + x;
					if (grid[idx] !== 1) continue;
					const below = idx + width;
					let to = -1;
					if (grid[below] === 0) to = below;
					else {
						const first = rng() < 0.5 ? -1 : 1;
						for (const dx of [first, -first]) {
							const nx = x + dx;
							if (nx >= 0 && nx < width && grid[below + dx] === 0 && grid[idx + dx] === 0) {
								to = below + dx;
								break;
							}
						}
					}
					if (to >= 0) {
						grid[to] = 1;
						grid[idx] = 0;
						moved[to] = 1;
						moved[idx] = 0;
					}
				}
			}
		}
		const state = new Uint8Array(width * pxH);
		for (let i = 0; i < state.length; i++) {
			if (grid[i] === 0) continue;
			state[i] = moved[i] ? 2 : 1;
			const li = mask[i]!;
			if (li >= 0 && state[i] === 1 && castAt[li] === UNCAST) castAt[li] = f;
		}
		states.push(state);
	}
	const missed = castAt.indexOf(UNCAST);
	if (missed >= 0) throw new Error(`sandfall: the sand never buried banner pixel ${missed} at ${width}x${height} for seed "${seed}"`);
	return {states, castAt};
};

const sandfall: Celebration = {
	name: 'sandfall',
	description: 'Sand pours from spouts across the top and heaps up over the hidden letters, then the floor drops open and the loose sand falls away, leaving the banner cast in it',
	frameMs: FRAME_MS,
	length: () => SF_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= SF_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const layout = bannerLayout(width, height);
		const show = memo(sandCache, `${seed}:${width}x${height}`, () => simulateSand(seed, width, height));
		const pxH = height * 2;
		const canvas = new PixelCanvas(width, height);
		const state = show.states[Math.min(frame, SF_DROP - 1) + SF_PRE]!;
		const fallTau = frame - SF_DROP + 1;
		const fall = fallTau <= 0 ? 0 : Math.round(0.9 * fallTau * fallTau + 0.6 * fallTau);

		// The sand, shaded by depth below its surface. Once the floor drops the
		// whole mass falls, while the sand cast into the letters stays put.
		for (let x = 0; x < width; x++) {
			let depth = 0;
			for (let y = 0; y < pxH; y++) {
				const s = state[y * width + x]!;
				if (s === 0) {
					depth = 0;
					continue;
				}
				const col = s === 2 ? SAND.moving : depth === 0 ? SAND.surface : depth === 1 ? SAND.below : SAND.deep;
				if (s === 1) depth++;
				canvas.setInt(x, y + fall, col);
			}
		}

		const tail = frame - (SF_DROP + 3);
		const glintPos = tail >= 0 ? lerp(layout.botX - 10, layout.botX + 56, tail / 5.5) : -99;
		for (const [li, p] of layout.pixels.entries()) {
			const at = show.castAt[li]!;
			if (frame < at) continue;
			canvas.setInt(p.px, p.py, frame - at < 2 ? DMD.bright : glint(p, glintPos, 4));
		}

		const grid = canvas.toGrid();
		if (fallTau > 1) {
			const reach = (fallTau - 1) * 10;
			const cx = (layout.plaqueLeft + layout.plaqueRight) / 2;
			paintPlaque(grid, layout, bc => Math.abs(bc.x - cx) <= reach);
		}
		return mergeGaps(grid);
	},
};

// ---- 4. snowfall (flakes drift down and frost the letters from their tops, then the sign warms and thaws) ----

// Snow falls across the whole panel on a seeded wind and builds up on the
// ground. Flakes that reach the hidden letters stick to the first bare pixel of
// their column and the frost creeps a pixel or two down the stroke, so every
// letter frosts over from its top. Then the sign warms from the middle out:
// the frost melts into the banner's amber, the flakes in the air and the snow on
// the ground melt as the warmth reaches them, and the last meltwater drips off
// the letters into the hold.

const SN_LEN = 44;
const SN_THAW = 27;

type Flake = {x: number; y: number; t: number; v: number; sway: number; phase: number};
type SnowShow = {letters: Flake[]; frostAt: Float32Array; drift: Flake[]; ground: {x: number; t: number}[]; drips: number[]; wind: number};
const snowCache = new Map<string, SnowShow>();

const planSnow = (seed: string, width: number, height: number): SnowShow => {
	const layout = bannerLayout(width, height);
	const mask = letterMask(layout);
	const rng = seededRng(`${seed}:snowfall`);
	const pxH = height * 2;
	const wind = (rng() - 0.5) * 0.8;

	// Frost each column from the top: a flake lands on the first bare pixel and
	// the frost creeps down one or two more pixels of the same stroke.
	const byColumn = new Map<number, number[]>();
	layout.pixels.forEach((p, i) => {
		const list = byColumn.get(p.px) ?? [];
		list.push(i);
		byColumn.set(p.px, list);
	});
	const letters: Flake[] = [];
	const frostAt = new Float32Array(layout.pixels.length).fill(Infinity);
	for (const list of byColumn.values()) {
		list.sort((a, b) => layout.pixels[a]!.py - layout.pixels[b]!.py);
		const start = 1 + rng() * 6;
		const span = 17 + rng() * 2;
		let last = -Infinity;
		for (let j = 0; j < list.length; ) {
			const p = layout.pixels[list[j]!]!;
			const t = Math.max(last + 1.2, start + (j / list.length) * span + rng() * 1.2);
			last = t;
			letters.push({x: p.px, y: p.py, t, v: 1.2 + rng() * 0.6, sway: 0.6 + rng() * 1.2, phase: rng() * Math.PI * 2});
			const run = 2 + (rng() < 0.4 ? 1 : 0);
			let k = 0;
			while (k < run && j < list.length) {
				const q = layout.pixels[list[j]!]!;
				if (k > 0 && q.py !== layout.pixels[list[j - 1]!]!.py + 1) break;
				frostAt[list[j]!] = t + k * 0.5;
				k++;
				j++;
			}
		}
	}

	// Snow over the whole panel, about 0.42 flakes per column in the air at once.
	const drift: Flake[] = [];
	const span = SN_THAW + 22;
	const count = Math.round((width * 0.42 * span) / 16);
	for (let i = 0; i < count; i++) {
		const v = 0.9 + rng() * 0.7;
		drift.push({x: rng() * (width + 24) - 12 - wind * 10, y: -1, t: -16 + rng() * span, v, sway: 0.5 + rng() * 1.2, phase: rng() * Math.PI * 2});
	}
	const ground = drift
		.map(fl => {
			const age = pxH / fl.v;
			return {x: Math.round(fl.x + wind * age + fl.sway * Math.sin(fl.phase + 0.45 * (fl.t + age))), t: fl.t + age};
		})
		.filter(g => g.x >= 0 && g.x < width)
		.sort((a, b) => a.t - b.t);

	// Meltwater drips from some of the pixels at the bottoms of strokes.
	const drips: number[] = [];
	layout.pixels.forEach((p, i) => {
		if (p.glyphRow === FONT_H - 1 && mask[(p.py + 1) * width + p.px]! < 0 && rng() < 0.3) drips.push(i);
	});
	return {letters, frostAt, drift, ground, drips, wind};
};

const snowfall: Celebration = {
	name: 'snowfall',
	description: 'Snow drifts down across the panel and frosts the hidden letters from their tops, then the sign warms from the middle and the frost melts into the amber banner',
	frameMs: FRAME_MS,
	length: () => SN_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= SN_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const layout = bannerLayout(width, height);
		const show = memo(snowCache, `${seed}:${width}x${height}`, () => planSnow(seed, width, height));
		const pxH = height * 2;
		const cx = (layout.plaqueLeft + layout.plaqueRight) / 2;
		const tau = frame - SN_THAW;
		const speed = (Math.max(width / 2, 30) + 4) / 6;
		const reach = tau < 0 ? -1 : tau * speed;
		const warm = (x: number) => Math.abs(x - cx) < reach;

		const canvas = new PixelCanvas(width, height);
		const flakeCol = RAMPS.white[6]!;

		// Snow on the ground, piling up to two pixels deep where flakes have landed.
		const depth = new Uint8Array(width);
		for (const g of show.ground) {
			if (g.t > frame) break;
			const d = depth[g.x]!;
			if (d >= 2) continue;
			depth[g.x] = d + 1;
			if (!warm(g.x)) canvas.setInt(g.x, pxH - 1 - d, d === 0 ? RAMPS.white[4]! : RAMPS.white[5]!);
		}

		// Drifting flakes.
		for (const fl of show.drift) {
			const age = frame - fl.t;
			if (age < 0) continue;
			const y = -1 + fl.v * age;
			if (y >= pxH - 1) continue;
			const x = fl.x + show.wind * age + fl.sway * Math.sin(fl.phase + 0.45 * frame);
			if (!warm(x)) canvas.set(x, y, flakeCol);
		}

		// Flakes on their way to the letters.
		for (const fl of show.letters) {
			const dt = fl.t - frame;
			if (dt <= 0) continue;
			const y = fl.y - fl.v * dt;
			if (y < -1) continue;
			canvas.set(fl.x - show.wind * dt + fl.sway * Math.sin(fl.phase + 0.45 * frame) * Math.min(1, dt / 5), y, flakeCol);
		}

		// Meltwater dripping off the warmed strokes.
		for (const li of show.drips) {
			const p = layout.pixels[li]!;
			const since = tau - Math.abs(p.px - cx) / speed - 1 - (li % 3) * 0.7;
			if (since < 0) continue;
			const y = p.py + 1 + 1.4 * since;
			if (y < p.py + 4) canvas.set(p.px, y, RAMPS.ice[4]!);
		}

		for (const [li, p] of layout.pixels.entries()) {
			const at = show.frostAt[li]!;
			if (frame < at) continue;
			const d = Math.abs(p.px - cx);
			let col: string;
			if (d < reach - 3) col = p.color;
			else if (d < reach) col = DMD.bright;
			else col = frame - at < 1.5 ? '#ffffff' : RAMPS.ice[5]!;
			canvas.setInt(p.px, p.py, col);
		}

		const grid = canvas.toGrid();
		if (reach > 0) paintPlaque(grid, layout, bc => Math.abs(bc.x - cx) <= reach - 2);
		return mergeGaps(grid);
	},
};

// ---- 5. cats-cradle (the banner drops into a cradle of threads and bounces until it settles) ----

// The plaque hangs in a cat's cradle of elastic threads strung to both edges of
// the panel, crossing on the way. It is let go from above, falls, stretches the
// threads and bounces on them as an underdamped spring, each swing smaller,
// until it comes to rest where the banner sits. The threads brighten as they
// stretch and bow behind the plaque when it moves fast. At rest they are let
// go at the edges and snap back into the plaque, whose bezel lights up from its
// sides.

const CC_LEN = 44;
const CC_CALM = 22; // from here the swing is eased to rest by CC_REST
const CC_REST = 28;
const CC_RAMPS: Ramp[] = [RAMPS.ice, RAMPS.magenta, RAMPS.mint];
const CC_THREADS = 5;

const catsCradle: Celebration = {
	name: 'cats-cradle',
	description: 'The plaque drops into a cradle of elastic threads strung across the panel and bounces on them, each bounce smaller, until it settles and the threads let go',
	frameMs: FRAME_MS,
	length: () => CC_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= CC_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const layout = bannerLayout(width, height);
		const rng = seededRng(`${seed}:cats-cradle`);
		const thread = CC_RAMPS[Math.floor(rng() * CC_RAMPS.length)]!;
		const amp = 13 + rng() * 3;
		const zeta = 0.11 + rng() * 0.03;
		const omega = (2 * Math.PI) / (8.4 + rng() * 1.2);
		const pitch = Array.from({length: CC_THREADS * 2}, () => 1.3 + rng() * 0.7);
		const pxH = height * 2;

		// An underdamped spring let go from rest `amp` pixels above where it settles.
		const wd = omega * Math.sqrt(1 - zeta * zeta);
		const spring = (t: number) => {
			const calm = 1 - easeInOutCubic((t - 1 - CC_CALM) / (CC_REST - CC_CALM));
			return -amp * calm * Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
		};
		const t = frame + 1;
		const yOff = spring(t);
		const vel = spring(t + 0.5) - spring(t - 0.5);
		const dy = Math.round(yOff);
		const tau = frame - CC_REST;

		const field = new DotField(width, height);
		const canvas = new PixelCanvas(width, height);
		const {plaqueLeft, plaqueRight} = layout;
		const railTop = 1;
		const railBot = pxH - 2;

		// The threads: from anchors spread down each edge of the panel to the
		// plaque's side, top anchors to bottom corners so they cross.
		for (const side of [0, 1]) {
			const ax = side === 0 ? 0 : width - 1;
			const bx = side === 0 ? plaqueLeft : plaqueRight;
			if (Math.abs(bx - ax) < 2) continue;
			for (let i = 0; i < CC_THREADS; i++) {
				// Let go one after another, each free end whips back to the plaque.
				const s0 = tau < 0 ? 0 : clamp(((tau - 0.35 * i) / 2.6) ** 2, 0, 1);
				if (s0 >= 1) continue;
				const ay = (i * (pxH - 1)) / (CC_THREADS - 1);
				const by0 = railTop + ((CC_THREADS - 1 - i) * (railBot - railTop)) / (CC_THREADS - 1);
				const by = by0 + yOff;
				const rest = Math.hypot(bx - ax, by0 - ay);
				const len = Math.hypot(bx - ax, by - ay);
				const v = 0.45 + 0.5 * clamp((len - rest) / 5, 0, 1);
				// Each thread bows behind the moving plaque and keeps twanging at its
				// own pitch, dying away more slowly than the bounce.
				const twang = 0.15 * amp * Math.exp(-0.6 * zeta * omega * t) * Math.sin(pitch[side * CC_THREADS + i]! * t + i * 1.7);
				const bow = twang - 0.35 * vel;
				const at = (s: number) => [lerp(ax, bx, s), lerp(ay, by, s) + bow * Math.sin(Math.PI * s)] as const;
				const segs = 10;
				for (let k = 0; k < segs; k++) {
					const sa = lerp(s0, 1, k / segs);
					const sb = lerp(s0, 1, (k + 1) / segs);
					const [x0, y0] = at(sa);
					const [x1, y1] = at(sb);
					field.line(x0, y0, x1, y1, v);
				}
			}
		}
		field.paint(canvas, thread, 0.08);

		// While it bounces, the plaque's bezel is drawn in pixels so it can move a
		// pixel at a time: dotted rails with amber pips and dotted side posts.
		if (tau < 0) {
			for (let x = plaqueLeft; x <= plaqueRight; x++) {
				const dist = Math.min(x - plaqueLeft, plaqueRight - x);
				if (dist % 2 !== 0) continue;
				const col = dist === 0 ? DMD.gold : dist % 4 === 0 ? DMD.amber : RAMPS.amber[2]!;
				canvas.set(x, railTop + dy, col);
				canvas.set(x, railBot + dy, col);
			}
			for (let y = railTop + 2; y <= railBot - 2; y += 2) {
				canvas.set(plaqueLeft, y + dy, RAMPS.amber[2]!);
				canvas.set(plaqueRight, y + dy, RAMPS.amber[2]!);
			}
		}
		const glintPos = tau >= 2 ? lerp(layout.botX - 10, layout.botX + 56, (tau - 2) / 5) : -99;
		for (const p of layout.pixels) canvas.set(p.px, p.py + dy, glint(p, glintPos, 4));

		const grid = canvas.toGrid();
		// The bezel lights from the side posts as the threads snap back into them.
		if (tau >= 0) paintPlaque(grid, layout, bc => Math.min(Math.abs(bc.x - plaqueLeft), Math.abs(bc.x - plaqueRight)) <= tau * 8 + 1);
		return mergeGaps(grid);
	},
};

export const wordplayCelebrations: Celebration[] = [loom, stitch, sandfall, snowfall, catsCradle];
