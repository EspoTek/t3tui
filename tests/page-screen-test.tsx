// A thread on the real screen (src/ui/PageView.tsx, Workspace.tsx): its page, what its
// agent is at over it, the conversation in its place, and its questions, which hold
// nobody up and so never take the input from under what you are typing.
// Each step waits for what it changed (workspace.tsx), never a sleep.
//   npx tsx tests/page-screen-test.tsx
import {DatabaseSync} from 'node:sqlite';
import {check, done, LOG, said, snapshot, start, thread} from './workspace.tsx';
import {until} from './until.mts';
import {page, PAGE, READY} from './pages.mts';
import type {Desk, Need} from '../src/desk/desk.ts';
import {KICKED_FOR_GOOD, type Msg, type Question, type SecretRequest, type Snapshot, type Standing, type Thread, type ThreadDetail} from '../src/ui/model.ts';

const {EMPTY, isErrand} = await import('../src/desk/desk.ts');
const {copy} = await import('../src/ui/copy.ts');
const {sidesText} = await import('../src/desk/sides.ts');
const {foldKey} = await import('../src/ui/pageRows.ts');
const {ARM_MS} = await import('../src/ui/prompts.tsx');
const {MOD} = await import('../src/ui/ui.tsx');

const NOW = Date.now();
const messages: Msg[] = [
	{kind: 'user', id: 'u1', text: 'Make it fast', at: NOW - 9e5},
	{kind: 'tool', id: 't1', name: 'Bash', arg: 'time ./scan', status: 'ok', out: ['240 s'], full: null},
	...Array.from({length: 40}, (_, i): Msg => ({kind: 'assistant', id: `x${i}`, text: `Filler ${i}.`})),
	{kind: 'said', id: 's1', what: 'question', text: 'Is the board plugged in?', detail: null},
	...Array.from({length: 40}, (_, i): Msg => ({kind: 'assistant', id: `y${i}`, text: `Padding ${i}.`})),
	{kind: 'assistant', id: 'a2', text: 'All done, and the last line of it.'},
];
const need = (id: string, text: string, more: Partial<Need> = {}): Need => ({id, key: `page:${id}`, kind: 'question', text, why: null, options: [{label: 'Split them', detail: null}], sides: null, command: null, place: null, how: [], ...more});
const deploy = need('deploy', 'Shall I deploy it?', {why: 'It passed on **both** servers.', options: [{label: 'Yes, deploy it', detail: null}, {label: 'Not yet', detail: null}]});
const plug = need('plug', 'Plug the board in', {kind: 'action', why: 'The timer needs it.', options: [], how: ['Use the left socket.', 'The light turns green.']});
const desk: Desk = {...EMPTY, page: {page: PAGE, run: 'r1', at: NOW - 5e5}, current: true, needs: [deploy, plug]};
const logged = (jobs: number): Desk => ({...desk, needs: [plug], log: {upTo: 1, unread: 0, entries: [{nr: 1, run: 'r1', at: NOW, kind: 'job', text: 'Copy the old parcels', state: 'next', note: null}, ...Array.from({length: jobs}, (_, i) => ({nr: i + 2, run: 'r1', at: NOW - 6e4 + i, kind: 'job' as const, text: `Sorted shelf ${i + 1}`, state: 'done' as const, note: null}))]}});
const bare: Desk = {...desk, page: {page: READY, run: 'r1', at: NOW - 5e5}, needs: []};
// What waits on you, as the backend asks it: what to answer or run in one prompt, and
// each errand in its own.
const prompt = (needs: Need[]): Question => ({
	kind: 'question', threadId: 'A', from: null, requestId: needs.every(isErrand) ? `desk:${needs[0]!.key}` : 'desk', live: true, dismissible: true, ask: needs,
	items: needs.map(n => ({id: n.key, header: copy.desk.needsYou, question: n.text, about: [n.why, n.sides && sidesText(n.sides, copy.desk.sides)].filter(Boolean).join('\n\n') || null, options: [...n.options.map(o => ({label: o.label, description: '', value: o.label, preview: null})), ...(n.kind === 'action' ? [{label: copy.desk.doneIt, description: '', value: copy.desk.doneIt, preview: null}] : [])], multiSelect: false, allowCustom: true, typeFirst: !n.options.length && !n.command, initialAnswer: null, required: null})),
});
const requestsOf = (needs: Need[]) => {
	const here = needs.filter(n => !isErrand(n));
	return [...(here.length ? [prompt(here)] : []), ...needs.filter(isErrand).map(n => prompt([n]))];
};
const detail = (d: Desk, more: Partial<ThreadDetail> = {}): ThreadDetail => ({...said('x'), messages, requests: requestsOf(d.needs), desk: d, ...more});
const standing = (d: Desk): Standing | null => (d.going ? null : d.needs.length ? {look: 'yours', count: d.needs.length} : d.current ? (d.page?.page.settle.ready ? {look: 'ready'} : {look: 'later', until: d.page?.page.settle.until ?? null}) : {look: 'writing'});
const withA = (d: ThreadDetail, more: Partial<Thread> = {}) => (s: Snapshot): Snapshot => ({
	...s,
	threads: [thread('A', 'Alpha', {status: d.desk.going ? 'working' : 'attention', reason: d.desk.going ? null : 'finished', needs: d.desk.needs.length, stands: standing(d.desk), startedAt: d.desk.going ? NOW : null, lastWroteAt: NOW - 1e7, ...more}), s.threads[1]!],
	details: {...s.details, A: d},
});
const going = (more: Partial<Desk> = {}): Desk => ({...desk, current: false, needs: [], going: {run: 'r2', byYou: true, steps: {count: 7, last: [{id: '1', text: 'Fit the seal'}, {id: '2', text: 'Measure the pressure'}]}}, ...more});
const armed = async () => {
	const after = performance.now() + ARM_MS + 50;
	await until(() => performance.now() > after);
};
// Long enough after a click that the next isn't a double click, which selects a word.
const apart = async () => {
	const after = performance.now() + 550;
	await until(() => performance.now() > after);
};
const onPage = (s: string) => s.includes('The scan is fast now') && !s.includes('CONVERSATION');
const inConversation = (s: string) => s.includes('CONVERSATION');
const down = {meta: true, downArrow: true};
const up = {meta: true, upArrow: true};

