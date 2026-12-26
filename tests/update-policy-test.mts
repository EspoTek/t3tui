// The self-updater's schedule and state transitions (src/update/policy.ts),
// driven with made-up time and manifests: no network, no clock, no timers.
//   npx tsx tests/update-policy-test.mts
import {INTERVAL, MIN_SPACING, MIN_WAIT, SLEEP_GAP, Schedule, TICK, WAKE_SETTLE, afterCheckFailed, afterCheckOk, initialState, mayCheckInBackground, type Clocks, type State} from '../src/update/policy.ts';
import type {Manifest} from '../src/update/manifest.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const throws = (fn: () => unknown) => {
	try {
		fn();
	} catch {
		return true;
	}
	return false;
};

// ---- Schedule

// Arbitrary epochs: only differences matter.
const at = (mono: number, wall: number): Clocks => ({mono: 1000 + mono, wall: 1.7e9 + wall});
{
	// Awake all along, looking once a tick: due at INTERVAL, not before.
	const s = new Schedule(at(0, 0));
	let early = false;
	let t = 0;
	while (t + TICK < INTERVAL) {
		t += TICK;
		s.look(at(t, t));
		early ||= s.due(at(t, t));
	}
	check('awake: no check before the interval is up', !early);
	s.look(at(INTERVAL, INTERVAL));
	check('awake: due when the interval is up', s.due(at(INTERVAL, INTERVAL)));
	let bounded = true;
	for (let x = 0; x < INTERVAL + 10; x += 7) bounded &&= s.wait(at(x, x)) >= MIN_WAIT && s.wait(at(x, x)) <= TICK;
	check('the wait is always between the shortest wait and a tick', bounded);
	const fresh = new Schedule(at(0, 0));
	check('the wait is the time left when that is under a tick', fresh.wait(at(INTERVAL - 5, INTERVAL - 5)) === 5);
	check('a hair before the deadline the wait is short, not a tick late', Math.abs(fresh.wait(at(INTERVAL - 0.001, INTERVAL - 0.001)) - MIN_WAIT) < 1e-9);
	check('the wait is never 0, so the timer never spins', fresh.wait(at(INTERVAL + 100, INTERVAL + 100)) > 0);
}
{
	const s = new Schedule(at(0, 0));
	s.checked(at(INTERVAL, INTERVAL));
	check('a check restarts the interval', !s.due(at(INTERVAL + 60, INTERVAL + 60)));
	check('due again one interval later', s.due(at(2 * INTERVAL, 2 * INTERVAL)));
}
{
	// The wall clock set back an hour: the monotonic clock still counts.
	const s = new Schedule(at(0, 0));
	s.look(at(60, 60 - 3600));
	check('wall clock set back: still due on time', s.due(at(INTERVAL, INTERVAL - 3600)));
}
{
	// Sleep where the monotonic clock stops: only the wall clock shows the 8 hours.
	const s = new Schedule(at(0, 0));
	s.look(at(60, 60));
	const night = 8 * 3600;
	const wake = at(120, 120 + night);
	s.look(wake);
	check('wake (mono stopped): not at once, the network is still coming up', !s.due(wake));
	check('wake: the wait is the settle time', s.wait(wake) === WAKE_SETTLE);
	check('wake (mono stopped): due once the network has had time to settle', s.due(at(120 + WAKE_SETTLE, 120 + night + WAKE_SETTLE)));
}
{
	// Sleep where the monotonic clock keeps counting.
	const s = new Schedule(at(0, 0));
	const night = 8 * 3600;
	const wake = at(60 + night, 60 + night);
	s.look(wake);
	check('wake (mono kept counting): not at once', !s.due(wake));
	check('wake (mono kept counting): due after the settle time', s.due(at(60 + night + WAKE_SETTLE, 60 + night + WAKE_SETTLE)));
}
{
	// A nap shortly after a check waits for the minimum spacing.
	const s = new Schedule(at(0, 0));
	s.look(at(30, 30));
	const nap = TICK + SLEEP_GAP + 30; // just long enough to count as sleep
	s.look(at(60, 30 + nap));
	const since = 30 + nap + WAKE_SETTLE;
	check('(test setup: the nap ends inside the minimum spacing)', since < MIN_SPACING);
	check('nap: no check sooner than the minimum spacing', !s.due(at(60 + WAKE_SETTLE, since)));
	check('nap: due at the minimum spacing', s.due(at(60 + WAKE_SETTLE + (MIN_SPACING - since), MIN_SPACING)));
	check('nap: the wait runs down to the minimum spacing', Math.abs(s.wait(at(60 + WAKE_SETTLE, since)) - Math.min(TICK, MIN_SPACING - since)) < 1e-9);
}
{
	// A slow look that is not sleep.
	const s = new Schedule(at(0, 0));
	s.look(at(TICK + SLEEP_GAP - 1, TICK + SLEEP_GAP - 1));
	check('a look that is late by less than the sleep gap is not a wake', !s.due(at(MIN_SPACING + WAKE_SETTLE, MIN_SPACING + WAKE_SETTLE)));
}
{
	// Many naps in a row: each wake check is at least the minimum spacing after the last.
	const s = new Schedule(at(0, 0));
	let t = 0;
	let last = 0;
	let tooSoon = false;
	let checks = 0;
	for (let i = 0; i < 40; i++) {
		t += TICK + SLEEP_GAP + 5; // a nap
		s.look(at(t, t));
		for (let k = 0; k < 3; k++) {
			t += WAKE_SETTLE;
			s.look(at(t, t));
			if (s.due(at(t, t))) {
				if (t - last < MIN_SPACING) tooSoon = true;
				last = t;
				checks++;
				s.checked(at(t, t));
			}
		}
	}
	check('napping over and over never checks more often than the minimum spacing', !tooSoon && checks > 0, `checks=${checks}`);
}

