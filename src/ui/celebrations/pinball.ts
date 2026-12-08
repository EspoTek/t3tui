import {c} from '../theme.ts';
import {FONT, FONT_GAP, FONT_H, FONT_W, WORD_BOT, WORD_TOP, bannerLayout, drawWord, letterColor, settledBanner} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeOutBack, easeOutCubic, makeGrid, put, putInt, seededRng, type Celebration} from './types.ts';

// Pinball machine and arcade cabinet celebrations: fireworks, multiball frenzy,
// chasing marquee lights, bonus slot reels, pop-bumper shockwaves and flip-dot boards.

// ---- 1. fireworks (the original t3tui celebration, crowned with the banner) ----

const FW_SPARKS = 14;
const FW_LIFE = 9;
const FW_GLYPHS = ['✶', '✳', '✳', '+', '+', '·', '·', '.', '.'];
const FW_COLORS = [c.attention, c.acceptEdits, c.ok, c.accent, c.claude, c.err, 'cyanBright', 'magentaBright'];

type Shell = {x: number; launch: number; peak: number; burst: number; color: string; turn: number};

const fireworkShells = (seed: string, width: number, height: number): Shell[] => {
	const next = seededRng(seed);
	const count = Math.max(4, Math.min(8, Math.floor(width / 16)));
	const margin = Math.min(8, Math.floor(width / 6));
	return Array.from({length: count}, (_, i) => {
		const launch = i === 0 ? 0 : Math.min(18, i * 2 + Math.floor(next() * 3));
		const peak = 1 + Math.floor(next() * Math.max(1, Math.floor(height * 0.45)));
		const slot = (width - 2 * margin) / count;
		const x = Math.round(margin + slot * i + next() * slot);
		return {
			x,
			launch,
			peak,
			burst: launch + Math.max(2, Math.min(5, height - 1 - peak)),
			color: FW_COLORS[Math.floor(next() * FW_COLORS.length)]!,
			turn: next(),
		};
	});
};

const fireworks: Celebration = {
	name: 'fireworks',
	description: 'Rockets climb from the bottom and burst into coloured spark rings that light up the banner',
	frameMs: FRAME_MS,
	length: (width, height, seed) => {
		const lastBurst = Math.max(...fireworkShells(seed, width, height).map(s => s.burst + FW_LIFE));
		return clamp(lastBurst + HOLD_FRAMES, 36, 48);
	},
	frame: (frame, width, height, seed) => {
		const total = fireworks.length(width, height, seed);
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const grid = makeGrid(width, height);
		const layout = bannerLayout(width, height);
		const shells = fireworkShells(seed, width, height);
		const revealStart = total - HOLD_FRAMES - 14;
		const revealSpan = 14;

		// Reveal banner cells as firework bursts shower sparks over them.
		if (frame >= revealStart) {
			const progress = clamp((frame - revealStart) / (revealSpan - 2), 0, 1);
			const cx = width / 2;
			const maxDist = Math.max(1, width / 2);
			for (const bc of layout.cells) {
				const d = Math.abs(bc.x - cx) / maxDist;
				if (progress >= d * 0.72) {
					const flash = progress - d * 0.72 < 0.14 && bc.kind === 'text';
					putInt(grid, bc.x, bc.y, flash ? {...bc.cell, color: DMD.bright, bold: true} : bc.cell);
				}
			}
		}

		// Draw rockets climbing and spark rings drooping with gravity.
		for (const sh of shells) {
			if (frame >= sh.launch && frame < sh.burst) {
				const travel = sh.burst - sh.launch;
				const frac = (frame - sh.launch) / Math.max(1, travel);
				const y = Math.round(height - 1 - frac * (height - 1 - sh.peak));
				put(grid, sh.x, y, {ch: '│', color: sh.color, bold: true});
				put(grid, sh.x, y + 1, {ch: '·', color: c.muted});
				continue;
			}
			const age = frame - sh.burst;
			if (age < 0 || age >= FW_LIFE) continue;
			const color = age < FW_LIFE - 3 ? sh.color : c.muted;
			if (age === 0) put(grid, sh.x, sh.peak, {ch: '✻', color: DMD.bright, bold: true});
			for (let k = 0; k < FW_SPARKS; k++) {
				const angle = ((k + sh.turn) / FW_SPARKS) * 2 * Math.PI;
				const sx = sh.x + Math.cos(angle) * age * 1.65;
				const sy = sh.peak + Math.sin(angle) * age * 0.8 + 0.06 * age * age;
				put(grid, sx, sy, {ch: FW_GLYPHS[age]!, color});
			}
		}

		return grid;
	},
};

// ---- 2. multiball (steel pinballs ricocheting off bumpers and lighting the matrix) ----

