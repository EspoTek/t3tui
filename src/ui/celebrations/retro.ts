import {bannerLayout, settledBanner} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutCubic, lerp, makeGrid, put, putInt, seededRng, type Celebration} from './types.ts';

// Arcade, audio and generative pattern animations: spectrum equalizer, twin
// rocket flyby, confetti cannons, sine plasma, checkerboard dissolve and magnetic pixel swarm.

// ---- 25. equalizer (pumping audio VU-meter bars sculpting into the banner) ----

const equalizer: Celebration = {
	name: 'equalizer',
	description: 'Spectrum-analyser bars bounce across the display in green, gold and crimson before sculpting into the banner',
	frameMs: FRAME_MS,
	length: () => 41,
	frame: (frame, width, height, seed) => {
		const total = 41;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:eq`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const morphStart = animEnd - 11;
		const grid = makeGrid(width, height);

		const barW = 2;
		const barCount = Math.ceil(width / (barW + 1));
		const phases = Array.from({length: barCount}, () => rng() * Math.PI * 2);

		if (frame < animEnd - 3) {
			const decay = frame < morphStart ? 1 : 1 - (frame - morphStart) / (animEnd - 3 - morphStart);
			for (let b = 0; b < barCount; b++) {
				const bx = b * (barW + 1);
				const beat = 0.5 + 0.5 * Math.sin(frame * 0.75 + phases[b]!);
				const wave = 0.5 + 0.5 * Math.cos(b * 0.45 - frame * 0.4);
				const barH = Math.max(1, Math.round((beat * 0.65 + wave * 0.35) * height * decay));
				for (let h = 0; h < barH; h++) {
					const y = height - 1 - h;
					const ratio = h / Math.max(1, height - 1);
					const color = ratio > 0.72 ? '#ff4d6d' : ratio > 0.42 ? DMD.gold : '#38d96c';
					const ch = h === barH - 1 ? '▀' : '▓';
					for (let dx = 0; dx < barW; dx++) putInt(grid, bx + dx, y, {ch, color});
				}
			}
		}

		// Banner illuminates upward out of the pumping spectrum.
		if (frame >= 7) {
			const reveal = easeOutCubic(clamp((frame - 7) / (animEnd - 11), 0, 1));
			const minY = height - reveal * (height + 1);
			for (const bc of layout.cells) {
				if (bc.y >= minY) putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		return grid;
	},
};

// ---- 26. rocket-flyby (twin retro rockets roaring across both lines) ----

const rocketFlyby: Celebration = {
	name: 'rocket-flyby',
	description: 'Two retro rockets roar across the upper and lower halves in opposite directions, unveiling each word in their exhaust',
	frameMs: FRAME_MS,
	length: () => 43,
	frame: (frame, width, height) => {
		const total = 43;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);

		// Upper rocket flies left-to-right on frames 0..21; lower flies right-to-left on frames 11..33.
		const topP = clamp(frame / 21, 0, 1);
		const botP = clamp((frame - 10) / 21, 0, 1);
		const topRocketX = Math.round(lerp(2, width + 8, topP));
		const botRocketX = Math.round(lerp(width + 4, -8, botP));

		const midRow = Math.floor(height / 2);
		for (const bc of layout.cells) {
			const inTop = bc.y < midRow;
			const revealed = inTop ? bc.x < topRocketX - 3 : frame >= 10 && bc.x > botRocketX + 3;
			if (revealed || frame >= animEnd - 3) putInt(grid, bc.x, bc.y, bc.cell);
		}

		// Draw upper rocket flying right:  ···░▒▓═██►
		if (topRocketX >= -4 && topRocketX < width + 8 && frame < animEnd - 3) {
			const ry = 2;
			putInt(grid, topRocketX, ry, {ch: '►', color: '#ffffff', bold: true});
			putInt(grid, topRocketX - 1, ry, {ch: '█', color: '#ff4d6d', bold: true});
			putInt(grid, topRocketX - 2, ry, {ch: '█', color: '#e9ecef'});
			putInt(grid, topRocketX - 2, ry - 1, {ch: '▄', color: '#ff4d6d'});
			putInt(grid, topRocketX - 2, ry + 1, {ch: '▀', color: '#ff4d6d'});
			const exhaust = ['▓', '▒', '░', '·', '·'];
			const eColors = [DMD.bright, DMD.gold, DMD.orange, '#ff4d6d', DMD.dim];
			for (let t = 0; t < exhaust.length; t++) {
				putInt(grid, topRocketX - 3 - t, ry + ((frame + t) % 3 === 0 ? 1 : 0) - ((frame + t) % 5 === 0 ? 1 : 0), {ch: exhaust[t]!, color: eColors[t]!});
			}
		}

		// Draw lower rocket flying left:  ◄██═▓▒░···
		if (frame >= 10 && botRocketX >= -8 && botRocketX < width + 4 && frame < animEnd - 2) {
			const ry = Math.min(height - 2, 7);
			putInt(grid, botRocketX, ry, {ch: '◄', color: '#ffffff', bold: true});
			putInt(grid, botRocketX + 1, ry, {ch: '█', color: '#38f2ff', bold: true});
			putInt(grid, botRocketX + 2, ry, {ch: '█', color: '#e9ecef'});
			putInt(grid, botRocketX + 2, ry - 1, {ch: '▄', color: '#38f2ff'});
			putInt(grid, botRocketX + 2, ry + 1, {ch: '▀', color: '#38f2ff'});
			const exhaust = ['▓', '▒', '░', '·', '·'];
			const eColors = [DMD.bright, DMD.gold, DMD.orange, '#38f2ff', DMD.dim];
			for (let t = 0; t < exhaust.length; t++) {
				putInt(grid, botRocketX + 3 + t, ry + ((frame + t) % 3 === 0 ? -1 : 0), {ch: exhaust[t]!, color: eColors[t]!});
			}
		}

		return grid;
	},
};

// ---- 27. confetti-cannon (twin corner party cannons showering colourful confetti) ----

const CONFETTI_GLYPHS = ['✦', '✶', '✳', '✢', '✽', '•', '▀', '▄', '◆'];
const CONFETTI_COLORS = ['#ff4d6d', DMD.gold, '#38f2ff', '#7cff6b', '#c77dff', '#ff9e00', '#ffffff'];

const confettiCannon: Celebration = {
	name: 'confetti-cannon',
	description: 'Twin corner cannons fire arcs of colourful confetti that drift gently over the emerging banner',
	frameMs: FRAME_MS,
	length: () => 44,
	frame: (frame, width, height, seed) => {
		const total = 44;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:confetti`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);

		// Banner pops in brightly once the cannon bursts reach the apex.
		if (frame >= 7) {
			const p = easeOutCubic(clamp((frame - 7) / (animEnd - 13), 0, 1));
			const revealHalf = p * (width / 2 + 2);
			const cx = width / 2;
			for (const bc of layout.cells) {
				if (Math.abs(bc.x - cx) <= revealHalf) putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		// Parabolic confetti particles launched from bottom-left and bottom-right corners.
		const count = Math.min(64, Math.max(32, Math.floor(width * 0.55)));
		if (frame < animEnd - 2) {
			for (let i = 0; i < count; i++) {
				const fromLeft = i % 2 === 0;
				const delay = i < 6 ? 0 : Math.floor(rng() * 5);
				const t = frame - delay;
				if (t < 0) continue;
				const vx = (fromLeft ? 1 : -1) * (1.2 + rng() * (width * 0.045));
				const vy = -(1.15 + rng() * 0.95);
				const gravity = 0.085 + rng() * 0.035;
				const x = (fromLeft ? 1 : width - 2) + vx * t;
				const y = height - 1 + vy * t + 0.5 * gravity * t * t;
				const glyph = CONFETTI_GLYPHS[(i + Math.floor(t / 2)) % CONFETTI_GLYPHS.length]!;
				const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length]!;
				// Let the banner text remain legible once settled in the last few frames.
				const ix = Math.round(x);
				const iy = Math.round(y);
				if (frame >= animEnd - 7 && layout.grid[iy]?.[ix]) continue;
				putInt(grid, ix, iy, {ch: glyph, color, bold: t < 6});
			}
		}

		return grid;
	},
};