// ---- State transitions

// This build is number 10 of commit 1…; X and Y are other commits.
const BUILD = 10;
const SAME = '1'.repeat(40);
const X = '2'.repeat(40);
const Y = '3'.repeat(40);
const manifest = (commit: string, build: number, hash = 'a'): Manifest => ({commit, build, sha512: new Map([['t3tui-test.bin', hash.repeat(128)]])});
const checking = (s: State): State => ({...s, phase: 'checking'});

check('a scheduled check may start when nothing is going on', mayCheckInBackground('idle'));
check('no scheduled check while one is running', !mayCheckInBackground('checking'));
check('no scheduled check while an update is under way', !mayCheckInBackground('working'));
{
	const s = afterCheckOk(checking(initialState), manifest(SAME, 10), BUILD);
	check('this build: nothing to offer', s.phase === 'idle' && !s.available && s.latest?.build === 10);
	check('an older build is not offered', !afterCheckOk(checking(initialState), manifest(X, 9), BUILD).available);
	check('another commit with the same number is not offered', !afterCheckOk(checking(initialState), manifest(X, 10), BUILD).available);
	check('a later build of the same commit is offered', afterCheckOk(checking(initialState), manifest(SAME, 11), BUILD).available);
}
{
	const s = afterCheckOk(checking(initialState), manifest(X, 11), BUILD);
	check('a build with a higher number is offered', s.phase === 'idle' && s.available && s.latest?.commit === X);
	const failed = afterCheckFailed(checking(s));
	check('a failed check keeps the last good state', failed.phase === 'idle' && failed.available && failed.latest?.commit === X);
	const newer = afterCheckOk(checking(failed), manifest(Y, 12, 'b'), BUILD);
	check('a newer build replaces the one on offer, hashes and all', newer.available && newer.latest?.commit === Y && newer.latest.sha512.get('t3tui-test.bin') === 'b'.repeat(128));
	const withdrawn = afterCheckOk(checking(newer), manifest(X, 9), BUILD);
	check('the offer goes when the update server serves an older build', !withdrawn.available);
}
{
	const failed = afterCheckFailed(checking(initialState));
	check('a first check that fails offers nothing', failed.phase === 'idle' && !failed.available && failed.latest === null);
}
check('a check result while no check is running is a bug, not a state', throws(() => afterCheckOk(initialState, manifest(X, 11), BUILD)) && throws(() => afterCheckFailed({...initialState, phase: 'working'})));

process.exit(failures ? 1 : 0);
