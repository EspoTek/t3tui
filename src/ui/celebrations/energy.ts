import {WORD_BOT, WORD_TOP, bannerLayout, drawWord, letterColor, settledBanner} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, clamp, easeInOutCubic, easeOutCubic, makeGrid, put, putInt, seededRng, type Celebration} from './types.ts';

// High-energy light and electrical effects: twin lasers, forked lightning,
// CRT monitor warm-up, rotating radar beam, flickering neon tubes and RGB prism strobe.

// ---- 13. laser-etch (dual corner laser beams burning pixels into the display) ----

const drawLine = (grid: ReturnType<typeof makeGrid>, x0: number, y0: number, x1: number, y1: number, color: string) => {
	const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
	const dx = x1 - x0;
	const dy = y1 - y0;
	const slope = Math.abs(dy / (dx || 0.001));
	const ch = slope < 0.35 ? '─' : slope > 2.4 ? '│' : dx * dy > 0 ? '╲' : '╱';
	for (let i = 1; i < steps; i++) {
		const t = i / steps;
		put(grid, x0 + dx * t, y0 + dy * t, {ch, color});
	}
};

const laserEtch: Celebration = {
	name: 'laser-etch',
	description: 'Twin ruby laser beams sweep from the top corners and burn the letters into molten amber',
	frameMs: FRAME_MS,
	length: () => 46,
	frame: (frame, width, height) => {
		const total = 46;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const burnEnd = animEnd - 6;
		const p = clamp(frame / burnEnd, 0, 1);

		const grid = makeGrid(width, height);
		const leftOriginX = 1;
		const rightOriginX = width - 2;
		const textCells = layout.cells.filter(bc => bc.kind === 'text');
		// Split text cells into left and right halves sorted top-to-bottom, outside-in.
		const midX = width / 2;
		const leftCells = textCells.filter(bc => bc.x < midX).sort((a, b) => a.y - b.y || a.x - b.x);
		const rightCells = textCells.filter(bc => bc.x >= midX).sort((a, b) => a.y - b.y || b.x - a.x);

		const lCount = Math.min(leftCells.length, Math.max(1, Math.floor(p * (leftCells.length + 1))));
		const rCount = Math.min(rightCells.length, Math.max(1, Math.floor(p * (rightCells.length + 1))));

		// Paint frame smoothly as lasers finish etching.
		if (frame >= burnEnd - 4) {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		// Etched pixels cool from white-hot to bright orange to final amber.
		const paintHalf = (list: typeof leftCells, count: number, originX: number) => {
			for (let i = 0; i < count; i++) {
				const bc = list[i]!;
				const age = count - 1 - i;
				const cell = age < 3 && frame < burnEnd ? {...bc.cell, color: '#ffffff', bold: true} : age < 8 && frame < burnEnd + 2 ? {...bc.cell, color: '#ff3b3b'} : bc.cell;
				putInt(grid, bc.x, bc.y, cell);
			}
			const tip = list[Math.min(count - 1, list.length - 1)];
			if (tip && frame < burnEnd) {
				drawLine(grid, originX, 0, tip.x, tip.y, '#ff2a55');
				putInt(grid, originX, 0, {ch: '◈', color: '#ff6b80', bold: true});
				putInt(grid, tip.x, tip.y, {ch: '✶', color: '#ffffff', bold: true});
				put(grid, tip.x + (frame % 2 === 0 ? 1 : -1), tip.y + 1, {ch: '·', color: DMD.gold});
			}
		};

		paintHalf(leftCells, lCount, leftOriginX);
		paintHalf(rightCells, rCount, rightOriginX);
		return grid;
	},
};

// ---- 14. lightning-strike (jagged high-voltage arcs supercharging the banner) ----

const lightningStrike: Celebration = {
	name: 'lightning-strike',
	description: 'Forked electric-blue lightning bolts strike down from above and supercharge the banner with afterglow',
	frameMs: FRAME_MS,
	length: () => 38,
	frame: (frame, width, height, seed) => {
		const total = 38;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);
		const rng = seededRng(`${seed}:bolt:${Math.floor(frame / 2)}`);

		const strikePeak = 12;
		const flashFrame = frame === strikePeak || frame === strikePeak + 1 || frame === strikePeak + 5;

		// Full-display discharge strobe at strike impact.
		if (flashFrame) {
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const bc = layout.grid[y]![x];
					if (bc) putInt(grid, x, y, {...bc, color: '#ffffff', bold: true});
					else if ((x + y + frame) % 3 === 0) putInt(grid, x, y, {ch: '░', color: '#38b6ff'});
				}
			}
		} else if (frame > strikePeak) {
			// Banner cools down from electric cyan/white into warm DMD amber.
			const cool = clamp((frame - strikePeak) / (animEnd - strikePeak - 2), 0, 1);
			for (const bc of layout.cells) {
				if (cool < 0.35 && bc.kind === 'text') putInt(grid, bc.x, bc.y, {...bc.cell, color: '#9ef0ff', bold: true});
				else if (cool < 0.65 && bc.kind === 'text') putInt(grid, bc.x, bc.y, {...bc.cell, color: DMD.bright});
				else putInt(grid, bc.x, bc.y, bc.cell);
			}
		} else {
			// Faint charged shimmer of the banner before the main bolt lands.
			for (const bc of layout.cells) {
				if (bc.kind === 'text' && (bc.x * 7 + bc.y * 13 + frame * 5) % 11 === 0) {
					putInt(grid, bc.x, bc.y, {ch: '·', color: '#4cc9f0'});
				}
			}
		}

		// Jagged lightning bolts striking down during the first half of the show.
		if (frame <= strikePeak + 8) {
			const boltCount = frame < 5 ? 1 : frame <= strikePeak + 2 ? 3 : 1;
			for (let b = 0; b < boltCount; b++) {
				let bx = Math.round(width * (0.25 + 0.5 * rng()));
				for (let y = 0; y < height; y++) {
					const step = Math.floor(rng() * 5) - 2;
					const nextX = clamp(bx + step, 1, width - 2);
					const ch = step < 0 ? '╱' : step > 0 ? '╲' : '│';
					putInt(grid, bx, y, {ch, color: '#ffffff', bold: true});
					putInt(grid, bx - 1, y, {ch: '·', color: '#4cc9f0'});
					putInt(grid, bx + 1, y, {ch: '·', color: '#4cc9f0'});
					// Occasional side fork.
					if (y >= 2 && y <= height - 3 && rng() < 0.35) {
						const dir = rng() < 0.5 ? -1 : 1;
						putInt(grid, bx + dir * 2, y + 1, {ch: dir < 0 ? '╱' : '╲', color: '#72efdd'});
					}
					bx = nextX;
				}
			}
		}

		return grid;
	},
};

