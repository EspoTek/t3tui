import {DotField, RAMPS, WHITE_HOT, cellPy, cooling, memo, paintBanner, paintPlaque, plaqueColor} from './fx.ts';
import {FONT_GAP, FONT_H, FONT_W, WORD_BOT, WORD_TOP, bannerLayout, drawWord, letterColor, settledBanner, wordWidth, type BannerLayout} from './banner.ts';
import {DMD, FRAME_MS, HOLD_FRAMES, PixelCanvas, makeGrid, seededRng, type Celebration, type Grid} from './types.ts';

// Pinball playfield events on the dot-matrix display: the big moments of a game
// (a drop-target bank ripped down, a skill shot, a flipper combo, a ramp
// shot, a jackpot), drawn the way a pinball machine's DMD draws them, in the same grid
// of square dots as the banner. Each one ends on the shared THREAD SETTLED
// banner, and what happens on the playfield is what reveals it.

// ---- shared helpers ----

type Point = {x: number; y: number};

// The colour of a lamp `age` frames after it was struck, for ages that fall
// between frames: the shared white-hot cooling, unlit before it is struck.
const struck = (age: number, own: string): string | null => cooling(WHITE_HOT, Math.floor(age), own);

// Moves every pixel of a canvas by (dx, dy) pixels, for a screen shake.
const shiftCanvas = (src: PixelCanvas, dx: number, dy: number): PixelCanvas => {
	if (dx === 0 && dy === 0) return src;
	const out = new PixelCanvas(src.width, src.height);
	for (let y = 0; y < src.pxHeight; y++) {
		for (let x = 0; x < src.width; x++) {
			const c = src.getInt(x, y);
			if (c) out.setInt(x + dx, y + dy, c);
		}
	}
	return out;
};

// Moves every cell of a grid sideways by dx cells, for a screen shake.
const shiftGrid = (grid: Grid, dx: number): Grid => {
	if (dx === 0) return grid;
	return grid.map(row => row.map((_, x) => row[x - dx] ?? null));
};

// Draws a moving ball as a bright head with a motion streak behind it along
// its path, sampled finely enough that a fast ball leaves an unbroken trail.
// `span` is how many frames of travel the streak covers.
const streak = (field: DotField, path: (t: number) => Point | null, t: number, span: number, radius: number, amount = 1): void => {
	const head = path(t);
	if (!head) return;
	const tail = path(t - span) ?? head;
	const n = Math.max(4, Math.min(90, Math.ceil(Math.hypot(head.x - tail.x, head.y - tail.y))));
	for (let k = n; k >= 1; k--) {
		const p = path(t - (span * k) / n);
		if (!p) continue;
		const f = 1 - k / (n + 1);
		field.max(p.x, p.y, amount * 0.75 * f * f);
	}
	field.splat(head.x, head.y, radius, amount * 1.3);
};

// Draws the steel ball as a shaded disc lit from the top left, with a ring of
// dark pixels around it (the mask a DMD sprite carries) so it stays visible in
// front of anything else that is lit.
const drawBall = (canvas: PixelCanvas, x: number, y: number, r: number, mask = true): void => {
	const cx = Math.round(x);
	const cy = Math.round(y);
	const reach = Math.ceil(r + 1);
	for (let dy = -reach; dy <= reach; dy++) {
		for (let dx = -reach; dx <= reach; dx++) {
			const d = Math.hypot(dx, dy);
			if (d > r + 1) continue;
			if (d > r) {
				if (mask) canvas.setInt(cx + dx, cy + dy, null);
				continue;
			}
			const lightSide = -(dx + dy) / Math.max(1, r);
			canvas.setInt(cx + dx, cy + dy, lightSide > 0.6 ? '#ffffff' : lightSide > -0.6 ? '#d0d0d0' : '#8a8a8a');
		}
	}
};

// Removes light from inside the 5x7 boxes of the letters `lit` accepts, so
// sparks pass behind lit lettering instead of speckling the gaps in its strokes.
// A margin of a pixel or two also keeps a dark border round each letter, the
// way DMD artwork masks text that sits over a busy picture.
const clearLetterBoxes = (field: DotField, layout: BannerLayout, lit: (letterIndex: number) => boolean, margin = 0): void => {
	for (let i = 0; i < WORD_TOP.length + WORD_BOT.length; i++) {
		if (!lit(i)) continue;
		const top = i < WORD_TOP.length;
		const x0 = (top ? layout.topX : layout.botX) + (top ? i : i - WORD_TOP.length) * (FONT_W + FONT_GAP);
		const y0 = top ? layout.topPy : layout.botPy;
		for (let y = Math.max(0, y0 - margin); y < Math.min(field.pxHeight, y0 + FONT_H + margin); y++) {
			for (let x = Math.max(0, x0 - margin); x < Math.min(field.width, x0 + FONT_W + margin); x++) field.v[y * field.width + x] = 0;
		}
	}
};

// ---- 1. drop-targets ----

// Two long banks of silver drop targets stand across the whole panel, one on
// each line of the banner, with the letters hidden behind the targets in the
// middle. A ball rips along one bank knocking every target down, rebounds off
// the side wall onto the other bank and rips back along it. Each target flashes
// as it is struck, falls away into the playfield and uncovers its letter from
// the top down, white-hot, while the bezel lights behind the ball. When the last
// target drops, a flash runs back across the completed bank.

const DT_LEN = 44;
const DT_PASS1 = [-1, 13] as const; // frames the first pass runs between
const DT_TRANSFER_END = 16; // the ball has dropped (or climbed) onto the other bank
const DT_PASS2_END = 29;
// Grey plates with a lit top edge and a dark groove across the middle.
const DT_PLATE = ['#eeeeee', '#c8c8c8', '#a8a8a8', '#585858', '#a8a8a8', '#909090', '#686868'];
const DT_SPARK_GRAVITY = 0.32;

type DtSpark = {vx: number; vy: number; dy0: number; life: number};
type DtTarget = {x: number; lane: 0 | 1; letter: number | null; hit: number; sparks: DtSpark[]};
type DtPlan = {
	first: 0 | 1;
	dir: 1 | -1;
	laneTop: [number, number];
	laneY: [number, number];
	wall: Point;
	ball: (t: number) => Point | null;
	passTime: (lane: 0 | 1, x: number) => number;
	targets: DtTarget[];
	complete: number;
	lastX: number;
};

// The ball slows a little as it ploughs through a bank: distance covered over
// a pass as a function of the pass's progress u, and its inverse.
const dtTravel = (u: number): number => 1.25 * u - 0.25 * u * u;
const dtTravelInv = (s: number): number => (1.25 - Math.sqrt(1.5625 - Math.min(1, Math.max(0, s)))) / 0.5;

// How far a struck target has fallen `age` frames after the hit, in pixels.
const dtDrop = (age: number): number => (age <= 0 ? 0 : 0.9 * age * age + 0.6 * age);
// How long after the hit the target's top edge falls past glyph row g.
const dtUncover = (g: number): number => (-0.6 + Math.sqrt(0.36 + 3.6 * (g + 0.5))) / 1.8;

const dropPlans = new Map<string, DtPlan>();

const dropPlan = (seed: string, width: number, height: number): DtPlan => memo(dropPlans, `${seed}|${width}x${height}`, () => makeDropPlan(seed, width, height));