// ---- 28. plasma-wave (demoscene sine plasma parting to reveal the banner) ----

const plasmaWave: Celebration = {
	name: 'plasma-wave',
	description: 'Swirling demoscene plasma bands in violet, cyan and gold wash across the screen and part around the banner',
	frameMs: FRAME_MS,
	length: () => 42,
	frame: (frame, width, height) => {
		const total = 42;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);
		const cx = (width - 1) / 2;
		const cy = (height - 1) / 2;

		const clearP = easeInOutCubic(clamp((frame - 9) / (animEnd - 12), 0, 1));
		const clearRadius = clearP * (Math.hypot(cx, cy * 2.2) + 5);
		const shades = ['·', '░', '▒', '▓', '█'];
		const colors = ['#3c096c', '#7b2cbf', '#f72585', '#4cc9f0', DMD.gold];

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const d = Math.hypot(x - cx, (y - cy) * 2.2);
				if (d < clearRadius) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, bc);
					continue;
				}
				const v = Math.sin(x * 0.16 + frame * 0.35) + Math.sin(y * 0.55 - frame * 0.28) + Math.sin((x + y * 2) * 0.12 + frame * 0.22);
				const norm = clamp((v + 3) / 6, 0, 0.999);
				const idx = Math.floor(norm * shades.length);
				putInt(grid, x, y, {ch: shades[idx]!, color: colors[idx]!});
			}
		}

		return grid;
	},
};