// ---- 15. crt-boot (retro CRT phosphor dot expanding into scanlines) ----

const crtBoot: Celebration = {
	name: 'crt-boot',
	description: 'A retro cathode-ray tube powers on from a white centre dot through horizontal phosphor scanlines',
	frameMs: FRAME_MS,
	length: () => 39,
	frame: (frame, width, height) => {
		const total = 39;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const grid = makeGrid(width, height);
		const cx = Math.floor(width / 2);
		const cy = Math.floor(height / 2);

		if (frame < 7) {
			// Phase 1: horizontal phosphor beam shoots outward from centre.
			const halfW = Math.max(1, Math.round(easeOutCubic(frame / 6) * (width / 2)));
			for (let x = cx - halfW; x <= cx + halfW; x++) {
				const dist = Math.abs(x - cx) / Math.max(1, halfW);
				const ch = dist < 0.25 ? '█' : dist < 0.7 ? '═' : '─';
				const color = dist < 0.3 ? '#ffffff' : '#80ffdb';
				putInt(grid, x, cy, {ch, color, bold: dist < 0.3});
			}
			return grid;
		}

		// Phase 2: beam expands vertically with glowing scanline edges.
		const expandP = easeInOutCubic(clamp((frame - 7) / (animEnd - 12), 0, 1));
		const halfH = Math.ceil(expandP * Math.ceil(height / 2));
		const yTop = Math.max(0, cy - halfH);
		const yBot = Math.min(height - 1, cy + halfH);
		const scanRow = (frame * 2) % height;

		for (let y = yTop; y <= yBot; y++) {
			const edge = (y === yTop || y === yBot) && expandP < 0.98;
			const isScan = y === scanRow && frame < animEnd - 4;
			for (let x = 0; x < width; x++) {
				if (edge) {
					putInt(grid, x, y, {ch: '═', color: '#b8f2e6', bold: true});
					continue;
				}
				const bc = layout.grid[y]![x];
				if (bc) {
					const phosphor = frame < 16 ? '#72efdd' : isScan ? '#ffffff' : bc.color;
					putInt(grid, x, y, {...bc, color: phosphor, bold: isScan || bc.bold});
				} else if (isScan && x % 2 === 0) {
					putInt(grid, x, y, {ch: '─', color: '#2b4c47'});
				}
			}
		}

		return grid;
	},
};