const makeDropPlan = (seed: string, width: number, height: number): DtPlan => {
	const layout = bannerLayout(width, height);
	const rng = seededRng(`${seed}:drop-targets`);
	const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
	const first: 0 | 1 = rng() < 0.5 ? 0 : 1;
	const second: 0 | 1 = first === 0 ? 1 : 0;
	const laneTop: [number, number] = [layout.topPy, layout.botPy];
	const laneY: [number, number] = [layout.topPy + 3, layout.botPy + 3];
	const start = dir > 0 ? -4 : width + 3;
	const wallX = dir > 0 ? width - 2 : 1;
	const bounceX = wallX - dir * 5;
	const exit = start;
	const [p1s, p1e] = DT_PASS1;

	const ball = (t: number): Point | null => {
		if (t < p1s || t > DT_PASS2_END) return null;
		if (t <= p1e) return {x: start + (wallX - start) * dtTravel((t - p1s) / (p1e - p1s)), y: laneY[first]};
		if (t <= DT_TRANSFER_END) {
			// Off the wall and onto the other bank: falling speeds up, climbing slows down.
			const v = (t - p1e) / (DT_TRANSFER_END - p1e);
			const ease = laneY[second] > laneY[first] ? v * v : 1 - (1 - v) * (1 - v);
			return {x: wallX - dir * 5 * Math.sin((v * Math.PI) / 2), y: laneY[first] + (laneY[second] - laneY[first]) * ease};
		}
		return {x: bounceX + (exit - bounceX) * dtTravel((t - DT_TRANSFER_END) / (DT_PASS2_END - DT_TRANSFER_END)), y: laneY[second]};
	};

	const passTime = (lane: 0 | 1, x: number): number =>
		lane === first
			? p1s + dtTravelInv((x - start) / (wallX - start)) * (p1e - p1s)
			: DT_TRANSFER_END + dtTravelInv((x - bounceX) / (exit - bounceX)) * (DT_PASS2_END - DT_TRANSFER_END);

	// Each bank is the letters of its word plus blank targets at the same pitch
	// out to both edges of the panel.
	const targets: DtTarget[] = [];
	const addBank = (lane: 0 | 1, wordX: number, letters: number, letterOffset: number) => {
		const pitch = 6;
		let x0 = wordX;
		while (x0 - pitch >= 0) x0 -= pitch;
		for (let x = x0; x + 4 <= width - 1; x += pitch) {
			const i = (x - wordX) / pitch;
			const letter = i >= 0 && i < letters ? letterOffset + i : null;
			const passDir = lane === first ? dir : -dir;
			const sparks = Array.from({length: letter === null ? 3 : 5}, () => ({
				vx: passDir * (0.6 + rng() * 2.2),
				vy: -(0.5 + rng() * 1.8),
				dy0: (rng() - 0.5) * 5,
				life: 6 + Math.floor(rng() * 6),
			}));
			targets.push({x, lane, letter, hit: passTime(lane, x + 2), sparks});
		}
	};
	addBank(0, layout.topX, 6, 0);
	addBank(1, layout.botX, 7, 6);

	const down = dtUncover(6) + 0.5;
	const last = targets.reduce((a, b) => (b.hit > a.hit ? b : a));
	return {first, dir, laneTop, laneY, wall: {x: wallX, y: laneY[first]}, ball, passTime, targets, complete: last.hit + down, lastX: last.x + 2};
};

const dropTargets: Celebration = {
	name: 'drop-targets',
	description: 'A ball rips along a bank of drop targets, rebounds off the side wall and rips back along a second bank, and the targets it knocks down fall away to uncover the letters hidden behind them',
	frameMs: FRAME_MS,
	length: () => DT_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= DT_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const t = frame;
		const layout = bannerLayout(width, height);
		const plan = dropPlan(seed, width, height);
		const byLetter = new Map<number, DtTarget>();
		for (const tg of plan.targets) if (tg.letter !== null) byLetter.set(tg.letter, tg);

		// Once the bank is down, a flash runs back across it from the last target.
		// It leans like a glint, half a column per pixel row.
		const waveFront = t >= plan.complete ? (t - plan.complete) * Math.max(8, width / 7) : -99;
		const inWave = (x: number, py: number): number => Math.abs(Math.abs(x + (py - height) * 0.5 - plan.lastX) - waveFront);

		const grid = makeGrid(width, height);
		paintPlaque(
			grid,
			layout,
			bc => plan.passTime(cellPy(bc.y) < height ? 0 : 1, bc.x) <= t,
			bc => {
				const age = t - plan.passTime(cellPy(bc.y) < height ? 0 : 1, bc.x);
				return age < 2 || inWave(bc.x, cellPy(bc.y)) < 3 ? DMD.bright : plaqueColor(bc);
			},
		);

		const canvas = new PixelCanvas(width, height);
		// The completion flash is a band of light running across both banks.
		if (waveFront >= 0) {
			const band = new DotField(width, height);
			const fade = Math.max(0.3, 1 - waveFront / width);
			for (const x of [plan.lastX + waveFront, plan.lastX - waveFront]) band.line(x + height * 0.5, 0, x - height * 0.5, height * 2 - 1, 0.5 * fade, 1.3);
			clearLetterBoxes(band, layout, () => true, 1);
			band.paint(canvas, RAMPS.amber, 0.08);
		}
		paintBanner(canvas, layout, p => {
			const tg = byLetter.get(p.letterIndex);
			if (!tg) throw new Error(`drop-targets: no target for letter ${p.letterIndex}`);
			const col = struck(t - tg.hit - dtUncover(p.glyphRow), p.color);
			if (!col) return null;
			const w = inWave(p.px, p.py);
			return w < 1.5 ? '#ffffff' : w < 4 ? DMD.bright : col;
		});

		// The targets: standing, flashing as they are struck, then dropping out of their slots.
		for (const tg of plan.targets) {
			const age = t - tg.hit;
			const d = Math.round(dtDrop(age));
			if (d > 6) continue;
			const kick = age >= 0 && age < 1.5 ? (tg.lane === plan.first ? plan.dir : -plan.dir) : 0;
			const top = plan.laneTop[tg.lane];
			for (let r = 0; r + d <= 6; r++) {
				const col = age >= 0 && age < 1 ? (r === 0 ? DMD.bright : DMD.gold) : DT_PLATE[r]!;
				for (let c = 0; c < 5; c++) canvas.setInt(tg.x + c + kick, top + r + d, col);
			}
		}

		const light = new DotField(width, height);
		streak(light, plan.ball, t, 1.2, 0.5, 0.8);
		// The ball's rebound off the side wall.
		const wallAge = t - DT_PASS1[1];
		if (wallAge >= 0 && wallAge < 3) light.splat(plan.wall.x, plan.wall.y, 4 - wallAge, 1.3 - wallAge * 0.35);
		for (const tg of plan.targets) {
			const age = t - tg.hit;
			if (age < 0) continue;
			for (const s of tg.sparks) {
				if (age >= s.life) continue;
				const fade = 1 - age / s.life;
				for (let tr = 0; tr < 2; tr++) {
					const a = Math.max(0, age - tr * 0.5);
					const drag = (1 - Math.pow(0.82, a)) / 0.18;
					light.max(tg.x + 2 + s.vx * drag, plan.laneY[tg.lane] + s.dy0 + s.vy * drag + 0.5 * DT_SPARK_GRAVITY * a * a, fade * (tr === 0 ? 0.9 : 0.4));
				}
			}
		}
		clearLetterBoxes(light, layout, i => {
			const tg = byLetter.get(i);
			if (!tg) throw new Error(`drop-targets: no target for letter ${i}`);
			return t > tg.hit + dtUncover(6);
		});
		light.paint(canvas, RAMPS.white, 0.08);
		const ball = plan.ball(t);
		if (ball) drawBall(canvas, ball.x, ball.y, 2.2);

		// A jolt where the ball hits the wall and when the bank completes.
		const wallShake = wallAge >= 0 && wallAge < 1 ? 1 : 0;
		const cAge = t - plan.complete;
		const shakeX = cAge >= 0 && cAge < 3 ? [1, -1, 1][Math.floor(cAge)]! : 0;
		const shakeY = wallShake || (cAge >= 0 && cAge < 1 ? 1 : 0);
		shiftCanvas(canvas, 0, shakeY).blitTo(grid);
		return shiftGrid(grid, shakeX);
	},
};

// ---- 2. skill-shot ----

