import * as z from 'zod/v4';
import {defineTool, oneLine, orNull} from './tool.ts';

// One thing said while the work goes on, for someone who may be watching. It is gone
// once the turn is over: what still matters then is on the page.
export const news = defineTool({
	name: 'news_while_you_work',
	description: `One line on the user's screen, over your steps, in a turn that takes more than a few minutes. They may be watching, or waiting to use what you're making. It goes when your turn ends.

Send one the moment something happens that a person waiting on you would want to hear at once:
- a part of what they asked for is there, and they could use or look at it now
- you found the answer, the cause, or something that changes what they'll get, when they'll get it or what it costs
- you had to choose for them

One line for one thing: put three finds about the same product in one line. In most long turns that is two to five in all, and none in a short one. When one of yours turns out wrong, or is overtaken, replace it at once with instead_of: they may be acting on it.

Never your own steps, which they see by themselves, or a hiccup you are dealing with: "Filling the cart again", "Tests running", "The site logged me out". If it is only true for the next few minutes, it isn't worth their eyes.`,
	input: z.object({
		line: z.string().min(1).max(200).describe('The outcome in a few plain words, with the number or name that matters: "The leak is the pump seal, not the hose". Best under 70 characters. A Markdown link where there is something to open.'),
		instead_of: z.string().nullable().optional().describe('How the line of yours from this turn begins that this one takes the place of.'),
	}),
	entry: i => ({type: 'news', text: oneLine(i.line), insteadOf: orNull(i.instead_of)}),
});
