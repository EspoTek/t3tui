// What a thread has for you (src/desk/desk.ts), worked out from T3's records: each
// turn as a message, what waits on you and what no longer does, the lists and the
// results, and what there is, and isn't claimed, when an agent hasn't said.
//   npx tsx tests/desk-test.mts
import {answerCode, codeOf, deskOf, isErrand, latestOf, withoutDismissed, type DeskItem, type DeskMessage, type DeskRecord, type DeskRun} from '../src/desk/desk.ts';
import {EARLIER} from '../src/desk/tools/earlier.ts';
import {handOver} from '../src/desk/tools/hand_over.ts';
import {deskTool} from '../src/desk/tools/index.ts';
import {tell as tellTool} from '../src/desk/tools/tell.ts';
import {oneMoney, unclearMoney} from '../src/desk/money.ts';
import {headline, opening, plain} from '../src/desk/words.ts';
import {sentFromContext} from '../src/t3/sent-from.ts';
import {settled, type Projection} from '../src/t3/backend.ts';

// The tools of builds 115 to 121, whose calls are in T3's record for good. Most of this
// is written in them, since what they say is read the same way.
const [needsYou, news] = [EARLIER[0]!, EARLIER[1]!];

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), {got, want});

// ---- T3's records, as it keeps them -----------------------------------------
let n = 0;
const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 10, minute)).toISOString();
const item = (type: string, minute: number, runId: string, more: Record<string, unknown>): DeskItem => ({id: `i${++n}`, type, status: 'completed', startedAt: at(minute), updatedAt: at(minute), runId, parentItemId: null, ...more});
const call = (tool: string, input: unknown, minute = 1, runId = 'r1', more: Record<string, unknown> = {}) => item('dynamic_tool', minute, runId, {toolName: `mcp__t3tui__${tool}`, input, outputOmitted: true, ...more});
// What it needs from you, and one line of news.
const needs = (items: object[], minute = 1, runId = 'r1', answer: string | null = null) => call(needsYou.name, {answer, items}, minute, runId);
const tell = (kind: string, text: string, minute = 1, detail?: string, more: Record<string, unknown> = {}) => call(news.name, {items: [{kind, text, ...(detail && {detail})}]}, minute, 'r1', more);
const wrote = (text: string, minute = 1, runId = 'r1') => item('assistant_message', minute, runId, {text});
const messages: DeskMessage[] = [];
const you = (text: string, minute = 0, runId = 'r1', more: Partial<DeskMessage> = {}) => {
	const id = `m${++n}`;
	messages.push({id, createdBy: 'user', ...more});
	return item('user_message', minute, runId, {messageId: id, text, createdBy: more.createdBy ?? 'user'});
};
const desk = (items: DeskItem[], runs: DeskRun[] = [{id: 'r1', status: 'running'}], more: Partial<DeskRecord> = {}) => deskOf({items: items.map(i => ({item: i, own: true})), runs, messages, ...more});
const notes = (d: ReturnType<typeof desk>) => d.turns.flatMap(t => t.notes);
const lines = (d: ReturnType<typeof desk>) => notes(d).map(x => `${x.kind}: ${x.text}`);

// ---- what the tools are called ---------------------------------------------------
for (const name of ['mcp__t3tui__todo', 't3tui.todo', 't3tui__todo', 't3tui/todo', 't3tui · todo']) check(`${name} is the tool`, deskTool(name)?.name === 'todo');
for (const name of ['todo', 'mcp__other__todo', 't3tui.other', 'mcp__t3-code__send_to_user', 'my-t3tui.todo']) check(`${name} isn't`, deskTool(name) === undefined);
// All that Antigravity shows its agent of a tool is its name.
check('the names of those to call in every turn say when', /before_every_final_reply/.test(handOver.name) && /while_you_work/.test(tellTool.name));
for (const t of EARLIER) check(`${t.name} is still read`, deskTool(`mcp__t3tui__${t.name}`) === t);

