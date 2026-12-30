// What a thread has for you (src/desk/desk.ts), worked out from T3's record of it and its
// page: what waits on you, what its agent told you while it works, and what what you
// write does to either. No T3, no Claude.
//   npx tsx tests/desk-test.mts
import {deskOf, entryOf, isErrand, withoutDismissed, wroteAt, type Desk, type DeskItem, type DeskMessage, type DeskRun} from '../src/desk/desk.ts';
import {unclearMoney} from '../src/desk/money.ts';
import {ask} from '../src/desk/tools/ask.ts';
import {deskTool, TOOLS} from '../src/desk/tools/index.ts';
import {news} from '../src/desk/tools/news.ts';
import {headline, plain} from '../src/desk/words.ts';
import {logOf, type ThreadLog} from '../src/pages/work.ts';
import {moneyProblems, problemsOf, pageShape, type Page} from '../src/pages/page.ts';
import {page, PAGE, READY} from './pages.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), {got, want});

// ---- a thread, a thing at a time
let n = 0;
const T0 = Date.parse('2026-12-28T10:00:00Z');
type Made = {items: {item: DeskItem; own: boolean}[]; runs: DeskRun[]; messages: DeskMessage[]};
const thread = () => {
	const t: Made = {items: [], runs: [], messages: []};
	const put = (type: string, more: object, own = true) => {
		const at = new Date(T0 + ++n * 1000).toISOString();
		const item = {id: `i${n}`, type, status: 'completed', startedAt: at, updatedAt: at, runId: t.runs.at(-1)!.id, parentItemId: null, ...more} as DeskItem;
		t.items.push({item, own});
		return item.id;
	};
	const self = {
		...t,
		run: (status = 'completed') => (t.runs.push({id: `r${t.runs.length + 1}`, status}), self),
		end: (status = 'completed') => ((t.runs.at(-1)!.status = status), self),
		you: (text: string, payload?: object, more: object = {}, message: object = {}) => {
			const id = `m${n + 1}`;
			t.messages.push({id, createdBy: 'user', ...(payload && {context: {records: [{kind: 't3tui', payload}]}}), ...message});
			put('user_message', {messageId: id, text, ...more});
			return self;
		},
		says: (text: string) => (put('assistant_message', {text}), self),
		calls: (toolName: string, input: unknown, more: object = {}, own = true) => (put('dynamic_tool', {toolName, input, ...more}, own), self),
		put: (type: string, more: object) => (put(type, more), self),
		last: () => t.items.at(-1)!.item.id,
	};
	return self;
};
const desk = (t: Made, p: {run: string; page?: Page} | null = null) => deskOf({...t, page: p && {page: p.page ?? PAGE, run: p.run, at: T0}, step: it => (it.type === 'command_execution' ? String(it['description']) : null)});
const ids = (needs: {id: string}[]) => needs.map(x => x.id).join();
const question = (id: string, text = 'Is it plugged in?') => ({id, kind: 'question', text, why: 'It holds up the test.'});
const ASK = `mcp__t3tui__${ask.name}`;
const NEWS = `t3tui.${news.name}`;

// ---- what speaks for and against a question
{
	const sides = {for: ['It is fast.'], against: ['It is untested.']};
	const asked = (more: object) => desk(thread().run('running').you('Go').calls(ASK, {...question('ship'), ...more})).needs[0]!.sides;
	const options = [{label: 'Yes'}, {label: 'Not yet'}];
	same('the agent can argue what it asks while it works', asked({options, sides}), sides);
	same('or leave it, and with no answer to argue there are no sides', [asked({options}), asked({sides})], [null, null]);
	const ended = thread().run().you('Go').says('It is.');
	const of = (p: Page) => desk(ended, {run: 'r1', page: p}).needs.map(n => n.sides !== null);
	const {sides: _, ...older} = PAGE.yours[0] as Extract<Page['yours'][number], {kind: 'decide'}>;
	same('the page argues its own, and one from before it could has none', [of(PAGE), of(page({yours: [older as Page['yours'][number], PAGE.yours[1]!]}))], [[true, false], [false, false]]);
}

