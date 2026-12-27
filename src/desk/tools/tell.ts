import * as z from 'zod/v4';
import {defineTool, oneLine, orNull} from './tool.ts';

// One thing said while the work goes on, for someone who may be watching. It is gone
// once the turn is over: what is still worth knowing then is in the hand-over.
export const tell = defineTool({
	name: 'tell_them_while_you_work',
	description: `One line on the user's screen while you work, for a turn that takes more than a few minutes. They may be watching, or waiting to use what you're making. It goes when your turn ends: hand_over says what still matters then.

Send one when something has happened that a person waiting on you would want to hear at once:
- a part of what they asked for is there, and they could use or look at it now
- you found the answer, the cause, or something that changes what they'll get, when they'll get it or what it costs
- you had to choose for them

One line for one thing: put three finds about the same product in one line. In most long turns that is two to five lines in all. When one of yours turns out wrong, or is overtaken, replace it at once with instead_of: they may be acting on it.

Never your own steps, or a hiccup you are dealing with: "Filling the cart again", "Tests running", "Found the config file", "The site logged me out". If it is only true for the next few minutes, it isn't worth their eyes.`,
	input: z.object({
		kind: z.enum(['found', 'done', 'decided', 'trouble']),
		line: z.string().min(1).max(200).describe('The outcome in a few plain words, with the number or name that matters: "The leak is the pump seal, not the hose". Best under 60 characters.'),
		detail: z.string().max(6000).optional().describe('Markdown for when they open it.'),
		instead_of: z.string().optional().describe('The code of a line of yours from this turn that this one takes the place of.'),
	}),
	entry: i => ({type: 'news', items: [{kind: i.kind === 'done' ? 'did' : i.kind === 'trouble' ? 'problem' : i.kind, text: oneLine(i.line), detail: orNull(i.detail)}], insteadOf: i.instead_of?.trim().replace(/^\[|\]$/g, '').toLowerCase() ?? null}),
});
