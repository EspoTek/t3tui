import {bannerLayout, settledBanner} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, clamp, easeInOutCubic, easeOutCubic, makeGrid, put, putInt, seededRng, type Celebration} from './types.ts';

// Cosmic and atmospheric animations: hyperspace starfield, supernova implosion,
// meteor barrage, digital matrix rain, neon rain with ripples and shimmering aurora.

// ---- 19. starfield-warp (hyperspace jump streaking into the banner) ----

const starfieldWarp: Celebration = {
	name: 'starfield-warp',
	description: 'Stars accelerate into radial hyperspace streaks and drop out of warp straight onto the banner',
	frameMs: FRAME_MS,
	length: () => 44,
	frame: (frame, width, height, seed) => {
		const total = 44;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:warp`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const dropFrame = animEnd - 9;
		const grid = makeGrid(width, height);
		const cx = width / 2;
		const cy = height / 2;

		const starCount = Math.min(80, Math.max(36, Math.floor(width * 0.65)));
		const stars = Array.from({length: starCount}, () => ({
			angle: rng() * Math.PI * 2,
			speed: 0.4 + rng() * 1.1,
			phase: rng() * 16,
			hue: rng() < 0.6 ? '#d0f4ff' : rng() < 0.85 ? '#72efdd' : DMD.gold,
		}));

		if (frame < dropFrame) {
			const warpFactor = 1 + (frame / dropFrame) * 2.8;
			for (const st of stars) {
				const dist = ((st.phase + frame * st.speed * warpFactor) % (width * 0.58)) + 1;
				const trailLen = Math.max(1, Math.min(5, Math.ceil((frame / dropFrame) * 4)));
				for (let t = 0; t < trailLen; t++) {
					const d = dist - t * 1.3;
					if (d <= 0.5) continue;
					const x = cx + Math.cos(st.angle) * d;
					const y = cy + Math.sin(st.angle) * d * 0.35;
					const ch = t === 0 ? (dist > 10 ? '✦' : '•') : Math.abs(Math.cos(st.angle)) > 0.7 ? '─' : Math.cos(st.angle) * Math.sin(st.angle) > 0 ? '╲' : '╱';
					put(grid, x, y, {ch, color: t === 0 ? '#ffffff' : st.hue, bold: t === 0});
				}
			}
			// Preview shimmer of the banner approaching through hyperspace.
			if (frame >= dropFrame - 6) {
				const ratio = (frame - (dropFrame - 6)) / 6;
				for (const bc of layout.cells) {
					if (bc.kind === 'text' && (bc.x + bc.y * 3) % 4 < ratio * 4) {
						putInt(grid, bc.x, bc.y, {ch: '·', color: '#a8e6ff'});
					}
				}
			}
		} else {
			// Hyperspace flash followed by crisp banner arrival.
			const flash = frame === dropFrame || frame === dropFrame + 1;
			for (const bc of layout.cells) {
				putInt(grid, bc.x, bc.y, flash ? {...bc.cell, color: '#ffffff', bold: true} : bc.cell);
			}
			// Fading outer star embers.
			if (frame < animEnd - 2) {
				for (let i = 0; i < stars.length; i += 3) {
					const st = stars[i]!;
					const d = 24 + (frame - dropFrame) * 3 + (i % 10);
					const x = cx + Math.cos(st.angle) * d;
					const y = cy + Math.sin(st.angle) * d * 0.35;
					if (!layout.grid[Math.round(y)]?.[Math.round(x)]) put(grid, x, y, {ch: '·', color: '#72efdd'});
				}
			}
		}

		return grid;
	},
};

// ---- 20. supernova (particles spiral inward, detonate into a plasma shockwave) ----

const supernova: Celebration = {
	name: 'supernova',
	description: 'Scattered particles spiral inward to a blinding core and detonate into an amber shockwave',
	frameMs: FRAME_MS,
	length: () => 42,
	frame: (frame, width, height, seed) => {
		const total = 42;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:nova`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const bangFrame = 13;
		const grid = makeGrid(width, height);
		const cx = (width - 1) / 2;
		const cy = (height - 1) / 2;

		if (frame < bangFrame) {
			// Phase 1: spiral collapse toward core.
			const p = easeInOutCubic(frame / bangFrame);
			const count = Math.min(72, Math.max(36, Math.floor(width * 0.6)));
			const hues = ['#72efdd', '#ff5cc8', DMD.gold, '#a594f9', '#ffffff'];
			for (let i = 0; i < count; i++) {
				const baseAngle = rng() * Math.PI * 2;
				const baseR = 8 + rng() * (width * 0.44);
				const angle = baseAngle + p * 3.4;
				const r = baseR * (1 - p);
				const x = cx + Math.cos(angle) * r;
				const y = cy + Math.sin(angle) * r * 0.38;
				const ch = r < 4 ? '✦' : r < 12 ? '•' : '·';
				put(grid, x, y, {ch, color: hues[i % hues.length]!, bold: r < 5});
			}
			put(grid, cx, cy, {ch: frame > bangFrame - 4 ? '█' : '●', color: '#ffffff', bold: true});
			return grid;
		}

		// Phase 2: expanding plasma ring uncovers the banner inside it.
		const age = frame - bangFrame;
		const maxR = Math.hypot(cx, cy * 2.2) + 6;
		const waveR = easeOutCubic(clamp(age / (animEnd - bangFrame - 3), 0, 1)) * maxR;

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const d = Math.hypot(x - cx, (y - cy) * 2.2);
				const delta = d - waveR;
				if (delta < -3) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, age < 3 ? {...bc, color: DMD.bright, bold: true} : bc);
				} else if (Math.abs(delta) <= 3 && frame < animEnd - 2) {
					const ch = Math.abs(delta) < 1 ? '█' : Math.abs(delta) < 2 ? '▓' : '░';
					const color = Math.abs(delta) < 1 ? '#ffffff' : delta > 0 ? DMD.gold : '#ff4d6d';
					putInt(grid, x, y, {ch, color, bold: Math.abs(delta) < 1});
				}
			}
		}

		return grid;
	},
};

