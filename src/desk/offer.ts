import {answerCode, codeOf, means, type Desk, type Todo} from './desk.ts';
import {INSTRUCTIONS} from './instructions.ts';
import {readThread, type ThreadDesk} from './record.ts';
import type {Offer} from './server.ts';
import {SERVER, TOOLS} from './tools/index.ts';
import {handOver} from './tools/hand_over.ts';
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
type Screen = {answer: string | null; needs: {id: string; text: string}[]; notes: string[]; todo: Todo[]; untested: string[]; shown: {id: string; title: string; turn: string}[]};
const screenOf = ({desk, answer, turn}: ThreadDesk): Screen => ({answer, needs: desk.needs, notes: turn?.notes.map(n => (turn.going ? `[${codeOf(n.id)}] ${n.text}` : n.text)) ?? [], todo: desk.todo, untested: desk.untested, shown: desk.results.filter(r => r.up)});
export const onScreen = (d: Screen): string => {
	const left = d.todo.filter(t => t.state !== 'done');
	return [
		...(d.answer ? [`ANSWER: “${short(d.answer)}”`] : []),
		d.needs.length ? `NEEDS YOU: ${d.needs.map(listed).join('; ')}.` : 'NEEDS YOU: nothing.',
		...(d.notes.length ? [`NEWS: ${d.notes.map(short).join(' · ')}`] : []),
		d.shown.length ? `ON THE RIGHT: ${d.shown.map(r => `${r.id} (“${short(r.title)}”)`).join('; ')}.` : 'ON THE RIGHT: nothing.',
		...(left.length ? [`TO DO: ${left.map(t => `${short(t.text)}${t.state === 'doing' ? ' (doing)' : ''}`).join('; ')}.`] : []),
		...(d.untested.length ? [`NOT TESTED YET: ${d.untested.map(short).join('; ')}.`] : []),
	].join('\n');
};
// What the agent told them in the turns before this one that it hasn't taken back,
// the newest first, by the codes it takes them back with.
const MOST_TOLD = 12;
const toldBefore = (d: Desk, now: string | undefined): string[] =>
	d.turns
		.filter(t => t.id !== now)
		.reverse()
		.flatMap(t => [...(t.line !== null && t.takenBack === null ? [`[${answerCode(t)}] ${short(t.line)}`] : []), ...t.notes.filter(n => n.takenBack === null && n.kind !== 'failed').map(n => `[${codeOf(n.id)}] ${short(n.text)}`)])
		.slice(0, MOST_TOLD);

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