// ---- the log beside it -----------------------------------------------------------------------
{
	const ws = await start(withA(detail(logged(60)))(snapshot()), 'A');
	await ws.chord('b');
	let s = await ws.when(s => onPage(s) && s.includes('Sorted shelf 60') && s.split('\n').some(l => l.includes('1 FOR YOU') && l.includes('To do')));
	check('the log stands at the right of the page', s.split('\n').some(l => l.includes('1 FOR YOU') && l.includes('To do')) && s.includes('☐ Copy the old parcels') && s.includes('Sorted shelf 60') && !s.includes('Sorted shelf 1 '), s);
	const at = s.split('\n').findIndex(l => l.includes('Sorted shelf 60'));
	await ws.wheel(s.split('\n')[at]!.indexOf('Sorted shelf 60'), at, 5);
	s = await ws.when(s => !s.includes('To do'));
	check('and scrolls by itself', onPage(s) && s.includes('1 FOR YOU') && !s.includes('To do'), s);
	ws.stop();
	const narrow = await start(withA(detail(logged(3)))(snapshot()), 'A');
	s = await narrow.when(s => onPage(s) && s.includes('Sorted shelf 3'));
	const line = (x: string) => s.split('\n').findIndex(l => l.includes(x));
	check('with the thread list open there is no room beside it, so it is under it', line('What happens next') < line('To do') && line('To do') < line('Sorted shelf 3'), s);
	narrow.stop();
}