// ---- told ------------------------------------------------------------------------------
{
	const d = desk([you('Fix it'), wrote('I will look.', 1), tell('found', 'The check is wrong.', 2, '`<` for `<=`'), tell('did', 'Fixed.', 3)]);
	same('what it told you is news, and your message and its passing note aren’t', lines(d), ['found: The check is wrong.', 'did: Fixed.']);
	check('with the rest of it', notes(d)[0]!.detail === '`<` for `<=`' && notes(d)[1]!.detail === null, d.turns);
	check('and the note isn’t what it is at any more, once there is news of it', d.now === null, d.now);
	const later = desk([tell('found', 'The check is wrong.'), wrote('The check is wrong. Now I will fix it.', 2)]);
	check('what it writes after that is, by where it has got to', later.now?.text === 'Now I will fix it.', later.now);
	check('and before there is any', desk([you('Fix it'), wrote('Looking.', 1)]).now?.text === 'Looking.');
	const both = desk([call(news.name, {items: [{kind: 'found', text: 'One.'}, {kind: 'did', text: 'Two.'}]})]);
	check('several in one call are each a line, at a place of its own', notes(both).length === 2 && notes(both)[0]!.place !== notes(both)[1]!.place && notes(both)[1]!.id !== notes(both)[0]!.id, both.turns);
}
{
	const running = tell('did', 'Sent with a slow command.', 1, undefined, {status: 'running'});
	// As T3 0.1.18 records a call whose tools' program had gone (27 Dec 2026).
	const failed = tell('did', 'Lost on its way.', 1, undefined, {status: 'failed', output: 'Error: Error POSTing to endpoint:'});
	const wrong = tell('shouted', 'No such kind.');
	const theirs = tell('did', 'A subagent’s.', 1, undefined, {parentItemId: 'x'});
	const summary = call(news.name, {summary: '{"items":…', truncated: true});
	same('one still marked running counts, and one lost on its way, which T3 has all of; a wrong, a trimmed and a subagent’s one don’t', lines(desk([running, failed, wrong, theirs, summary])), ['did: Sent with a slow command.', 'did: Lost on its way.']);
	const sentBack = call('show_options', {id: 'bom', title: 'Parts', verdict: 'x', columns: ['Each'], options: [{name: 'x', values: ['$4.53']}, {name: 'y', values: ['US$5']}]}, 1, 'r1', {status: 'failed'});
	check('nor does one the tools sent back, which the agent was told to put right', desk([sentBack]).results.length === 0);
	same('one made again because it failed is there once, the way it was told last', notes(desk([failed, tell('did', 'Lost on its way.', 2, 'With more.')])).map(x => [x.text, x.detail]), [['Lost on its way.', 'With more.']]);
}

