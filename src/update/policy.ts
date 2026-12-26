import type {Manifest} from './manifest.ts';

// The self-updater's decisions as pure code (no network, no clock, no
// timers), so tests/update-policy-test.mts can drive every case:
//
// - Schedule: when updater.ts checks latest.txt again while t3tui stays open
//   (it is often left open for days). Time is passed in.
// - afterCheckOk / afterCheckFailed: what a finished check does to the
//   updater's state, for a check you asked for (/update) and for a scheduled
//   one in the background.

// ---- Schedule (all in seconds)

// Check this often while t3tui is open: a new master build is noticed within
// half an hour, at 48 requests a day of a few hundred bytes.
export const INTERVAL = 30 * 60;
// The longest the timer waits before it looks at the clocks again. A look
// once a minute costs two clock reads and bounds how late a wake from sleep
// is noticed, whichever clock the timer runs on.
export const TICK = 60;
// A look that comes this much later than TICK means the process did not run
// in between: the machine slept (or the wall clock was stepped forward, which
// only costs one early check). Big enough that a busy machine never trips it.
export const SLEEP_GAP = 120;
// After a wake, give Wi-Fi and DHCP this long to come back before checking;
// a check straight away would usually fail, and a failed background check
// waits a full INTERVAL for the next try.
export const WAKE_SETTLE = 20;
// Never check sooner than this after the last check, however often the
// machine naps or the clock is moved: at most 12 wake checks an hour.
export const MIN_SPACING = 5 * 60;
// The shortest wait: a timer can fire a little early, so just before a
// deadline the next look comes just after it instead of a whole tick late.
export const MIN_WAIT = 0.05;

// Two readings of "now", in seconds. Which of them stops while the machine
// sleeps differs by OS, and the wall clock keeps counting but can be stepped
// either way. So the schedule reads time passed as whichever of the two moved
// more: sleep can only make it larger, and a wall clock set back can't stall it.
export type Clocks = {
	mono: number; // performance.now()
	wall: number; // Date.now()
};

export class Schedule {
	private lastCheck: Clocks;
	private lastLook: Clocks;
	// The mono time a wake was noticed, until the next check.
	private wokeAt: number | null = null;

	// Counting starts from a check that begins at `now` (the one at launch).
	constructor(now: Clocks) {
		this.lastCheck = now;
		this.lastLook = now;
	}

	// Called each time the timer fires. A gap since the previous look much
	// longer than any wait it asked for means the machine slept: a check
	// becomes due WAKE_SETTLE later.
	look(now: Clocks) {
		const gap = Math.max(now.mono - this.lastLook.mono, now.wall - this.lastLook.wall);
		if (gap > TICK + SLEEP_GAP) this.wokeAt = now.mono;
		this.lastLook = now;
	}

	// A check (scheduled, at launch or asked for) starts now.
	checked(now: Clocks) {
		this.lastCheck = now;
		this.lastLook = now;
		this.wokeAt = null;
	}

	private sinceCheck(now: Clocks) {
		return Math.max(now.mono - this.lastCheck.mono, now.wall - this.lastCheck.wall);
	}

	due(now: Clocks): boolean {
		if (this.wokeAt !== null) {
			if (now.mono - this.wokeAt < WAKE_SETTLE) return false;
			return this.sinceCheck(now) >= MIN_SPACING;
		}
		return this.sinceCheck(now) >= INTERVAL;
	}

	// How long the timer may wait before it next needs to look: the time until
	// due(), within [MIN_WAIT, TICK], so it never oversleeps a wake.
	wait(now: Clocks): number {
		let left: number;
		if (this.wokeAt !== null) {
			const settle = WAKE_SETTLE - (now.mono - this.wokeAt);
			left = settle > 0 ? settle : MIN_SPACING - this.sinceCheck(now);
		} else left = INTERVAL - this.sinceCheck(now);
		return Math.min(TICK, Math.max(MIN_WAIT, left));
	}
}

// ---- State

// idle: nothing is going on. checking: latest.txt is being fetched.
// working: an update you asked for is being downloaded, checked or installed.
export type Phase = 'idle' | 'checking' | 'working';

export type State = {
	phase: Phase;
	// The newest manifest that verified, or null before the first one has.
	latest: Manifest | null;
	// Whether `latest` is a newer build than this one: what the note at the
	// bottom of the screen shows.
	available: boolean;
};

export const initialState: State = {phase: 'idle', latest: null, available: false};

// Whether a scheduled check may start in this phase: never while one is
// running, nor while an update is under way, which nothing may disturb.
export const mayCheckInBackground = (phase: Phase) => phase === 'idle';

const requireChecking = (s: State, what: string) => {
	if (s.phase !== 'checking') throw new Error(`${what} finished in phase ${s.phase}, not checking`);
};

// A check fetched `found`, whose signature has already verified. `build` is
// this build's number. Only a higher number is an update: a manifest of this
// build or of an older one (an update server serving an old manifest, or two
// publishes that finished out of order) offers nothing.
export const afterCheckOk = (s: State, found: Manifest, build: number): State => {
	requireChecking(s, 'a check');
	return {phase: 'idle', latest: found, available: found.build > build};
};

// A check failed. The last good state stays: an update already found is
// still offered. (Whether the failure is shown or only logged is the
// caller's business: /update shows it, a scheduled check logs it.)
export const afterCheckFailed = (s: State): State => {
	requireChecking(s, 'a failed check');
	return {...s, phase: 'idle'};
};