// ---- the two sides of a question -------------------------------------------------------------
{
	const sides = {for: ['It is 40 times as fast.'], against: ['The night shift is packing.']};
	const other = need('split', 'Shall I split the parcels?', {sides: {for: ['The van fills up.'], against: ['It is AU$9 more.']}});
	const ws = await start(withA(detail({...desk, needs: [{...deploy, sides}, other]}))(snapshot()), 'A');
	await ws.chord('b');
	const over = (s: string, x: string) => s.split('\n').findIndex(l => l.includes(x)) < s.split('\n').findIndex(l => l.includes('2 FOR YOU'));
	let s = await ws.when(s => s.includes('AGAINST') && s.includes('2 FOR YOU'));
	check('the question asked is argued over the page, and the other where it stands', over(s, 'It is 40 times as fast.') && over(s, 'The night shift is packing.') && !over(s, 'The van fills up.') && s.split('It is 40 times').length === 2, s);
	await armed();
	await ws.key('', {rightArrow: true});
	s = await ws.when(s => over(s, 'The van fills up.'));
	check('and they go on to the next with you', over(s, 'It is AU$9 more.') && !over(s, 'It is 40 times as fast.'), s);
	await ws.chord('j');
	s = await ws.when(inConversation);
	check('in the conversation they are with the question', s.includes('AU$9 more') && !s.includes('AGAINST'), s);
	ws.stop();
}

// ---- a question taken back while you answer it ----------------------------------------------
{
	const asked = need('kit', 'Which kit?', {key: 'i1:0', place: 's1', options: []});
	const at = going({needs: [asked]});
	const ws = await start(withA(detail(at))(snapshot()), 'A');
	await ws.when(s => s.includes('Which kit?') && s.includes(copy.question.otherPlaceholder));
	await armed();
	await ws.type('the blue');
	await ws.when(s => s.includes('the blue'));
	await ws.change(withA(detail({...at, needs: [], withdrawn: [{key: 'i1:0', text: 'Which kit?', because: 'Only one is left'}]})));
	let s = await ws.when(s => s.includes('❯ the blue') && s.includes('It withdrew the question'));
	check('what you had typed is in the input, and you hear why', s.includes('❯ the blue') && s.includes('It withdrew the question (Only one is left)') && s.includes('Question withdrawn: Only one is left'), s);
	await ws.type(' one');
	s = await ws.when(s => s.includes('❯ the blue one'));
	check('where you go on typing, and nothing is sent', s.includes('❯ the blue one') && !ws.calls.some(c => /send|answer/i.test(c)), {calls: ws.calls, s});
	ws.stop();
}

