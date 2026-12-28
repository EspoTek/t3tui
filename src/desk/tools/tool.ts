import * as z from 'zod/v4';

// What an agent puts on your screen itself, while it works: news, and what it needs from
// you before it can go on. Everything else you see of a thread is on its page, which is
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
	| {type: 'ask'; need: NeedItem};
export type NeedItem = {id: string; kind: 'question' | 'action'; text: string; why: string | null; options: {label: string; detail: string | null}[]; command: Command | null};
// A command for you to run. `on` is the machine it is for, as the agent named it,
// or null for the one the agent works on.
export type Command = {text: string; on: string | null};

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
};
export const defineTool = <I extends z.ZodType>(tool: {name: string; description: string; input: I; entry: (input: z.output<I>) => Entry; check?: (input: z.output<I>) => string | null}): DeskTool => ({
	...tool,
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