// ---- what it needs from you -------------------------------------------------------------------
const answering = (key: string, text: string, minute = 3) => you(text, minute, 'r1', {context: sentFromContext({host: 'mac', overSsh: false}, {answers: [{key, text}]})});
{
	const which = {id: 'which', kind: 'question', text: 'Which one?', why: 'B is slower.', options: [{label: 'A'}, {label: 'B', detail: 'slower'}]};
	const plug = {id: 'plug', kind: 'action', text: 'Plug the board in'};
	const run = {id: 'run', kind: 'action', text: 'Run the installer', command: 'sudo ./install.sh', runs_on: 'this machine'};
	const q = needs([which, plug, run]);
	const d = desk([q]);
	same('all of it is there, in its order', d.needs.map(n => [n.kind, n.text, n.why, n.options.length, n.command]), [['question', 'Which one?', 'B is slower.', 2, null], ['action', 'Plug the board in', null, 0, null], ['action', 'Run the installer', null, 0, {text: 'sudo ./install.sh', on: null}]]);
	check('each with a key and a place of its own', new Set(d.needs.map(n => n.key)).size === 3 && new Set(d.needs.map(n => n.place)).size === 3, d.needs);
	check('and isn’t news', notes(d).length === 0, d.turns);
	check('only what you do away from here is an errand', JSON.stringify(d.needs.map(isErrand)) === '[false,true,false]');
	check('a command that doesn’t say where it runs is refused', desk([needs([{...run, runs_on: undefined}])]).needs.length === 0);
	check('and so are two with one id', desk([needs([which, {...which, text: 'Another?'}])]).needs.length === 0);

	const again = desk([q, needs([plug, which], 5)]);
	same('a list sent again is the whole list, and what stays on it is the same as before', again.needs.map(n => [n.id, n.key, n.at]), [['plug', d.needs[1]!.key, Date.parse(at(1))], ['which', d.needs[0]!.key, Date.parse(at(1))]]);
	const reworded = desk([q, needs([{...which, text: 'Which one, now that C is out?'}], 5)]);
	check('one in other words is asked anew', reworded.needs.length === 1 && reworded.needs[0]!.key !== d.needs[0]!.key, reworded.needs);
	check('an empty list clears it', desk([q, needs([], 5)]).needs.length === 0);

	const after = desk([q, answering(d.needs[0]!.key, 'B')]);
	same('your answer takes it off, and leaves the rest', after.needs.map(n => n.id), ['plug', 'run']);
	same('and is in the message that asked, as the question and what you said', after.turns[0]!.asked, [{question: 'Which one?', answer: 'B'}]);
	same('which is what you wrote, without the question over it', after.turns.at(-1)!.yours?.text, 'B');
	const still = desk([q, answering(d.needs[0]!.key, 'What is B?'), needs([which], 5)]);
	check('one its agent still lists after that is asked again', still.needs.length === 1 && still.needs[0]!.key !== d.needs[0]!.key, still.needs);
	check('an answer to it as it was asked before leaves the new one', desk([q, needs([{...which, text: 'Which one now?'}], 2), answering(d.needs[0]!.key, 'B')]).needs.length === 1);
	const unread = {...answering(d.needs[0]!.key, 'B'), status: 'cancelled'};
	check('an answer that never reached the agent leaves it, and isn’t news', desk([q, unread]).needs.length === 3 && desk([q, unread]).turns.every(t => !t.asked.length));
	// "Yes, Windows. Private repo please." answered two of a thread's questions, which
	// then stood there for the two hours its agent worked on (27 Dec 2026).
	const wroteOn = desk([q, you('B please, and it is plugged in', 3)]);
	same('anything else you write ends all of it: only the agent can tell what it settled', [wroteOn.needs.length, wroteOn.passed.map(n => n.id)], [0, ['which', 'plug', 'run']]);
	const listedAgain = desk([q, you('B please', 3), needs([run], 5)]);
	same('and what the agent lists again after that waits again, as the same one', [listedAgain.needs.map(n => [n.id, n.key]), listedAgain.passed.length], [[['run', d.needs[2]!.key]], 0]);
	const late = desk([q, you('Hang on', 3), answering(d.needs[0]!.key, 'B', 4)]);
	same('one from before can still be answered', [late.passed.map(n => n.id), late.turns[0]!.asked], [['plug', 'run'], [{question: 'Which one?', answer: 'B'}]]);
	check('nor does carrying on where it left off, or compacting', ['Continue where you left off.', '/compact'].every(text => desk([q, you(text, 3, 'r2')]).needs.length === 3));
	check('a message another agent sent ends nothing', desk([q, you('Restarted.', 3, 'r1', {createdBy: 'agent'})]).needs.length === 3);

	const gone = {id: 'plug', text: 'Plug the board in', at: Date.parse(at(2))};
	const reworded2 = {...plug, text: 'Plug in the board, please'};
	const left = (items: DeskItem[]) => withoutDismissed(desk(items), [gone]).needs.map(n => n.id);
	same('what you dismissed is off the list', left([q]), ['which', 'run']);
	same('and stays off in other words, until you next write', left([q, needs([reworded2], 4)]), []);
	same('after that, only in the same ones', [left([q, you('Next', 5), needs([plug], 6)]), left([q, you('Next', 5), needs([reworded2], 6)])], [[], ['plug']]);
	check('dismissing nothing changes nothing', (x => withoutDismissed(x, []) === x)(desk([q])));
	check('what a fork was made from is asked there', deskOf({items: [{item: q, own: false}], runs: [], messages: []}).needs.length === 0);
}
{
	const done = (id: string): DeskRun => ({id, status: 'completed'});
	const reply = (minute: number, run = 'r1') => wrote('Here you are.', minute, run);
	check('a thread that hasn’t finished a turn claims nothing', desk([you('Hi')]).needsAre === 'off' && desk([wrote('Looking.')]).needsAre === 'off');
	check('a turn that ended with the list has said', desk([needs([]), reply(2)], [done('r1')]).needsAre === 'said');
	check('one that ended without hasn’t, whatever it said before', desk([needs([]), reply(2), reply(5, 'r2')], [done('r1'), done('r2')]).needsAre === 'unsaid');
	check('and what it said before is still there', desk([needs([{id: 'a', kind: 'action', text: 'Plug it in'}]), reply(2), reply(5, 'r2')], [done('r1'), done('r2')]).needs.length === 1);
	check('the next turn doesn’t change that until it ends', desk([needs([]), reply(2), wrote('On it.', 4, 'r2')], [done('r1'), {id: 'r2', status: 'running'}]).needsAre === 'said');
	check('or says', desk([reply(2), needs([], 4, 'r2')], [done('r1'), {id: 'r2', status: 'running'}]).needsAre === 'said');
	check('a turn you stopped changes nothing', desk([needs([]), reply(2), wrote('On it.', 4, 'r2')], [done('r1'), {id: 'r2', status: 'interrupted'}]).needsAre === 'said');
	const two = [reply(2), reply(5, 'r2'), wrote('On it.', 7, 'r3')];
	check('its latest reply is the last one that ended a turn', latestOf(desk(two, [done('r1'), done('r2'), {id: 'r3', status: 'running'}]))?.reply?.place === two[1]!.id);
}