// The plunger is drawn back against its spring at one end of the lane that runs
// between the two words, the spring bunching up, the arrow inserts along the
// lane filling one by one and the whole assembly trembling at full stretch. On
// release the ball rockets down the lane to the lit target at the far end. Its
// light spills up and down out of the lane behind it like a wake, so the
// letters open from the inside edge outward, and the bezel lights as the wake
// reaches it. The ball smacks the target, which bursts into sparks, the panel
// jolts, and the shock rolls back across the banner as a glint.

const SS_LEN = 42;
const SS_RELEASE = 13.5;
const SS_FLIGHT = 6;
const SS_IMPACT = SS_RELEASE + SS_FLIGHT;
const SS_WAKE = 0.3; // frames for the wake to spread one pixel out of the lane
const SS_BALL_R = 2.2;
const SS_GRAVITY = 0.22;

type SsSpark = {vx: number; vy: number; life: number};
type SsPlan = {
	dir: 1 | -1;
	laneY: number;
	rest: number; // the plunger tip's resting column, counted from its own end
	maxPull: number;
	targetX: number; // the target's face, counted from the plunger's end
	arrows: number[]; // left column of each arrow insert, counted from the plunger's end
	sparks: SsSpark[];
};

// A lane arrow insert pointing away from the plunger, eight pixels tall and
// centred on the lane.
const SS_ARROW = ['11000', '01100', '00110', '00011', '00011', '00110', '01100', '11000'];

const ssTravel = (u: number): number => 1.3 * u - 0.3 * u * u;
const ssTravelInv = (s: number): number => (1.3 - Math.sqrt(1.69 - 1.2 * Math.min(1, Math.max(0, s)))) / 0.6;

const skillPlans = new Map<string, SsPlan>();

const skillPlan = (seed: string, width: number, height: number): SsPlan => memo(skillPlans, `${seed}|${width}x${height}`, () => makeSkillPlan(seed, width, height));

const makeSkillPlan = (seed: string, width: number, height: number): SsPlan => {
	const layout = bannerLayout(width, height);
	const rng = seededRng(`${seed}:skill-shot`);
	const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
	const rest = 12 + Math.floor(width / 30);
	const maxPull = 5 + Math.floor(width / 40);
	const targetX = width - 5;
	const arrows: number[] = [];
	const spacing = 7 + Math.floor(rng() * 2);
	for (let x = rest + 9; x + 4 < targetX - 3; x += spacing) arrows.push(x);
	const sparks = Array.from({length: 22 + Math.floor(width / 8)}, () => {
		const angle = Math.PI * (0.55 + rng() * 0.9); // back out of the target, up and down
		const speed = 1.2 + rng() * 2.8;
		return {vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed * 0.8 - 0.6, life: 7 + Math.floor(rng() * 8)};
	});
	return {dir, laneY: (layout.topPy + 6 + layout.botPy) / 2, rest, maxPull, targetX, arrows, sparks};
};