// ---- the log, which the agent adds to while it works
{
	const TRY = 'mcp__t3tui__log_each_try_while_you_work';
	const JOBS = 't3tui.log_jobs_while_you_work';
	const attempt = (name: string, value: number) => ({figure: 'Time to rebuild', unit: 's', better: 'lower', tries: [{name, value, kept: true}]});
	const log: ThreadLog = {upTo: T0, unread: 0, entries: [{nr: 1, run: 'r1', at: T0, kind: 'job', text: 'Move the shop', state: 'next', note: null}]};
	const live = (t: Made, run: string | null) => deskOf({...t, page: run === null ? null : {page: PAGE, run, at: T0, log}});
	const shown = (d: Desk) => logOf(d.log.entries);
	const t = thread().run().you('Make it fast').says('It is.').run('running').you('Faster');
	same('while a turn goes on the log is the one from before', live(t, 'r1').log, log);
	t.calls(TRY, attempt('As it was', 250)).calls(JOBS, {jobs: [{job: 'Moved the shop', state: 'done', instead_of: 'Move the shop'}]}).calls(TRY, attempt('Cache on', 60), {status: 'running'});
	const d = live(t, 'r1');
	same('with what the agent puts in it, at once', [shown(d).climbs.map(c => c.tries.map(x => x.value)), shown(d).open.length, shown(d).over.map(j => j.text)], [[[250, 60]], 0, ['Moved the shop']]);
	same('which is no news, no step and nothing for you', [d.news.length, d.going?.steps.count, d.needs.length], [0, 0, 0]);
	same('not what a helper of its puts there, nor what was sent back', shown(live(thread().run('running').you('Go').calls(TRY, attempt('A', 1), {parentItemId: 'x'}).calls(TRY, {...attempt('B', 2), unit: '$'}, {status: 'failed'}), null)).climbs, []);
	same('a thread without a page yet has it too', shown(live(t, null)).climbs.length, 1);
	t.end('interrupted');
	same('and it stays when the turn is stopped, which writes no page', shown(live(t, 'r1')).climbs.length, 1);
	same('until the page of that turn, whose own log has it', live(t, 'r2').log, log);
}

// ---- what the agent takes back
{
	const BACK = 'mcp__t3tui__withdraw_question_while_you_work';
	const t = thread().run().you('Make it fast').says('It is.').run('running').calls(ASK, question('kit', 'Which kit?')).calls(ASK, question('deploy', 'Which server?'));
	same('two questions it asks as it works, beside the page’s own', ids(desk(t, {run: 'r1'}).needs), 'deploy,kit,plug');
	t.calls(BACK, {id: 'kit', because: 'Only the blue one is left'});
	const d = desk(t, {run: 'r1'});
	same('one it takes back is gone, and says why', [ids(d.needs), d.withdrawn.map(w => [w.text, w.because])], ['deploy,plug', [['Which kit?', 'Only the blue one is left']]]);
	same('one that isn’t there changes nothing', desk(t.calls(BACK, {id: 'plug', because: 'x'}), {run: 'r1'}).withdrawn.length, 1);
	const own = thread().run().you('Make it fast').says('It is.').run('running').calls(BACK, {id: 'deploy', because: 'x'});
	same('what the page asks isn’t its to take back, by whatever name', ids(desk(own, {run: 'r1'}).needs), 'deploy,plug');
	same('asked again it is there again', ids(desk(t.calls(ASK, question('kit', 'Which kit then?')), {run: 'r1'}).needs), 'kit,deploy,plug');
}

// ---- the page, and what you write after it
{
	const t = thread().run().you('Make it fast').says('It is.');
	const d = desk(t, {run: 'r1'});
	same('what the page has for you waits on you', [ids(d.needs), d.current, d.reply], ['deploy,plug', true, null]);
	const [deploy, plug] = d.needs;
	check('a decision is a question with its answers, and a deed an errand with its steps', deploy!.kind === 'question' && deploy!.options.length === 2 && !isErrand(deploy!) && isErrand(plug!) && plug!.how.length === 2, d.needs);
	t.run('running').you('> Shall I deploy it?\n\nYes', {answers: [{key: deploy!.key, text: 'Yes, deploy it'}]});
	const answered = desk(t, {run: 'r1'});
	same('an answer is to what it names, and leaves the rest waiting', [ids(answered.needs), ids(answered.passed), answered.yours?.text], ['plug', '', 'Yes, deploy it']);
	check('and the page is from before', !answered.current && answered.going?.byYou === true, answered);
	const older = thread().run().you('Go').says('Done.').run('running').you('> Deploy?\n\nYes', {answers: [{key: 'turn-item:x:0', text: 'Yes'}]});
	same('an answer from a t3tui that is older, to what that asked, is about all of it', [ids(desk(older, {run: 'r1'}).needs), ids(desk(older, {run: 'r1'}).passed)], ['', 'deploy,plug']);
	t.you('Never mind the board.');
	const moved = desk(t, {run: 'r1'});
	same('anything else you write is about all of it, which then no longer waits', [ids(moved.needs), ids(moved.passed)], ['', 'plug']);
	t.says('Both done.').end();
	const ended = desk(t, {run: 'r1'});
	same('a turn that has ended says what it came to until its page is there', [ended.reply?.text, ended.reply?.byYou, ended.current], ['Both done.', true, false]);
	const next = desk(t, {run: 'r2', page: READY});
	same('and the next page takes the place of all of it', [ids(next.needs), ids(next.passed), next.reply, next.current], ['', '', null, true]);
}
{
	const t = thread().run().you('Go').says('Done.').run('running').you('/compact').you('A note from another agent', undefined, {createdBy: 'agent'}).you('A check has finished', undefined, {}, {notification: {}});
	const d = desk(t, {run: 'r1'});
	same('a command, another agent and a finished check settle nothing', [ids(d.needs), d.going?.byYou], ['deploy,plug', false]);
	t.you('Wait', undefined, {status: 'cancelled'});
	same('nor does a message that never reached the agent', ids(desk(t, {run: 'r1'}).needs), 'deploy,plug');
	check('when you last wrote is told', wroteAt(desk(t, {run: 'r1'})) > T0);
}
{
	const t = thread().run().you('Go').says('One.').run().you('And?').says('Two.');
	const d = desk(t, {run: 'gone'});
	same('a page from a turn that was taken back isn’t this conversation’s', [d.page, d.needs, d.reply?.text], [null, [], 'Two.']);
	t.end('interrupted');
	const stopped = desk(t, {run: 'r1'});
	same('one you stopped has no reply, and leaves the page out of date', [stopped.reply, stopped.current, ids(stopped.passed)], [null, false, 'deploy,plug']);
}

