import * as z from 'zod/v4';
import {ask} from './ask.ts';
import {defineTool, oneLine} from './tool.ts';

// Takes back something an agent asked while it works, once it has the answer itself: a
// question nobody needs an answer to any more is time you spend for nothing. What the page
// asks isn't its to take back: that is written afresh when the turn ends.
export const withdraw = defineTool({
	name: 'withdraw_question_while_you_work',
	description: `Takes back something you asked the user with ${ask.name}, the moment you no longer need it: you found the answer yourself, it no longer matters, or what you asked was wrong. It leaves their screen at once. They may be reading it or on their way to do it right now, so don't leave it until your turn ends.

Not when they have answered it, which takes it away by itself, and not to ask it in other words: call ${ask.name} again with the same id for that.`,
	input: z.object({
		id: z.string().min(1).max(40).describe('The id you asked it with.'),
		because: z.string().min(1).max(160).describe('Why they needn\'t answer, in a few plain words, with what you found: "The shop only has the blue one, so I took that".'),
	}),
	entry: i => ({type: 'withdraw', id: i.id, because: oneLine(i.because)}),
	told: (i, {asked}) => {
		const ids = asked();
		if (ids.includes(i.id)) return 'It is off their screen, and they see why. Don\'t ask it again in your final reply.';
		return `You have asked them nothing with the id "${i.id}", so nothing was taken back.${ids.length ? ` What you asked goes by: ${ids.join(', ')}.` : ''}`;
	},
});
