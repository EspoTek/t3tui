import * as z from 'zod/v4';
import {defineTool, oneLine, orNull, type DeskTool} from './tool.ts';
import {needOf, oneNeedInput} from './waiting.ts';

// What builds 122 to 125 (27 and 28 Dec 2026) called the two tools, for a turn that was
// going on when t3tui was updated: what it had asked still waits on you. No agent is
// offered them any more, and once the page of such a turn is written nothing reads them.
export const EARLIER: DeskTool[] = [
	defineTool({name: 'tell_them_while_you_work', description: '', input: z.object({line: z.string(), instead_of: z.string().optional()}), entry: i => ({type: 'news', text: oneLine(i.line), insteadOf: orNull(i.instead_of)})}),
	defineTool({name: 'ask_them_while_you_work', description: '', input: oneNeedInput, entry: i => ({type: 'ask', need: needOf(i)})}),
];
