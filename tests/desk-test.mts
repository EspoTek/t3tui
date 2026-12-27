// What a thread has for you (src/desk/desk.ts), worked out from T3's records:
// what its agent says it needs from you, its news, lists and results, and what
// there is, and isn't claimed, when an agent hasn't said.
//   npx tsx tests/desk-test.mts
import {deskOf, isErrand, type DeskItem, type DeskMessage, type DeskRecord, type DeskRun} from '../src/desk/desk.ts';
import {deskTool} from '../src/desk/tools/index.ts';
import {needsYou} from '../src/desk/tools/needs_you.ts';
import {news} from '../src/desk/tools/news.ts';
import {oneMoney, unclearMoney} from '../src/desk/money.ts';
import {headline, plain, tablesIn} from '../src/desk/words.ts';
import {sentFromContext} from '../src/t3/sent-from.ts';
import {settled, type Projection} from '../src/t3/backend.ts';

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
const lines = (d: ReturnType<typeof desk>) => d.news.map(x => `${x.kind}: ${x.text}`);

// ---- what the tools are called ---------------------------------------------------
for (const name of ['mcp__t3tui__todo', 't3tui.todo', 't3tui__todo', 't3tui/todo', 't3tui · todo']) check(`${name} is the tool`, deskTool(name)?.name === 'todo');
for (const name of ['todo', 'mcp__other__todo', 't3tui.other', 'mcp__t3-code__send_to_user', 'my-t3tui.todo']) check(`${name} isn't`, deskTool(name) === undefined);
// All that Antigravity shows its agent of a tool is its name.
check('the names of those to call in every turn say when', /before_every_final_reply/.test(needsYou.name) && /as_you_work/.test(news.name));

// ---- told ------------------------------------------------------------------------------
{
	const d = desk([you('Fix it'), wrote('I will look.', 1), tell('found', 'The check is wrong.', 2, '`<` for `<=`'), tell('did', 'Fixed.', 3)]);
	same('what it told you is news, and your message and its passing note aren’t', lines(d), ['found: The check is wrong.', 'did: Fixed.']);
	check('with the rest of it', d.news[0]!.detail === '`<` for `<=`' && d.news[1]!.detail === null, d.news);
	check('and the note isn’t what it is at any more, once there is news of it', d.now === null, d.now);
	const later = desk([tell('found', 'The check is wrong.'), wrote('The check is wrong. Now I will fix it.', 2)]);
	check('what it writes after that is, by where it has got to', later.now?.text === 'Now I will fix it.', later.now);
	check('and before there is any', desk([you('Fix it'), wrote('Looking.', 1)]).now?.text === 'Looking.');
	const both = desk([call(news.name, {items: [{kind: 'found', text: 'One.'}, {kind: 'did', text: 'Two.'}]})]);
	check('several in one call are each a line, at a place of its own', both.news.length === 2 && both.news[0]!.place !== both.news[1]!.place && both.news[1]!.id !== both.news[0]!.id, both.news);
}
{
	const running = tell('did', 'Sent with a slow command.', 1, undefined, {status: 'running'});
	const failed = tell('did', 'Never arrived.', 1, undefined, {status: 'failed'});
	const wrong = tell('shouted', 'No such kind.');
	const theirs = tell('did', 'A subagent’s.', 1, undefined, {parentItemId: 'x'});
	const summary = call(news.name, {summary: '{"items":…', truncated: true});
	same('one still marked running counts; a failed, a wrong, a trimmed and a subagent’s one don’t', lines(desk([running, failed, wrong, theirs, summary])), ['did: Sent with a slow command.']);
}

