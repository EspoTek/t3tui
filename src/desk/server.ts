import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import type {Desk} from './desk.ts';
import {readThread, type ThreadDesk} from './record.ts';
import {SERVER, TOOLS} from './tools/index.ts';
import {needsYou} from './tools/needs_you.ts';
import {news} from './tools/news.ts';
import type {DeskTool, Entry} from './tools/tool.ts';

// `t3tui agent-tools`: the MCP server T3 starts beside each agent once the
// tools are switched on (switch.ts). It only answers: what an agent sends is in
// T3's record of the call, which is where t3tui reads it.

// What the user sees, in the shape they see it, and what to do about it. The first
// line has to say it all by itself in 240 characters: Codex 0.180 shows an agent
// only that much before it looks the tools up. Claude Code shows the first 2 KB.
export const INSTRUCTIONS = `The user's screen, which they read instead of your replies. EVERY turn: ${news.name} for each real step, then ${needsYou.name} with the direct answer to what they asked, and what waits on them. Load both now.

They run a dozen agents like you at once, in t3tui, a terminal app, and miss what you say only in the conversation. This is what they see when they open your thread:

 ANSWER                    | RESULTS
 to what they last asked   | tables you filed; or your
 NEEDS YOU                 | whole last reply, when it
 ? a question to answer    | answered something or
 ☐ something only they do  | there are no results
 NEWS                      |
 ◆ found  ✓ did  ! problem |
 TO DO / NOT TESTED YET    | (the conversation is a key away)

Each tool fills the part it is named after, and the one that ends the turn ANSWER as well. Nothing else puts anything there. Their list of threads shows how many things need them in each.

In every turn:
1. While you work, send news as things happen, and keep the todo and result tools up to date if the work has them.
2. Just before your final reply, give the direct answer to what they asked, and say what needs them, however short the turn was.
3. Then write your reply as you normally would.

Money always says whose it is: US$4.53 or AU$4.53, never a bare $ or ¥.

If another agent gave you this task, leave these tools alone and put it all in your reply to that agent.`;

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
export const agentTools = () => {
	const threadId = process.env['T3CODE_THREAD_ID'];
	if (!threadId) throw new Error('T3CODE_THREAD_ID is not set: T3 starts this for an agent in one of its threads');
	return serveStdio(() => {
		const server = new McpServer({name: SERVER, title: 't3tui', version: '1.0.0'}, {instructions: INSTRUCTIONS});
		for (const tool of TOOLS)
			server.registerTool(
				tool.name,
				// Without the mark, Claude is given only the names of tools and has to
				// search for one before it can call it.
				{description: tool.description, inputSchema: tool.input, annotations: {readOnlyHint: true, openWorldHint: false}, _meta: {'anthropic/alwaysLoad': true}},
				async (input: unknown) => answer(threadId, tool, input),
			);
		return server;
	});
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
