// Waits for something the code under test does in its own time (a reply from
// a fake server, a timer in the app) instead of sleeping for a guess at how
// long that takes. npm test runs every file at once, so a guess that holds on
// an idle machine is overrun on a busy one.
const POLL_MS = 10;

// Resolves true once `ready` holds, or false when `ms` has passed without it;
// the check that follows reports a wait that ran out. The deadline is kept on
// performance.now, which a test that moves Date.now on (requests-test.tsx)
// leaves alone.
export const until = async (ready: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> => {
	const end = performance.now() + ms;
	for (;;) {
		if (await ready()) return true;
		if (performance.now() > end) return false;
		await new Promise(done => setTimeout(done, POLL_MS));
	}
};
