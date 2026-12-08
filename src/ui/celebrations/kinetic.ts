import {FONT, FONT_GAP, FONT_H, FONT_W, WORD_BOT, WORD_TOP, bannerLayout, drawWord, letterColor, settledBanner} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutBack, easeOutCubic, makeGrid, put, putInt, seededRng, type Celebration} from './types.ts';

// Kinetic typography, theatrical wipes and camera aperture transitions.

// ---- 7. dmd-zoom (hyper-zoom from miniature core with radial speed lines) ----

const dmdZoom: Celebration = {
	name: 'dmd-zoom',
	description: 'The dot-matrix words zoom forward from a glowing centre point with radiating amber speed lines',
	frameMs: FRAME_MS,
	length: () => 39,
	frame: (frame, width, height) => {
		const total = 39;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const zoomEnd = animEnd - 6;
		const p = clamp(frame / zoomEnd, 0, 1);
		// Scale ramps from 0.15 up to 1.18 and settles cleanly back to 1.0.
		const scale = p < 0.78 ? 0.15 + 1.03 * easeOutCubic(p / 0.78) : 1.18 - 0.18 * easeInOutCubic((p - 0.78) / 0.22);

		const grid = makeGrid(width, height);
		const cx = width / 2;
		const cy = height / 2;

		// Radial speed streaks while zooming in.
		if (frame < zoomEnd + 2) {
			const rays = 16;
			for (let r = 0; r < rays; r++) {
				const angle = (r / rays) * Math.PI * 2 + 0.12;
				const dist0 = 3 + ((frame * 2.2 + r * 3) % Math.max(12, Math.floor(width * 0.45)));
				for (let step = 0; step < 3; step++) {
					const d = dist0 + step * 2.2;
					const x = cx + Math.cos(angle) * d;
					const y = cy + Math.sin(angle) * d * 0.45;
					const ch = Math.abs(Math.cos(angle)) > 0.75 ? '─' : Math.abs(Math.sin(angle)) > 0.75 ? '│' : Math.cos(angle) * Math.sin(angle) > 0 ? '╲' : '╱';
					put(grid, x, y, {ch, color: step === 0 ? DMD.gold : DMD.dim});
				}
			}
		}

		// Project every banner pixel from center using current zoom scale.
		const canvas = new PixelCanvas(width, height);
		const pxCx = width / 2;
		const pxCy = height;
		const bright = frame >= zoomEnd - 2 && frame <= zoomEnd + 1;
		for (const bp of layout.pixels) {
			const sx = pxCx + (bp.px - pxCx) * scale;
			const sy = pxCy + (bp.py - pxCy) * scale;
			canvas.set(sx, sy, bright ? DMD.bright : bp.color);
		}
		canvas.blitTo(grid, bright);

		if (frame >= animEnd - 5) {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		return grid;
	},
};

// ---- 8. curtain-wipe (crimson and gold stage curtains parting from centre) ----

const curtainWipe: Celebration = {
	name: 'curtain-wipe',
	description: 'Velvet crimson and gold curtains part symmetrically from the centre with trailing sparkles',
	frameMs: FRAME_MS,
	length: () => 38,
	frame: (frame, width, height) => {
		const total = 38;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const p = easeInOutCubic(clamp(frame / (animEnd - 3), 0, 1));
		const cx = Math.floor(width / 2);
		const halfGap = Math.round(p * (Math.ceil(width / 2) + 2));
		const leftEdge = cx - halfGap;
		const rightEdge = cx + halfGap;

		const grid = makeGrid(width, height);
		// Draw revealed banner inside the parted opening.
		for (const bc of layout.cells) {
			if (bc.x > leftEdge && bc.x < rightEdge) putInt(grid, bc.x, bc.y, bc.cell);
		}

		// Draw pleated crimson curtains on the outside of the opening.
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				if (x > leftEdge && x < rightEdge) continue;
				const edgeDist = x <= leftEdge ? leftEdge - x : x - rightEdge;
				if (edgeDist === 0) {
					putInt(grid, x, y, {ch: y % 2 === 0 ? '✦' : '║', color: DMD.gold, bold: true});
				} else if (edgeDist === 1) {
					putInt(grid, x, y, {ch: '▓', color: '#e63946'});
				} else {
					const pleat = (x + (y % 2)) % 3;
					const ch = pleat === 0 ? '▓' : pleat === 1 ? '▒' : '░';
					const color = pleat === 0 ? '#b5173c' : '#7a0f2b';
					putInt(grid, x, y, {ch, color});
				}
			}
		}

		// Golden sparkles drifting in the wake of the parting fringe.
		if (p > 0.05 && p < 0.96) {
			for (let y = 1; y < height - 1; y += 2) {
				const off = (frame + y * 3) % 4;
				putInt(grid, leftEdge + 1 + off, y, {ch: off === 0 ? '✶' : '·', color: DMD.bright});
				putInt(grid, rightEdge - 1 - off, y, {ch: off === 0 ? '✶' : '·', color: DMD.bright});
			}
		}

		return grid;
	},
};