const skillShot: Celebration = {
	name: 'skill-shot',
	description: 'The plunger is drawn back trembling against its spring, then the ball rockets down the lane between the words, its wake lighting the letters outward, and smacks the lit target at the far end hard enough to shake the panel',
	frameMs: FRAME_MS,
	length: () => SS_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= SS_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const t = frame;
		const layout = bannerLayout(width, height);
		const plan = skillPlan(seed, width, height);
		const {laneY, rest, maxPull, targetX} = plan;
		// Geometry is worked out with the plunger at the left, and X mirrors it when the plunger is on the right.
		const X = (x: number): number => (plan.dir > 0 ? x : width - 1 - x);
		const launchX = rest + 2 + SS_BALL_R;
		const ballX = (tt: number): number | null => {
			if (tt < SS_RELEASE) return null;
			if (tt <= SS_IMPACT) return launchX + (targetX - SS_BALL_R - launchX) * ssTravel((tt - SS_RELEASE) / SS_FLIGHT);
			return null;
		};
		// When the ball went past column x (in plunger-left coordinates).
		const passTime = (x: number): number => SS_RELEASE + ssTravelInv((x - launchX) / (targetX - SS_BALL_R - launchX)) * SS_FLIGHT;
		const wakeAge = (x: number, py: number): number => t - passTime(X(x)) - Math.abs(py - laneY) * SS_WAKE;

		// The shock from the impact, rolling back across the panel from the target.
		const impactAge = t - SS_IMPACT;
		const shock = impactAge >= 0 ? impactAge * (width / 6.5) : -99;
		const tx = X(targetX + 1);
		const inShock = (x: number, py: number): number => Math.abs(Math.hypot(x - tx, (py - laneY) * 1.5) - shock);
		// Then the award light sweeps once more across the plaque, away from the target.
		const sheenAge = (t - SS_IMPACT - 6) / 7;
		const plaqueNear = plan.dir > 0 ? layout.plaqueRight + 4 : layout.plaqueLeft - 4;
		const plaqueFar = plan.dir > 0 ? layout.plaqueLeft - 4 : layout.plaqueRight + 4;
		const sheen = sheenAge >= 0 && sheenAge <= 1 ? plaqueNear + (plaqueFar - plaqueNear) * sheenAge : -999;
		const inSheen = (x: number, py: number): number => Math.abs(x + (py - laneY) * 0.5 - sheen);

		const grid = makeGrid(width, height);
		paintPlaque(
			grid,
			layout,
			bc => wakeAge(bc.x, cellPy(bc.y)) >= 0,
			bc => {
				const age = wakeAge(bc.x, cellPy(bc.y));
				return age < 2 || inShock(bc.x, cellPy(bc.y)) < 3 || inSheen(bc.x, cellPy(bc.y)) < 2 ? DMD.bright : plaqueColor(bc);
			},
		);

		const canvas = new PixelCanvas(width, height);

		// The plunger: housing, rod, spring and tip, drawn back and trembling, then
		// snapping forward and ringing on its spring before it powers down.
		const pull = t < SS_RELEASE ? maxPull * (0.15 + 0.85 * (1 - Math.pow(1 - t / SS_RELEASE, 3))) : 0;
		const power = pull / maxPull;
		const tremble = t < SS_RELEASE && t >= 7 ? (t % 2 === 0 ? 0 : -1) : 0;
		const ring = t >= SS_RELEASE ? maxPull * 0.55 * Math.exp(-(t - SS_RELEASE) / 2.2) * Math.cos((t - SS_RELEASE) * 2.3) : 0;
		const tip = Math.round(rest - pull + tremble + ring);
		const plungerAge = t - SS_RELEASE - 3;
		const plungerLit = plungerAge < 0 ? 1 : Math.max(0, 1 - plungerAge / 3);
		if (plungerLit > 0) {
			const shade = (c: string, dim: string) => (plungerLit > 0.5 ? c : dim);
			for (let py = Math.ceil(laneY - 6); py <= Math.floor(laneY + 6); py++) {
				canvas.setInt(X(0), py, shade('#808080', '#303030'));
				canvas.setInt(X(1), py, shade('#c8c8c8', '#585858'));
			}
			for (let x = 2; x < tip; x++) {
				canvas.setInt(X(x), Math.floor(laneY), shade('#585858', '#303030'));
				canvas.setInt(X(x), Math.ceil(laneY), shade('#585858', '#303030'));
			}
			// The spring is a helix seen side on: the strand behind the rod dim, the
			// one in front bright. Squeezed shorter, its turns crowd together.
			const coilLen = Math.max(1, tip - 2);
			const turns = 4;
			for (const front of [false, true]) {
				for (let s = 0; s < coilLen * 4; s++) {
					const phase = (s / (coilLen * 4)) * turns * Math.PI * 2;
					if (Math.sin(phase) > 0 !== front) continue;
					canvas.set(X(2 + s / 4), laneY + 3.2 * Math.cos(phase), front ? shade('#eeeeee', '#585858') : shade('#686868', '#303030'));
				}
			}
			for (let py = Math.ceil(laneY - 4); py <= Math.floor(laneY + 4); py++) {
				canvas.setInt(X(tip), py, shade('#a8a8a8', '#585858'));
				canvas.setInt(X(tip + 1), py, shade('#ffffff', '#808080'));
			}
		}

		// The arrow inserts along the lane are the power meter: they fill as the
		// plunger is drawn and chase toward the target at full stretch, then each
		// flares as the ball passes and goes out.
		const arrows = new DotField(width, height);
		const litCount = Math.round(power * plan.arrows.length);
		for (const [k, ax] of plan.arrows.entries()) {
			const passed = t - passTime(ax + 2);
			let v: number;
			if (t >= SS_RELEASE && passed >= 0) v = passed < 1 ? 1.2 : Math.max(0, 0.9 - (passed - 1) * 0.35);
			else if (t >= SS_RELEASE) v = 0.7;
			else if (t >= SS_RELEASE - 4) v = (((k - t * 1.5) % 3) + 3) % 3 < 1 ? 1 : 0.45;
			else v = k < litCount - 1 ? 0.55 : k === litCount - 1 ? 1 : 0.14;
			for (const [r, row] of SS_ARROW.entries()) {
				for (let c = 0; c < row.length; c++) if (row[c] === '1') arrows.max(X(ax + c), Math.round(laneY - 4.5) + r + 1, v);
			}
		}
		// The ball glows hotter as the spring loads.
		if (t < SS_RELEASE) arrows.splat(X(tip + 2 + SS_BALL_R), laneY, 3.2 + power * 1.8, 0.35 + power * 0.6);
		arrows.paint(canvas, RAMPS.amber, 0.08);

		// Sparks from the burst target fly back down the lane, behind the letters.
		const debris = new DotField(width, height);
		if (impactAge >= 0) {
			for (const s of plan.sparks) {
				if (impactAge >= s.life) continue;
				const fade = 1 - impactAge / s.life;
				for (let tr = 0; tr < 3; tr++) {
					const a = Math.max(0, impactAge - tr * 0.45);
					const drag = (1 - Math.pow(0.86, a)) / 0.14;
					const sx = targetX + s.vx * drag;
					debris.max(X(sx), laneY + s.vy * drag + 0.5 * SS_GRAVITY * a * a, fade * [1, 0.5, 0.25][tr]!);
				}
			}
		}
		clearLetterBoxes(debris, layout, () => true);
		debris.paint(canvas, RAMPS.ember, 0.08);

		// The letters, lit by the wake as it spreads out of the lane, glinting as
		// the shock rolls past, and once more as the award light sweeps back.
		paintBanner(canvas, layout, p => {
			const col = struck(wakeAge(p.px, p.py), p.color);
			if (!col) return null;
			const s = Math.min(inShock(p.px, p.py), inSheen(p.px, p.py) * 1.3);
			return s < 1.5 ? '#ffffff' : s < 3.5 ? DMD.bright : col;
		});

		// The target blinks to call the shot, flares when it is hit and burns out.
		const blink = Math.floor(t / (t < SS_RELEASE - 4 ? 3 : 1)) % 2 === 0;
		const targetCol =
			impactAge < 0 ? (blink ? [RAMPS.ember[4], RAMPS.ember[3]] : [RAMPS.ember[2], RAMPS.ember[1]]) : impactAge < 1 ? ['#ffffff', '#ffffff'] : impactAge < 3 ? [DMD.bright, DMD.gold] : impactAge < 6 ? [RAMPS.ember[2], RAMPS.ember[1]] : null;
		if (targetCol) {
			for (let py = Math.ceil(laneY - 5); py <= Math.floor(laneY + 5); py++) {
				canvas.setInt(X(targetX + 1), py, targetCol[0]!);
				canvas.setInt(X(targetX + 2), py, targetCol[1]!);
			}
		}

		const light = new DotField(width, height);
		const ballPath = (tt: number): Point | null => {
			const bx = ballX(tt);
			return bx === null ? null : {x: X(bx), y: laneY};
		};
		streak(light, ballPath, t, 1.4, 0.5, 0.9);
		if (impactAge >= 0 && impactAge < 3) light.splat(tx, laneY, 6 - impactAge * 1.5, 1.6 - impactAge * 0.45);
		light.paint(canvas, RAMPS.white, 0.08);

		const bx = ballX(t);
		if (bx !== null) drawBall(canvas, X(bx), laneY, SS_BALL_R);
		else if (t < SS_RELEASE) drawBall(canvas, X(tip + 2 + SS_BALL_R), laneY, SS_BALL_R, false);
		else if (impactAge >= 1.5 && impactAge < 6) {
			// Out of the flash, the ball drops away off the target, out of the bottom of the lane.
			drawBall(canvas, X(targetX - SS_BALL_R - impactAge * 1.4), laneY + 0.5 * 0.9 * impactAge * impactAge, SS_BALL_R);
		}

		const shakeX = impactAge >= 0 && impactAge < 4 ? [2, -2, 1, -1][Math.floor(impactAge)]! : 0;
		const shakeY = impactAge >= 0 && impactAge < 2 ? 1 : 0;
		shiftCanvas(canvas, 0, shakeY).blitTo(grid);
		return shiftGrid(grid, shakeX);
	},
};

// ---- 3. flipper-combo ----

// The ball drops onto the flippers at the foot of the panel, and they bat it
// up into the letters again and again, left and right in turn. Every hit sends
// a ripple of light through one column of letters, thumps the panel and
// advances the combo multiplier on the wings. The last flip is the super shot
// straight up the middle: the ball bursts against the top rail, the panel
// jolts, the flash runs out along the bezel and the flippers power down.

const FC_LEN = 44;
const FC_GRAVITY = 1.2;
const FC_PERIOD = 4; // frames from one flip to the next
const FC_HITS = 6;
const FC_FIRST_FLIP = 3;
const FC_SUPER_FLIP = FC_FIRST_FLIP + FC_HITS * FC_PERIOD;
const FC_SUPER_HIT = FC_SUPER_FLIP + 2.5;
const FC_BALL_R = 2;
const FC_REST = 0.34; // flipper angle below the horizontal at rest, in radians
const FC_UP = -0.45;
const FC_RIPPLE = 6; // pixels a hit's ripple spreads per frame
const FC_PELLET = 3; // frames a hit's pellet takes to reach the combo counters

type FcSeg = {t0: number; t1: number; a: Point; b: Point};
type FcHit = {t: number; at: Point; letters: number[]; sparks: {vx: number; vy: number; life: number}[]};
type FcPlan = {
	cx: number;
	pivotY: number;
	len: number;
	gap: number;
	segs: FcSeg[];
	flips: {t: number; side: 0 | 1}[];
	hits: FcHit[];
	top: FcHit; // the super shot's burst against the top rail
};

const fcPlans = new Map<string, FcPlan>();

// Where a point a fraction `frac` along a flipper lies, for the given side and angle.
const fcAlong = (plan: Pick<FcPlan, 'cx' | 'pivotY' | 'len' | 'gap'>, side: 0 | 1, angle: number, frac: number): Point => {
	const sx = side === 0 ? 1 : -1;
	return {x: plan.cx - sx * plan.gap + sx * Math.cos(angle) * plan.len * frac, y: plan.pivotY + Math.sin(angle) * plan.len * frac};
};

const flipperPlan = (seed: string, width: number, height: number): FcPlan => memo(fcPlans, `${seed}|${width}x${height}`, () => makeFlipperPlan(seed, width, height));