// ---- each turn as a message ----------------------------------------------------------------------
{
	const done: DeskRun[] = [{id: 'r1', status: 'completed'}, {id: 'r2', status: 'completed'}];
	const EARTH = 'Yes, **black is earth**: the loose black wire, not the one from the thick cable.';
	const ask = you('Which colour is earth?  Black?', 5, 'r2');
	const reply = wrote('Yes, black is earth. Your plug has two black wires, though.', 8, 'r2');
	const before = [you('Fix it'), needs([], 1), wrote('Done. It holds now, and nothing else had to change. More below.', 2)];
	const d = desk([...before, ask, needs([], 7, 'r2', EARTH), reply], done);
	same('one for each, with what you wrote, what it comes to and the whole reply', d.turns.map(t => [t.yours?.text, t.line, t.answered, t.reply?.text]), [
		['Fix it', 'Done. It holds now, and nothing else had to change.', false, 'Done. It holds now, and nothing else had to change. More below.'],
		['Which colour is earth? Black?', 'Yes, black is earth: the loose black wire, not the one from the thick cable.', true, 'Yes, black is earth. Your plug has two black wires, though.'],
	]);
	check('the news starts at the last thing you wrote', d.since === 1, d.since);
	const going: DeskRun[] = [done[0]!, {id: 'r2', status: 'running'}];
	const early = latestOf(desk([...before, ask, needs([], 7, 'r2', EARTH)], going))!;
	check('the answer is there before the reply is', early.answered && early.reply === null && early.going, early);
	const working = desk([...before, ask, wrote('Looking at the diagram.', 6, 'r2')], going);
	check('what it writes on the way isn’t a reply', working.turns[1]!.reply === null && working.turns[1]!.line === null, working.turns[1]);
	check('nor is where it was when you stopped it', desk([...before, ask, wrote('Looking.', 6, 'r2')], [done[0]!, {id: 'r2', status: 'interrupted'}]).turns[1]!.line === null);
	const itself = desk([...before, wrote('The build passed.', 9, 'r2')], done);
	check('a turn it began by itself has nothing of yours, and is news too', itself.turns[1]!.yours === null && itself.since === 0, itself);
	check('two things you wrote in one turn are both there', desk([...before, ask, you('It’s not urgent', 6, 'r2')], going).turns[1]!.yours?.text === 'Which colour is earth? Black? · It’s not urgent');
	check('one that never reached the agent isn’t', desk([...before, {...ask, status: 'cancelled'}], going).turns.length === 1);
	check('another call in the turn without an answer leaves it', latestOf(desk([ask, needs([], 6, 'r2', EARTH), needs([], 7, 'r2'), reply], done))?.answered === true);
	const old = call(needsYou.name, {items: [{id: 'a', kind: 'action', text: 'Plug it in'}]});
	check('a list from before calls had an answer in them still holds', desk([old]).needs.length === 1);
	const forked = deskOf({items: [{item: before[2]!, own: false}, {item: needs([], 3, 'r1', EARTH), own: false}], runs: [], messages: []});
	check('what a fork was made with is there to read', forked.turns[0]!.reply !== null && !forked.turns[0]!.answered, forked);
}

// ---- whose money it is ----------------------------------------------------------------------------
for (const [text, want] of [
	['$4.53', '$4.53'], ['about $ 1,020.50.', '$ 1,020.50'], ['Price ($)', '$'], ['$ each, for 100', '$'], ['$/kg', '$'], ['¥4,321', '¥4,321'], ['6¢ of pins', '6¢'], ['US$4.53 or $5', '$5'],
	['US$4.53', null], ['A$16 a month', null], ['AU$ each', null], ['$4.53 USD', null], ['USD $4.53', null], ['CN¥45', null], ['£66.71', null], ['€3', null], ['$HOME/bin', null], ['`$1`', null], ['${x}', null], ['31.6 s', null], ['', null],
] as const)
	same(`whose money ${JSON.stringify(text)} is`, unclearMoney(text), want);
