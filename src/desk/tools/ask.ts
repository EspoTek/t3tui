import {defineTool} from './tool.ts';
import {needOf, needsCheck, oneNeedInput} from './waiting.ts';

// Something an agent needs from you while it works, which holds up part of the job or
// all of it: it is there at once, and not when the turn ends, which can be an hour
// away. The hand-over has the whole list again.
export const ask = defineTool({
	name: 'ask_them_while_you_work',
	description: `Puts one thing under NEEDS YOU on the user's screen at once, in the middle of your work: a question, or something only they can do ("Plug the phone back in"). It marks your thread as waiting on them in their list of threads. Call it the moment you find you need them, and carry on with everything that doesn't depend on it: they can answer while you work, and the answer arrives as a message. Use it instead of any question tool that waits.

Only for what holds up the job or changes what you do next. What can wait until you're done goes in hand_over, and so does this one again if it is still open then. Don't ask what you could find out, or decide and tell them.`,
	input: oneNeedInput,
	check: i => needsCheck([i]),
	entry: i => ({type: 'ask', need: needOf(i)}),
});