const makeFlipperPlan = (seed: string, width: number, height: number): FcPlan => {
	const layout = bannerLayout(width, height);
	const rng = seededRng(`${seed}:flipper-combo`);
	const len = 10 + Math.floor(width / 45);
	const geo = {cx: (width - 1) / 2, pivotY: height * 2 - 1.5, len, gap: len + 2};
	// The ball sits on the flipper's top surface, a little past halfway along.
	const onFlipper = (side: 0 | 1, angle: number): Point => {
		const p = fcAlong(geo, side, angle, 0.62);
		return {x: p.x, y: p.y - 1.3 - FC_BALL_R};
	};
	const midY = (layout.topPy + 6 + layout.botPy) / 2;
	const centre = (i: number) => (i < WORD_TOP.length ? layout.topX + i * 6 : layout.botX + (i - WORD_TOP.length) * 6) + 2;
	// Each hit lights a column of letters: one of THREAD and the one of SETTLED below it.
	const columns = Array.from({length: FC_HITS}, (_, k) => (k < FC_HITS - 1 ? [k, WORD_TOP.length + k] : [k, WORD_TOP.length + k, WORD_TOP.length + k + 1]));
	const order = columns.map(c => ({c, r: rng()})).sort((a, b) => a.r - b.r).map(o => o.c);
	const burst = (n: number, speed: number) =>
		Array.from({length: n}, (_, k) => {
			const angle = ((k + rng() * 0.7) / n) * Math.PI * 2;
			const s = speed * (0.6 + rng() * 0.6);
			return {vx: Math.cos(angle) * s, vy: Math.sin(angle) * s - 0.5, life: 5 + Math.floor(rng() * 4)};
		});

	const segs: FcSeg[] = [];
	const flips: {t: number; side: 0 | 1}[] = [];
	const hits: FcHit[] = [];
	const first = onFlipper(0, FC_REST);
	segs.push({t0: -1.5, t1: FC_FIRST_FLIP, a: {x: first.x - 3, y: -3}, b: first});
	for (let i = 0; i < FC_HITS; i++) {
		const side: 0 | 1 = i % 2 === 0 ? 0 : 1;
		const f = FC_FIRST_FLIP + i * FC_PERIOD;
		flips.push({t: f, side});
		const letters = order[i]!;
		const at = {x: letters.reduce((s, l) => s + centre(l), 0) / letters.length, y: midY};
		hits.push({t: f + 2, at, letters, sparks: burst(8, 1.6)});
		segs.push({t0: f, t1: f + 2, a: onFlipper(side, FC_UP), b: at});
		segs.push({t0: f + 2, t1: f + FC_PERIOD, a: at, b: onFlipper(side === 0 ? 1 : 0, FC_REST)});
	}
	const superSide: 0 | 1 = FC_HITS % 2 === 0 ? 0 : 1;
	flips.push({t: FC_SUPER_FLIP, side: superSide});
	const top = {t: FC_SUPER_HIT, at: {x: geo.cx, y: 1.5}, letters: [], sparks: burst(22 + Math.floor(width / 10), 2.6)};
	segs.push({t0: FC_SUPER_FLIP, t1: FC_SUPER_HIT, a: onFlipper(superSide, FC_UP), b: top.at});
	return {...geo, segs, flips, hits, top};
};

// Where the ball is at time t: the latest flight that has started, flown
// under gravity from its start to its end.
const fcBall = (plan: FcPlan, t: number): Point | null => {
	let seg: FcSeg | null = null;
	for (const s of plan.segs) if (s.t0 <= t) seg = s;
	if (!seg || t > seg.t1) return null;
	const T = seg.t1 - seg.t0;
	const tau = t - seg.t0;
	const vx = (seg.b.x - seg.a.x) / T;
	const vy = (seg.b.y - seg.a.y) / T - 0.5 * FC_GRAVITY * T;
	return {x: seg.a.x + vx * tau, y: seg.a.y + vy * tau + 0.5 * FC_GRAVITY * tau * tau};
};

// A flipper's angle at time t: it snaps up when it fires, holds, then swings back down.
const fcAngle = (plan: FcPlan, side: 0 | 1, t: number): number => {
	let last = -99;
	for (const f of plan.flips) if (f.side === side && f.t <= t) last = f.t;
	const age = t - last;
	if (age < 2) return FC_UP;
	if (age < 3) return FC_UP + (FC_REST - FC_UP) * (age - 2);
	return FC_REST;
};

const flipperCombo: Celebration = {
	name: 'flipper-combo',
	description: 'The flippers bat the ball up into the letters again and again, each hit rippling light through a column of the banner and raising the combo, until a super shot up the middle bursts against the top rail',
	frameMs: FRAME_MS,
	length: () => FC_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= FC_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const t = frame;
		const layout = bannerLayout(width, height);
		const plan = flipperPlan(seed, width, height);
		const litAt = new Map<number, FcHit>();
		for (const h of plan.hits) for (const l of h.letters) litAt.set(l, h);

		// The super shot's flash runs out from the top rail along the bezel and across the letters.
		const superAge = t - FC_SUPER_HIT;
		const front = superAge >= 0 ? superAge * Math.max(10, width / 5) : -99;
		const fromTop = (x: number, py: number) => Math.hypot(x - plan.top.at.x, (py - plan.top.at.y) * 1.5);

		const grid = makeGrid(width, height);
		paintPlaque(
			grid,
			layout,
			bc => fromTop(bc.x, cellPy(bc.y)) <= front,
			bc => (front - fromTop(bc.x, cellPy(bc.y)) < 4 ? DMD.bright : plaqueColor(bc)),
		);

		const canvas = new PixelCanvas(width, height);

		// The combo multiplier on each wing, where there is room for it. Each hit
		// fires a pellet of light out to both counters, and they go up when it lands.
		const wing = layout.plaqueLeft - 1;
		const midY = (layout.topPy + 6 + layout.botPy) / 2;
		const counterX = (side: 0 | 1, w: number) => (side === 0 ? Math.floor((wing - w) / 2) : layout.plaqueRight + 2 + Math.ceil((width - layout.plaqueRight - 2 - w) / 2));
		const labelFor = (n: number) => (wing >= 50 ? `COMBO ${n + 1}X` : `${n + 1}X`);
		const done = plan.hits.filter(h => h.t + FC_PELLET <= t).length;
		if (wing >= 12 && done > 0 && superAge < 1) {
			const text = labelFor(done);
			const w = text.length * 6 - 1;
			const age = t - plan.hits[done - 1]!.t - FC_PELLET;
			const col = superAge >= 0 || age < 1 ? '#ffffff' : age < 2.5 ? DMD.bright : age < 4 ? DMD.gold : DMD.amber;
			// It jumps a pixel when it goes up, like the rest of the panel on a hit.
			const py = Math.round(midY - 3.5) - (age < 1 ? 1 : 0);
			for (const side of [0, 1] as const) drawWord(canvas, text, counterX(side, w), py, () => col);
		}

		// Sparks from each hit and from the super shot, behind lit lettering.
		const light = new DotField(width, height);
		for (const h of [...plan.hits, plan.top]) {
			const age = t - h.t;
			if (age < 0) continue;
			if (age < 2) light.splat(h.at.x, h.at.y, (h === plan.top ? 7 : 4) - age * 2, 1.3 - age * 0.4);
			for (const s of h.sparks) {
				if (age >= s.life) continue;
				const fade = 1 - age / s.life;
				for (let tr = 0; tr < 2; tr++) {
					const a = Math.max(0, age - tr * 0.5);
					const drag = (1 - Math.pow(0.84, a)) / 0.16;
					light.max(h.at.x + s.vx * drag, h.at.y + s.vy * drag + 0.15 * a * a, fade * (tr === 0 ? 0.9 : 0.4));
				}
			}
		}
		clearLetterBoxes(light, layout, i => {
			const h = litAt.get(i);
			if (!h) throw new Error(`flipper-combo: no hit lights letter ${i}`);
			return t > h.t + 1;
		});
		streak(light, tt => fcBall(plan, tt), t, 1, 0.5, 0.7);
		if (wing >= 12) {
			for (const [i, h] of plan.hits.entries()) {
				const w = labelFor(i + 1).length * 6 - 1;
				for (const side of [0, 1] as const) {
					const to = {x: counterX(side, w) + w / 2, y: midY};
					const pellet = (tt: number): Point | null => {
						const u = (tt - h.t) / FC_PELLET;
						if (u < 0 || u > 1) return null;
						return {x: h.at.x + (to.x - h.at.x) * u, y: h.at.y + (to.y - h.at.y) * u};
					};
					streak(light, pellet, t, 1, 1, 1.2);
				}
			}
		}
		light.paint(canvas, RAMPS.white, 0.08);

		// The letters, lit by the ripple from the hit on their column, glinting as the super flash passes.
		paintBanner(canvas, layout, p => {
			const h = litAt.get(p.letterIndex);
			if (!h) throw new Error(`flipper-combo: no hit lights letter ${p.letterIndex}`);
			const col = struck(t - h.t - Math.hypot(p.px - h.at.x, p.py - h.at.y) / FC_RIPPLE, p.color);
			if (!col) return null;
			const g = Math.abs(front - fromTop(p.px, p.py));
			return g < 2 ? '#ffffff' : g < 4.5 ? DMD.bright : col;
		});

		// The flippers: silver bats tapering from a round pivot to a round tip, lit
		// along the top edge, with the pivot pin showing. They power down after the super shot.
		const power = superAge < 0.5 ? 1 : Math.max(0, 1 - (superAge - 0.5) / 3);
		if (power > 0) {
			const body = power > 0.7 ? '#b4b4b4' : power > 0.35 ? '#707070' : '#404040';
			const edge = power > 0.7 ? '#ffffff' : power > 0.35 ? '#a8a8a8' : '#585858';
			const pin = power > 0.35 ? '#585858' : '#303030';
			const rBase = 2.1;
			const rTip = 0.9;
			for (const side of [0, 1] as const) {
				const angle = fcAngle(plan, side, t);
				const a = fcAlong(plan, side, angle, 0);
				const b = fcAlong(plan, side, angle, 1);
				const ux = (b.x - a.x) / plan.len;
				const uy = (b.y - a.y) / plan.len;
				// The side of the bat facing up, for the lit edge.
				const nx = side === 0 ? uy : -uy;
				const ny = side === 0 ? -ux : ux;
				const upX = ny > 0 ? -nx : nx;
				const upY = ny > 0 ? -ny : ny;
				for (let py = Math.floor(Math.min(a.y, b.y) - 3); py <= Math.ceil(Math.max(a.y, b.y) + 3); py++) {
					for (let px = Math.floor(Math.min(a.x, b.x) - 3); px <= Math.ceil(Math.max(a.x, b.x) + 3); px++) {
						const along = Math.max(0, Math.min(plan.len, (px - a.x) * ux + (py - a.y) * uy));
						const cx = a.x + ux * along;
						const cy = a.y + uy * along;
						const r = rBase + (rTip - rBase) * (along / plan.len);
						const dx = px - cx;
						const dy = py - cy;
						const d = Math.hypot(dx, dy);
						if (d > r) continue;
						const pinHere = Math.hypot(px - a.x, py - a.y) < 0.8;
						const lit = dx * upX + dy * upY > r - 1;
						canvas.setInt(px, py, pinHere ? pin : lit ? edge : body);
					}
				}
			}
		}

		const ball = fcBall(plan, t);
		if (ball) drawBall(canvas, ball.x, ball.y, FC_BALL_R);

		// Every hit thumps the panel down a pixel, and the super shot jolts it sideways as well.
		const lastHit = plan.hits.reduce((a, h) => (h.t <= t && h.t > a ? h.t : a), -99);
		const thump = t - lastHit < 1 ? 1 : 0;
		const shakeX = superAge >= 0 && superAge < 3 ? [2, -1, 1][Math.floor(superAge)]! : 0;
		const shakeY = superAge >= 0 && superAge < 2 ? 1 : thump;
		shiftCanvas(canvas, 0, shakeY).blitTo(grid);
		return shiftGrid(grid, shakeX);
	},
};

