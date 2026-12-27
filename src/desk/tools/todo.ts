import * as z from 'zod/v4';
import {defineTool, oneLine} from './tool.ts';

export const todo = defineTool({
	name: 'todo',
	description:
		'TO DO and NOT TESTED YET, at the bottom of the user\'s screen for this thread: your own steps, and what you have changed or claimed without seeing it work. Each list you send replaces the whole of the one before, so send all of it; a list you leave out stays as it is. Send it when work of three or more steps begins, when a step finishes, when more turns up, and before your final reply if anything is still unproven, such as what hasn\'t been tried on real hardware, in production or by hand. What only the user can do goes under NEEDS YOU and not here.',
	input: z.object({
		todo: z
			.array(z.object({text: z.string().min(1).max(160), state: z.enum(['open', 'doing', 'done'])}))
			.max(30)
			.optional()
			.describe('Every step still to do or just finished, in order. Outcomes, not commands.'),
		untested: z.array(z.string().min(1).max(160)).max(30).optional().describe('Everything not seen working yet. Send [] once it has all been proven.'),
		minutes_left: z.number().min(0).max(10_000).optional().describe('How much longer you honestly expect to need, only if you have something to base it on, such as a test run you have timed. Their screen turns it into a time of day. Send it again when it changes.'),
	}),
	entry: i => ({type: 'lists', todo: i.todo?.map(t => ({text: oneLine(t.text), state: t.state})) ?? null, untested: i.untested?.map(oneLine) ?? null, minutesLeft: i.minutes_left ?? null}),
});
