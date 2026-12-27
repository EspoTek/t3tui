// A thread as you follow it, on the real screen: what needs you and its news
// beside its results, its own words where there are none, and the conversation
// when you ask for it; and its questions, which hold nobody up and so never take
// the input from under what you are typing.
// Each step waits for what it changed (workspace.tsx), never a sleep.
//   npx tsx tests/desk-screen-test.tsx
import {check, done, said, snapshot, start, thread} from './workspace.tsx';
import {until} from './until.mts';
import type {Desk, Need} from '../src/desk/desk.ts';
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
const desk: Desk = {
	...EMPTY,
	news: [
		{id: 's1', kind: 'found', at: NOW - 8e5, text: 'The scan is quadratic.', detail: null, place: 's1'},
		{id: 's2', kind: 'did', at: NOW - 7e5, text: 'It takes 25 ms now.', detail: 'Down from **four minutes**.', place: 's2'},
	],
	reply: 'a2',
	needs: [{id: 'copy', key: 'copy', kind: 'action', text: 'Copy it to the server', why: 'The agent can’t reach it.', options: [], command: null, place: 's2', at: NOW - 7e5}],
	needsAre: 'said',
	todo: [{text: 'Time the timer', state: 'open'}],
	untested: ['The nightly timer'],
	results: [
		{id: 'tool:speed', place: 's2', at: NOW - 7e5, title: 'Speed', takeaway: 'The map wins.', columns: ['Way', 'Time'], rows: [['Map', '25 ms'], ['Scan', '1520 ms']], measure: {column: 1, better: 'lower', goal: null, picked: 0}, before: null},
		{id: 'reply:sizes', place: 'a2', at: NOW - 6e5, title: 'Sizes', takeaway: null, columns: ['File', 'Lines'], rows: [['nightly.js', '88']], measure: null, before: null},
	],
};
const need = (id: string, text: string, more: Partial<Need> = {}): Need => ({id, key: id, kind: 'question', text, why: null, options: [{label: 'Split them', detail: null}], command: null, place: 'a1', at: NOW, ...more});
// Several things that need you, as the backend asks them: what to answer or run in
// one prompt, and each errand in its own.
const prompt = (needs: Need[]): Question => ({
	kind: 'question', threadId: 'A', from: null, requestId: needs.every(n => n.kind === 'action' && !n.command) ? `desk:${needs[0]!.key}` : 'desk', live: true, dismissible: true, ask: needs,
	items: needs.map(n => ({id: n.key, header: copy.desk.needsYou, question: n.text, options: [...n.options.map(o => ({label: o.label, description: '', value: o.label, preview: null})), ...(n.kind === 'action' ? copy.desk.didIt.map(l => ({label: l, description: '', value: l, preview: null})) : [{label: copy.desk.youDecide, description: '', value: copy.desk.youDecide, preview: null}])], multiSelect: false, allowCustom: true, initialAnswer: null, required: null})),
});
const asking = (...needs: Need[]) => {
	const here = needs.filter(n => n.kind === 'question' || n.command);
	return {requests: [...(here.length ? [prompt(here)] : []), ...needs.filter(n => !here.includes(n)).map(n => prompt([n]))], needs};
};
const errand = desk.needs[0]!;
// Each scenario's news is newer than the last one's, which its window may have
// been open long enough to count as seen.
let scenario = 0;
const later = (news: Desk['news']) => news.map(n => ({...n, at: n.at + scenario * 1e6}));
const detail = (more: Partial<ThreadDetail> = {}, d: Partial<Desk> = {}): ThreadDetail => ({...said('x'), messages, requests: asking(...(d.needs ?? desk.needs)).requests, desk: {...desk, ...d, news: later(d.news ?? desk.news)}, ...more});
const withA = (d: ThreadDetail, status: 'attention' | 'working' = 'attention', asks = 0) => (s: Snapshot): Snapshot => ({
	...s,
	threads: [thread('A', 'Alpha', {status, reason: status === 'working' && !asks ? null : asks ? 'question' : 'finished', asking: asks, startedAt: status === 'working' ? NOW : null, lastWroteAt: NOW - 1e7}), s.threads[1]!],
	details: {...s.details, A: d},
});
const armed = async () => {
	const after = performance.now() + ARM_MS + 50;
	await until(() => performance.now() > after);
};
const right = (s: string) => s.split('\n').map(l => l.slice(76)).join('\n');
const onResults = (s: string) => s.includes('The map wins.');
const inConversation = (s: string) => s.includes(copy.desk.conversation.toUpperCase());