// ---- 16. radar-sweep (rotating phosphor radar beam lighting pixels as it sweeps) ----

const radarSweep: Celebration = {
	name: 'radar-sweep',
	description: 'A rotating phosphor radar sweep illuminates the banner pixels as its beam crosses them',
	frameMs: FRAME_MS,
	length: () => 45,
	frame: (frame, width, height) => {
		const total = 45;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const sweepEnd = animEnd - 6;
		const grid = makeGrid(width, height);
		const cx = (width - 1) / 2;
		const cy = (height - 1) / 2;
		const maxR = Math.hypot(cx, cy * 2.1);

		const startAngle = -Math.PI;
		const sweptTotal = clamp(frame / sweepEnd, 0, 1) * Math.PI * 2;
		const beamAngle = startAngle + sweptTotal;
		const shiftingToAmber = frame >= sweepEnd;

		// Faint concentric radar range rings during the sweep.
		if (!shiftingToAmber) {
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const r = Math.hypot(x - cx, (y - cy) * 2.1);
					if (Math.abs((r % 10) - 5) < 0.45 && r < maxR * 0.95) {
						putInt(grid, x, y, {ch: '·', color: '#1b5e3c'});
					}
				}
			}
		}

		// Illuminate every banner cell once the sweeping beam passes its angle.
		for (const bc of layout.cells) {
			const ang = Math.atan2((bc.y - cy) * 2.1, bc.x - cx); // -PI..PI
			const rel = ang - startAngle; // 0..2PI
			if (rel <= sweptTotal || shiftingToAmber) {
				const age = sweptTotal - rel;
				const color = shiftingToAmber
					? frame < animEnd - 3 && bc.kind === 'text'
						? DMD.bright
						: bc.cell.color
					: age < 0.35
						? '#d8ffea'
						: age < 1.0
							? '#45f08f'
							: '#29b86c';
				putInt(grid, bc.x, bc.y, {...bc.cell, color, bold: age < 0.35});
			}
		}

		// Rotating bright green radar arm with trailing phosphor wedge.
		if (!shiftingToAmber) {
			const steps = Math.ceil(maxR);
			for (let trail = 0; trail < 4; trail++) {
				const a = beamAngle - trail * 0.14;
				const color = trail === 0 ? '#d8ffea' : trail === 1 ? '#45f08f' : '#1b7a48';
				const ch = trail === 0 ? '●' : trail === 1 ? '•' : '·';
				for (let r = 1; r <= steps; r += trail === 0 ? 1 : 2) {
					const x = cx + Math.cos(a) * r;
					const y = cy + (Math.sin(a) * r) / 2.1;
					put(grid, x, y, {ch: trail === 0 && r < steps - 1 ? '•' : ch, color, bold: trail === 0});
				}
			}
			put(grid, cx, cy, {ch: '◎', color: '#d8ffea', bold: true});
		}

		return grid;
	},
};

// ---- 17. neon-flicker (buzzing arcade neon sign sputtering on letter by letter) ----