// ---- 4. ramp-shot ----

// A ramp seen from the foot of the playfield: twin rails running away up the
// panel towards a vanishing point just above it, the cross-ties crowding
// together with distance and the arrow inserts up the middle chasing uphill to
// call the shot. The ball shoots in from below, big and fast, and climbs,
// shrinking and slowing as it goes. Everything it rolls over lights, the
// letters included, the light running sideways from the ball so the lit edge is
// an arrow pointing up the ramp. It all but stalls near the top, then crests
// the lip: the panel jolts, the ramp flashes from the top down and powers off,
// leaving the banner.

const RS_LEN = 44;
const RS_ENTER = 3; // the ball comes in at the foot of the ramp
const RS_CREST = 23; // and goes over the top
const RS_VP_Y = -12; // the vanishing point, in pixel rows above the panel
const RS_SPREAD = 9; // pixels per frame the light runs sideways from the ball
const RS_TIE = 0.25; // distance between cross-ties, in ramp units
const RS_START = -0.15; // where the ball is when it comes in, just below the panel
const RS_END_SPEED = 0.4; // its speed at the top, as a fraction of its speed coming in

type RsPlan = {
	foot: number; // the pixel row ramp distance 0 projects to, just below the panel
	top: number; // ramp distance at the top edge of the panel
	v0: number;
	decel: number;
	halfWidth: number; // the ramp's half-width at distance 0, in columns
	bend: number; // how far the far end swings sideways, in columns
	cx: number;
};

const rsPlans = new Map<string, RsPlan>();

const rampPlan = (seed: string, width: number, height: number): RsPlan => memo(rsPlans, `${seed}|${width}x${height}`, () => makeRampPlan(seed, width, height));

const makeRampPlan = (seed: string, width: number, height: number): RsPlan => {
	const layout = bannerLayout(width, height);
	const rng = seededRng(`${seed}:ramp-shot`);
	const foot = height * 2 + 1;
	const top = (foot - RS_VP_Y) / -RS_VP_Y - 1;
	// Constant deceleration up the slope, from v0 at the foot to a fraction of it at the top.
	const T = RS_CREST - RS_ENTER;
	const v0 = (top - RS_START) / (T * (0.5 + RS_END_SPEED / 2));
	const bend = (rng() * 2 - 1) * Math.min(6, width * 0.05);
	// The shot ramp is just wide enough for both inner rails to pass a few
	// columns outside each word along its top row, wherever the bend has put it.
	const clearOf = (word: string, py: number): number => {
		const s = (foot - RS_VP_Y) / (py - RS_VP_Y) - 1;
		return (wordWidth(word) / 2 + 3 + Math.abs(bend) * (s / top) ** 2) * (1 + s) + 3;
	};
	const halfWidth = Math.max(clearOf(WORD_TOP, layout.topPy), clearOf(WORD_BOT, layout.botPy));
	return {foot, top, v0, decel: ((1 - RS_END_SPEED) * v0) / T, halfWidth, bend, cx: (width - 1) / 2};
};

// The pixel row ramp distance s projects to, and the inverse.
const rsRow = (plan: RsPlan, s: number): number => RS_VP_Y + (plan.foot - RS_VP_Y) / (1 + s);
const rsDist = (plan: RsPlan, py: number): number => (plan.foot - RS_VP_Y) / (py - RS_VP_Y) - 1;
// How much things at distance s have shrunk towards the vanishing point.
const rsScale = (s: number): number => 1 / (1 + s);
// The ramp's centre line, bending gently to one side as it climbs.
const rsCentre = (plan: RsPlan, s: number): number => plan.cx + plan.bend * Math.max(0, s / plan.top) ** 2;
const rsBallDist = (plan: RsPlan, t: number): number => {
	const tau = t - RS_ENTER;
	return RS_START + plan.v0 * tau - 0.5 * plan.decel * tau * tau;
};
// When the ball reaches distance s (no later than the crest).
const rsTimeAt = (plan: RsPlan, s: number): number => {
	const d = Math.min(s, plan.top) - RS_START;
	const disc = plan.v0 * plan.v0 - 2 * plan.decel * d;
	if (disc < 0) throw new Error(`ramp-shot: the ball never reaches distance ${s}`);
	return RS_ENTER + (plan.v0 - Math.sqrt(disc)) / plan.decel;
};

