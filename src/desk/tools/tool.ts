import * as z from 'zod/v4';
import type {Sides} from '../sides.ts';
import type {JobsCall, ThreadLog, TriesCall} from '../../pages/work.ts';

// What an agent puts on your screen itself, while it works: news, what it needs from you
// before it can go on, and what it has tried and done, for the log. Everything else you see of a thread is on its page, which is
// written from the conversation once the turn has ended (src/pages).
//
// t3tui reads the calls out of the thread, where T3 records every one with what
// was sent and when (desk.ts). A call changes nothing by itself: the tools have no
// state, and what is on your screen is worked out from the thread each time.
//
// Each tool is a line in index.ts. To drop one, delete it there: agents stop being
// offered it, and calls made earlier show in the conversation as any other tool's do.

// What one call puts there.
export type Entry =
	// One line of Markdown. `insteadOf` is how the line begins that it takes the place of.
	| {type: 'news'; text: string; insteadOf: string | null}
	| {type: 'ask'; need: NeedItem}
	// `id` is the need's.
	| {type: 'withdraw'; id: string; because: string}
	| JobsCall
	| TriesCall;
// `sides`: what speaks for and against the first of the options, when that was given.
export type NeedItem = {id: string; kind: 'question' | 'action'; text: string; why: string | null; options: {label: string; detail: string | null}[]; sides: Sides | null; command: Command | null};
// A command for you to run. `on` is the machine it is for, as the agent named it,
// or null for the one the agent works on.
export type Command = {text: string; on: string | null};

// What a tool can look up of its thread to answer a call: the log as it was when the turn
// began, and the ids of what the agent has asked the user while it worked.
export type Known = {log: () => ThreadLog; asked: () => string[]};
export type DeskTool = {
	// What it is for, and where it matters when to call it, that too: the name is all
	// that Antigravity shows its agent of a tool until it looks it up.
	name: string;
	// What the agent reads when it decides whether to call it.
	description: string;
	input: z.ZodType;
	// The call as an entry, or null when what was sent doesn't fit (T3 records
	// refused calls too).
	entry: (input: unknown) => Entry | null;
	// What is wrong with a call that fits, for the agent to put right and send again,
	// or null. Only for calls as they come: one in the record is as good as it is.
	check?: (input: unknown) => string | null;
	// What the agent hears of a call that has arrived, where there is more to say than that
	// it is on the screen until the turn ends.
	told?: (input: unknown, known: Known) => string;
};
export const defineTool = <I extends z.ZodType>(tool: {name: string; description: string; input: I; entry: (input: z.output<I>) => Entry; check?: (input: z.output<I>) => string | null; told?: (input: z.output<I>, known: Known) => string}): DeskTool => ({
	...tool,
	told: tool.told && ((input, known) => tool.told!(tool.input.parse(input), known)),
	check: input => {
		const read = tool.input.safeParse(input);
		return read.success ? (tool.check?.(read.data) ?? null) : null;
	},
	entry: input => {
		const read = tool.input.safeParse(input);
		return read.success ? tool.entry(read.data) : null;
	},
});
// Text drawn on one line, whatever line breaks it came with.
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
// An optional text that was left out or left blank.
export const orNull = (text: string | null | undefined): string | null => (text?.trim() ? text.trim() : null);