// ---- 9. venetian-blinds (staggered horizontal slats slicing open across rows) ----

const venetianBlinds: Celebration = {
	name: 'venetian-blinds',
	description: 'Glowing cyan and amber louver slats sweep open horizontally across staggered rows',
	frameMs: FRAME_MS,
	length: () => 37,
	frame: (frame, width, height) => {
		const total = 37;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);

		for (let y = 0; y < height; y++) {
			// Alternating rows sweep from opposite sides for dynamic motion.
			const dir = y % 2 === 0 ? 1 : -1;
			const rowDelay = Math.floor(y / 2) * 1.4;
			const rowP = easeOutCubic(clamp((frame - rowDelay) / (animEnd - 9), 0, 1));
			const front = dir === 1 ? rowP * (width + 6) : width - rowP * (width + 6);

			for (let x = 0; x < width; x++) {
				const passed = dir === 1 ? x < front - 4 : x > front + 4;
				const dist = Math.abs(x - front);
				if (passed) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, bc);
				} else if (dist <= 4) {
					const ch = dist < 1.2 ? '█' : dist < 2.5 ? '▓' : '░';
					const color = dist < 1.5 ? '#7ef9ff' : dist < 3 ? '#00b4d8' : DMD.amber;
					putInt(grid, x, y, {ch, color, bold: dist < 1.5});
				} else if (frame < animEnd - 6) {
					putInt(grid, x, y, {ch: y % 2 === 0 ? '═' : '─', color: '#1b4965'});
				}
			}
		}

		return grid;
	},
};

// ---- 10. iris-open (expanding elliptical camera aperture ring) ----

const irisOpen: Celebration = {
	name: 'iris-open',
	description: 'A circular golden aperture expands from the centre with a bright flash on its rim',
	frameMs: FRAME_MS,
	length: () => 39,
	frame: (frame, width, height) => {
		const total = 39;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const p = easeInOutCubic(clamp(frame / (animEnd - 4), 0, 1));
		const cx = (width - 1) / 2;
		const cy = (height - 1) / 2;
		const maxR = Math.hypot(cx, cy * 2.1) + 4;
		const radius = 2 + p * maxR;
		const grid = makeGrid(width, height);

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const d = Math.hypot(x - cx, (y - cy) * 2.1);
				if (d < radius - 2.2) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, bc);
				} else if (Math.abs(d - radius) <= 2.2) {
					const rim = Math.abs(d - radius) < 1;
					putInt(grid, x, y, {ch: rim ? '█' : '▒', color: rim ? DMD.bright : DMD.gold, bold: rim});
				} else if (frame < animEnd - 6) {
					const diag = (Math.floor(x / 3) + y) % 2 === 0;
					putInt(grid, x, y, {ch: diag ? '░' : '·', color: '#3a2410'});
				}
			}
		}

		return grid;
	},
};

// ---- 11. typewriter-slam (each big pixel letter drops and stamps with sparks) ----

