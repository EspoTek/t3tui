import * as z from 'zod/v4';

// What an agent puts on your screen. You follow many agents, and see of each
// thread what it answered, what needs you, what else you should know, and what it
// has to show. The agent running the thread is given a tool for each of those, and
// taught with it what is worth your attention and what isn't (instructions.ts and
// each tool's description): it fills them itself, and nothing else reads its replies
// or guesses at them.
//
// t3tui reads the calls out of the thread, where T3 records every one with what
// was sent and when (desk.ts). A call changes nothing by itself: the tools have no
// state, and what is on your desk is worked out from the thread each time.
//
// Each tool is a line in index.ts. To drop one, delete it there: agents stop being
// offered it, and calls made earlier show in the conversation as any other tool's do.

// What one call puts on the desk.
export type Entry =
	// The end of a turn, with the whole of your screen as it is then: the answer to what
	// you last asked, if you asked anything; all that waits on you; what else you should
	// know, in place of what it told you while it worked; what it takes back of what it
	// told you before; what isn't tested; what is still to come; and which of what it
	// showed you before stays up. Null for what a call of an earlier version hadn't.
	| {type: 'handover'; answer: string | null; needs: NeedItem[]; know: NoteItem[] | null; corrections: Correction[]; untested: string[] | null; ahead: string[] | null; keep: string[] | null}
	// One more thing that waits on you, while the work goes on.
	| {type: 'ask'; need: NeedItem}
	// `insteadOf` is the line of the same turn it takes the place of.
	| {type: 'news'; items: NoteItem[]; insteadOf: string | null}
	| {type: 'lists'; todo: {text: string; state: 'open' | 'doing' | 'done'}[] | null; untested: string[] | null; minutesLeft: number | null}
	| {type: 'show'; id: string; title: string; takeaway: string | null; body: Body};
export type NoteItem = {kind: 'found' | 'did' | 'decided' | 'problem'; text: string; detail: string | null};
// `of` is the code of the line it takes back (codeOf in desk.ts), and `now` what is
// true instead, or null when the rest of the screen says it.
export type Correction = {of: string; now: string | null};
// `lookAt` is what it shows that you need in front of you for it, by its id.
export type NeedItem = {id: string; kind: 'question' | 'action'; text: string; why: string | null; options: {label: string; detail: string | null}[]; command: Command | null; lookAt: string | null};
// A command for you to run. `on` is the machine it is for, as the agent named it,
// or null for the one the agent works on.
export type Command = {text: string; on: string | null};
// Something shown on the right: a table, with one column of it as bars if it has a
// measure; things you asked for with where each stands; or a page to read.
export type Body =
	| {form: 'table'; columns: string[]; rows: string[][]; measure: Measure | null; picked: number | null}
	| {form: 'list'; items: ListItem[]}
	| {form: 'page'; markdown: string};
export type ListItem = {text: string; state: 'done' | 'ready' | 'doing' | 'open' | 'yours' | 'dropped'; note: string | null};
// Which column of a table is drawn as bars, and what good looks like in it.
export type Measure = {column: number; better: 'lower' | 'higher'; goal: number | null};

export type DeskTool = {
	// What it is for, and where it matters when to call it, that too: the name is all
	// that Antigravity shows its agent of a tool until it looks it up.
	// Neon called needs_you in no turn under that name alone, and in every one
	// under needs_you_call_before_every_final_reply.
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
