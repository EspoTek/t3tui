import {storedPage} from '../pages/store.ts';
import {NO_LOG} from '../pages/work.ts';
import {INSTRUCTIONS} from './instructions.ts';
import {deskCalls, worksForAnother} from './record.ts';
import type {Offer} from './server.ts';
import {deskTool, SERVER, TOOLS} from './tools/index.ts';
import type {DeskTool} from './tools/tool.ts';

// What agents are offered, and what each call is answered. It only answers: what
// an agent sends is in T3's record of the call, which is where t3tui reads it.
//
// A release has this in a file of its own (agent-tools-offer.mjs), which
// server.ts loads, and loads again beside a working agent when t3tui is updated.

// T3 leaves out of a thread any tool input over 16 KB, so t3tui would never
// see it.
const MOST_BYTES = 15_000;

// Every thread is offered the same tools: T3 0.1.18 keeps what a server offers
// for hours and gives it to the next thread, whichever that is, without asking.
// So an agent that works for another one is told when it calls them.
export const offer: Offer = {
	server: SERVER,
	instructions: INSTRUCTIONS,
	tools: TOOLS.map(tool => ({
		name: tool.name,
		description: tool.description,
		input: tool.input,
		annotations: {readOnlyHint: true, openWorldHint: false},
		// Without the mark, Claude is given only the names of tools and has to
		// search for one before it can call it.
		meta: {'anthropic/alwaysLoad': true},
		call: (threadId, input) => answer(threadId, tool, input),
	})),
};

const askedIn = (threadId: string): string[] => [
	...new Set(
		deskCalls(threadId).flatMap(({toolName, input}) => {
			const entry = deskTool(toolName)?.entry(input);
			return entry?.type === 'ask' ? [entry.need.id] : [];
		}),
	),
];
const said = (text: string, isError = false) => ({content: [{type: 'text' as const, text}], ...(isError && {isError})});
const LATER = 'It goes when your turn ends. Your final reply says what still matters then: their page is written from it.';
const answer = (threadId: string, tool: DeskTool, input: unknown) => {
	const bytes = Buffer.byteLength(JSON.stringify(input));
	if (bytes > MOST_BYTES) return said(`Not shown: that is ${Math.ceil(bytes / 1000)} KB, and at most ${MOST_BYTES / 1000} KB reaches the user. Send less of it.`, true);
	let forAnother: boolean;
	try {
		forAnother = worksForAnother(threadId);
	} catch (e) {
		// The call itself has arrived.
		return said(`On their screen. ${LATER} (t3tui couldn't tell whether you work for another agent: ${(e as Error).message}. If you do, put it in your reply to that agent.)`);
	}
	if (forAnother) return said('Not shown: you work for another agent, so this does not reach the user. Put it in your reply to that agent.', true);
	const wrong = tool.check?.(input) ?? null;
	if (wrong !== null) return said(wrong, true);
	return said(tool.told ? tool.told(input, {log: () => storedPage(threadId)?.log ?? NO_LOG, asked: () => askedIn(threadId)}) : `On their screen. ${LATER}`);
};