const typewriterSlam: Celebration = {
	name: 'typewriter-slam',
	description: 'Each pixel letter slams down from above one after another with a brief white impact flash',
	frameMs: FRAME_MS,
	length: () => 46,
	frame: (frame, width, height, seed) => {
		const total = 46;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const rng = seededRng(`${seed}:slam`);
		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);

		const letters: {ch: string; x: number; py: number; line: 0 | 1; landAt: number}[] = [];
		for (let i = 0; i < WORD_TOP.length; i++) {
			letters.push({ch: WORD_TOP[i]!, x: layout.topX + i * (FONT_W + FONT_GAP), py: layout.topPy, line: 0, landAt: 2 + i * 2});
		}
		for (let i = 0; i < WORD_BOT.length; i++) {
			letters.push({ch: WORD_BOT[i]!, x: layout.botX + i * (FONT_W + FONT_GAP), py: layout.botPy, line: 1, landAt: 15 + i * 2});
		}

		// Frame glows into place once the second line is stamping.
		if (frame >= 24) {
			const fp = clamp((frame - 24) / (animEnd - 27), 0, 1);
			for (const bc of layout.cells) {
				if (bc.kind === 'frame' && (bc.x + bc.y) % 5 <= fp * 5) putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		for (const item of letters) {
			const dropFrames = 3;
			const startAt = item.landAt - dropFrames;
			if (frame < startAt) continue;

			const elapsed = frame - item.landAt;
			const curPy = elapsed < 0 ? Math.round(item.py + elapsed * 3.5) : item.py;
			const impact = elapsed >= 0 && elapsed <= 1;
			const glyph = FONT[item.ch]!;

			for (let gy = 0; gy < FONT_H; gy++) {
				const row = glyph[gy]!;
				const color = impact ? '#ffffff' : letterColor(item.line, gy);
				for (let col = 0; col < FONT_W; col++) {
					if (row[col] === '1') canvas.setInt(item.x + col, curPy + gy, color);
				}
			}

			// Impact spark puffs on landing.
			if (elapsed >= 0 && elapsed <= 4) {
				const baseY = Math.floor((item.py + FONT_H) / 2);
				for (let s = 0; s < 4; s++) {
					const dir = s < 2 ? -1 : 1;
					const sx = item.x + 2 + dir * (elapsed * 1.8 + (s % 2) + rng());
					const sy = baseY - (elapsed === 1 ? 1 : 0);
					put(grid, sx, sy, {ch: elapsed < 2 ? '✦' : '·', color: elapsed < 2 ? DMD.bright : DMD.amber});
				}
			}
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 12. ribbon-scroll (high-speed ticker scroll braking hard at centre) ----

const ribbonScroll: Celebration = {
	name: 'ribbon-scroll',
	description: 'The banner races in from the right with trailing motion streaks and brakes smoothly at centre',
	frameMs: FRAME_MS,
	length: () => 45,
	frame: (frame, width, height) => {
		const total = 45;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const brakeEnd = animEnd - 6;
		const p = clamp(frame / brakeEnd, 0, 1);
		const ease = easeOutBack(p);
		const shift = Math.round((1 - ease) * (width - layout.botX + 12));

		const grid = makeGrid(width, height);
		// Draw speed streaks behind the scrolling words while moving fast.
		if (shift > 2) {
			const streakLen = Math.min(24, Math.ceil(shift * 0.7));
			for (let y = 1; y < height - 1; y++) {
				const edgeX = layout.botX + 41 + shift;
				for (let s = 0; s < streakLen; s += 2) {
					const sx = edgeX + s + ((frame + y) % 2);
					const ch = s < 6 ? '═' : s < 14 ? '─' : '·';
					const color = s < 6 ? '#7ef9ff' : s < 14 ? DMD.amber : DMD.dim;
					putInt(grid, sx, y, {ch, color});
				}
			}
		}

		// Top and bottom scrolling ticker rails.
		for (let x = 0; x < width; x++) {
			if (frame < brakeEnd) {
				const chev = (x + frame * 3) % 6 === 0;
				putInt(grid, x, 0, {ch: chev ? '◄' : '─', color: chev ? '#7ef9ff' : DMD.dim});
				putInt(grid, x, height - 1, {ch: chev ? '◄' : '─', color: chev ? DMD.gold : DMD.dim});
			}
		}
		if (frame >= brakeEnd) {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		const canvas = new PixelCanvas(width, height);
		const flash = frame >= brakeEnd && frame < brakeEnd + 2;
		drawWord(canvas, WORD_TOP, layout.topX + shift, layout.topPy, r => (flash ? DMD.bright : letterColor(0, r)));
		drawWord(canvas, WORD_BOT, layout.botX + shift, layout.botPy, r => (flash ? DMD.bright : letterColor(1, r)));
		canvas.blitTo(grid, flash);
		return grid;
	},
};

export const kineticCelebrations: Celebration[] = [dmdZoom, curtainWipe, venetianBlinds, irisOpen, typewriterSlam, ribbonScroll];
