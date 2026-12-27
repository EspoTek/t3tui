// A thread as you follow it, on the real screen: its inbox beside what its agent has
// to show, the message you are on, whole, or the conversation; and its questions,
// which hold nobody up and so never take the input from under what you are typing,
// with the message each came from beside it.
// Each step waits for what it changed (workspace.tsx), never a sleep.
//   npx tsx tests/desk-screen-test.tsx
import {check, done, said, snapshot, start, thread} from './workspace.tsx';
import {until} from './until.mts';
import type {Desk, Need, Turn} from '../src/desk/desk.ts';
import type {Msg, Question, SecretRequest, Snapshot, ThreadDetail} from '../src/ui/model.ts';

const {EMPTY} = await import('../src/desk/desk.ts');
const {copy} = await import('../src/ui/copy.ts');
const {ARM_MS} = await import('../src/ui/prompts.tsx');

const NOW = Date.now();
const messages: Msg[] = [
	{kind: 'user', id: 'u1', text: 'Make it fast', at: NOW - 9e5},
	{kind: 'assistant', id: 'a1', text: 'The scan compares every parcel with every other one.'},
	{kind: 'said', id: 's1', what: 'found', text: 'The scan is quadratic.', detail: null},
	...Array.from({length: 40}, (_, i): Msg => ({kind: 'assistant', id: `x${i}`, text: `Filler ${i}.`})),
	{kind: 'said', id: 's2', what: 'did', text: 'It takes 25 ms now.', detail: 'Down from **four minutes**.'},
	{kind: 'assistant', id: 'a2', text: 'All done, and the last line of it.'},
];
const speed = {id: 'speed', turn: 'r2', place: 's2', at: NOW - 7e5, title: 'Speed', takeaway: 'The map wins.', up: true, body: {form: 'table' as const, columns: ['Way', 'Time'], rows: [['Map', '25 ms'], ['Scan', '1520 ms']], measure: {column: 1, better: 'lower' as const, goal: null}, picked: 0}, before: null};
const sizes = {...speed, id: 'sizes', turn: 'r1', place: 'a1', at: NOW - 6e6, title: 'Sizes', takeaway: null, up: false, body: {form: 'table' as const, columns: ['File', 'Lines'], rows: [['nightly.js', '88']], measure: null, picked: null}};
const first: Turn = {id: 'r1', at: NOW - 9e6, yours: {text: 'Look at the nightly job', at: NOW - 95e5, place: 'u0'}, line: 'It is the scan that is slow.', answered: false, takenBack: null, reply: {text: 'It is the scan that is slow. **Not** the network.', at: NOW - 9e6, place: 'a1'}, going: false, notes: [], results: [sizes], asked: []};
const second: Turn = {
	id: 'r2', at: NOW - 5e5, yours: {text: 'Make it fast', at: NOW - 9e5, place: 'u1'}, line: 'Four minutes down to 25 ms.', answered: true, takenBack: null,
	reply: {text: 'It is fast now, and here is how.\n\nThe whole of it.', at: NOW - 5e5, place: 'a2'}, going: false,
	notes: [
		{id: 's1', kind: 'found', at: NOW - 8e5, text: 'The scan is quadratic.', detail: null, place: 's1', takenBack: null},
		{id: 's2', kind: 'did', at: NOW - 7e5, text: 'It takes 25 ms now.', detail: 'Down from **four minutes**.', place: 's2', takenBack: null},
	],
	results: [speed], asked: [],
};
const desk: Desk = {
	...EMPTY,
	turns: [first, second],
	since: 1,
	needs: [{id: 'copy', key: 'copy', kind: 'action', text: 'Copy it to the server', why: 'The agent can’t reach it.', options: [], command: null, lookAt: null, turn: 'r2', place: 's2', at: NOW - 7e5}],
	needsAre: 'said',
	todo: [{text: 'Time the timer', state: 'open'}],
	untested: ['The nightly timer'],
	results: [speed, sizes],
};
const need = (id: string, text: string, more: Partial<Need> = {}): Need => ({id, key: id, kind: 'question', text, why: null, options: [{label: 'Split them', detail: null}], command: null, lookAt: null, turn: 'r2', place: 's2', at: NOW, ...more});
// Several things that need you, as the backend asks them: what to answer or run in
// one prompt, and each errand in its own.
const prompt = (needs: Need[]): Question => ({
	kind: 'question', threadId: 'A', from: null, requestId: needs.every(n => n.kind === 'action' && !n.command) ? `desk:${needs[0]!.key}` : 'desk', live: true, dismissible: true, ask: needs,
	items: needs.map(n => ({id: n.key, header: copy.desk.needsYou, question: n.text, about: n.why, options: [...n.options.map(o => ({label: o.label, description: '', value: o.label, preview: null})), ...(n.kind === 'action' ? [{label: copy.desk.doneIt, description: '', value: copy.desk.doneIt, preview: null}] : [])], multiSelect: false, allowCustom: true, typeFirst: !n.options.length && !n.command, initialAnswer: null, required: null})),
});
const asking = (...needs: Need[]) => {
	const here = needs.filter(n => n.kind === 'question' || n.command);
	return {requests: [...(here.length ? [prompt(here)] : []), ...needs.filter(n => !here.includes(n)).map(n => prompt([n]))], needs};
};
const errand = desk.needs[0]!;
const detail = (more: Partial<ThreadDetail> = {}, d: Partial<Desk> = {}): ThreadDetail => ({...said('x'), messages, requests: asking(...(d.needs ?? desk.needs)).requests, desk: {...desk, ...d}, ...more});
const withA = (d: ThreadDetail, status: 'attention' | 'working' = 'attention', asks = 0) => (s: Snapshot): Snapshot => ({
	...s,
	threads: [thread('A', 'Alpha', {status, reason: status === 'working' && !asks ? null : asks ? 'question' : 'finished', needs: asks, startedAt: status === 'working' ? NOW : null, lastWroteAt: NOW - 1e7}), s.threads[1]!],
	details: {...s.details, A: d},
});
const armed = async () => {
	const after = performance.now() + ARM_MS + 50;
	await until(() => performance.now() > after);
};
const right = (s: string) => s.split('\n').map(l => l.slice(76)).join('\n');
const onMessage = (s: string) => right(s).includes('It is fast now, and here is how.');
const onShown = (s: string) => right(s).includes(copy.desk.shownTitle.toUpperCase()) && right(s).includes('▇');
const inConversation = (s: string) => s.includes(copy.desk.conversation.toUpperCase());
// Long enough after a click that the next isn't a double click, which selects a word.
const apart = async () => {
	const after = performance.now() + 550;
	await until(() => performance.now() > after);
};

