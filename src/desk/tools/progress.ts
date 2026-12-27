import * as z from 'zod/v4';
import {defineTool, oneLine} from './tool.ts';

// How far a long job is, while it goes on. What is left once the turn is over is in
// the hand-over.
export const progress = defineTool({
	name: 'how_far_along_you_are',
	description: `TO DO, at the bottom of the user's screen, while you work on something that takes more than a few minutes: how far it is, and when it will be done. Three to seven stages they would recognise ("Print the case", "Try it in the car"), never your own steps. Send it when the job begins, when a stage is finished, and when the plan changes, the whole list each time. It goes when your turn ends.`,
	input: z.object({
		stages: z.array(z.object({text: z.string().min(1).max(120), state: z.enum(['open', 'doing', 'done'])})).min(1).max(12),
		minutes_left: z.number().min(0).max(10_000).optional().describe('How much longer you honestly expect to need, only if you have something to base it on, such as a test run you have timed. Their screen turns it into a time of day. Send it again when it changes.'),
	}),
	entry: i => ({type: 'lists', todo: i.stages.map(t => ({text: oneLine(t.text), state: t.state})), untested: null, minutesLeft: i.minutes_left ?? null}),
});