// ---- the page and the conversation ---------------------------------------------------------
{
	const ws = await start(withA(detail({...desk, needs: [plug]}))(snapshot()), 'A');
	let s = await ws.when(onPage);
	check('a thread opens on its page, over the whole width', onPage(s) && s.includes('1 FOR YOU') && s.includes('Plug the board in') && s.includes('What happens next'), s);
	check('with nothing asked over the input for what you do elsewhere', !s.includes('1. Done') && s.includes('❯ Message'), s);
	await ws.chord('j');
	s = await ws.when(inConversation);
	check('⌘J shows the conversation, at its end', s.includes('last line of it') && !s.includes('What happens next'), s);
	await ws.chord('j');
	s = await ws.when(onPage);
	check('and ⌘J again the page', onPage(s), s);
	await ws.key('o', {ctrl: true});
	s = await ws.when(inConversation);
	check('ctrl+o goes to the conversation too', inConversation(s) && s.includes(copy.page.expandOutput), s);
	await ws.key('o', {ctrl: true});
	s = await ws.when(x => x.includes(copy.page.foldOutput));
	check('and there it shows output in full, as it did', s.includes(copy.page.foldOutput), s);
	await ws.click(`${copy.page.show} ${MOD}+j`);
	s = await ws.when(onPage);
	check('a click goes back', onPage(s), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(inConversation);
	check('⌘⇧J has every thread open on its conversation', inConversation(s) && s.includes(copy.page.hidden.slice(0, 30)), s);
	await ws.key('', {shift: true, upArrow: true});
	await ws.when(x => x.includes('Bravo is fixed.'));
	await ws.key('', {shift: true, downArrow: true});
	s = await ws.when(x => x.includes('last line of it'));
	check('and stays so', inConversation(s), s);
	await ws.key('j', {super: true, shift: true});
	s = await ws.when(onPage);
	check('until you press it again', onPage(s), s);
	await ws.key('f', {super: true, shift: true});
	await ws.type('Filler 7');
	await ws.when(x => x.includes('Filler 7.'));
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ Message'));
	check('finding is in the conversation, and leaves you at what you found', s.includes('Filler 7.') && inConversation(s), s);
	ws.stop();
}
{
	const ws = await start(withA(said('Alpha is fixed.'))(snapshot()), 'A');
	let s = await ws.when(inConversation);
	check('one with no page opens on the conversation, which says so', s.includes(copy.page.notYet) && s.includes('Alpha is fixed.'), s);
	await ws.change(withA(detail(EMPTY, {noPage: copy.page.noWriter('Mac')})));
	s = await ws.when(x => x.includes('Nothing writes') || x.includes('nothing writes'));
	check('or why, when nothing writes them there', s.includes('t3tui pages on'), s);
	await ws.change(withA(detail(bare)));
	s = await ws.when(onPage);
	check('and once there is one it is there', s.includes('READY TO SETTLE'), s);
	check('with its place in the list, under what you can settle', s.indexOf('READY TO SETTLE') < s.indexOf('Alpha') && s.includes('✓ Ready to settle'), s);
	ws.stop();
}

// ---- while it works, and just after ---------------------------------------------------------
{
	const ws = await start(withA(detail({...desk, needs: []}), {status: 'working', reason: null, startedAt: NOW, stands: {look: 'later', until: '13:00'}})(snapshot()), 'A');
	const s = await ws.when(onPage);
	check('one that waits for something it left running says until when, on its page and in the list', s.includes('NOT YET: 13:00') && s.includes('◐ Not yet: 13:00') && s.indexOf('WORKING') < s.indexOf('Alpha') && !s.includes('until this turn ends'), s);
	ws.stop();
}
{
	const ws = await start(withA(detail(going({news: [{id: 'n', kind: 'news', at: NOW, text: 'The seal leaks', place: 'n'}], passed: [deploy]})))(snapshot()), 'A');
	let s = await ws.when(x => x.includes('Fit the seal'));
	const order = ['7 steps', 'Fit the seal', 'Measure the pressure', 'The seal leaks', 'until this turn ends', 'The scan is fast now', copy.page.passed(1)].map(x => s.indexOf(x));
	check('what it is at is over the page from before', order.every((n, i) => n > (order[i - 1] ?? -1)), s);
	await ws.click(copy.page.passed(1));
	s = await ws.when(x => x.includes('Shall I deploy it?'));
	check('what it had asked before you wrote opens on a click', s.includes('Shall I deploy it?') && !s.includes('1. Yes'), s);
	await ws.change(withA(detail({...going(), going: null, reply: {run: 'r2', text: 'The board **works** now.', at: NOW, byYou: true}})));
	s = await ws.when(x => x.includes('The board works now.'));
	check('when it stops you have its reply at once', s.includes('JUST FINISHED') && !s.includes('The scan is fast now') && !s.includes('Fit the seal'), s);
	await ws.change(withA(detail(bare)));
	s = await ws.when(x => x.includes('READY TO SETTLE') && onPage(x));
	check('and then its page', !s.includes('The board works now.'), s);
	ws.stop();
}

// ---- what is folded, the keys, and the mouse ------------------------------------------------
{
	const ws = await start(withA(detail(desk))(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	let s = await ws.when(x => x.includes('1. Yes, deploy it'));
	check('a question is asked below, and its answers are only there', s.split('Yes, deploy it').length === 2 && s.includes('Shall I deploy it?'), s);
	check('and why it is asked only on the page', s.split('It passed on both servers.').length === 2, s);
	await armed();
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ Message'));
	check('Esc leaves it on the page', s.includes('Shall I deploy it?') && s.includes('○ Yes, deploy it') && ws.calls.length === 0, {s, calls: ws.calls});
	await ws.key('', down);
	s = await ws.when(x => x.includes('1. Yes, deploy it'));
	check('⌥↓ goes to it', s.includes('1. Yes, deploy it'), s);
	await ws.key('', down);
	s = await ws.when(x => x.includes('1. Done'));
	check('then to what only you can do, with how to say it is done', s.includes('1. Done') && !s.includes('1. Yes'), s);
	await ws.key('', down);
	s = await ws.when(x => x.includes('It keeps a map of the parcels.'));
	check('then to what is folded, which opens as you come to it', s.includes('▾ How it works'), s);
	await ws.key('', up);
	s = await ws.when(x => !x.includes('It keeps a map of the parcels.'));
	check('and shuts as you leave it', s.includes('▸ How it works'), s);
	await ws.key('', up);
	await ws.key('', up);
	await ws.when(x => x.includes('▸ How it works'));
	await ws.click('▸ How it works');
	s = await ws.when(x => x.includes('It keeps a map of the parcels.'));
	check('a click opens it for good', s.includes('▾ How it works'), s);
	await apart();
	await ws.click(`${copy.page.done}  ×`);
	await until(() => ws.calls.length > 0);
	check('a click on done tells the agent', ws.calls.length === 1 && ws.calls[0]!.startsWith('answerQuestion') && ws.calls[0]!.endsWith('{"page:plug":"Done"}'), ws.calls);
	ws.stop();
}
{
	const gone: string[] = [];
	const settled: string[] = [];
	const ws = await start(withA(detail({...desk, needs: [plug]}))(snapshot()), 'A', {dismissNeeds: (_t: string, n: Need[]) => void gone.push(...n.map(x => x.key)), checkFinished: () => ({finished: true}), settle: (t: string) => (settled.push(t), Promise.resolve())});
	await ws.when(onPage);
	await ws.click('×');
	await until(() => gone.length > 0);
	let s = await ws.notice(x => x.includes(copy.desk.dismissed.slice(0, 30)));
	check('the cross takes something off, and says that its agent will hear', gone.join() === 'page:plug' && s.includes(copy.desk.dismissed.slice(0, 30)), {gone, s});
	await ws.change(withA(detail(bare)));
	s = await ws.when(x => x.includes(copy.page.settles));
	await apart();
	await ws.click(copy.page.settles);
	await until(() => settled.length > 0);
	check('and a thread that is ready is settled from its page', settled.join() === 'A', settled);
	ws.stop();
}
{
	const long = Array.from({length: 60}, (_, i) => `- Line ${i} of it.`).join('\n');
	const ws = await start(withA(detail({...bare, page: {page: page({yours: [], results: [{show: 'text', id: 'long', title: 'Long', folded: false, markdown: long}], layout: [['long']]}), run: 'r1', at: NOW}}))(snapshot()), 'A');
	let s = await ws.when(x => x.includes('Line 0 of it.'));
	const numbers = (x: string) => [...x.matchAll(/Line (\d+) of/g)].map(m => Number(m[1]));
	const before = Math.max(...numbers(s));
	await ws.key('', {pageDown: true});
	s = await ws.when(x => !x.includes('Line 0 of it.'));
	const top = Math.min(...numbers(s));
	check('PgDn turns the page by what it shows, skipping none of it', top <= before + 1 && top > 0, {before, top});
	ws.stop();
}

// ---- questions that hold nobody up -------------------------------------------------------------
{
	const needs = [need('n0', 'Keep the scan as well?', {why: 'It is **40 lines**.', options: [{label: 'Yes', detail: null}, {label: 'No', detail: null}]}), need('n1', 'Which server gets it?', {options: []}), plug];
	const ws = await start(withA(detail({...desk, needs}))(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	let s = await ws.when(x => x.includes('1. Yes'));
	check('several are asked one per tab, and not what you do away from here', s.includes(copy.question.submitTab) && !s.includes('1. Done') && ['Keep the scan as well?', 'Which server gets it?', 'Plug the board in'].every(x => s.includes(x)), s);
	check('to dismiss one is the last thing to choose, and nothing is offered that nobody named', s.includes(`4. ${copy.desk.dismiss}`) && s.indexOf('3. ') > s.indexOf('2. No'), s);
	await armed();
	await ws.click('Which server gets it?');
	await ws.when(x => !x.includes('1. Yes'));
	await ws.type('192.168.1.4');
	s = await ws.when(x => x.includes('192.168.1.4'));
	check('one with no answers to pick starts in the line you type in, digits and all', s.includes('192.168.1.4'), s);
	await ws.key('', {return: true});
	s = await ws.when(x => x.includes(copy.question.review));
	check('the other can be left for later', s.includes(copy.question.forLater), s);
	await ws.key('', {return: true});
	await until(() => ws.calls.length > 0);
	await ws.change(withA(detail({...desk, needs: needs.filter(n => n.id !== 'n1')})));
	check('and only the one you answered is sent', ws.calls.length === 1 && ws.calls[0]!.endsWith('{"page:n1":"192.168.1.4"}'), ws.calls);
	s = await ws.when(x => x.includes('❯ Message'));
	check('then the input is back, with the other still on the page', s.includes('Keep the scan as well?') && !s.includes('1. Yes'), s);
	ws.stop();
}
{
	const ws = await start(withA(detail({...desk, needs: [need('n0', 'First?'), need('n1', 'Second?')]}))(snapshot()), 'A');
	await ws.when(x => x.includes('1. Split them'));
	await armed();
	await ws.key('', {tab: true});
	await ws.type('half an ans');
	await ws.when(x => x.includes('half an ans'));
	// Another page, written while you type, with the same questions and one more.
	await ws.change(withA(detail({...desk, page: {page: page({answer: 'It is faster still.'}), run: 'r2', at: NOW}, needs: [need('n0', 'First?'), need('n1', 'The second?'), need('n2', 'Third?')]})));
	let s = await ws.when(x => x.includes('Third?'));
	check('a new page while you answer leaves you there, with what you typed', s.includes('half an ans') && s.includes('It is faster still.'), s);
	await ws.type('wer');
	s = await ws.when(x => x.includes('half an answer'));
	check('and still typing', s.includes('half an answer'), s);
	ws.stop();
}
// What you type to one question is never there for another, though a page may well call
// both the same: "deploy" is about something else each time.
{
	const asks = (text: string, run: string): Desk => ({...desk, page: {page: page({answer: `Written after ${run}.`}), run, at: NOW}, needs: [need('deploy', text, {options: []})]});
	let refuse = true;
	const ws = await start(withA(detail(asks('Shall I deploy the scan?', 'r1')))(snapshot()), 'A', {answerQuestion: () => (refuse ? Promise.reject(new Error('T3 is away')) : Promise.resolve())});
	await ws.when(x => x.includes(copy.question.otherPlaceholder));
	await armed();
	await ws.send('after lunch');
	await ws.when(x => x.includes('T3 is away'));
	await ws.click('Shall I deploy the scan?');
	let s = await ws.when(x => x.includes('after lunch'));
	check('an answer T3 refused is still there to send again', s.includes('after lunch'), s);
	refuse = false;
	await ws.enter();
	await until(() => ws.calls.length === 2);
	// The real backend takes what you answer off the page as you send it.
	await ws.change(withA(detail({...asks('', 'r1'), needs: []})));
	await ws.when(x => x.includes('❯ Message'));
	await ws.change(withA(detail(asks('Shall I deploy the scan?', 'r2'))));
	s = await ws.when(x => x.includes('Written after r2.') && x.includes(copy.question.otherPlaceholder));
	check('one that was sent is gone when the next page asks under the same name, which comes up by itself even in the same words', s.includes(copy.question.otherPlaceholder) && !s.includes('after lunch'), s);
	await armed();
	await ws.type('not yet');
	await ws.when(x => x.includes('not yet'));
	// The other thread asks something it calls the same.
	await ws.change(x => ({...x, details: {...x.details, B: detail(asks('Shall I deploy the shop?', 'r1'), {requests: [{...prompt([need('deploy', 'Shall I deploy the shop?', {options: []})]), threadId: 'B'}]})}}));
	await ws.key('', {shift: true, upArrow: true});
	s = await ws.when(x => x.includes('Shall I deploy the shop?') && x.includes(copy.question.otherPlaceholder));
	check('nor is one you had begun in another thread', s.includes(copy.question.otherPlaceholder) && !s.includes('not yet'), s);
	await ws.key('', {shift: true, downArrow: true});
	s = await ws.when(x => x.includes('not yet'));
	check('which is there when you go back', s.includes('Shall I deploy the scan?') && s.includes('not yet'), s);
	await apart();
	await ws.click('×');
	await ws.change(withA(detail({...asks('', 'r2'), needs: []})));
	await ws.when(x => x.includes('❯ Message'));
	await ws.change(withA(detail(asks('Shall I deploy the board?', 'r3'))));
	s = await ws.when(x => x.includes('Written after r3.') && x.includes(copy.question.otherPlaceholder));
	check('and gone once you dismiss what it was to', s.includes(copy.question.otherPlaceholder) && !s.includes('not yet'), s);
	ws.stop();
}
// One you put away stays away while it is the same question, however the next page words it
// before you have written anything. A new one comes up, though it has the same name.
{
	const asks = (text: string, run: string, wrote = NOW - 1e6): Desk => ({...desk, yours: {text: 'Go on', at: wrote}, page: {page: page({answer: `Written after ${run}.`}), run, at: NOW}, needs: [need('deploy', text, {options: []})]});
	const ws = await start(withA(detail(asks('Shall I deploy it?', 'r1')))(snapshot()), 'A');
	const up = (x: string) => x.includes(copy.question.otherPlaceholder);
	await ws.when(up);
	await armed();
	await ws.key('', {escape: true});
	await ws.when(x => !up(x));
	await ws.change(withA(detail(asks('Shall I deploy it now?', 'r2'))));
	let s = await ws.when(x => x.includes('Written after r2.'));
	check('one you put away stays away when the next page only words it otherwise', !up(s) && s.includes('Shall I deploy it now?'), s);
	await ws.change(withA(detail(asks('Shall I deploy it?', 'r3', Date.now() + 1000))));
	s = await ws.when(x => x.includes('Written after r3.'));
	check('and in the same words after you have written something', !up(s), s);
	await ws.change(withA(detail(asks('Shall I deploy the seal?', 'r4', Date.now() + 1000))));
	s = await ws.when(x => x.includes('Written after r4.') && up(x));
	check('but a new question under its name comes up by itself', up(s), s);
	await armed();
	await ws.key('', {escape: true});
	await ws.when(x => !up(x));
	await ws.type('half a sent');
	await ws.change(withA(detail(asks('Shall I deploy the shop?', 'r5', Date.now() + 1000))));
	s = await ws.when(x => x.includes('Written after r5.'));
	check('and not over what you are typing', !up(s) && s.includes('❯ half a sent'), s);
	await ws.key('u', {ctrl: true});
	s = await ws.when(x => x.includes('❯ Message'));
	check('nor when you have emptied the input again', !up(s) && s.includes('❯ Message'), s);
	ws.stop();
}
{
	const ws = await start(withA(detail(going()))(snapshot()), 'A', {answerQuestion: () => Promise.resolve()});
	await ws.when(onPage);
	await ws.type('half a sent');
	const asked = need('q1', 'Is the board plugged in?', {key: 's1:0', place: 's1'});
	await ws.change(withA(detail(going({needs: [asked]}))));
	let s = await ws.when(x => x.includes('Is the board'));
	check('one that comes while you type is on the page, and the input stays yours', s.includes('❯ half a sent') && !s.includes('1. Split them'), s);
	check('and the line over the input says how to answer it', s.includes(copy.desk.waitingBelow(1)), s);
	check('its thread needs you while it works', s.slice(0, s.indexOf('Alpha')).includes('NEEDS YOU') && s.includes('◆ 1 for you'), s);
	await ws.key('', down);
	s = await ws.when(x => x.includes('1. Split them'));
	check('⌥↓ goes to it', s.includes('1. Split them'), s);
	await ws.type('by weight');
	await ws.when(x => x.includes('by weight'));
	await ws.key('', {escape: true});
	s = await ws.when(x => x.includes('❯ half a sentence') || x.includes('❯ half a sent'));
	check('Esc puts it away, with what you had typed still there', s.includes('❯ half a sent') && s.includes('Is the board') && ws.calls.length === 0, s);
	await ws.chord('j');
	await ws.when(inConversation);
	await ws.key('', down);
	s = await ws.when(x => x.includes('by weight'));
	check('from the conversation ⌥↓ goes to it as well, where it was asked, with what you had begun to answer', s.includes('by weight') && s.includes('Is the board plugged in?'), s);
	ws.stop();
}
{
	const secret: SecretRequest = {kind: 'secret', threadId: 'A', from: null, itemId: 'card', label: 'Laptop login password', reason: 'For one sudo command.', url: null, fields: [], single: true};
	const ws = await start(withA(detail({...bare, secrets: [{key: 'card', label: 'Laptop login password', reason: 'For one sudo command.', place: 'card', at: NOW}]}, {requests: [secret]}), {needs: 1, stands: {look: 'yours', count: 1}})(snapshot()), 'A');
	const s = await ws.when(x => x.includes(copy.secret.placeholder));
	check('a password T3 asks for is on the page, and typed in its own field', s.split('Laptop login password').length > 2 && s.includes(copy.page.typeBelow) && s.includes('1 FOR YOU'), s);
	ws.stop();
}

// ---- the thread list ---------------------------------------------------------------------------
{
	const base = snapshot();
	const list = (title: string, more: Partial<Thread>) => thread(title, title, {reason: 'finished', ...more});
	const ws = await start({...base, threads: [list('Later', {stands: {look: 'later', until: '13:30'}}), list('Ready', {stands: {look: 'ready'}}), list('Yours', {needs: 2, stands: {look: 'yours', count: 2}}), list('Broken', {reason: 'error'}), list('Fresh', {stands: {look: 'writing'}}), list('Kicked', {kickedUntil: KICKED_FOR_GOOD, needs: 3})]}, null);
	const s = await ws.when(x => x.includes('Later'));
	const at = ['NEEDS ATTENTION', 'NEEDS YOU 1', 'Yours', '◆ 2 for you', 'READY TO SETTLE 1', '✓ Ready to settle', 'NOT YET 1', 'Later', '◐ Not yet: 13:30', 'KICKED 1'].map(x => s.indexOf(x));
	check('the list says of each thread how it stands, what needs you before what doesn’t', at.every((n, i) => n > (at[i - 1] ?? -1)), {at, s});
	check('one that failed says so, one that has just stopped too, and one you kicked nothing', s.includes('failed') && s.includes('◌ Just finished') && !s.includes('3 for you'), s);
	ws.stop();
}

// ---- what you do on a page is logged, for finding out what it lacks -----------------------------
{
	const db = new DatabaseSync(LOG, {readOnly: true});
	const seen = db.prepare('SELECT what, about, ms, thread, run, cols, rows FROM seen ORDER BY id').all() as {what: string; about: string | null; ms: number | null; thread: string; run: string | null; cols: number; rows: number}[];
	db.close();
	const has = (what: string, about: string | null = null) => seen.some(s => s.what === what && s.about === about && s.thread === 'A' && s.run === 'r1' && s.cols > 0 && s.rows > 0);
	check('what you open, answer, dismiss and settle, and that you went on to the conversation', has('unfold', foldKey('how')) && has('done', 'page:plug') && has('dismiss', 'page:plug') && has('settle', 'ready') && has('conversation') && has('words', 'page:n1'), seen);
	check('but no words of yours', !JSON.stringify(seen).includes('192.168.1.4'), seen);
	const read = seen.filter(s => s.what === 'read');
	check('and how long you had a page before you, when that was longer than a glance', read.length > 0 && read.every(s => s.ms! >= 1000 && s.ms! < 120_000), read);
}

done();