same('one way to write each', ['A$16', 'AUD $3', 'USD$1,000', 'US$4', 'RMB 45', 'CN¥45', 'JPY 450', '£3', 'SA $ 4'].map(oneMoney), ['AU$16', 'AU$3', 'US$1,000', 'US$4', 'CN¥45', 'CN¥45', 'JP¥450', '£3', 'SA $ 4']);
{
	const priced = call('show_options', {id: 'bom', title: 'Parts, for 100', verdict: 'The PY32, at A$0.60.', columns: ['Each'], options: [{name: 'PY32F071', values: ['A$0.60']}, {name: 'ATXMEGA32A4U', values: ['A$6.90']}], pick: 'PY32F071'});
	const {body, takeaway} = desk([priced]).results[0]!;
	same('what is shown is written the one way', [body.form === 'table' && body.rows.map(r => r[1]), body.form === 'table' && body.picked, takeaway], [['AU$0.60', 'AU$6.90'], 0, 'The PY32, at AU$0.60.']);
	check('one in the record from before it was asked for stays', desk([call('result', {id: 'old', title: 'Old', columns: ['a', 'b'], rows: [['x', '$4.53']]})]).results.length === 1);
}

const first_eta = (i: DeskItem) => desk([i]).eta!.over;

// ---- its lists, and when it is done --------------------------------------------------------
{
	const first = call('todo', {todo: [{text: 'One', state: 'doing'}, {text: 'Two', state: 'open'}], untested: ['On hardware'], minutes_left: 30}, 0);
	const d = desk([first]);
	same('the lists', [d.todo, d.untested], [[{text: 'One', state: 'doing'}, {text: 'Two', state: 'open'}], ['On hardware']]);
	const later = desk([first, call('todo', {todo: [{text: 'One', state: 'done'}], minutes_left: 50}, 10)]);
	same('a list sent again replaces the whole of it, and one left out stays', [later.todo.length, later.untested], [1, ['On hardware']]);
	check('when it expects to finish, and first did', later.eta!.finish === Date.parse(at(60)) && later.eta!.first === Date.parse(at(30)), later.eta);
	check('which starts afresh with your next message', desk([first, you('More', 5)]).eta === null);
	check('it knows when the turn it was said in is over', !first_eta(first) && desk([first], [{id: 'r1', status: 'completed'}]).eta!.over);
	check('and nothing left is no time at all', desk([first, call('todo', {minutes_left: 0}, 9)]).eta === null);
	check('a call with nothing in it only reads', desk([first, call('todo', {}, 9)]).todo.length === 2);
}

// ---- what it shows ------------------------------------------------------------------------------
const table = (d: ReturnType<typeof desk>, n = 0) => {
	const body = d.results[n]?.body;
	if (body?.form !== 'table') throw new Error('not a table');
	return body;
};
{
	const v1 = {id: 'speed', title: 'Speed', verdict: 'Map wins.', unit: 'ms', better: 'lower', bars: [{name: 'Map', value: 25}, {name: 'Scan', value: 1520, note: 'as it was'}]};
	const a = call('show_measurements', v1, 1);
	const d = desk([a]);
	check('is in the message of its turn, and up', d.turns[0]!.results[0] === d.results[0] && d.results[0]!.up);
	same('measurements are a table with a column of bars', [table(d).rows, table(d).measure], [[['Map', '25 ms', ''], ['Scan', '1520 ms', 'as it was']], {column: 1, better: 'lower', goal: null}]);
	check('and no line of the news: it is there to be looked at', notes(d).length === 0);
	const b = call('show_measurements', {...v1, bars: [{name: 'Map', value: 19}, v1.bars[1]]}, 5);
	const two = desk([a, b]);
	check('sent again it is the same one, and knows what it was', two.results.length === 1 && table(two).rows[0]![1] === '19 ms' && two.results[0]!.before?.[0]![1] === '25 ms', two.results);
	check('sent again unchanged, it still knows', desk([a, b, call('show_measurements', {...v1, bars: [{name: 'Map', value: 19}, v1.bars[1]]}, 6)]).results[0]!.before?.[0]![1] === '25 ms');
	const next = desk([a, wrote('Done.', 2), {...b, runId: 'r2'}], [{id: 'r1', status: 'completed'}, {id: 'r2', status: 'running'}]);
	same('and it moves to the message it last changed in', next.turns.map(t => t.results.length), [0, 1]);
	same('the one that changed last is first', desk([a, call('show_page', {id: 'plan', title: 'Plan', markdown: 'First this.'}, 2, 'r2')]).results.map(r => [r.title, r.body.form]), [['Plan', 'page'], ['Speed', 'table']]);
	const mine = desk([call('show_their_list', {id: 'notes', title: 'Your notes', items: [{item: 'The button', state: 'ready', note: 'not on your phone yet'}, {item: 'The map', state: 'yours'}]})]).results[0]!.body;
	same('a list of yours has each with where it stands', mine.form === 'list' && mine.items.map(i => [i.text, i.state, i.note]), [['The button', 'ready', 'not on your phone yet'], ['The map', 'yours', null]]);
	const old = desk([call('result', {id: 'x', title: 'X', columns: ['Way', 'Time'], rows: [['Map', 25], ['Scan', '1,520 ms']], measure: {column: 'Time', better: 'lower', picked: 'Map'}})]);
	same('a result of an earlier version is read as ever', [table(old).rows, table(old).measure, table(old).picked], [[['Map', '25'], ['Scan', '1,520 ms']], {column: 1, better: 'lower', goal: null}, 0]);
	for (const [why, tool, bad] of [
		['a candidate without all its values', 'show_options', {id: 'a', title: 'A', verdict: 'x', columns: ['Price', 'Fits'], options: [{name: 'x', values: ['1']}, {name: 'y', values: ['1', '2']}]}],
		['a pick that isn’t one of them', 'show_options', {id: 'a', title: 'A', verdict: 'x', columns: ['Price'], options: [{name: 'x', values: ['1']}, {name: 'y', values: ['1']}], pick: 'z'}],
		['a bar without a number', 'show_measurements', {...v1, bars: [{name: 'Map', value: 'fast'}, v1.bars[1]]}],
	] as const)
		check(`${why} is refused`, desk([call(tool, bad)]).results.length === 0);
	// Every table in every reply was a result once, and one thread had 45 of them, the
	// oldest five days old (27 Dec 2026). It is in its reply.
	check('a table in a reply stays there', desk([wrote('## What I timed\n\n| Way | Time |\n|---|---|\n| Map | 25 |\n', 9)], [{id: 'r1', status: 'completed'}]).results.length === 0);
}