// ---- what it needs from you -------------------------------------------------------------------
const answering = (key: string, text: string, minute = 3) => you(text, minute, 'r1', {context: sentFromContext({host: 'mac', overSsh: false}, [{key, text}])});
{
	const which = {id: 'which', kind: 'question', text: 'Which one?', why: 'B is slower.', options: [{label: 'A'}, {label: 'B', detail: 'slower'}]};
	const plug = {id: 'plug', kind: 'action', text: 'Plug the board in'};
	const run = {id: 'run', kind: 'action', text: 'Run the installer', command: 'sudo ./install.sh', runs_on: 'this machine'};
	const q = needs([which, plug, run]);
	const d = desk([q]);
	same('all of it is there, in its order', d.needs.map(n => [n.kind, n.text, n.why, n.options.length, n.command]), [['question', 'Which one?', 'B is slower.', 2, null], ['action', 'Plug the board in', null, 0, null], ['action', 'Run the installer', null, 0, {text: 'sudo ./install.sh', on: null}]]);
	check('each with a key and a place of its own', new Set(d.needs.map(n => n.key)).size === 3 && new Set(d.needs.map(n => n.place)).size === 3, d.needs);
	check('and isn’t news', d.news.length === 0, d.news);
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
	same('and is news as the question and what you said', after.news.map(x => [x.kind, x.text, x.detail]), [['answer', 'Which one?', 'B']]);
	const still = desk([q, answering(d.needs[0]!.key, 'What is B?'), needs([which], 5)]);
	check('one its agent still lists after that is asked again', still.needs.length === 1 && still.needs[0]!.key !== d.needs[0]!.key, still.needs);
	check('an answer to it as it was asked before leaves the new one', desk([q, needs([{...which, text: 'Which one now?'}], 2), answering(d.needs[0]!.key, 'B')]).needs.length === 1);
	const unread = {...answering(d.needs[0]!.key, 'B'), status: 'cancelled'};
	check('an answer that never reached the agent leaves it, and isn’t news', desk([q, unread]).needs.length === 3 && desk([q, unread]).news.length === 0);
	check('an ordinary message leaves it, since only the agent can tell', desk([q, you('B please', 3)]).needs.length === 3);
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
	check('its latest reply is the last one that ended a turn', desk(two, [done('r1'), done('r2'), {id: 'r3', status: 'running'}]).reply === two[1]!.id);
}

// ---- the answer to what you asked ----------------------------------------------------------------
{
	const done: DeskRun[] = [{id: 'r1', status: 'completed'}, {id: 'r2', status: 'completed'}];
	const EARTH = 'Yes, **black is earth**: the loose black wire, not the one from the thick cable.';
	const ask = you('Which colour is earth?  Black?', 5, 'r2');
	const reply = wrote('Yes, black is earth. Your plug has two black wires, though.', 8, 'r2');
	const before = [you('Fix it'), needs([], 1), wrote('Done.', 2)];
	const d = desk([...before, ask, needs([], 7, 'r2', EARTH), reply], done);
	same('it is there with what you asked, and the reply that says more', [d.answer?.text, d.answer?.asked, d.answer?.reply, d.answer?.filed], [EARTH, 'Which colour is earth? Black?', reply.id, false]);
	check('and isn’t news', d.news.length === 0, d.news);
	check('it is there before the reply is, which it then has none of', desk([...before, ask, needs([], 7, 'r2', EARTH)], [done[0]!, {id: 'r2', status: 'running'}]).answer?.reply === null);
	check('your next message ends it', desk([...before, ask, needs([], 7, 'r2', EARTH), reply, you('Thanks', 9, 'r3')], done).answer === null);
	check('but one that never reached the agent doesn’t', desk([...before, ask, needs([], 7, 'r2', EARTH), reply, {...you('Thanks', 9, 'r3'), status: 'cancelled'}], done).answer !== null);
	check('nor another call in the turn that has none', desk([ask, needs([], 6, 'r2', EARTH), needs([], 7, 'r2'), reply], done).answer?.text === EARTH);
	check('a turn that filed a result with it is known for that', desk([ask, call('result', {id: 'a', title: 'A', columns: ['x', 'y'], rows: [['1', '2']]}, 6, 'r2'), needs([], 7, 'r2', EARTH), reply], done).answer?.filed === true);
	check('nothing asked is no answer', desk([...before], done).answer === null);
	const old = call(needsYou.name, {items: [{id: 'a', kind: 'action', text: 'Plug it in'}]});
	check('a list from before calls had an answer in them still holds', desk([old]).needs.length === 1);
	check('what a fork was made from was answered there', deskOf({items: [{item: needs([], 1, 'r1', EARTH), own: false}], runs: [], messages: []}).answer === null);
}