const neonFlicker: Celebration = {
	name: 'neon-flicker',
	description: 'Neon tube letters sputter and crackle in magenta, cyan and gold before surging on steady',
	frameMs: FRAME_MS,
	length: () => 41,
	frame: (frame, width, height, seed) => {
		const total = 41;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const settleStart = animEnd - 6;
		const rng = seededRng(`${seed}:neon`);
		const neonColors = ['#ff3dc8', '#29e7ff', DMD.gold, '#ff595e', '#8ac926'];

		// Each of the 13 letters gets its own buzz schedule and tube hue.
		const letterSpecs = Array.from({length: 13}, () => ({
			turnOn: Math.floor(rng() * 14),
			hue: neonColors[Math.floor(rng() * neonColors.length)]!,
			phase: Math.floor(rng() * 100),
		}));

		const grid = makeGrid(width, height);
		const canvas = new PixelCanvas(width, height);

		for (const bp of layout.pixels) {
			const spec = letterSpecs[bp.letterIndex]!;
			const steady = frame >= settleStart;
			const lit = steady || (frame >= spec.turnOn && ((frame * 7 + spec.phase) % 5 !== 0 || frame > spec.turnOn + 10));
			if (lit) {
				const surge = frame === settleStart || frame === spec.turnOn;
				const color = steady ? bp.color : surge ? '#ffffff' : frame >= settleStart - 4 ? bp.color : spec.hue;
				canvas.setInt(bp.px, bp.py, color);
			}
		}

		// Buzzing frame lights and tiny electrical crackle sparks.
		for (const bc of layout.cells) {
			if (bc.kind !== 'frame') continue;
			if (frame >= settleStart - 2 || (bc.x + frame) % 3 === 0) {
				putInt(grid, bc.x, bc.y, frame >= settleStart - 2 ? bc.cell : {ch: bc.cell.ch, color: '#ff3dc8'});
			}
		}
		if (frame < settleStart) {
			const sparkRng = seededRng(`${seed}:neonspark:${frame}`);
			for (let s = 0; s < 8; s++) {
				const sx = layout.plaqueLeft + Math.floor(sparkRng() * (layout.plaqueRight - layout.plaqueLeft));
				const sy = 1 + Math.floor(sparkRng() * (height - 2));
				putInt(grid, sx, sy, {ch: s % 2 === 0 ? '✶' : '·', color: s % 2 === 0 ? '#29e7ff' : '#ff3dc8'});
			}
		}

		canvas.blitTo(grid);
		return grid;
	},
};

// ---- 18. strobe-prism (RGB chromatic split converging over rainbow strobe bars) ----

const strobePrism: Celebration = {
	name: 'strobe-prism',
	description: 'Red, cyan and gold ghost copies oscillate out of phase and snap into crisp alignment',
	frameMs: FRAME_MS,
	length: () => 38,
	frame: (frame, width, height) => {
		const total = 38;
		if (frame >= total - HOLD_FRAMES) return settledBanner(width, height);

		const layout = bannerLayout(width, height);
		const animEnd = total - HOLD_FRAMES;
		const convergeEnd = animEnd - 5;
		const p = clamp(frame / convergeEnd, 0, 1);
		const damp = Math.pow(1 - p, 1.5);
		const offset = Math.round(Math.sin(frame * 0.95) * 14 * damp);

		const grid = makeGrid(width, height);
		// Subtle rainbow horizontal strobe lines during early oscillation.
		if (frame < convergeEnd - 2 && frame % 2 === 0) {
			const strobePalette = ['#ff3b6b', '#ffb000', '#00f5d4', '#9b5de5'];
			const barY = (frame * 3) % height;
			const col = strobePalette[(frame / 2) % strobePalette.length]!;
			for (let x = 0; x < width; x += 2) putInt(grid, x, barY, {ch: '─', color: col});
		}

		const canvas = new PixelCanvas(width, height);
		if (Math.abs(offset) > 0 && frame < convergeEnd) {
			drawWord(canvas, WORD_TOP, layout.topX - offset, layout.topPy, () => '#ff2a6d');
			drawWord(canvas, WORD_BOT, layout.botX + offset, layout.botPy, () => '#ff2a6d');
			drawWord(canvas, WORD_TOP, layout.topX + offset, layout.topPy, () => '#05d9e8');
			drawWord(canvas, WORD_BOT, layout.botX - offset, layout.botPy, () => '#05d9e8');
		}
		const flash = frame === convergeEnd || frame === convergeEnd + 1;
		drawWord(canvas, WORD_TOP, layout.topX, layout.topPy, r => (flash ? '#ffffff' : letterColor(0, r)));
		drawWord(canvas, WORD_BOT, layout.botX, layout.botPy, r => (flash ? '#ffffff' : letterColor(1, r)));

		if (frame >= convergeEnd - 3) {
			for (const bc of layout.cells) {
				if (bc.kind === 'frame') putInt(grid, bc.x, bc.y, bc.cell);
			}
		}

		canvas.blitTo(grid, flash);
		return grid;
	},
};

export const energyCelebrations: Celebration[] = [laserEtch, lightningStrike, crtBoot, radarSweep, neonFlicker, strobePrism];
