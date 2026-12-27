import * as z from 'zod/v4';
import {defineTool, oneLine, orNull} from './tool.ts';

export const news = defineTool({
	name: 'news_call_as_you_work',
	description:
		'NEWS, under NEEDS YOU on the user\'s screen: what happened in this thread since they last looked, one line each, newest on top. It is how they follow your work, since the conversation itself is out of sight. Send a line when you find something out, finish something, choose something they might have chosen differently, or hit a problem. Each is the outcome in a few words, with the real number or name in it: "70 kg parcels get no courier", "All 12 tests pass", "Kept the old API until March". Never what you are about to do, and not that you read a file or ran a command. One or two lines for each real step of the work, as it happens. The answer to something they asked is not news: it goes in the call that ends the turn. If another agent started you, your calls never reach the user: put it in your reply to that agent instead.',
	input: z.object({
		items: z
			.array(
				z.object({
					kind: z.enum(['found', 'did', 'decided', 'problem']).describe('found: you learned something. did: it is finished and works. decided: you chose something without asking. problem: something is broken, blocked or worse than expected.'),
					text: z.string().min(1).max(200).describe('One line of a narrow column: best under 45 characters, and cut off on their screen past that. It has to make sense by itself.'),
					detail: z.string().max(6000).optional().describe('Markdown they see when they open the line: the evidence, the reasoning, what else you tried.'),
				}),
			)
			.min(1)
			.max(8),
	}),
	entry: i => ({type: 'news', items: i.items.map(x => ({kind: x.kind, text: oneLine(x.text), detail: orNull(x.detail)}))}),
});