// ---- 29. checker-dissolve (alternating gold and cobalt tiles flipping into the banner) ----

const checkerDissolve: Celebration = {
	name: 'checker-dissolve',
	description: 'Alternating gold and cobalt arcade tiles sweep outward in a radial checkerboard and flip into the banner',
	frameMs: FRAME_MS,
	length: () => 39,
	frame: (frame, width, height) => {
		const total = 39;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);
		const cx = width / 2;
		const cy = height / 2;
		const maxDist = Math.hypot(cx, cy * 2.1);

		const wave = (frame / (animEnd - 5)) * (maxDist + 16);

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const tileX = Math.floor(x / 3);
				const parity = (tileX + y) % 2;
				const dist = Math.hypot(x - cx, (y - cy) * 2.1) + parity * 5;
				const delta = wave - dist;
				if (delta >= 6 || frame >= animEnd - 3) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, bc);
				} else if (delta >= 0) {
					const ch = delta < 2 ? '█' : delta < 4 ? '▓' : '░';
					const color = parity === 0 ? DMD.gold : '#4361ee';
					putInt(grid, x, y, {ch, color, bold: delta < 2});
				} else if (frame < animEnd - 8) {
					putInt(grid, x, y, {ch: parity === 0 ? '░' : '·', color: parity === 0 ? '#2b2d42' : '#1d2d44'});
				}
			}
		}

		return grid;
	},
};

// ---- 30. pixel-assemble (every banner pixel starts scattered as fireflies and swarms home) ----

const pixelAssemble: Celebration = {
	name: 'pixel-assemble',
	description: 'Glowing amber and cyan fireflies gather from across the entire display and swarm into their exact pixel slots',
	frameMs: FRAME_MS,
	length: () => 45,
	frame: (frame, width, height, seed) => {
		const total = 45;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:swarm`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const arriveEnd = animEnd - 5;
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);
		const pxHeight = height * 2;
		const swarmPalette = [DMD.bright, DMD.gold, '#72efdd', '#ff5cc8', DMD.amber];

		for (let i = 0; i < layout.pixels.length; i++) {
			const bp = layout.pixels[i]!;
			const sx = rng() * (width - 1);
			const sy = rng() * (pxHeight - 1);
			const delay = rng() * 6;
			const swirl = (rng() - 0.5) * 10;
			const p = easeInOutCubic(clamp((frame - delay) / (arriveEnd - 6), 0, 1));
			const arc = Math.sin(p * Math.PI) * swirl;
			const curX = lerp(sx, bp.px, p) + arc * 0.5;
			const curY = lerp(sy, bp.py, p) - Math.sin(p * Math.PI) * 2.5;
			const color = p > 0.85 ? bp.color : swarmPalette[i % swarmPalette.length]!;
			if (p < 0.72) {
				put(grid, curX, curY / 2, {ch: p < 0.35 ? '·' : '✦', color, bold: p > 0.45});
			} else {
				canvas.set(curX, curY, color);
			}
		}

		if (frame >= arriveEnd - 3) {
			const fp = clamp((frame - (arriveEnd - 3)) / 4, 0, 1);
			for (const bc of layout.cells) {
				if (bc.kind === 'frame' && (bc.x + bc.y) % 4 < fp * 4) putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		canvas.blitTo(grid);
		return grid;
	},
};

export const retroCelebrations: Celebration[] = [equalizer, rocketFlyby, confettiCannon, plasmaWave, checkerDissolve, pixelAssemble];