// ---- while it works
{
	const t = thread().run().you('Go').says('Done.').run('running').you('More');
	t.calls(NEWS, {line: 'The seal leaks, not the hose'}).calls(NEWS, {line: 'It needs a [new seal](https://example.com)'}).calls(ASK, question('phone'));
	t.put('command_execution', {description: 'Measure the pressure'}).put('command_execution', {description: 'A helper’s own', parentItemId: 'x'}).put('command_execution', {description: 'Fit the seal'});
	const d = desk(t, {run: 'r1'});
	same('its news is there, oldest first', d.news.map(x => x.text), ['The seal leaks, not the hose', 'It needs a [new seal](https://example.com)']);
	same('its own steps, the newest first', [d.going?.steps.count, d.going?.steps.last.map(s => s.text)], [2, ['Fit the seal', 'Measure the pressure']]);
	same('what it asks waits on you at once', [ids(d.needs), ids(d.passed)], ['phone', 'deploy,plug']);
	t.calls(NEWS, {line: 'The hose leaks after all', instead_of: 'The seal leaks'});
	same('a line can take the place of another', desk(t, {run: 'r1'}).news.map(x => x.text), ['It needs a [new seal](https://example.com)', 'The hose leaks after all']);
	t.calls(ASK, question('phone', 'Is the phone plugged in now?'));
	same('asked again in other words it is one question', desk(t, {run: 'r1'}).needs.map(x => x.text), ['Is the phone plugged in now?']);
	t.says('All fixed.').end();
	const over = desk(t, {run: 'r1'});
	same('its news goes with the turn, and what it asked goes on waiting', [over.news.length, ids(over.needs)], [0, 'phone']);
	same('until the page of that turn is there', ids(desk(t, {run: 'r2', page: READY}).needs), '');
	const plugged = desk(t.run('running').you('Yes', {answers: [{key: over.needs[0]!.key, text: 'Yes'}]}), {run: 'r1'});
	same('it is answered like anything else', ids(plugged.needs), '');
}
{
	const t = thread().run('running').you('Go').calls('mcp__t3tui__tell_them_while_you_work', {kind: 'done', line: 'It works.'}).calls('t3tui.ask_them_while_you_work', question('old'));
	const d = desk(t);
	same('a turn that began before an update of t3tui has what it said with the tools it had', [d.news.map(x => x.text), ids(d.needs)], [['It works.'], 'old']);
	t.put('error', {status: 'failed', failure: {message: 'You’ve hit your limit'}}).end('failed');
	same('a failure is told', desk(t).news.map(x => [x.kind, x.text]), [['failed', 'You’ve hit your limit']]);
	t.run('failed').you('Again').put('error', {status: 'failed', failure: {message: 'Still at your limit'}});
	same('and only the last one, however often it has failed', desk(t).news.map(x => x.text), ['Still at your limit']);
	t.run('running').you('And now?');
	same('while it is at work again, none', desk(t).news, []);
	t.says('Now it works.').end();
	same('nor once it has worked', desk(t).news, []);
}
{
	const call = (more: object): DeskItem => ({id: `c${++n}`, type: 'dynamic_tool', status: 'completed', startedAt: null, updatedAt: '', toolName: ASK, input: question('q'), parentItemId: null, ...more});
	check('a call that failed on its way counts, since T3 has what was in it', entryOf(call({status: 'failed'}))?.type === 'ask');
	check('one the tools sent back doesn’t', entryOf(call({status: 'failed', input: {...question('q'), text: 'What is your password?'}})) === null);
	check('nor a subagent’s, a cancelled one, or another server’s', [{parentItemId: 'p'}, {status: 'cancelled'}, {toolName: `mcp__other__${ask.name}`}].every(m => entryOf(call(m)) === null));
	check('every agent’s way of naming a tool is known', ['mcp__t3tui__', 't3tui.', 't3tui:', 'mcp_t3tui_', 'T3TUI · '].every(p => TOOLS.every(t => deskTool(`${p}${t.name}`) === t)));
}
{
	const t = thread().run('running').you('Go').put('secret_request', {secretStatus: 'pending', label: 'Laptop password', reason: 'For sudo.'}).put('secret_request', {secretStatus: 'saved', label: 'Old', reason: ''});
	same('a secret T3 asks for waits, and one you gave doesn’t', desk(t).secrets.map(s => s.label), ['Laptop password']);
	const fork = thread().run().calls(ASK, question('there'), {}, false);
	same('what the thread a fork was made from asks is asked there', ids(desk(fork).needs), '');
}
{
	const d = desk(thread().run().you('Go').says('Done.'), {run: 'r1'});
	const at = wroteAt(d) + 1;
	same('what you dismiss is off the list', ids(withoutDismissed(d, [{id: 'plug', text: 'Plug the board in', at}]).needs), 'deploy');
	same('in other words too, until you next write', [ids(withoutDismissed(d, [{id: 'plug', text: 'Plug it in', at}]).needs), ids(withoutDismissed(d, [{id: 'plug', text: 'Plug it in', at: at - 2}]).needs)], ['deploy', 'deploy,plug']);
}