// ---- the end of a turn, which is the whole of your screen ------------------------------------------
{
	const over = (more: object = {}, minute = 5, runId = 'r1') => call(handOver.name, {answer: null, waiting_on_them: [], also_know: [], corrections: [], not_tested_yet: [], still_to_come: [], still_showing: [], ...more}, minute, runId);
	const say = (line: string, minute = 2, more: object = {}, runId = 'r1') => call(tellTool.name, {kind: 'found', line, ...more}, minute, runId);
	const [r1, r2]: DeskRun[] = [{id: 'r1', status: 'completed'}, {id: 'r2', status: 'completed'}];
	// A cart's box that unticked itself was news for as long as anyone cared to look, with
	// the agent having ticked it again five minutes later (27 Dec 2026).
	const cart = [say('The probe is unticked in the cart.'), say('The kit is all M3.', 3)];
	same('while it works, what it tells you is news', lines(desk(cart)), ['found: The probe is unticked in the cart.', 'found: The kit is all M3.']);
	same('once it hands over, only what it says then is', lines(desk([...cart, over({also_know: [{kind: 'decided', line: 'The kit is all M3, not mixed'}]}), wrote('Done.', 6)], [r1!])), ['decided: The kit is all M3, not mixed']);
	same('and that can be nothing', lines(desk([...cart, over(), wrote('Done.', 6)], [r1!])), []);
	same('but not before the turn is over, when it may only be asking', lines(desk([...cart, over()])), ['found: The probe is unticked in the cart.', 'found: The kit is all M3.']);
	const failed = item('error', 4, 'r1', {status: 'failed', failure: {message: 'signed out'}});
	same('what T3 itself has of the turn stays', lines(desk([...cart, failed, over(), wrote('Done.', 6)], [r1!])), ['failed: signed out']);

	const seal = say('The seal leaks.');
	same('a line can take the place of another while it works', lines(desk([seal, say('The hose leaks.', 3, {instead_of: codeOf(seal.id)})])), ['found: The hose leaks.']);

	const lists = [over({not_tested_yet: ['On hardware'], still_to_come: ['The long test, 3 hours']}), wrote('Done.', 6)];
	same('what isn’t tested and what is still to come are there', [desk(lists, [r1!]).untested, desk(lists, [r1!]).todo], [['On hardware'], [{text: 'The long test, 3 hours', state: 'open'}]]);
	const after = desk([...lists, call('how_far_along_you_are', {stages: [{text: 'Print it', state: 'doing'}], minutes_left: 9}, 7, 'r2'), over({}, 8, 'r2'), wrote('Done.', 9, 'r2')], [r1!, r2!]);
	same('until a hand-over that doesn’t say them again', [after.untested, after.todo, after.eta], [[], [], null]);

	const plug = {id: 'phone', kind: 'action', text: 'Plug the phone back in', why: 'The test runs on it.'};
	const waits = {id: 'blue', kind: 'question', text: 'Blue or green?', why: 'Both work.'};
	const midway = [call('ask_them_while_you_work', waits, 2), call('ask_them_while_you_work', plug, 3)];
	same('something it needs before it is done waits on you at once, first', desk(midway).needs.map(n => n.id), ['phone', 'blue']);
	same('asked again it is the same one', desk([...midway, call('ask_them_while_you_work', {...waits, text: 'Blue, or green?'}, 4)]).needs.map(n => [n.id, n.text]), [['blue', 'Blue, or green?'], ['phone', 'Plug the phone back in']]);
	same('and the hand-over says what is left of it', desk([...midway, over({waiting_on_them: [waits]})]).needs.map(n => n.id), ['blue']);
	check('what you write meanwhile may have settled it', desk([...midway, you('Plugged in, and blue', 4)]).needs.length === 0);

	const page = (id: string, minute: number, runId: string) => call('show_page', {id, title: id, markdown: 'x'}, minute, runId);
	const up = (keep: string[]) => desk([page('plan', 1, 'r1'), page('prices', 2, 'r1'), over(), wrote('Done.', 6), page('new', 7, 'r2'), over({still_showing: keep}, 8, 'r2'), wrote('Done.', 9, 'r2')], [r1!, r2!]).results.filter(r => r.up).map(r => r.id);
	same('what it showed before comes down unless it says it stays', [up([]), up(['prices'])], [['new'], ['new', 'prices']]);

	// "One thing that really gets me is that they don't retract wrong/obsolete information."
	const told = [you('Which kit?'), over({answer: 'Buy the eBay kit: it is the only one that fits.', also_know: [{kind: 'found', line: 'It arrives on Tuesday'}]}), wrote('Reply.', 6)];
	const answer = answerCode({id: 'r1'});
	const line = codeOf(desk(told, [r1!]).turns[0]!.notes[0]!.id);
	const back = (corrections: object[]) => desk([...told, you('Sure?', 7, 'r2'), over({answer: 'No.', corrections}, 8, 'r2'), wrote('Reply.', 9, 'r2')], [r1!, r2!]);
	const took = back([{of: answer, now: 'Buy the AliExpress kit.'}, {of: line, now: null}]);
	same('it can take back what it told you in an earlier turn, which is struck out there', [took.turns[0]!.takenBack, took.turns[0]!.notes[0]!.takenBack], [{now: 'Buy the AliExpress kit.'}, {now: null}]);
	same('and what is true is news, with what it said before', notes(took).filter(n => n.kind === 'correction').map(n => [n.text, n.detail]), [['Buy the AliExpress kit.', 'Before: ~~Buy the eBay kit: it is the only one that fits.~~']]);
	check('it can name it by how it begins, as Codex does', back([{of: 'Buy the eBay kit: it is', now: 'No.'}]).turns[0]!.takenBack !== null);
	check('but a word or two is no name', back([{of: 'Buy', now: 'No.'}]).turns[0]!.takenBack === null);
	check('one that names nothing is still said', lines(back([{of: 'zzzz', now: 'It is blue.'}])).includes('correction: It is blue.'));
	check('and what holds isn’t touched', back([]).turns[0]!.takenBack === null && back([]).turns[0]!.notes[0]!.takenBack === null);
}

