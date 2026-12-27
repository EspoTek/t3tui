import type {Desk} from './desk.ts';
import {INSTRUCTIONS} from './instructions.ts';
import {readThread, type ThreadDesk} from './record.ts';
import type {Offer} from './server.ts';
import {SERVER, TOOLS} from './tools/index.ts';
import {needsYou} from './tools/needs_you.ts';
import type {DeskTool, Entry} from './tools/tool.ts';

// What agents are offered, and what each call is answered. It only answers: what
// an agent sends is in T3's record of the call, which is where t3tui reads it.
//
// A release has this in a file of its own (agent-tools-offer.mjs), which
// server.ts loads, and loads again beside a working agent when t3tui is updated.

// T3 leaves out of a thread any tool input over 16 KB, so t3tui would never
// see it.
const MOST_BYTES = 15_000;

const short = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);
const listed = (x: {id: string; text: string}) => `${x.id} (“${short(x.text)}”)`;
// What their screen says now, in a few lines, so that an agent never has to
// remember it from far back or from before the conversation was compacted.
export const onScreen = (d: Desk): string => {
	const left = d.todo.filter(t => t.state !== 'done');
	const filed = d.results.filter(r => r.id.startsWith('tool:'));
	return [
		...(d.answer ? [`ANSWER: “${short(d.answer.text)}”`] : []),
		d.needs.length ? `NEEDS YOU: ${d.needs.map(listed).join('; ')}.` : 'NEEDS YOU: nothing.',
		...(left.length ? [`TO DO: ${left.map(t => `${short(t.text)}${t.state === 'doing' ? ' (doing)' : ''}`).join('; ')}.`] : []),
		...(d.untested.length ? [`NOT TESTED YET: ${d.untested.map(short).join('; ')}.`] : []),
		...(filed.length ? [`RESULTS: ${filed.map(r => r.id.slice(5)).join(', ')}.`] : []),
	].join('\n');
};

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

const said = (text: string, isError = false) => ({content: [{type: 'text' as const, text}], ...(isError && {isError})});
const answer = (threadId: string, tool: DeskTool, input: unknown) => {
	const bytes = Buffer.byteLength(JSON.stringify(input));
	if (bytes > MOST_BYTES) return said(`Not shown: that is ${Math.ceil(bytes / 1000)} KB, and at most ${MOST_BYTES / 1000} KB reaches the user. Send less of it.`, true);
	let thread: ThreadDesk;
	try {
		thread = readThread(threadId);
	} catch (e) {
		// The call itself has arrived. The agent has to know that the rest isn't
		// there, or it would take silence for nothing being open.
		return said(`On their screen. (t3tui couldn't read what else is there: ${(e as Error).message})`);
	}
	if (thread.forAnother) return said('Not shown: you work for another agent, so this does not reach the user. Put it in your reply to that agent.', true);
	const wrong = tool.check?.(input) ?? null;
	if (wrong !== null) return said(wrong, true);
	const entry = tool.entry(input);
	const desk = withCall(thread.desk, entry);
	// Something that was on the list, that they haven't answered, and that isn't any
	// more: dropped on purpose, or forgotten.
	const gone = entry?.type === 'needs' ? thread.desk.needs.filter(n => !entry.items.some(x => x.id === n.id)) : [];
	return said(
		[
			'Their screen now says:',
			onScreen(desk),
			...(gone.length ? [`Taken off, though they hadn't answered it here: ${gone.map(listed).join('; ')}. If it still waits on them, send the list again with it.`] : []),
			...(entry?.type === 'needs' && desk.answer === null && thread.asked ? ['Their last message has a question in it and their screen shows no answer. Unless it asked you nothing, send this again with `answer`.'] : []),
			...(entry?.type !== 'needs' && !thread.saidNeeds ? [`Before you end this turn, call ${needsYou.name} with the answer to what they asked, if they asked anything, and everything that waits on them, or an empty list.`] : []),
			...(thread.before && !desk.todo.length && !desk.untested.length ? ['This conversation was forked: lists from before that are not here, so send the whole of one you want kept.'] : []),
		].join('\n'),
	);
};

// The desk once this call counts. T3 records the call only after it has been
// answered, so it is put on top of what the record says.
const withCall = (desk: Desk, entry: Entry | null): Desk => {
	switch (entry?.type) {
		case 'needs':
			return {...desk, answer: entry.answer === null ? desk.answer : {text: entry.answer, asked: null, at: 0, place: '', reply: null, filed: false}, needs: entry.items.map(x => ({...x, key: x.id, place: '', at: 0}))};
		case 'lists':
			return {...desk, todo: entry.todo ?? desk.todo, untested: entry.untested ?? desk.untested};
		case 'result':
			return {...desk, results: [{...entry, id: `tool:${entry.id}`, place: '', at: 0, before: null}, ...desk.results.filter(r => r.id !== `tool:${entry.id}`)]};
		default:
			return desk;
	}
};