// ---- what a page may not say
{
	check('a made-up page fits the shape', pageShape.safeParse(PAGE).success && problemsOf(PAGE).length === 0 && problemsOf(READY).length === 0, [pageShape.safeParse(PAGE).error?.issues, problemsOf(PAGE)]);
	const wrong = (name: string, p: Page, says: string) => check(name, problemsOf(p).length === 1 && problemsOf(p)[0]!.includes(says), problemsOf(p));
	wrong('it can’t be ready to settle with something still yours to do', page({settle: {ready: true, until: null, why: 'All done.'}}), 'still theirs to do');
	wrong('what is yours is in the first row', page({layout: [['speed'], ['yours'], ['next'], ['how']]}), 'first row');
	wrong('every result has one place', page({layout: [['yours', 'speed'], ['next']]}), '"how" is missing');
	wrong('and only one', page({layout: [['yours', 'speed'], ['next', 'speed'], ['how']]}), 'twice');
	wrong('the layout names nothing else', page({layout: [['yours', 'speed'], ['next'], ['how'], ['news']]}), 'no result');
	check('money says whose it is', moneyProblems(page({answer: 'It costs $5.'}))[0]?.includes('whose money') === true, moneyProblems(page({answer: 'It costs $5.'})));
	check('but not in a command', moneyProblems(page({answer: 'Run `echo $1`.'})).length === 0);
	const table = {show: 'table' as const, id: 'speed', title: 'T', says: null, folded: false, columns: ['a', 'b'], rows: [['1']], pick: 3};
	const [deploy, plug] = PAGE.yours as [Extract<Page['yours'][number], {kind: 'decide'}>, Page['yours'][number]];
	check('sides are about an answer, so without any there are none', problemsOf(page({yours: [{...deploy, answers: []}, plug]})).join().includes('"deploy" has sides but no answers') && problemsOf(page({yours: [{...deploy, answers: [], sides: null}, plug]})).length === 0);
	check('a table adds up', problemsOf(page({results: [table, ...PAGE.results.slice(1)]})).length === 2, problemsOf(page({results: [table, ...PAGE.results.slice(1)]})));
}

// ---- words and money
same('Markdown as plain words', plain('**Yes**, [the map](https://x) is `fast`,\nand _it_ works.'), 'Yes, the map is fast, and it works.');
same('a message in one line', headline('Done. It is live on both of the servers now. More later.'), 'Done. It is live on both of the servers now.');
same('an amount that could be several countries’ is found', [unclearMoney('It is $4.53.'), unclearMoney('US$4.53 or AU$5'), unclearMoney('`$HOME`')], ['$4.53', null, null]);

process.exit(failures ? 1 : 0);