// ---- the layout, and the keys that move in it -------------------------------------------
{
	const ws = await start(withA(detail())(snapshot()), 'A');
	let s = await ws.when(onShown);
	const at = (...x: string[]) => x.map(y => s.indexOf(y));
	const falling = (n: number[]) => n.every((x, i) => x > (n[i - 1] ?? -1));
	check('the inbox has its answer, what needs you, the news and the turn before, from the top', falling(at('ANSWER', 'Make it fast', 'Four minutes down to 25 ms.', 'NEEDS YOU', 'Copy it to the server', 'NEWS', 'EARLIER', 'It is the scan that is slow.')), s);
	check('and the lists are under it', s.includes('TO DO') && s.includes('NOT TESTED YET'), s);
	check('the newest news is on top', s.indexOf('It takes 25 ms now.') < s.indexOf('The scan is quadratic.'), s);
	check('beside it is what its agent has to show, and not what it took down', onShown(s) && right(s).includes('The map wins.') && !s.includes('Sizes'), s);
	const down = () => ws.key('', {meta: true, downArrow: true});
	const up = () => ws.key('', {meta: true, upArrow: true});
	await down();
	s = await ws.when(onMessage);
	check('⌥↓ goes to its latest message, which opens whole, with what it is to', right(s).includes('The whole of it.') && right(s).includes('▇') && right(s).includes('“Make it') && !s.includes('nightly.js'), s);
	await down();
	s = await ws.when(x => x.includes('1. Done'));
	check('then to what needs you, with its prompt', s.includes('1. Done') && onMessage(s), s);
	await down();
	s = await ws.when(x => right(x).includes('Down from four minutes'));
	check('to the news, which the message then shows', right(s).includes('Down from four minutes') && !s.includes('1. Done'), s);
	await down();
	await down();
	s = await ws.when(x => right(x).includes('Not the network.'));
	check('and to the turn before, which opens in its place', right(s).includes('Not the network.') && right(s).includes('nightly.js') && right(s).includes('“Look at') && !onMessage(s), s);
	await up();
	await ws.when(onMessage);
	await ws.chord('j');
	s = await ws.when(inConversation);
	check('⌘J shows the conversation where it said that', right(s).includes('▎') && right(s).includes('The scan is quadratic.') && !right(s).includes('last line of it'), s);
	for (let i = 0; i < 5; i++) await up();
	s = await ws.when(x => right(x).includes('last line of it'));
	check('off the top is back to its live end', right(s).includes('last line of it') && !right(s).includes('▎'), s);
	await ws.chord('j');
	s = await ws.when(onShown);
	check('⌘J again shows what it has to show', !inConversation(s), s);

	await ws.key('o', {ctrl: true});
	s = await ws.when(inConversation);
	check('ctrl+o shows full output, which is in the conversation', inConversation(s) && s.includes('four minutes'), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(x => !x.includes('NEWS'));
	check('⌘⇧J gives the conversation the whole width', !s.includes('NEWS') && s.includes('last line of it'), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(x => x.includes('NEWS'));
	check('and brings the inbox back', s.includes('NEWS'), s);
	await ws.type('still typing');
	s = await ws.when(x => x.includes('❯ still typing'));
	check('all the while the keys are the input’s', s.includes('❯ still typing'), s);
	ws.stop();
}

// ---- what it opens on ------------------------------------------------------------------------
{
	const none = await start(withA(detail({}, {...EMPTY}), 'working')(snapshot()), 'A');
	let s = await none.when(inConversation);
	check('one with no message yet opens on the conversation', inConversation(s), s);
	const going = {...second, line: null, answered: false, reply: null, going: true, results: []};
	await none.change(withA(detail({}, {...EMPTY, turns: [going], since: 0}), 'working'));
	s = await none.when(x => x.includes('It takes 25 ms now.'));
	check('and stays there while there is nothing made to be looked at, with its news beside it', inConversation(s) && !s.includes('ANSWER'), s);
	await none.change(withA(detail({}, {...EMPTY, turns: [{...going, results: [speed]}], results: [speed], since: 0}), 'working'));
	s = await none.when(onShown);
	check('until there is', onShown(s), s);
	none.stop();

	// A Codex thread whose agent never got the tools: 67 turns, and nothing to show for
	// them before (27 Dec 2026).
	const bare = await start(withA(detail({}, {...EMPTY, turns: [first, {...second, line: 'It is fast now, and here is how.', answered: false, notes: [], results: []}], since: 1, needsAre: 'unsaid'}))(snapshot()), 'A');
	s = await bare.when(inConversation);
	check('one whose agent never used the tools has its inbox all the same', s.includes('ANSWER') && s.includes('EARLIER') && s.includes('It is the scan that is slow.'), s);
	check('and nothing is claimed about what it needs', !s.includes(copy.desk.nothingNeeded) && !s.includes('NEEDS YOU'), s);
	bare.stop();

	const wrote = {...second, id: 'r3', yours: {text: 'And the backups?', at: NOW, place: 'u3'}, line: null, answered: false, reply: null, going: true, notes: [], results: []};
	const since = await start(withA(detail({}, {turns: [first, second, wrote], since: 2, needs: [], passed: [need('old', 'Keep the scan?')]}), 'working')(snapshot()), 'A');
	s = await since.when(onShown);
	check('just after you write, what it showed you is still there, and nothing passes for an answer', !s.includes('ANSWER') && s.includes('Four minutes down to 25 ms.'), s);
	check('and what it had asked is a line that waits on nobody', s.includes(copy.desk.passed(1)) && !s.includes('NEEDS YOU') && !s.includes('1. Split them'), s);
	since.stop();
}

// ---- what needs you ------------------------------------------------------------------------------
{
	const needs = [need('n0', 'Keep the scan as well?', {why: 'It is **40 lines**.', options: [{label: 'Yes', detail: null}, {label: 'No', detail: null}]}), need('n1', 'Which server gets it?', {options: []}), {...errand, text: 'Plug the board in', why: 'The timer needs it.'}];
	const ws = await start(withA(detail({}, {needs}), 'attention', 2)(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	let s = await ws.when(x => x.includes('1. Yes'));
	check('its questions and what only you can do are all listed', ['Keep the scan as well?', 'Which server gets it?', 'Plug the board in'].every(x => s.includes(x)), s);
	check('its questions are up, one per tab, and not what you do away from here', s.includes(copy.question.submitTab) && !s.includes('1. Done'), s);
	check('each with why it is asked, and the message it came from beside it', s.includes('It is 40 lines.') && onMessage(s), s);
	check('to dismiss it is the last thing to choose, and nothing is offered that its agent didn’t', s.includes(`4. ${copy.desk.dismiss}`) && s.indexOf('3. ') > s.indexOf('2. No') && !s.includes('You decide'), s);
	await armed();
	await ws.click('Which server gets it?');
	s = await ws.when(x => !x.includes('1. Yes'));
	check('a click on another goes to that one', !s.includes('1. Yes') && s.includes('NEEDS YOU'), s);
	await ws.type('192.168.1.4');
	s = await ws.when(x => x.includes('192.168.1.4'));
	check('one with no answers to pick starts in the line you type in, digits and all', s.includes('192.168.1.4'), s);
	await ws.key('', {return: true});
	s = await ws.when(x => x.includes(copy.question.review));
	check('the other can be left for later', s.includes(copy.question.forLater), s);
	await ws.key('', {return: true});
	await until(() => ws.calls.length > 0);
	check('and only the one you answered is sent', ws.calls.length === 1 && ws.calls[0]!.endsWith('{"n1":"192.168.1.4"}'), ws.calls);
	s = await ws.when(x => x.includes('❯ Message'));
	check('then the input is back, with the other still listed', s.includes('Keep the scan as well?') && !s.includes('1. Yes'), s);
	await apart();
	await ws.click('Plug the board in');
	s = await ws.when(x => x.includes('1. Done'));
	check('an errand has a prompt of its own, once you go to it', s.includes('1. Done') && !s.includes(copy.question.submitTab), s);
	await ws.key('', {upArrow: true});
	await ws.key('', {return: true});
	await until(() => ws.calls.length > 1);
	check('which says it is done', ws.calls[1]!.endsWith('{"copy":"Done"}'), ws.calls);
	ws.stop();
}
{
	const needs = [need('n0', 'Keep the scan as well?'), {...errand, text: 'Plug the board in', why: null}];
	const gone: string[] = [];
	const ws = await start(withA(detail({}, {needs}), 'attention', 1)(snapshot()), 'A', {dismissNeeds: (_t: string, n: Need[]) => void gone.push(...n.map(x => x.key))});
	let s = await ws.when(x => x.includes('1. Split them'));
	await armed();
	await ws.key('', {downArrow: true});
	await ws.key('', {downArrow: true});
	await ws.key('', {return: true});
	await until(() => gone.length > 0);
	check('a question can be dismissed from its prompt', gone.join() === 'n0' && ws.calls.every(x => !x.startsWith('answerQuestion')), {gone, calls: ws.calls});
	await ws.change(withA(detail({}, {needs: needs.slice(1)}), 'attention', 0));
	s = await ws.when(x => !x.includes('1. Split them'));
	await apart();
	await ws.click('×');
	await until(() => gone.length > 1);
	check('and anything on the list with the cross at its end', gone.join() === 'n0,copy', gone);
	s = await ws.when(x => x.includes(copy.desk.dismissed.slice(0, 9)));
	check('which says that its agent will hear', s.includes(copy.desk.dismissed.slice(0, 30)), s);
	ws.stop();
}
{
	const ws = await start(withA(detail({}, {needs: [need('n0', 'First?'), need('n1', 'Second?')]}), 'attention', 2)(snapshot()), 'A');
	await ws.when(x => x.includes('1. Split them'));
	await armed();
	await ws.key('', {tab: true});
	await ws.type('half an ans');
	await ws.when(x => x.includes('half an ans'));
	await ws.change(withA(detail({}, {needs: [need('n0', 'First?'), need('n1', 'Second?'), need('n2', 'Third?')]}), 'attention', 3));
	let s = await ws.when(x => x.includes('Third?'));
	check('one that comes while you answer another leaves you there, with what you typed', s.includes('half an ans') && s.includes('Third?'), s);
	await ws.type('wer');
	s = await ws.when(x => x.includes('half an answer'));
	check('and still typing', s.includes('half an answer'), s);
	ws.stop();
}

{
	// What a question is about can be beside it in place of the reply.
	const plan = {...speed, id: 'plan', title: 'The plan', takeaway: null, body: {form: 'page' as const, markdown: 'First this, then that.'}};
	const ws = await start(withA(detail({}, {needs: [need('n0', 'Go ahead with it?', {lookAt: 'plan'})], results: [speed, plan]}), 'attention', 1)(snapshot()), 'A');
	const s = await ws.when(x => right(x).includes('First this, then that.'));
	check('a question that names what it is about has that beside it', right(s).includes('First this, then that.') && s.includes('1. Split them') && !onMessage(s), s);
	ws.stop();
}

// ---- finding, and paging ------------------------------------------------------------------------
{
	const long = Array.from({length: 60}, (_, i) => `Paragraph ${i} of it.`).join('\n\n');
	const ws = await start(withA(detail({}, {needs: [], turns: [first, {...second, reply: {...second.reply!, text: long}}]}))(snapshot()), 'A');
	await ws.when(onShown);
	await ws.key('', {meta: true, downArrow: true});
	let s = await ws.when(x => x.includes('Paragraph 0 of it.'));
	const lastOf = (x: string) => Math.max(...[...x.matchAll(/Paragraph (\d+) of/g)].map(m => Number(m[1])));
	const before = lastOf(s);
	await ws.key('', {pageDown: true});
	s = await ws.when(x => !x.includes('Paragraph 0 of it.'));
	const top = Math.min(...[...s.matchAll(/Paragraph (\d+) of/g)].map(m => Number(m[1])));
	check('PgDn turns a message by the page it shows, skipping none of it', top <= before + 1 && top > 0, {before, top});
	await ws.key('f', {super: true, shift: true});
	await ws.type('Filler 7');
	await ws.when(x => right(x).includes('Filler 7.'));
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ Message'));
	check('closing Find leaves you at what you found', right(s).includes('Filler 7.') && inConversation(s), s);
	ws.stop();
}

// ---- the mouse ------------------------------------------------------------------------------
{
	const ws = await start(withA(detail())(snapshot()), 'A');
	await ws.when(onShown);
	await ws.click('Four minutes down');
	await ws.when(onMessage);
	await ws.click('▸ Sizes');
	let s = await ws.when(x => x.includes('nightly.js'));
	check('a click on a result from before opens it', s.includes('▾ Sizes') && s.includes('nightly.js'), s);
	await ws.click('The scan is quadratic.');
	s = await ws.when(x => x.split('The scan is quadratic.').length > 2);
	check('one on a line of the news goes to it in the message', right(s).includes('The scan is quadratic.'), s);
	await ws.click('It is the scan that is slow.');
	s = await ws.when(x => right(x).includes('Not the network.'));
	check('one on an earlier turn opens that', right(s).includes('Not the network.'), s);
	await apart();
	await ws.click('↩ It is the scan that is slow.');
	s = await ws.when(onShown);
	check('and on the one you are on leaves it', onShown(s), s);
	await ws.click('Copy it to the server');
	s = await ws.when(x => x.includes('1. Done'));
	check('one on something only you can do asks how it went', s.includes('1. Done') && ws.calls.length === 0, {s, calls: ws.calls});
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ Message'));
	check('and Esc leaves it on the list', s.includes('Copy it to the server') && !s.includes('1. Done'), s);
	ws.stop();
}

// ---- a question that holds nobody up ----------------------------------------------------------
{
	const ws = await start(withA(detail({}, {needs: []}), 'working')(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	await ws.when(onShown);
	await ws.type('half a sent');
	const q1 = [need('q1', 'Over the limit: split them?')];
	await ws.change(withA(detail({}, {needs: q1}), 'working', 1));
	let s = await ws.when(x => x.includes('Over the limit'));
	check('one that comes while you type is listed, and the input stays yours', s.includes(copy.desk.needsYou.toUpperCase()) && s.includes('❯ half a sent') && !s.includes('1. Split them'), s);
	check('and the line over the input says how to answer it', s.includes(copy.desk.waitingBelow(1)), s);
	check('its thread needs attention while it works', s.slice(0, s.indexOf('Alpha')).includes('NEEDS ATTENTION'), s);
	await ws.type('ence');
	await ws.key('u', {ctrl: true});
	await ws.type('half a sentence');
	s = await ws.when(x => x.includes('❯ half a sentence'));
	check('clearing that text doesn’t bring it up under your next words', s.includes('❯ half a sentence') && !s.includes('1. Split them'), s);
	await ws.key('', {meta: true, downArrow: true});
	await ws.key('', {meta: true, downArrow: true});
	s = await ws.when(x => x.includes('1. Split them'));
	check('⌥↓ goes to it, right under the latest message', s.includes('1. Split them'), s);
	await ws.type('by weight');
	s = await ws.when(x => x.includes('by weight'));
	check('and it takes what you type at once, since you went to it', s.includes('by weight'), s);
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ half a sentence'));
	check('Esc puts it away, with what you had typed still there', s.includes('❯ half a sentence') && s.includes('Over the limit'), s);
	check('and stops no one', ws.calls.length === 0, ws.calls);
	await ws.click('Over the limit');
	s = await ws.when(x => x.includes('1. Split them'));
	check('what you had begun to answer is still there when you come back', s.includes('by weight'), s);
	for (let i = 0; i < 'by weight'.length; i++) await ws.key('', {backspace: true});
	await ws.key('', {upArrow: true});
	await ws.key('', {upArrow: true});
	await ws.key('1');
	await until(() => ws.calls.length > 0);
	check('answering it answers that question, with what you chose', ws.calls.length === 1 && ws.calls[0]!.startsWith('answerQuestion') && ws.calls[0]!.endsWith('{"q1":"Split them"}'), ws.calls);
	await ws.change(withA(detail({}, {needs: []}), 'working', 0));
	s = await ws.when(x => x.includes('All done here'));
	check('and once it is answered you are sent on, as after any answer', s.includes('All done here'), s);
	ws.stop();
}
{
	const q4 = [need('q4', 'Left or right?')];
	const ws = await start(withA(detail({}, {needs: q4}), 'working', 1)(snapshot()), 'A');
	await ws.when(x => x.includes('1. Split them'));
	await armed();
	await ws.key('', {escape: true});
	await ws.type('use the left one');
	await ws.when(x => x.includes('❯ use the left one'));
	await ws.change(withA(detail({}, {needs: []}), 'working', 0));
	const s = await ws.when(x => !x.includes('Left or right?'));
	check('one its agent takes back leaves you where you are, typing', s.includes('❯ use the left one') && !s.includes('All done here'), s);
	ws.stop();
}
{
	const two = [need('q5', 'First thing?'), need('q6', 'Second thing?')];
	const ws = await start(withA(detail({}, {needs: two}), 'working', 2)(snapshot()), 'A', {interrupt: () => Promise.resolve()});
	let s = await ws.when(x => x.includes('1. Split them'));
	check('while one is up the bottom line doesn’t say Esc interrupts', !s.includes(copy.interrupt), s);
	await armed();
	await ws.key('', {escape: true});
	s = await ws.when(x => !x.includes('1. Split them'));
	check('one Esc puts them all away', s.includes('First thing?') && s.includes('Second thing?') && s.includes(copy.interrupt), s);
	const second = performance.now() + 1000;
	await until(() => performance.now() > second);
	await ws.key('', {escape: true});
	await until(() => ws.calls.length > 0);
	check('and the next interrupts the agent', ws.calls.join() === 'interrupt A', ws.calls);
	ws.stop();
}
{
	const command = (on: string | null) => ({needs: [need('q7', 'Run it', {kind: 'action', options: [], command: {text: 'sudo true', on}})]});
	const ws = await start(withA(detail({}, command('the server')), 'working', 1)(snapshot()), 'A');
	let s = await ws.when(x => x.includes('sudo true'));
	check('a command for another machine says which, and isn’t offered this one’s terminal', s.includes(copy.desk.runThere('the server')) && !s.includes(copy.desk.inTerminal), s);
	ws.stop();
	const mine = await start(withA(detail({}, command(null)), 'working', 1)(snapshot()), 'A');
	s = await mine.when(x => x.includes('sudo true'));
	check('one for the thread’s own does', s.includes(copy.desk.runThere('Mac')) && s.includes(copy.desk.inTerminal), s);
	mine.stop();
}
{
	const q2 = [need('q2', 'Which server?')];
	const ws = await start(withA(detail({}, {needs: q2}), 'working', 1)(snapshot()), 'A');
	const s = await ws.when(x => x.includes('1. Split them'));
	check('with nothing typed it is asked in the input’s place', s.includes('1. Split them'), s);
	ws.stop();
}
{
	const q3 = [need('q3', 'Old question?')];
	const settled = (x: Snapshot): Snapshot => ({...x, threads: [{...x.threads[0]!, status: 'settled', reason: null, needs: 0}, x.threads[1]!]});
	const ws = await start(settled(withA(detail({}, {needs: q3}))(snapshot())), 'A');
	const s = await ws.when(onShown);
	check('a settled thread asks nothing', !s.includes('Old question?'), s);
	ws.stop();
}

// The thread list counts what waits on you in a thread, until you kick it.
{
	const waits = (shelved: boolean) => (s: Snapshot): Snapshot => ({...s, threads: [s.threads[0]!, thread('B', 'Bravo', {needs: 3, shelved})]});
	const row = (s: string) => s.split('\n').find(l => l.includes('Bravo'))!.slice(0, 34);
	const ws = await start(waits(false)(withA(detail())(snapshot())), 'A');
	let s = await ws.when(x => x.includes('Bravo'));
	check('a thread’s row counts what waits on you in it', /Bravo.* 3 /.test(row(s)), s);
	await ws.change(waits(true));
	s = await ws.when(x => x.includes(copy.sections.shelved.toUpperCase()));
	check('a kicked one’s doesn’t', !/Bravo.*3/.test(row(s)), s);
	ws.stop();
}

// T3's own card for a password, which its agent waits on: under what needs you, with
// the field for it in the input's place. The values are made up.
{
	const label = 'Laptop login password';
	const reason = 'For one sudo command, so the laptop never sleeps.';
	const card: SecretRequest = {kind: 'secret', threadId: 'A', from: null, itemId: 'card', label, reason, url: null, fields: [{name: '', label, placeholder: '', secret: true}], single: true};
	const typed: unknown[] = [];
	const base = detail({}, {needs: [], needsAre: 'off', secrets: [{key: 'card', label, reason, place: 'card', at: NOW}]});
	const ws = await start(withA({...base, requests: [card]}, 'working', 1)(snapshot()), 'A', {answerSecret: (_r: SecretRequest, values: unknown) => (typed.push(values), Promise.resolve())});
	let s = await ws.when(x => x.includes('NEEDS YOU') && x.includes(copy.secret.kept));
	const left = s.split('\n').map(l => l.slice(35, 75)).join('\n');
	check('a secret T3 asks for is under what needs you, with why', left.indexOf('NEEDS YOU') < left.indexOf(label) && left.includes(copy.desk.typeBelow) && left.includes('never sleeps'), s);
	check('and its field takes the input’s place', s.includes(copy.secret.placeholder) && !s.includes('Message the agent'), s);
	await armed();
	await ws.type('hunter2');
	s = await ws.when(x => x.includes('•••••••'));
	check('what you type is shown as dots, and nowhere as itself', s.includes('•••••••') && !s.includes('hunter2'), s);
	await ws.enter();
	await until(() => typed.length > 0);
	check('Enter gives it to T3', JSON.stringify(typed) === JSON.stringify([{'': 'hunter2'}]), typed);
	ws.stop();
}

done();