// ---- 21. meteor-shower (fiery diagonal meteors igniting the banner as they cross) ----

const meteorShower: Celebration = {
	name: 'meteor-shower',
	description: 'Fiery gold and orange meteors streak diagonally across the display, igniting the banner in their path',
	frameMs: FRAME_MS,
	length: () => 43,
	frame: (frame, width, height, seed) => {
		const total = 43;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:meteor`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);

		const count = Math.max(10, Math.min(24, Math.floor(width / 6)));
		const meteors = Array.from({length: count}, (_, i) => ({
			startX: Math.round((width / count) * i + rng() * 14 + 8),
			startFrame: i < 2 ? 0 : Math.floor(rng() * 14),
			speed: 1.5 + rng() * 1.1,
		}));

		// Reveal banner cells swept from top-right to bottom-left by the meteor wave.
		const sweepP = clamp((frame - 4) / (animEnd - 10), 0, 1);
		const sweepFront = width + height * 3 - sweepP * (width + height * 4 + 10);
		for (const bc of layout.cells) {
			const diag = bc.x + (height - 1 - bc.y) * 2.5;
			if (diag >= sweepFront || frame >= animEnd - 3) {
				const hot = diag - sweepFront < 5 && frame < animEnd - 3;
				putInt(grid, bc.x, bc.y, hot ? {...bc.cell, color: DMD.bright, bold: true} : bc.cell);
			}
		}

		// Draw fiery diagonal meteors with ember trails.
		if (frame < animEnd - 2) {
			const trailGlyphs = ['★', '▓', '▒', '░', '·', '·'];
			const trailColors = ['#ffffff', DMD.gold, DMD.orange, '#ff3b3b', DMD.dim, DMD.dark];
			for (const m of meteors) {
				const age = frame - m.startFrame;
				if (age < 0) continue;
				const hx = m.startX - age * m.speed * 2.1;
				const hy = age * m.speed * 0.65;
				for (let t = 0; t < trailGlyphs.length; t++) {
					const tx = hx + t * 1.8;
					const ty = hy - t * 0.55;
					put(grid, tx, ty, {ch: trailGlyphs[t]!, color: trailColors[t]!, bold: t === 0});
				}
			}
		}

		return grid;
	},
};

// ---- 22. matrix-rain (cascading emerald braille rain resolving into amber letters) ----

const MATRIX_GLYPHS = ['⣿', '⣷', '⣯', '⣟', '⡿', '⢿', '⣻', '⣽', '⠿', '⠟', '⠏', '⠇'];

const matrixRain: Celebration = {
	name: 'matrix-rain',
	description: 'Columns of emerald braille glyphs cascade down the screen and transmute into the amber banner',
	frameMs: FRAME_MS,
	length: () => 47,
	frame: (frame, width, height, seed) => {
		const total = 47;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:matrix`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const resolveStart = 12;
		const grid = makeGrid(width, height);

		// Column drop parameters.
		const cols = Array.from({length: width}, (_, x) => ({
			head0: x % 5 === 0 ? 0 : -Math.floor(rng() * 6),
			speed: 0.65 + rng() * 0.75,
			len: 4 + Math.floor(rng() * 5),
			lockAt: resolveStart + Math.floor(rng() * (animEnd - resolveStart - 6)),
			salt: Math.floor(rng() * 100),
		}));

		for (let x = 0; x < width; x++) {
			const col = cols[x]!;
			const headY = Math.floor(col.head0 + frame * col.speed);
			const locked = frame >= col.lockAt;

			for (let y = 0; y < height; y++) {
				const bc = layout.grid[y]![x];
				if (locked && bc) {
					const justLocked = frame - col.lockAt < 3;
					putInt(grid, x, y, justLocked ? {...bc, color: '#b7ffca', bold: true} : bc);
					continue;
				}
				if (frame >= animEnd - 4) continue;
				const behind = headY - y;
				if (behind >= 0 && behind < col.len) {
					const glyph = MATRIX_GLYPHS[(x * 3 + y * 5 + frame + col.salt) % MATRIX_GLYPHS.length]!;
					const color = behind === 0 ? '#e0ffe8' : behind <= 2 ? '#39ff14' : '#147a2e';
					putInt(grid, x, y, {ch: glyph, color, bold: behind === 0});
				}
			}
		}

		return grid;
	},
};