// ---- a thread without the tools -------------------------------------------------------------------------
{
	const runs: DeskRun[] = [{id: 'r1', status: 'completed'}, {id: 'r2', status: 'interrupted'}, {id: 'r3', status: 'failed'}, {id: 'r4', status: 'running'}];
	const items = [
		you('First', 0),
		wrote('Reading the code.', 1),
		wrote('Both are fixed. Nothing is committed.', 2),
		you('/compact', 3, 'r1b'),
		you('Continue where you left off.', 3, 'r1b'),
		you('Second', 4, 'r2'),
		wrote('Starting on it.', 5, 'r2'),
		wrote('Half way.', 6, 'r2'),
		you('Third', 7, 'r3'),
		item('error', 8, 'r3', {status: 'failed', failure: {message: 'signed out'}}),
		you('Fourth', 9, 'r4'),
		wrote('Checking the tests.', 10, 'r4'),
		wrote('They pass. Now the types.', 11, 'r4'),
	];
	const d = desk(items, runs);
	same('its failures are news by themselves', lines(d), ['failed: signed out']);
	same('and each turn is a message all the same', d.turns.map(t => [t.yours?.text ?? null, t.line]), [['First', 'Both are fixed. Nothing is committed.'], ['Second', null], ['Third', null], ['Fourth', null]]);
	check('and where it has got to is over the news', d.now?.text === 'Now the types.', d.now);
}