const multiball: Celebration = {
	name: 'multiball',
	description: 'Five pinballs ricochet across glowing pop bumpers, illuminating every pixel they pass over',
	frameMs: FRAME_MS,
	length: () => 47,
	frame: (frame, width, height, seed) => {
		const total = 47;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:multiball`);
		const grid = makeGrid(width, height);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;

		// Three glowing pinball bumpers positioned across the playfield.
		const bumpers = [
			{x: Math.round(width * 0.22), y: Math.round(height * 0.35), color: '#ff4fd8'},
			{x: Math.round(width * 0.5), y: Math.round(height * 0.55), color: '#38f2ff'},
			{x: Math.round(width * 0.78), y: Math.round(height * 0.35), color: DMD.gold},
		];

		// Deterministic ball trajectories bouncing off walls.
		const ballColors = ['#ffffff', '#38f2ff', '#ffdf40', '#ff5cc8', '#7cff6b'];
		const balls = ballColors.map(color => ({
			x0: rng() * (width - 2) + 1,
			y0: rng() * (height - 2) + 1,
			vx: (rng() < 0.5 ? -1 : 1) * (1.8 + rng() * 1.6),
			vy: (rng() < 0.5 ? -1 : 1) * (0.65 + rng() * 0.6),
			color,
		}));

		const reflect = (pos: number, max: number) => {
			if (max <= 0) return 0;
			const span = max * 2;
			const m = ((pos % span) + span) % span;
			return m <= max ? m : span - m;
		};

		// Compute visited ball positions up to current frame so grazed cells light up.
		const positionsAt = (t: number) =>
			balls.map(b => ({
				x: reflect(b.x0 + b.vx * t, width - 1),
				y: reflect(b.y0 + b.vy * t, height - 1),
				color: b.color,
			}));

		const revealRadiusX = 7;
		const revealRadiusY = 3;
		const lockStart = animEnd - 9;

		// Light up banner cells grazed by any ball so far, then lock the rest cleanly.
		const hitSamples: {x: number; y: number}[] = [];
		const sampleEnd = Math.min(frame, lockStart);
		for (let t = 0; t <= sampleEnd; t++) {
			for (const p of positionsAt(t)) hitSamples.push({x: p.x, y: p.y});
		}

		for (const bc of layout.cells) {
			let lit = false;
			let fresh = false;
			if (frame >= lockStart) {
				const lockP = (frame - lockStart) / (animEnd - lockStart - 1);
				if (lockP >= 0.65) lit = true;
			}
			if (!lit) {
				for (let i = hitSamples.length - 1; i >= 0; i--) {
					const s = hitSamples[i]!;
					const dx = (bc.x - s.x) / revealRadiusX;
					const dy = (bc.y - s.y) / revealRadiusY;
					if (dx * dx + dy * dy <= 1) {
						lit = true;
						if (i >= hitSamples.length - balls.length * 2) fresh = true;
						break;
					}
				}
			}
			if (lit) {
				putInt(grid, bc.x, bc.y, fresh && bc.kind === 'text' ? {...bc.cell, color: DMD.bright, bold: true} : bc.cell);
			}
		}

		// Fade bumpers out in the final 5 frames before the banner holds.
		if (frame < animEnd - 4) {
			const nowBalls = positionsAt(frame);
			for (const bmp of bumpers) {
				const hit = nowBalls.some(p => Math.hypot(p.x - bmp.x, (p.y - bmp.y) * 2) < 5);
				put(grid, bmp.x, bmp.y, {ch: hit ? '✦' : '◎', color: hit ? '#ffffff' : bmp.color, bold: true});
				if (hit) {
					put(grid, bmp.x - 1, bmp.y, {ch: '(', color: bmp.color});
					put(grid, bmp.x + 1, bmp.y, {ch: ')', color: bmp.color});
				}
			}
		}

		// Draw bouncing pinballs with comet trails, fading out near lock-in.
		if (frame < animEnd - 2) {
			for (let trail = 3; trail >= 0; trail--) {
				const t = frame - trail;
				if (t < 0) continue;
				const pts = positionsAt(t);
				for (const p of pts) {
					const ch = trail === 0 ? '●' : trail === 1 ? '•' : '·';
					const color = trail === 0 ? p.color : trail === 1 ? DMD.amber : DMD.dim;
					put(grid, p.x, p.y, {ch, color, bold: trail === 0});
				}
			}
		}

		return grid;
	},
};

// ---- 3. marquee-chaser (chasing perimeter bulbs + dual opposite-sliding words) ----

const marqueeChaser: Celebration = {
	name: 'marquee-chaser',
	description: 'Chasing stadium bulbs race around the border while the two words slide in from opposite sides',
	frameMs: FRAME_MS,
	length: () => 40,
	frame: (frame, width, height) => {
		const total = 40;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const slideEnd = animEnd - 8;
		const t = easeOutBack(clamp(frame / slideEnd, 0, 1));

		const topStartX = -40;
		const botStartX = width + 6;
		const curTopX = Math.round(topStartX + (layout.topX - topStartX) * t);
		const curBotX = Math.round(botStartX + (layout.botX - botStartX) * t);

		const canvas = new PixelCanvas(width, height);
		const flash = frame >= slideEnd && frame < slideEnd + 3;
		drawWord(canvas, WORD_TOP, curTopX, layout.topPy, r => (flash ? DMD.bright : letterColor(0, r)));
		drawWord(canvas, WORD_BOT, curBotX, layout.botPy, r => (flash ? DMD.bright : letterColor(1, r)));

		const grid = makeGrid(width, height);

		// Perimeter chasing bulbs during the animation phase, settling into the plaque frame.
		if (frame < animEnd - 3) {
			const perim: [number, number][] = [];
			for (let x = 0; x < width; x++) perim.push([x, 0]);
			for (let y = 1; y < height - 1; y++) perim.push([width - 1, y]);
			for (let x = width - 1; x >= 0; x--) perim.push([x, height - 1]);
			for (let y = height - 2; y >= 1; y--) perim.push([0, y]);

			const bulbPalette = [DMD.bright, DMD.gold, DMD.amber, DMD.dim];
			for (let i = 0; i < perim.length; i++) {
				const [px, py] = perim[i]!;
				const phase = (i + frame * 2) % 4;
				const ch = phase === 0 ? '●' : phase === 1 ? '•' : phase === 2 ? '·' : ' ';
				if (ch !== ' ') putInt(grid, px, py, {ch, color: bulbPalette[phase]!, bold: phase === 0});
			}
		} else {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		canvas.blitTo(grid, flash);
		return grid;
	},
};

// ---- 4. slot-reels (pinball bonus slot machine locking 7 letter reels) ----

const REEL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const slotReels: Celebration = {
	name: 'slot-reels',
	description: 'Spinning vertical letter reels cycle through dot-matrix symbols and lock into place from left to right',
	frameMs: FRAME_MS,
	length: () => 48,
	frame: (frame, width, height, seed) => {
		const total = 48;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:slots`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const canvas = new PixelCanvas(width, height);
		const grid = makeGrid(width, height);

		// Pre-roll random offsets per column.
		const offsets = Array.from({length: 7}, () => Math.floor(rng() * REEL_ALPHABET.length));
		const lockSpacing = 4;
		const firstLock = 8;

		const renderLine = (word: string, startX: number, startPy: number, line: 0 | 1) => {
			for (let ci = 0; ci < word.length; ci++) {
				const lockFrame = firstLock + ci * lockSpacing + line * 2;
				const gx = startX + ci * (FONT_W + FONT_GAP);
				const locked = frame >= lockFrame;
				const justLocked = frame >= lockFrame && frame < lockFrame + 3;
				const ch = locked ? word[ci]! : REEL_ALPHABET[(offsets[ci]! + frame * 3 + line * 7) % REEL_ALPHABET.length]!;
				const glyph = FONT[ch]!;
				// Vertical scroll jitter while spinning.
				const yShift = locked ? 0 : (frame % 2 === 0 ? -1 : 1);

				for (let gy = 0; gy < FONT_H; gy++) {
					const row = glyph[gy]!;
					const colColor = justLocked ? DMD.bright : locked ? letterColor(line, gy) : gy % 2 === 0 ? '#ff4d6d' : '#ff9e00';
					for (let col = 0; col < FONT_W; col++) {
						if (row[col] === '1') {
							const py = startPy + gy + yShift;
							if (py >= startPy && py < startPy + FONT_H) canvas.setInt(gx + col, py, colColor);
						}
					}
				}
				// Reel separator hairlines while reels are still spinning.
				if (!locked && gx - 1 >= 0 && frame < animEnd - 3) {
					const rStart = Math.floor(startPy / 2);
					const rEnd = Math.min(height - 1, Math.ceil((startPy + FONT_H) / 2));
					for (let y = rStart; y < rEnd; y++) putInt(grid, gx - 1, y, {ch: '│', color: DMD.dark});
				}
			}
		};

		// Frame appears once reels finish locking.
		if (frame >= animEnd - 6) {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		} else {
			// Spinning slot-machine header and footer indicators.
			for (let x = layout.plaqueLeft; x <= layout.plaqueRight; x++) {
				const lit = (x + frame) % 3 === 0;
				putInt(grid, x, 0, {ch: lit ? '◆' : '─', color: lit ? '#ff4d6d' : DMD.dim});
				putInt(grid, x, height - 1, {ch: lit ? '◆' : '─', color: lit ? DMD.gold : DMD.dim});
			}
		}

		renderLine(WORD_TOP, layout.topX, layout.topPy, 0);
		renderLine(WORD_BOT, layout.botX, layout.botPy, 1);
		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 5. bumper-bash (expanding diamond shockwaves from pop bumpers) ----

const bumperBash: Celebration = {
	name: 'bumper-bash',
	description: 'Pop-bumper impacts send neon diamond shockwaves across the matrix that materialize the banner',
	frameMs: FRAME_MS,
	length: () => 42,
	frame: (frame, width, height, seed) => {
		const total = 42;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:bumper`);
		const grid = makeGrid(width, height);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;

		const hits = [
			{x: Math.round(width * (0.25 + rng() * 0.1)), y: Math.round(height * 0.35), start: 0, color: '#ff3dc8'},
			{x: Math.round(width * (0.65 + rng() * 0.1)), y: Math.round(height * 0.65), start: 5, color: '#29e7ff'},
			{x: Math.round(width * 0.5), y: Math.round(height * 0.5), start: 10, color: DMD.gold},
		];

		// Draw expanding diamond shockwaves.
		if (frame < animEnd - 2) {
			const fade = frame > animEnd - 7;
			for (const h of hits) {
				const age = frame - h.start;
				if (age < 0) continue;
				const radius = age * 2.4;
				for (let y = 0; y < height; y++) {
					for (let x = 0; x < width; x++) {
						const dist = Math.abs(x - h.x) + Math.abs(y - h.y) * 2.2;
						const diff = Math.abs(dist - radius);
						if (diff < 1.2) {
							putInt(grid, x, y, {ch: fade ? '·' : '▓', color: h.color, bold: !fade});
						} else if (diff < 2.6 && !fade) {
							putInt(grid, x, y, {ch: '░', color: h.color});
						}
					}
				}
			}
		}

		// Reveal any banner cell swept by the central or earlier shockwaves.
		const revealProgress = easeOutCubic(clamp((frame - 6) / (animEnd - 10), 0, 1));
		const cx = width / 2;
		const cy = height / 2;
		const maxD = width * 0.55 + height;
		for (const bc of layout.cells) {
			const d = Math.abs(bc.x - cx) + Math.abs(bc.y - cy) * 2.2;
			if (d <= revealProgress * maxD) {
				const edge = Math.abs(d - revealProgress * maxD) < 3.5 && frame < animEnd - 3;
				putInt(grid, bc.x, bc.y, edge ? {...bc.cell, color: '#ffffff', bold: true} : bc.cell);
			}
		}

		return grid;
	},
};

// ---- 6. flip-dot (mechanical flip-dot display flipping tiles in a diagonal wave) ----

const flipDot: Celebration = {
	name: 'flip-dot',
	description: 'A diagonal wave of mechanical flip-dot discs clatters across the board and locks onto the lettering',
	frameMs: FRAME_MS,
	length: () => 43,
	frame: (frame, width, height) => {
		const total = 43;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const grid = makeGrid(width, height);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const wavePos = (frame / (animEnd - 5)) * (width + height * 4 + 14) - 6;

		// Background mechanical flip wave sweeping diagonally across the panel.
		const flipGlyphs = ['·', '░', '▒', '▓', '▌', '▐', '▒', '░', '·'];
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const diag = x + y * 3.5;
				const delta = wavePos - diag;
				if (delta >= 0 && delta < flipGlyphs.length * 1.4) {
					const idx = Math.floor(delta / 1.4);
					const color = idx >= 2 && idx <= 5 ? '#ffe64d' : idx === 1 || idx === 6 ? DMD.amber : DMD.dark;
					putInt(grid, x, y, {ch: flipGlyphs[idx]!, color});
				} else if (delta < 0 && (x + y) % 2 === 0 && frame < animEnd - 6) {
					// Unflipped dark-olive flip-dot discs waiting for the wave.
					putInt(grid, x, y, {ch: '·', color: '#3b3320'});
				}
			}
		}

		// Banner cells snap into their final state right behind the wave front.
		for (const bc of layout.cells) {
			const diag = bc.x + bc.y * 3.5;
			const delta = wavePos - diag;
			if (delta >= 5 || frame >= animEnd - 3) {
				const settling = delta < 9 && frame < animEnd - 3;
				putInt(grid, bc.x, bc.y, settling ? {ch: '▓', color: DMD.bright} : bc.cell);
			}
		}

		return grid;
	},
};

export const pinballCelebrations: Celebration[] = [fireworks, multiball, marqueeChaser, slotReels, bumperBash, flipDot];