const rampShot: Celebration = {
	name: 'ramp-shot',
	description: 'The ball shoots up a ramp drawn in perspective, shrinking and slowing as it climbs and lighting the letters it rolls over, then crests the top with a jolt as the ramp flashes and powers down',
	frameMs: FRAME_MS,
	length: () => RS_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= RS_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const t = frame;
		const layout = bannerLayout(width, height);
		const plan = rampPlan(seed, width, height);
		const pxH = height * 2;

		// When the light from the ball reaches pixel (x, py): the ball rolls past
		// its row, then the light runs sideways from the ball's line.
		const litTime = (x: number, py: number): number => {
			const s = rsDist(plan, Math.max(0, py));
			return rsTimeAt(plan, s) + Math.abs(x - rsCentre(plan, Math.min(s, plan.top))) / RS_SPREAD;
		};

		const crestAge = t - RS_CREST;
		// After the crest the whole ramp flashes from the top down, then powers off.
		const awardRow = crestAge >= 0 ? crestAge * 6 : -99;
		const rampPower = crestAge < 3 ? 1 : Math.max(0, 1 - (crestAge - 3) / 8);
		const flashAt = (py: number) => (Math.abs(py - awardRow) < 1.5 ? 1 : 0);

		const grid = makeGrid(width, height);
		paintPlaque(
			grid,
			layout,
			bc => litTime(bc.x, cellPy(bc.y)) <= t,
			bc => (t - litTime(bc.x, cellPy(bc.y)) < 2 || flashAt(cellPy(bc.y)) ? DMD.bright : plaqueColor(bc)),
		);

		const canvas = new PixelCanvas(width, height);
		const ballS = rsBallDist(plan, t);
		const ballIn = t >= RS_ENTER && crestAge < 0;

		// The ramps: the shot ramp in the middle with twin rails each side,
		// cross-ties, arrow inserts up the middle and the light the ball throws on
		// them, and where the panel is wide, dimmer ramps either side running to
		// the same vanishing point. Only the shot ramp bends.
		const ramp = new DotField(width, height);
		if (rampPower > 0) {
			const spacing = plan.halfWidth * 2 + 8;
			const sideRamps = Math.floor((width / 2 - plan.halfWidth) / spacing) + 1;
			for (let j = -sideRamps; j <= sideRamps; j++) {
				const main = j === 0;
				const centre = (s: number) => (main ? rsCentre(plan, s) : plan.cx + j * spacing * rsScale(s));
				const dim = main ? 1 : 0.45;
				for (let py = pxH - 1; py >= 0; py--) {
					const s = rsDist(plan, py + 0.5);
					const passed = main && t >= rsTimeAt(plan, s);
					for (const side of [-1, 1] as const) {
						ramp.max(centre(s) + side * plan.halfWidth * rsScale(s), py, (passed ? 0.7 : 0.45) * dim * rampPower + flashAt(py));
						ramp.max(centre(s) + side * (plan.halfWidth - 3) * rsScale(s), py, (passed ? 0.35 : 0.2) * dim * rampPower + flashAt(py) * 0.6);
					}
				}
				for (let k = 0; k * RS_TIE <= plan.top; k++) {
					const s = k * RS_TIE;
					const py = rsRow(plan, s);
					const since = main ? t - rsTimeAt(plan, s) : -1;
					const v = since < 0 ? 0.14 : since < 1 ? 0.9 : 0.15;
					const hw = (plan.halfWidth - 3) * rsScale(s);
					ramp.line(centre(s) - hw, py, centre(s) + hw, py, v * dim * rampPower + flashAt(py) * 0.8);
				}
				// Arrow inserts between the ties, chasing uphill (on the shot ramp,
				// until the ball has been by). The far ones are too small to draw.
				for (let k = 0; (k + 0.5) * RS_TIE <= plan.top; k++) {
					const s = (k + 0.5) * RS_TIE;
					const sc = rsScale(s);
					if (sc < 0.42) continue;
					const py = rsRow(plan, s);
					const c = centre(s);
					const since = main ? t - rsTimeAt(plan, s) : -1;
					const chase = ((((k - t * 0.7 + j) % 3) + 3) % 3) < 1 ? 0.75 : 0.25;
					const v = (since < 0 ? chase : since < 1.5 ? 1 : 0.16) * dim * rampPower + flashAt(py) * 0.8;
					const w = 7 * sc;
					const h = 3.5 * sc;
					ramp.line(c - w, py + h, c, py - h, v);
					ramp.line(c, py - h, c + w, py + h, v);
				}
			}
			if (ballIn) ramp.splat(rsCentre(plan, ballS), rsRow(plan, ballS), 8 * rsScale(Math.max(0, ballS)), 0.45);
		}
		clearLetterBoxes(
			ramp,
			layout,
			i => {
				const p = layout.pixels.find(px => px.letterIndex === i);
				if (!p) throw new Error(`ramp-shot: no pixels for letter ${i}`);
				return litTime(p.px, p.py) < t;
			},
			1,
		);
		ramp.paint(canvas, RAMPS.amber, 0.08);

		// The letters, lit as the ball's light reaches them, glinting as the award flash runs down.
		paintBanner(canvas, layout, p => {
			const col = struck(t - litTime(p.px, p.py), p.color);
			if (!col) return null;
			const g = Math.abs(p.py - awardRow);
			return g < 1 ? '#ffffff' : g < 2.5 ? DMD.bright : col;
		});

		// The ball, with the flash where it goes over the lip.
		const light = new DotField(width, height);
		if (crestAge >= 0 && crestAge < 3) light.splat(rsCentre(plan, plan.top), 0, 9 - crestAge * 3, 1.5 - crestAge * 0.45);
		const ballPath = (tt: number): Point | null => {
			if (tt < RS_ENTER || tt > RS_CREST) return null;
			const s = rsBallDist(plan, tt);
			return {x: rsCentre(plan, s), y: rsRow(plan, s)};
		};
		streak(light, ballPath, t, 1, 0.5, 0.6);
		light.paint(canvas, RAMPS.white, 0.08);
		const ball = ballPath(t);
		if (ball && crestAge < 0) drawBall(canvas, ball.x, ball.y, Math.max(1.3, 4.4 * rsScale(Math.max(0, ballS))));

		const shakeX = crestAge >= 0 && crestAge < 3 ? [1, -1, 1][Math.floor(crestAge)]! : 0;
		const shakeY = crestAge >= 0 && crestAge < 2 ? 1 : 0;
		shiftCanvas(canvas, 0, shakeY).blitTo(grid);
		return shiftGrid(grid, shakeX);
	},
};

// ---- 5. jackpot ----

// JACKPOT shimmers along the bottom line while the jackpot value rolls up above
// it, fast and then slowing, and coins rain down the panel and bounce along the
// floor. When the value lands the knocker fires: the panel flashes white and
// jolts, light streaks out to both edges and the bezel lights. Then it cashes
// out column by column: each digit counts down to nothing and pops, with a
// spray of bouncing coins, into its letter of THREAD, and the letter of JACKPOT
// below it pops into its letter of SETTLED. THREAD sits exactly where the six
// digits do and SETTLED exactly where JACKPOT does, so every pop lands in place.

const JP_LEN = 44;
const JP_KNOCK = 13.5;
const JP_CASH = 16; // the first column starts counting down
const JP_COLUMN_GAP = 2;
const JP_DRAIN = 3; // frames a digit takes to count down to nothing
const JP_GRAVITY = 0.32;
const JP_BOUNCE = 0.45;
const JP_LABEL = 'JACKPOT';

type JpCoin = {x: number; y: number; vx: number; vy: number; t0: number; life: number; spin: number};
type JpPlan = {digits: number[]; value: number; rain: JpCoin[]; bursts: JpCoin[][]};