{
	const page = (minute: number) => item('dynamic_tool', minute, 'r1', {toolName: 'html_render'});
	const gave = desk([page(1), page(3)], undefined, {gave: () => ({kind: 'page', text: 'Prices', detail: null, link: 'asset'})});
	same('a page T3 made for you is news, once, by its name', notes(gave).map(x => [x.kind, x.text, x.link, x.at]), [['page', 'Prices', 'asset', Date.parse(at(3))]]);
}
{
	const it = item('user_input_request', 1, 'r1', {questions: []});
	same('a question T3 asked is in the message too, once you have answered it', desk([it], undefined, {answered: () => [{question: 'Deploy?', answer: 'Yes'}]}).turns[0]!.asked, [{question: 'Deploy?', answer: 'Yes'}]);
}

// ---- what a reply comes to ------------------------------------------------------------------------------------
for (const [text, want] of [
	['**Both fixes are live** on three of your four machines. The mini is off.', 'Both fixes are live on three of your four machines.'],
	['Done. The tests pass and nothing is committed. More below.', 'Done. The tests pass and nothing is committed.'],
	['## Heading\n\nThe limit is 0.5 A, e.g. for USB, in backend.ts now. Next.', 'The limit is 0.5 A, e.g. for USB, in backend.ts now.'],
	['`★ Insight ─────`\n- aside\n`─────────────`\n\nThe point is this one, after the aside.', 'The point is this one, after the aside.'],
	['- **First:** it works\n- second', 'First: it works'],
	['No full stop at the end', 'No full stop at the end'],
	['See [the file](/a/b.ts:3) and `x_y_z` for 2 * 3 * 4.', 'See the file and x_y_z for 2 * 3 * 4.'],
	['', ''],
] as const)
	same(`headline of ${JSON.stringify(text.slice(0, 30))}`, headline(text), want);
same('plain words', plain('**a** _b_ `c` [d](e) snake_case_name 5*6*7'), 'a b c d snake_case_name 5*6*7');
same('how one opens is its whole first paragraph', opening('**All three have finished.** We found no\nevidence of it.\n\nMore.'), 'All three have finished. We found no evidence of it.');

// ---- after T3's shorter read ---------------------------------------------------------------------------------------
{
	const p = (from: number) => ({
		thread: {id: 'T'},
		runs: [1, 2, 3].filter(i => i >= from).map(i => ({id: `r${i}`, ordinal: i, status: 'completed'})),
		messages: [1, 2, 3].filter(i => i >= from).map(i => ({id: `m${i}`, createdAt: at(i)})),
		runtimeRequests: [],
		visibleTurnItems: [1, 2, 3].filter(i => i >= from).map(i => ({visibility: 'local', item: {id: `t${i}`}})),
	}) as unknown as Projection;
	const both = settled(p(1), p(3));
	same('a thread read again keeps the runs, messages and items the read left out', [both.runs.map(r => r.id), both.messages.map(m => m.id), both.visibleTurnItems.map(v => v.item.id)], [['r1', 'r2', 'r3'], ['m1', 'm2', 'm3'], ['t1', 't2', 't3']]);
	const cut = {...p(1), runs: p(1).runs.slice(0, 2), messages: p(1).messages.slice(0, 2), visibleTurnItems: p(1).visibleTurnItems.slice(0, 2)};
	same('and drops what a rewind took', settled(p(1), cut).messages.map(m => m.id), ['m1', 'm2']);
}

// ---- a secret T3 asks for (request_secret), as T3 0.1.18 records it --------------------------------
{
	const card = (secretStatus: string) => item('secret_request', 2, 'r1', {status: secretStatus === 'pending' ? 'waiting' : 'completed', label: 'Laptop login password', reason: 'For one sudo command.', delivery: 'file', secretStatus});
	const waiting = card('pending');
	same('one still waiting is with what needs you', desk([waiting]).secrets, [{key: waiting.id, label: 'Laptop login password', reason: 'For one sudo command.', place: waiting.id, at: Date.parse(at(2))}]);
	check('and isn’t an item of the agent’s, or news', desk([waiting]).needs.length === 0 && notes(desk([waiting])).length === 0);
	for (const status of ['saved', 'declined', 'cancelled']) check(`one ${status} isn’t`, desk([card(status)]).secrets.length === 0);
	check('nor one a fork was made with, which is answered where it was asked', deskOf({items: [{item: waiting, own: false}], runs: [], messages: []}).secrets.length === 0);
}

process.exit(failures ? 1 : 0);