// ---- whose money it is ----------------------------------------------------------------------------
for (const [text, want] of [
	['$4.53', '$4.53'], ['about $ 1,020.50.', '$ 1,020.50'], ['Price ($)', '$'], ['$ each, for 100', '$'], ['$/kg', '$'], ['¥4,321', '¥4,321'], ['6¢ of pins', '6¢'], ['US$4.53 or $5', '$5'],
	['US$4.53', null], ['A$16 a month', null], ['AU$ each', null], ['$4.53 USD', null], ['USD $4.53', null], ['CN¥45', null], ['£66.71', null], ['€3', null], ['$HOME/bin', null], ['`$1`', null], ['${x}', null], ['31.6 s', null], ['', null],
] as const)
	same(`whose money ${JSON.stringify(text)} is`, unclearMoney(text), want);
same('one way to write each', ['A$16', 'AUD $3', 'USD$1,000', 'US$4', 'RMB 45', 'CN¥45', 'JPY 450', '£3', 'SA $ 4'].map(oneMoney), ['AU$16', 'AU$3', 'US$1,000', 'US$4', 'CN¥45', 'CN¥45', 'JP¥450', '£3', 'SA $ 4']);
{
	const priced = call('result', {id: 'bom', title: 'Parts, for 100', columns: ['Part', 'Each'], rows: [['PY32F071', 'A$0.60'], ['ATXMEGA32A4U', 'A$6.90']], measure: {column: 'Each', better: 'lower'}});
	same('a result is written the one way, and still has its bars', [desk([priced]).results[0]!.rows.map(r => r[1]), desk([priced]).results[0]!.measure?.column], [['AU$0.60', 'AU$6.90'], 1]);
	check('one in the record from before it was asked for stays', desk([call('result', {id: 'old', title: 'Old', columns: ['a', 'b'], rows: [['x', '$4.53']]})]).results.length === 1);
	check('and a table in a reply too', desk([wrote('| Part | Each |\n|---|---|\n| x | A$0.60 |')]).results[0]!.rows[0]![1] === 'AU$0.60');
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

// ---- results -------------------------------------------------------------------------------------
{
	const v1 = {id: 'speed', title: 'Speed', columns: ['Way', 'Time'], rows: [['Map', 25], ['Scan', '1,520 ms']], takeaway: 'Map wins.', measure: {column: 'Time', better: 'lower', picked: 'Map'}};
	const a = call('result', v1, 1);
	const d = desk([a]);
	same('a result, as text', [d.results[0]!.rows, d.results[0]!.measure], [[['Map', '25'], ['Scan', '1,520 ms']], {column: 1, better: 'lower', goal: null, picked: 0}]);
	same('is news by what it shows', lines(d), ['result: Map wins.']);
	const b = call('result', {...v1, rows: [['Map', 19], ['Scan', '1,520 ms']]}, 5);
	const two = desk([a, tell('did', 'Tuned it.', 3), b]);
	check('sent again it is the same one, and knows what it was', two.results.length === 1 && two.results[0]!.rows[0]![1] === '19' && two.results[0]!.before?.[0]![1] === '25', two.results);
	same('with one line of news, where it changed', lines(two), ['did: Tuned it.', 'result: Map wins.']);
	check('sent again unchanged, it still knows', desk([a, b, call('result', {...v1, rows: [['Map', 19], ['Scan', '1,520 ms']]}, 6)]).results[0]!.before?.[0]![1] === '25');
	for (const [why, bad] of [
		['a row that is short', {...v1, rows: [['Map']]}],
		['a column to measure that isn’t there', {...v1, measure: {column: 'Speed', better: 'lower'}}],
		['a value with no number in it to draw', {...v1, rows: [['Map', 'unknown']]}],
		['a column in more than one unit', {...v1, rows: [['Map', '850 ms'], ['Scan', '1.2 s']]}],
		['a chosen row that isn’t there', {...v1, measure: {column: 'Time', better: 'lower', picked: 'Tree'}}],
	] as const)
		check(`${why} is refused`, desk([call('result', bad)]).results.length === 0);
	check('one with something said after the number isn’t', desk([call('result', {...v1, rows: [['Map', '25 ms'], ['Scan', '140 ms (median of 5)']]})]).results.length === 1);
	check('line breaks in its name don’t reach the screen', desk([call('result', {...v1, title: 'One\ntwo', takeaway: 'a\n\nb'})]).results[0]!.title === 'One two' && lines(desk([call('result', {...v1, takeaway: 'a\n\nb'})]))[0] === 'result: a b');
	check('"about 220,000 ms" is a number', desk([call('result', {...v1, rows: [['Map', 'about 220,000 ms']]})]).results.length === 1);

	const table = '## What I timed\n\n| Way | Time |\n|---|---|\n| Map | 25 |\n| Scan | 1,520 ms |\n';
	const done: DeskRun[] = [{id: 'r1', status: 'completed'}];
	check('a table in the reply of a turn that filed one isn’t a second result', desk([a, wrote(`Done.\n\n${table.replace('Map', 'Map (kept)')}`, 9)], done).results.length === 1);
	const other = desk([wrote(`Done.\n\n${table}`, 1), wrote(`Again.\n\n${table.replace('25', '19')}`, 9, 'r2')], [...done, {id: 'r2', status: 'completed'}]);
	check('a table of an earlier one’s name and columns is that one, newer', other.results.length === 1 && other.results[0]!.title === 'What I timed' && other.results[0]!.before?.[0]![1] === '25', other.results);
	const unnamed = '| Way | Time |\n|---|---|\n| Map | 25 |\n';
	check('two with no name are two', desk([wrote(unnamed, 1), wrote(unnamed, 2)]).results.length === 2);
	same('the one that changed last is first', desk([wrote(table, 1), call('result', {...v1, id: 'other', title: 'Other', rows: [['X', 1]], measure: undefined}, 2, 'r2')]).results.map(r => r.title), ['Other', 'What I timed']);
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
	same('only its failures are news by themselves: the rest is in the conversation', lines(d), ['failed: signed out']);
	check('and where it has got to is over the news', d.now?.text === 'Now the types.', d.now);
}

{
	const page = (minute: number) => item('dynamic_tool', minute, 'r1', {toolName: 'html_render'});
	const gave = desk([page(1), page(3)], undefined, {gave: () => ({kind: 'page', text: 'Prices', detail: null, link: 'asset'})});
	same('a page T3 made for you is news, once, by its name', gave.news.map(x => [x.kind, x.text, x.link, x.at]), [['page', 'Prices', 'asset', Date.parse(at(3))]]);
}
{
	const it = item('user_input_request', 1, 'r1', {questions: []});
	same('a question T3 asked is news once you have answered it', desk([it], undefined, {answered: () => [{question: 'Deploy?', answer: 'Yes'}]}).news.map(x => [x.kind, x.text, x.detail]), [['answer', 'Deploy?', 'Yes']]);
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
same('what names a table', tablesIn('## Costs\n\n**4.**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n**Where it goes:** all of it.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nThe slow ones:\n\n| a | b |\n|---|---|\n| 1 | 2 |').map(t => t.title), ['Costs', 'Where it goes', 'The slow ones']);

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
	check('and isn’t an item of the agent’s, or news', desk([waiting]).needs.length === 0 && desk([waiting]).news.length === 0);
	for (const status of ['saved', 'declined', 'cancelled']) check(`one ${status} isn’t`, desk([card(status)]).secrets.length === 0);
	check('nor one a fork was made with, which is answered where it was asked', deskOf({items: [{item: waiting, own: false}], runs: [], messages: []}).secrets.length === 0);
}

process.exit(failures ? 1 : 0);