// The frame column k (0 to 6) pops into its letters.
const jpPop = (k: number): number => JP_CASH + k * JP_COLUMN_GAP + JP_DRAIN;

const jpPlans = new Map<string, JpPlan>();

const jackpotPlan = (seed: string, width: number, height: number): JpPlan => memo(jpPlans, `${seed}|${width}x${height}`, () => makeJackpotPlan(seed, width, height));

const makeJackpotPlan = (seed: string, width: number, height: number): JpPlan => {
	const layout = bannerLayout(width, height);
	const rng = seededRng(`${seed}:jackpot`);
	const digits = Array.from({length: WORD_TOP.length}, () => 1 + Math.floor(rng() * 9));
	const midY = (layout.topPy + 6 + layout.botPy) / 2;
	const spin = () => Math.floor(rng() * 4);
	const rain = Array.from({length: Math.round(width / 4)}, () => ({x: rng() * width, y: -2 - rng() * 4, vx: (rng() - 0.5) * 0.5, vy: 0.2 + rng() * 0.6, t0: -10 + rng() * 29, life: 12 + rng() * 5, spin: spin()}));
	// Each column sprays coins both ways as it pops, and further on a wide panel.
	const bursts = Array.from({length: WORD_BOT.length}, (_, k) =>
		Array.from({length: 8 + Math.floor(width / 20)}, () => {
			const dir = rng() < 0.5 ? -1 : 1;
			return {x: layout.botX + k * 6 + 2, y: midY, vx: dir * (0.4 + rng() * (1 + width / 40)), vy: -(1 + rng() * 2.8), t0: jpPop(k), life: 8 + rng() * 8, spin: spin()};
		}),
	);
	return {digits, value: Number(digits.join('')), rain, bursts};
};

// Where a coin is `age` whole frames after it was thrown: it falls under
// gravity and bounces along the floor, losing speed each time.
const jpCoinAt = (c: JpCoin, age: number, floor: number): Point => {
	let {x, y, vx, vy} = c;
	for (let a = 0; a < age; a++) {
		x += vx;
		y += vy;
		vy += JP_GRAVITY;
		if (y > floor) {
			y = floor - (y - floor) * JP_BOUNCE;
			vy = -vy * JP_BOUNCE;
			vx *= 0.8;
		}
	}
	return {x, y};
};

const jackpot: Celebration = {
	name: 'jackpot',
	description: 'The jackpot value rolls up over a shimmering JACKPOT while coins rain down, the knocker fires as it lands, and each column cashes out, its digit counting down and popping with a spray of coins into a letter of the banner',
	frameMs: FRAME_MS,
	length: () => JP_LEN,
	frame: (frame, width, height, seed) => {
		if (frame >= JP_LEN - HOLD_FRAMES) return settledBanner(width, height);
		const t = frame;
		const layout = bannerLayout(width, height);
		const plan = jackpotPlan(seed, width, height);
		const pxH = height * 2;
		const midY = (layout.topPy + 6 + layout.botPy) / 2;
		const knockAge = t - JP_KNOCK;

		const grid = makeGrid(width, height);
		paintPlaque(
			grid,
			layout,
			() => knockAge >= 0,
			bc => (knockAge < 1 ? '#ffffff' : knockAge < 3 ? DMD.bright : plaqueColor(bc)),
		);

		const canvas = new PixelCanvas(width, height);

		// The knock throws streaks of light out from the lettering to both edges.
		const light = new DotField(width, height);
		if (knockAge >= 0 && knockAge < 5) {
			const reach = knockAge * (width / 5);
			const v = 0.9 * (1 - knockAge / 5);
			const left = layout.botX - 2;
			const right = layout.botX + wordWidth(WORD_BOT) + 1;
			for (const py of [layout.topPy + 0.5, layout.topPy + 4, midY, layout.botPy + 2, layout.botPy + 5.5]) {
				light.line(left, py, left - reach, py, v);
				light.line(right, py, right + reach, py, v);
			}
		}
		light.paint(canvas, RAMPS.amber, 0.08);

		// Coins, spinning as they fall and bounce, behind the lettering.
		const boxed = (px: number, py: number): boolean => {
			for (const [x0, y0, n] of [[layout.topX, layout.topPy, WORD_TOP.length], [layout.botX, layout.botPy, WORD_BOT.length]] as const) {
				if (py >= y0 - 1 && py <= y0 + FONT_H && px >= x0 - 1 && px <= x0 + n * 6 - 1) return true;
			}
			return false;
		};
		for (const c of [...plan.rain, ...plan.bursts.flat()]) {
			const age = t - c.t0;
			if (age < 0 || age >= c.life) continue;
			const p = jpCoinAt(c, Math.floor(age), pxH - 2);
			const x = Math.round(p.x);
			const y = Math.round(p.y);
			const dying = age > c.life - 3;
			const edgeOn = (t + c.spin) % 4 === 2;
			const cells: [number, number, string][] = edgeOn
				? [[0, 0, dying ? DMD.amber : DMD.bright], [0, 1, dying ? DMD.deep : DMD.amber]]
				: [[0, 0, dying ? DMD.amber : DMD.bright], [1, 0, dying ? DMD.orange : DMD.gold], [0, 1, dying ? DMD.orange : DMD.gold], [1, 1, dying ? DMD.deep : DMD.amber]];
			for (const [dx, dy, col] of cells) if (!boxed(x + dx, y + dy)) canvas.setInt(x + dx, y + dy, col);
		}

		// The lettering: digits and JACKPOT until each column pops, then the banner's letters.
		const flash = knockAge >= 0 && knockAge < 1 ? '#ffffff' : knockAge >= 1 && knockAge < 2.5 ? DMD.bright : null;
		const shimmer = layout.botX - 6 + ((t * 5) % 58);
		const rolled = t < JP_KNOCK ? Math.floor(plan.value * (1 - Math.pow(1 - t / JP_KNOCK, 3))) : plan.value;
		const shown = String(rolled).padStart(WORD_TOP.length, ' ');
		for (let k = 0; k < WORD_BOT.length; k++) {
			const pop = jpPop(k);
			if (t >= pop) continue;
			const drainAge = t - (pop - JP_DRAIN);
			if (k < WORD_TOP.length) {
				const digit = drainAge >= 0 ? String(Math.max(0, Math.ceil(plan.digits[k]! * (1 - drainAge / JP_DRAIN)))) : shown[k]!;
				if (digit !== ' ') drawWord(canvas, digit, layout.topX + k * 6, layout.topPy, gy => (drainAge >= 0 ? (drainAge < 1 ? DMD.bright : '#ffffff') : (flash ?? letterColor(0, gy))));
			}
			drawWord(canvas, JP_LABEL[k]!, layout.botX + k * 6, layout.botPy, (gy, _ci, col) => {
				if (flash) return flash;
				if (knockAge >= 0) return letterColor(1, gy);
				const d = Math.abs(layout.botX + k * 6 + col + gy * 0.5 - shimmer);
				return d < 1.5 ? '#ffffff' : d < 3 ? DMD.bright : letterColor(1, gy);
			});
		}
		paintBanner(canvas, layout, p => struck(t - jpPop(p.charIndex), p.color));

		// The knock jolts the panel sideways, and every pop thumps it down a pixel.
		const popped = Array.from({length: WORD_BOT.length}, (_, k) => t - jpPop(k)).some(a => a >= 0 && a < 1);
		const shakeX = knockAge >= 0 && knockAge < 4 ? [2, -2, 1, -1][Math.floor(knockAge)]! : 0;
		const shakeY = (knockAge >= 0 && knockAge < 2) || popped ? 1 : 0;
		shiftCanvas(canvas, 0, shakeY).blitTo(grid);
		return shiftGrid(grid, shakeX);
	},
};

export const playfieldCelebrations: Celebration[] = [dropTargets, skillShot, flipperCombo, rampShot, jackpot];