// ---- the layout, and the keys that move in it -------------------------------------------
{
	scenario++;
	const ws = await start(withA(detail())(snapshot()), 'A');
	let s = await ws.when(onResults);
	check('what needs you is on top', s.indexOf('NEEDS YOU') !== -1 && s.indexOf('NEEDS YOU') < s.indexOf('Copy it to the server') && s.indexOf('Copy it to the server') < s.indexOf('NEWS'), s);
	check('news, lists and results are side by side', s.includes('NEWS') && s.includes('TO DO') && s.includes('NOT TESTED YET') && s.includes('RESULTS') && s.includes('▇'), s);
	check('the newest news is on top', s.indexOf('It takes 25 ms now.') < s.indexOf('The scan is quadratic.'), s);
	check('and what you wrote yourself isn’t said again', !s.includes('Make it fast'), s);

	await ws.key('', {meta: true, downArrow: true});
	await ws.key('', {meta: true, downArrow: true});
	s = await ws.when(x => x.includes('four minutes'));
	check('⌥↓ goes down it, past what needs you to the newest and shows the rest of it under the results', s.includes('Down from four minutes') && onResults(s), s);
	await ws.key('', {meta: true, downArrow: true});
	s = await ws.when(x => x.includes('compares every parcel'));
	check('one with nothing more shows what the agent wrote just before it', s.includes(copy.desk.wrote) && s.includes('compares every parcel'), s);

	await ws.chord('j');
	s = await ws.when(inConversation);
	check('⌘J shows the conversation where it said that', right(s).includes('▎') && right(s).includes('The scan is quadratic.') && !right(s).includes('last line of it'), s);
	await ws.key('', {meta: true, upArrow: true});
	s = await ws.when(x => right(x).includes('It takes 25 ms now.'));
	check('⌥↑ takes the conversation along', right(s).includes('It takes 25 ms now.'), s);
	await ws.key('', {meta: true, upArrow: true});
	await ws.key('', {meta: true, upArrow: true});
	s = await ws.when(x => right(x).includes('last line of it'));
	check('and off the top, back to its live end', right(s).includes('last line of it') && !right(s).includes('▎'), s);
	await ws.chord('j');
	s = await ws.when(onResults);
	check('⌘J again shows the results', onResults(s) && !inConversation(s), s);

	await ws.key('o', {ctrl: true});
	s = await ws.when(inConversation);
	check('ctrl+o shows full output, which is in the conversation', inConversation(s) && s.includes('four minutes'), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(x => !x.includes('NEWS'));
	check('⌘⇧J gives the conversation the whole width', !s.includes('NEWS') && s.includes('last line of it'), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(x => x.includes('NEWS'));
	check('and brings the news back', s.includes('NEWS'), s);
	await ws.type('still typing');
	s = await ws.when(x => x.includes('❯ still typing'));
	check('all the while the keys are the input’s', s.includes('❯ still typing'), s);
	ws.stop();
}

// ---- what it opens on ------------------------------------------------------------------------
{
	scenario++;
	const tables = await start(withA(detail({}, {results: [desk.results[1]!]}))(snapshot()), 'A');
	let s = await tables.when(x => x.includes('nightly.js'));
	check('a thread with only tables from its replies opens on those', !inConversation(s) && s.includes('RESULTS'), s);
	tables.stop();
	const bare = await start(withA(detail({}, {results: [], needs: []}))(snapshot()), 'A');
	s = await bare.when(x => right(x).includes('last line of it'));
	check('one with none on its latest reply, and not the conversation', !inConversation(s) && s.includes(copy.desk.reply.toUpperCase()) && !s.includes('Filler'), s);
	check('and says that nothing needs you', s.includes(copy.desk.nothingNeeded), s);
	bare.stop();
	const first = await start(withA(detail({}, {results: [], needs: [], needsAre: 'off', news: [], reply: null}), 'working')(snapshot()), 'A');
	s = await first.when(inConversation);
	check('one that hasn’t replied yet on the conversation, since there is nothing else', inConversation(s), s);
	first.stop();
	const unsaid = await start(withA(detail({}, {needs: [], needsAre: 'unsaid'}))(snapshot()), 'A');
	s = await unsaid.when(x => x.includes('didn’t say'));
	check('one whose agent didn’t say what it needs doesn’t claim that nothing does', !s.includes(copy.desk.nothingNeeded), s);
	check('and has its reply on the right, with the results a click away', right(s).includes('last line of it') && !onResults(s) && s.includes(copy.desk.showResults(2)), s);
	unsaid.stop();
}

// ---- an answer ------------------------------------------------------------------------------------
{
	scenario++;
	const answer = {text: 'Yes, black is earth: the loose one.', asked: 'Which colour is earth? Black?', at: NOW + 1, place: 's2', reply: 'a2', filed: false};
	const ws = await start(withA(detail({}, {answer, needs: []}))(snapshot()), 'A');
	let s = await ws.when(x => x.includes('Yes, black is earth'));
	check('the answer to what you asked is on top', s.indexOf('ANSWER') < s.indexOf('Yes, black is earth') && s.indexOf('Yes, black is earth') < s.indexOf('NEWS') && s.includes('Which colour is earth? Black?'), s);
	check('with the whole reply on the right, and not the results from before', right(s).includes('last line of it') && !onResults(s) && s.includes(copy.desk.showResults(2)), s);
	await ws.click(copy.desk.showResults(2));
	s = await ws.when(onResults);
	check('which are a click away', onResults(s) && !right(s).includes('last line of it'), s);
	await ws.click('Yes, black is earth');
	s = await ws.when(x => right(x).includes('last line of it'));
	check('and so is the reply again', right(s).includes('last line of it'), s);
	ws.stop();
	const filed = await start(withA(detail({}, {answer: {...answer, filed: true}, needs: []}))(snapshot()), 'A');
	s = await filed.when(onResults);
	check('one that came with a result has the results there', onResults(s) && s.includes('Yes, black is earth'), s);
	filed.stop();
}

// ---- what needs you ------------------------------------------------------------------------------
{
	scenario++;
	const needs = [need('n0', 'Keep the scan as well?', {why: 'It is 40 lines.', options: [{label: 'Yes', detail: null}, {label: 'No', detail: null}], place: 's2'}), need('n1', 'Which server gets it?', {options: [], place: 's2'}), {...errand, text: 'Plug the board in', why: 'The timer needs it.'}];
	const ws = await start(withA(detail({}, {needs, results: []}), 'attention', 2)(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	let s = await ws.when(x => x.includes('1. Yes'));
	check('its questions and what only you can do are all listed', ['Keep the scan as well?', 'Which server gets it?', 'Plug the board in', 'The timer needs it.'].every(x => s.includes(x)), s);
	check('its questions are up, one per tab, and not what you do away from here', s.includes(copy.question.submitTab) && !s.includes('1. Done'), s);
	check('with the lists beside them', s.includes('NOT TESTED YET') && s.indexOf('NOT TESTED YET') > s.indexOf('Keep the scan as well?'), s);
	check('and its reply is on the right', right(s).includes('last line of it'), s);
	await armed();
	await ws.click('Which server gets it?');
	s = await ws.when(x => !x.includes('1. Yes'));
	check('a click on another goes to that one', !s.includes('1. Yes') && s.includes('NEEDS YOU'), s);
	await ws.type('the small one');
	await ws.key('', {return: true});
	s = await ws.when(x => x.includes(copy.question.review));
	check('the other can be left for later', s.includes(copy.question.forLater), s);
	await ws.key('', {return: true});
	await until(() => ws.calls.length > 0);
	check('and only the one you answered is sent', ws.calls.length === 1 && ws.calls[0]!.endsWith('{"n1":"the small one"}'), ws.calls);
	s = await ws.when(x => x.includes('❯ Message'));
	check('then the input is back, with the other still listed', s.includes('Keep the scan as well?') && !s.includes('1. Yes'), s);
	const after = performance.now() + 550;
	await until(() => performance.now() > after);
	await ws.click('Plug the board in');
	s = await ws.when(x => x.includes('1. Done'));
	check('an errand has a prompt of its own, once you go to it', s.includes('1. Done') && !s.includes(copy.question.submitTab), s);
	await ws.key('1');
	await until(() => ws.calls.length > 1);
	check('and one key says it is done', ws.calls[1]!.endsWith('{"copy":"Done"}'), ws.calls);
	ws.stop();
}
{
	scenario++;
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

// ---- finding, and paging ------------------------------------------------------------------------
{
	scenario++;
	const long = Array.from({length: 60}, (_, i) => `Paragraph ${i} of it.`).join('\n\n');
	const ws = await start(withA(detail({}, {needs: [], news: [...desk.news, {id: 'a2', kind: 'sent', at: NOW - 5e5, text: 'All done.', detail: long, place: 'a2'}]}))(snapshot()), 'A');
	await ws.when(onResults);
	await ws.key('', {meta: true, downArrow: true});
	let s = await ws.when(x => x.includes('Paragraph 0 of it.'));
	const lastOf = (x: string) => Math.max(...[...x.matchAll(/Paragraph (\d+) of/g)].map(m => Number(m[1])));
	const before = lastOf(s);
	await ws.key('', {pageDown: true});
	s = await ws.when(x => !x.includes('Paragraph 0 of it.'));
	const first = Math.min(...[...s.matchAll(/Paragraph (\d+) of/g)].map(m => Number(m[1])));
	check('PgDn turns a message by the page it shows, skipping none of it', first <= before + 1 && first > 0, {before, first});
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
	scenario++;
	const ws = await start(withA(detail())(snapshot()), 'A');
	await ws.when(onResults);
	await ws.click('▾ Speed');
	let s = await ws.when(x => x.includes('▸ Speed'));
	check('a click on a result’s name folds it to a line', s.includes('▸ Speed  The map wins.') && !s.includes('▇'), s);
	const sizes = (x: string) => x.split('\n').find(l => /[▾▸] Sizes/.test(l)) ?? '';
	const at = sizes(s).lastIndexOf(copy.desk.pin);
	await ws.click(sizes(s).slice(at - 3));
	s = await ws.when(x => sizes(x).includes(copy.desk.pin));
	await ws.click(copy.desk.foldAll);
	s = await ws.when(x => x.includes(copy.desk.openAll));
	check('and one on “fold all” all of them', s.includes('▸ Speed') && s.includes('▸ Sizes'), s);
	await ws.click('The scan is quadratic.');
	s = await ws.when(x => x.includes('compares every parcel'));
	check('a click on a message goes to it', s.includes('compares every parcel'), s);
	// Long enough after that it isn't a double click, which selects a word.
	const after = performance.now() + 550;
	await until(() => performance.now() > after);
	await ws.click('The scan is quadratic.');
	s = await ws.when(x => !x.includes('compares every parcel'));
	check('and on the one you are on leaves it', !s.includes('compares every parcel'), s);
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
	scenario++;
	const ws = await start(withA(detail({}, {needs: []}), 'working')(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	await ws.when(onResults);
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
	s = await ws.when(x => x.includes('1. Split them'));
	check('⌥↓ goes to it, the first thing in the column', s.includes('1. Split them'), s);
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
	scenario++;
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
	scenario++;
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
	scenario++;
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
	scenario++;
	const q2 = [need('q2', 'Which server?')];
	const ws = await start(withA(detail({}, {needs: q2}), 'working', 1)(snapshot()), 'A');
	const s = await ws.when(x => x.includes('1. Split them'));
	check('with nothing typed it is asked in the input’s place', s.includes('1. Split them') && s.includes(copy.desk.youDecide), s);
	ws.stop();
}
{
	scenario++;
	const q3 = [need('q3', 'Old question?')];
	const settled = (x: Snapshot): Snapshot => ({...x, threads: [{...x.threads[0]!, status: 'settled', reason: null, asking: 0}, x.threads[1]!]});
	const ws = await start(settled(withA(detail({}, {needs: q3}))(snapshot())), 'A');
	const s = await ws.when(onResults);
	check('a settled thread asks nothing', !s.includes('Old question?'), s);
	ws.stop();
}

// T3's own card for a password, which its agent waits on: under what needs you, with
// the field for it in the input's place. The values are made up.
{
	scenario++;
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
