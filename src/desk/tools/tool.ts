import * as z from 'zod/v4';

// What an agent puts on your screen. You follow many agents, and see of each
// thread what needs you, what is new, what is left and what its results are, with
// the conversation a key away. So the agent running the thread is given a tool for
// each of those parts, under the name the part has on your screen, and told what
// you see there (server.ts). It fills them itself, in every turn: nothing else
// reads its replies or guesses at them.
//
// t3tui reads the calls out of the thread, where T3 records every one with what
// was sent and when (desk.ts). A call changes nothing by itself: the tools have no
// state, and what is on your desk is worked out from the thread each time.
//
// Each tool is a file in this folder and a line in index.ts. To drop one,
// delete both: agents stop being offered it, and calls made earlier show in the
// conversation as any other tool's do.

// What one call puts on the desk.
export type Entry =
	// The answer to what you last asked, if you asked anything, and the whole list
	// of what waits on you, in place of the one before.
	| {type: 'needs'; answer: string | null; items: NeedItem[]}
	| {type: 'news'; items: {kind: 'found' | 'did' | 'decided' | 'problem'; text: string; detail: string | null}[]}
	| {type: 'lists'; todo: {text: string; state: 'open' | 'doing' | 'done'}[] | null; untested: string[] | null; minutesLeft: number | null}
	| {type: 'result'; id: string; title: string; takeaway: string | null; columns: string[]; rows: string[][]; measure: Measure | null};
export type NeedItem = {id: string; kind: 'question' | 'action'; text: string; why: string | null; options: {label: string; detail: string | null}[]; command: Command | null};
// A command for you to run. `on` is the machine it is for, as the agent named it,
// or null for the one the agent works on.
export type Command = {text: string; on: string | null};
// Which column of a result is drawn as bars, and what good looks like in it.
// `picked` is the row that was chosen.
export type Measure = {column: number; better: 'lower' | 'higher'; goal: number | null; picked: number | null};

export type DeskTool = {
	// The part of the screen, and where it matters when to call it, that too: the
	// name is all that Antigravity shows its agent of a tool until it looks it up.
	// Neon called needs_you in no turn under that name alone, and in every one
	// under this.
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
export const orNull = (text: string | undefined): string | null => (text?.trim() ? text.trim() : null);
