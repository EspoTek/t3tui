// Runs one interaction with a component Ink draws (rendering it, a key, a
// mouse report, a reply from a fake backend) and returns once React has done
// everything it set off: the renders, the effects, and the updates those
// make, however many rounds that takes and however busy the machine is.
// act() is React's own way to wait for that. npm test runs every file at once,
// so a sleep that covers it on an idle machine falls short on a busy one.
//
// What it drew still has to leave Ink, which holds frames back to 30 a second:
// await the app's waitUntilRenderFlush() after this before reading the screen.
//
// React wants IS_REACT_ACT_ENVIRONMENT on inside act() and off outside it,
// or it warns on every update: the app's own timers (a spinner, a
// celebration's frames) update it between interactions. So it is on only for
// the call, as React Testing Library's asyncWrapper does.
import {act} from 'react';

const env = globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean};

export const acted = async (interaction: () => unknown) => {
	env.IS_REACT_ACT_ENVIRONMENT = true;
	try {
		await act(async () => {
			await interaction();
		});
	} finally {
		env.IS_REACT_ACT_ENVIRONMENT = false;
	}
};

// Runs a double press (Esc Esc) with the clock the app times it by standing
// still, since a busy machine can take longer between the two keys than a
// double press may last.
export const withClockStill = async (presses: () => Promise<void>) => {
	const realNow = Date.now;
	const at = realNow();
	Date.now = () => at;
	try {
		await presses();
	} finally {
		Date.now = realNow;
	}
};