// Whether a line says again what the answer says: most of its words are there. Only
// words are compared, so the agent is asked to look, and not sent back.
const wordsIn = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []);
const MOST_SHARED = 0.6;
const saysAgain = (line: string, answer: string): boolean => {
	const [own, there] = [[...wordsIn(line)], wordsIn(answer)];
	return own.length > 2 && own.filter(w => there.has(w)).length / own.length >= MOST_SHARED;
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
	const screen = withCall(screenOf(thread), entry, thread.turn?.id);
	const {needs, passed} = thread.desk;
	const over = entry?.type === 'handover' ? entry : null;
	const before = toldBefore(thread.desk, thread.turn?.id).filter(x => !over?.corrections.some(c => means(c.of, x.slice(1, 5), x.slice(7))));
	const unknown = (over?.corrections ?? []).filter(c => !thread.desk.turns.some(t => (t.line !== null && means(c.of, answerCode(t), t.line)) || t.notes.some(n => means(c.of, codeOf(n.id), n.text))));
	const without = (list: {id: string; text: string}[]) => (over ? list.filter(n => !over.needs.some(x => x.id === n.id)) : []);
	// Something that was on the list, that they haven't answered, and that isn't any
	// more: dropped on purpose, or forgotten.
	const gone = without(needs);
	// What they dismissed, and this lists again.
	const again = over ? thread.dismissed.filter(d => over.needs.some(x => x.id === d.id)) : [];
	// What was up from before, and isn't any more.
	const down = over?.keep ? thread.desk.results.filter(r => r.up && r.turn !== thread.turn?.id && !over.keep!.includes(r.id)) : [];
	return said(
		[
			'Their screen now says:',
			onScreen(screen),
			...(over?.know ?? []).filter(n => screen.answer !== null && saysAgain(n.text, screen.answer)).map(n => `“${short(n.text)}” seems to say what the answer says. If it does, send this again without it.`),
			...(over?.corrections ?? []).filter(x => x.now !== null && [screen.answer ?? '', ...over!.needs.map(n => `${n.text} ${n.why ?? ''}`), ...(over!.know ?? []).map(n => n.text)].some(there => saysAgain(x.now!, there))).map(x => `The correction “${short(x.now!)}” seems to be on their screen already. If it is, send this again with null for its \`now\`.`),
			...(gone.length ? [`Taken off, though they hadn't answered it here: ${gone.map(listed).join('; ')}. If it still waits on them, send this again with it.`] : []),
			...(over && without(passed).length ? [`Asked before their last message, and off their screen since: ${without(passed).map(listed).join('; ')}. If that message didn't settle it and it still waits on them, send this again with it.`] : []),
			...(!over && passed.length ? [`Asked before their last message, and off their screen since: ${passed.map(listed).join('; ')}. List it again at the end of this turn only if that message didn't settle it.`] : []),
			...(again.length ? [`They dismissed ${again.map(listed).join('; ')} without answering. Take it off again unless you can't go on without it.`] : []),
			...(down.length ? [`Down from the right: ${down.map(r => r.id).join(', ')}. If they still need it, send this again with it in still_showing.`] : []),
			...unknown.map(c => `There is no line “${c.of}”, so nothing was struck out for it.`),
			...(before.length ? [`You told them earlier, and it still stands: ${before.join(' · ')}. ${over ? 'If any of it is wrong or out of date now, send this again with it in corrections.' : 'Take back in corrections, when you hand over, what turns out wrong.'}`] : []),
			...(over && screen.answer === null && thread.asked ? ['Their last message has a question in it and their screen shows no answer. Unless it asked you nothing, send this again with `answer`.'] : []),
			...(!over && !thread.saidNeeds ? [`End this turn with ${handOver.name}.`] : []),
			...(thread.before && !screen.todo.length && !screen.untested.length ? ['This conversation was forked: lists from before that are not here, so send the whole of one you want kept.'] : []),
		].join('\n'),
	);
};

// The screen once this call counts. T3 records the call only after it has been
// answered, so it is put on top of what the record says.
const withCall = (d: Screen, entry: Entry | null, turn: string | undefined): Screen => {
	switch (entry?.type) {
		case 'handover':
			return {...d, answer: entry.answer ?? d.answer, needs: entry.needs, notes: entry.know ? [...entry.corrections.flatMap(c => (c.now === null ? [] : [`Correction: ${c.now}`])), ...entry.know.map(n => n.text)] : d.notes, todo: entry.ahead?.map(text => ({text, state: 'open' as const})) ?? d.todo, untested: entry.untested ?? d.untested, shown: entry.keep ? d.shown.filter(r => r.turn === turn || entry.keep!.includes(r.id)) : d.shown};
		case 'ask':
			return {...d, needs: [entry.need, ...d.needs.filter(n => n.id !== entry.need.id)]};
		case 'news':
			return {...d, notes: [...d.notes.filter(n => entry.insteadOf === null || !means(entry.insteadOf, n.slice(1, 5), n.slice(7))), ...entry.items.map(n => n.text)]};
		case 'lists':
			return {...d, todo: entry.todo ?? d.todo, untested: entry.untested ?? d.untested};
		case 'show':
			return {...d, shown: [{id: entry.id, title: entry.title, turn: ''}, ...d.shown.filter(r => r.id !== entry.id)]};
		default:
			return d;
	}
};