// ---- 23. acid-rain (turquoise raindrops splashing into ripples as gold lettering rises) ----

const acidRain: Celebration = {
	name: 'acid-rain',
	description: 'Slanted turquoise rain pours down into floor ripples while glowing gold lettering rises through the mist',
	frameMs: FRAME_MS,
	length: () => 42,
	frame: (frame, width, height, seed) => {
		const total = 42;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:rain`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);

		const dropCount = Math.max(24, Math.min(70, Math.floor(width * 0.55)));
		const drops = Array.from({length: dropCount}, () => ({
			x0: rng() * (width + 10),
			phase: rng() * height * 2,
			speed: 0.75 + rng() * 0.65,
		}));

		// Rising water-line reveals the banner from the bottom row upward.
		const riseP = easeOutCubic(clamp((frame - 4) / (animEnd - 9), 0, 1));
		const waterLine = height - riseP * (height + 1);

		for (const bc of layout.cells) {
			if (bc.y >= waterLine || frame >= animEnd - 3) {
				const crest = Math.abs(bc.y - waterLine) < 1.2 && frame < animEnd - 3;
				putInt(grid, bc.x, bc.y, crest ? {...bc.cell, color: '#80ffea', bold: true} : bc.cell);
			}
		}

		// Rain streaks and bottom ripples fade out before final hold.
		if (frame < animEnd - 3) {
			for (let i = 0; i < drops.length; i++) {
				const d = drops[i]!;
				const cycle = (d.phase + frame * d.speed) % (height + 3);
				const y = Math.floor(cycle);
				const x = Math.floor(d.x0 - y * 0.45);
				if (y >= 0 && y < height) {
					if (!grid[y]?.[x]) putInt(grid, x, y, {ch: '╱', color: i % 3 === 0 ? '#72efdd' : '#00b4d8'});
				} else if (y === height || y === height + 1) {
					const rx = Math.floor(d.x0 - (height - 1) * 0.45);
					const r = y - height + 1;
					putInt(grid, rx - r, height - 1, {ch: '·', color: '#48cae4'});
					putInt(grid, rx + r, height - 1, {ch: '·', color: '#48cae4'});
				}
			}
		}

		return grid;
	},
};

// ---- 24. aurora-veil (shimmering northern lights curtains parting over the banner) ----

const auroraVeil: Celebration = {
	name: 'aurora-veil',
	description: 'Undulating northern lights in emerald, teal and violet drift across the sky while the banner emerges warmly',
	frameMs: FRAME_MS,
	length: () => 44,
	frame: (frame, width, height) => {
		const total = 44;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const fadeP = clamp((frame - (animEnd - 12)) / 10, 0, 1);
		const revealP = easeInOutCubic(clamp((frame - 6) / (animEnd - 12), 0, 1));
		const grid = makeGrid(width, height);

		// Shimmering aurora curtains across the background.
		const palette = ['#2ec4b6', '#45f08f', '#80ffdb', '#9b5de5', '#f15bb5'];
		if (fadeP < 0.95) {
			for (let x = 0; x < width; x++) {
				const wave1 = Math.sin(x * 0.14 + frame * 0.25);
				const wave2 = Math.cos(x * 0.08 - frame * 0.18);
				const bandCenter = (height - 1) * (0.45 + 0.25 * wave1);
				const bandWidth = 2.4 + 1.1 * wave2;
				const color = palette[Math.abs(Math.floor((x * 0.12 + frame * 0.2))) % palette.length]!;
				for (let y = 0; y < height; y++) {
					const dist = Math.abs(y - bandCenter);
					if (dist < bandWidth * (1 - fadeP * 0.85)) {
						const ch = dist < 0.8 ? '▓' : dist < 1.7 ? '▒' : '░';
						putInt(grid, x, y, {ch, color});
					}
				}
			}
		}

		// Banner gently emerges from the centre of the aurora veil.
		const halfReveal = revealP * (width / 2 + 4);
		const cx = width / 2;
		for (const bc of layout.cells) {
			if (Math.abs(bc.x - cx) <= halfReveal) {
				putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		return grid;
	},
};

export const cosmicCelebrations: Celebration[] = [starfieldWarp, supernova, meteorShower, matrixRain, acidRain, auroraVeil];
