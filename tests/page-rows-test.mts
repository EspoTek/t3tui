// How a page is drawn (src/ui/pageRows.ts): what is on top whatever the page says, each
// form a result can take, side by side where there is room, and nothing wider than the
// pane. Only rows; no terminal.
//   npx tsx tests/page-rows-test.mts
import {EMPTY, type Desk, type Need} from '../src/desk/desk.ts';
import type {Page, PageResult} from '../src/pages/page.ts';
import {copy} from '../src/ui/copy.ts';
import type {Standing} from '../src/ui/model.ts';
import {sidesRows} from '../src/ui/sidesRows.ts';
import {deskAction, foldKey, pageRows, standingText, widthOf, workRows, type PageLook} from '../src/ui/pageRows.ts';
import type {Row} from '../src/ui/rows.ts';
import {page, PAGE, READY} from './pages.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `\n${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
};
const NOW = Date.now();
const text = (rows: Row[]) => rows.map(r => r.map(s => s.text).join('').trimEnd()).join('\n');
const needs: Need[] = [
	{key: 'page:deploy', id: 'deploy', kind: 'question', text: 'Shall I deploy it?', why: 'It passed on **both** servers.', options: [{label: 'Yes, deploy it', detail: null}, {label: 'Not yet', detail: null}], sides: {for: ['It passed on **both** servers.', 'It is 40 times as fast.'], against: ['The night shift is packing until 22:00.']}, command: null, place: null, how: []},
	{key: 'page:plug', id: 'plug', kind: 'action', text: 'Plug the board in', why: null, options: [], sides: null, command: null, place: null, how: ['Use the left socket.', 'The light turns green.']},
];
const desk = (more: Partial<Desk> = {}): Desk => ({...EMPTY, page: {page: PAGE, run: 'r1', at: NOW}, current: true, needs, ...more});
const look = (more: Partial<PageLook> = {}): PageLook => ({desk: desk(), standing: {look: 'yours', count: 2}, problem: null, on: null, asked: new Set(), argued: null, opened: new Set(), passedOpen: false, now: NOW, settleKey: 'cmd+s', ...more});
const falling = (s: string, ...x: string[]) => x.map(y => s.indexOf(y)).every((n, i, all) => n > (all[i - 1] ?? -1));

// ---- from the top
{
	const {rows, at, order} = pageRows(look(), 140);
	const s = text(rows);
	check('how it stands, the answer, what is yours, and then the results', falling(s, '2 FOR YOU', 'The new version waits for your yes.', 'The scan is fast now', 'Shall I deploy it?', 'Plug the board in', 'What happens next', '▸ How it works'), s);
	check('a result stands beside what is yours where the page puts it', s.split('\n').some(l => l.includes('Shall I deploy it?') && l.includes('How long a scan takes')), s);
	check('and under it in a narrow window', falling(text(pageRows(look(), 70).rows), 'Plug the board in', 'How long a scan takes'));
	check('each step of a deed is there, and each answer to a question', ['1. Use the left socket.', '2. The light turns green.', '○ Yes, deploy it', '○ Not yet'].every(x => s.includes(x)), s);
	const asked = text(pageRows(look({asked: new Set(['page:deploy'])}), 140).rows);
	check('but not while the prompt below has them', !asked.includes('○ Yes, deploy it') && asked.includes('Shall I deploy it?'), asked);
	check('what speaks for and against an answer is with the question', ['For and against “Yes, deploy it”:', '+ It passed on both servers.', '− The night shift is packing'].every(x => s.includes(x)), s);
	const argued = text(pageRows(look({argued: 'page:deploy'}), 140).rows);
	check('but not while it is argued over the page', !argued.includes('For and against') && !argued.includes('night shift') && argued.includes('Shall I deploy it?'), argued);
	check('what is folded is its title', !s.includes('It keeps a map'), s);
	check('and all of it once opened', text(pageRows(look({opened: new Set(['how'])}), 140).rows).includes('It keeps a map of the parcels.'));
	check('the way through it is what is yours, then what is folded', order.join() === `page:deploy,page:plug,${foldKey('how')}` && order.every(k => at.get(k)!.to >= at.get(k)!.from), order);
	check('and each is where it says', text(rows.slice(at.get('page:plug')!.from, at.get('page:plug')!.from + 1)).includes('Plug the board in') && text(rows.slice(at.get(foldKey('how'))!.from, at.get(foldKey('how'))!.from + 1)).includes('How it works'), [...at]);
	for (const w of [36, 60, 90, 140, 200]) check(`nothing is wider than ${w} columns`, pageRows(look({opened: new Set(['how'])}), w).rows.every(r => widthOf(r) <= w), pageRows(look(), w).rows.map(widthOf));
	const links = rows.flatMap(r => r.flatMap(x => (x.link ? [deskAction(x.link)] : [])));
	check('a click answers, does, dismisses and unfolds', [['answer', 'page:deploy'], ['dismiss', 'page:deploy'], ['done', 'page:plug'], ['fold', 'how']].every(([what, on]) => links.some(a => a !== null && a.do === what && a.on === on)) && !links.some(a => a !== null && a.do === 'done' && a.on === 'page:deploy'), links);
}
{
	const s = text(pageRows(look({desk: desk({page: {page: READY, run: 'r1', at: NOW}, needs: []}), standing: {look: 'ready'}}), 120).rows);
	check('one you can settle says so, with the key that does', falling(s, 'READY TO SETTLE', 'It is live, and nothing is running.', 'cmd+s settles it'), s);
	const names = (['ready', 'yours', 'later', 'writing'] as const).map(l => standingText({look: l, count: 3, until: '13:30'} as Standing));
	check('every way it can stand has its words', names.join() === 'Ready to settle,3 for you,Not yet: 13:30,Just finished' && standingText({look: 'later', until: null}) === 'Not yet', names);
	const line = (s: string, x: string) => s.split('\n').findIndex(l => l.includes(x));
	check('what you had asked is right over the answer', line(s, copy.page.asked('Is the scan fast now?')) === line(s, 'The scan is fast now') - 1, s);
	const {asked: _, ...older} = READY;
	const quiet = [page({asked: null}), older as Page].map(p => text(pageRows(look({desk: desk({page: {page: p, run: 'r1', at: NOW}})}), 120).rows));
	check('and nothing is when you asked nothing, or the page is from before it was said', quiet.every(q => !q.includes('You asked') && q.includes('The scan is fast now')), quiet[1]);
	const wrong = text(pageRows(look({desk: desk({page: {page: page({corrected: [{was: 'It takes a minute', now: 'It takes **an hour**'}]}), run: 'r1', at: NOW}})}), 120).rows);
	check('what it takes back is under the answer', falling(wrong, 'The scan is fast now', '✗ It takes a minute', 'It takes an hour', 'Shall I deploy it?'), wrong);
}

// ---- the two sides of a question, over the page
{
	const [deploy, plug] = needs as [Need, Need];
	const rows = sidesRows(deploy, 160)!;
	const s = text(rows);
	const at = (x: string) => Math.max(...s.split('\n').map(l => l.indexOf(x)));
	check('the angel says what speaks for it, at the left, and the devil what speaks against it', s.includes('“Yes, deploy it”') && at('It passed on both servers.') < at('AGAINST') && at('FOR') < at('AGAINST') && at('The night shift') > at('AGAINST') - 5, s);
	for (const w of [103, 114, 127, 171, 240]) check(`and they fill ${w} columns`, sidesRows(deploy, w)!.every(r => widthOf(r) >= w - 1 && widthOf(r) <= w), sidesRows(deploy, w)!.map(widthOf));
	check('a click on what they say goes to the question', rows.flat().filter(x => !x.chrome && x.text.trim() && x.link).every(x => deskAction(x.link!)?.on === 'page:deploy') && rows.flat().some(x => x.link), rows);
	check('all of it is there when it is long, with the two still on their feet', (r => r.length > rows.length && text(r).split('gate').length === 5 && r.at(-1)!.length > 5)(sidesRows({...deploy, sides: {for: [], against: Array.from({length: 4}, () => 'A long one about the parcels that are still waiting in the far corner behind the gate')}}, 131)!));
	check('one with nothing to say says so', text(sidesRows({...deploy, sides: {for: ['It is fast.'], against: []}}, 160)!).includes(copy.desk.noArgument.against));
	check('there are none where there is no room, or nothing to argue', [sidesRows(deploy, 102), sidesRows(plug, 160), sidesRows({...deploy, sides: {for: [], against: []}}, 160)].every(r => r === null));
}

// ---- what isn't from the page
{
	const asked: Need = {...needs[1]!, key: 'i1:0', id: 'phone', text: 'Plug the phone in', how: [], place: 'i1'};
	const s = text(pageRows(look({desk: desk({page: {page: READY, run: 'r1', at: NOW}, needs: [asked], secrets: [{key: 'c', label: 'Laptop password', reason: 'For sudo.', place: 'c', at: NOW}]})}), 120).rows);
	check('what came up since goes over the results, though the page has no place for it', falling(s, 'The scan is fast now', 'Laptop password', 'Plug the phone in', 'How long a scan takes'), s);
	const passed = desk({needs: [], passed: needs, going: {run: 'r2', byYou: true, steps: {count: 0, last: []}}, current: false});
	const shut = text(pageRows(look({desk: passed, standing: null}), 120).rows);
	check('while it works the page is the one from before, and says so', falling(shut, 'until this turn ends', 'The scan is fast now', copy.page.passed(2)) && !shut.includes('Shall I deploy it?'), shut);
	check('and what it asked before you wrote opens', text(pageRows(look({desk: passed, standing: null, passedOpen: true}), 120).rows).includes('Shall I deploy it?'));
	const reply = text(pageRows(look({desk: desk({current: false, needs: [], reply: {run: 'r2', text: 'It is **live**.\n\nAll of it.', at: NOW, byYou: true}}), standing: {look: 'writing'}}), 120).rows);
	check('a turn of yours that has just ended has its reply until its page is there', falling(reply, 'JUST FINISHED', 'It is live.', 'All of it.') && !reply.includes('The scan is fast now'), reply);
	const alone = text(pageRows(look({desk: desk({current: false, reply: {run: 'r2', text: 'Still waiting.', at: NOW, byYou: false}})}), 120).rows);
	check('one it began by itself leaves the page as it is', alone.includes('The scan is fast now') && !alone.includes('Still waiting.'), alone);
	const failed = text(pageRows(look({problem: 'No page for the last turn: out of quota', desk: desk({news: [{id: 'e', kind: 'failed', at: NOW, text: 'It broke', place: 'e'}, {id: 'p', kind: 'made', at: NOW, text: 'The chart', place: 'p', link: 'https://x'}]})}), 120).rows);
	const wordy = pageRows(look({desk: desk({news: [{id: 'e', kind: 'failed', at: NOW, text: `It broke. ${'See the details. '.repeat(60)}`, place: 'e'}]})}), 80).rows;
	check('a failure that goes on and on is cut short', text(wordy).includes('It broke.') && text(wordy).split('\n').findIndex(l => l.includes('The scan is fast now')) < 9, text(wordy));
	check('a turn that failed, and a page that couldn’t be written, are told first', falling(failed, 'out of quota', 'It broke', 'The scan is fast now', '↗ The chart'), failed);
}

// ---- the forms
{
	const one = (r: PageResult, w = 80) => text(pageRows(look({desk: desk({page: {page: page({yours: [], results: [r], layout: [[r.id]]}), run: 'r', at: NOW}, needs: []})}), w).rows);
	const base = {id: 'x', title: 'Title', says: 'What it comes to.', folded: false};
	const figures = one({...base, show: 'numbers', items: [{value: 'US$14.31', what: 'paid'}, {value: '5 of 5', what: 'tests passed'}]});
	check('figures are side by side over what they count', figures.split('\n').some(l => l.includes('US$14.31') && l.includes('5 of 5')) && falling(figures, '5 of 5', 'tests passed', 'What it comes to.'), figures);
	const table = one({...base, show: 'table', columns: ['Kit', 'Price'], rows: [['[A kit](https://a)', 'US$5'], ['Another', 'US$9']], pick: 1});
	check('a table has its pick marked', falling(table, 'What it comes to.', 'Kit', 'A kit', '◆ Another', '◆ picked'), table);
	const bars = one({...base, show: 'bars', unit: 'ms', better: 'lower', bars: [{name: 'Map', value: 25, note: null}, {name: 'Scan', value: 1520, note: 'as it was'}]});
	const length = (name: string) => (bars.split('\n').find(l => l.includes(name))!.match(/▇/g) ?? []).length;
	check('bars are as long as their numbers, the best one starred', length('Map') === 1 && length('Scan') > 30 && bars.includes('★ Map') && bars.includes('as it was') && bars.includes('1520 ms'), bars);
	const list = one({...base, show: 'list', items: [{text: 'One', state: 'done', note: null}, {text: 'Two', state: 'yours', note: 'at home'}, {text: 'Three', state: 'problem', note: null}]});
	check('a list says how each stands', ['☑ One', '◆ Two', '  at home', '! Three'].every(x => list.includes(x)), list);
	const times = one({...base, show: 'times', items: [{when: '10:15', text: 'It is published', state: 'now'}, {when: 'after that', text: 'You try it', state: 'yours'}]});
	check('times are in line', /● 10:15 {6,}It is published\n◆ after that {2}You try it/.test(times), times);
	const open = one({...base, show: 'open', items: [{name: 'The preview', url: 'https://x', note: 'private'}]});
	check('and what there is to open is a link', falling(open, '↗ The preview', 'private') && pageRows(look({desk: desk({page: {page: page({yours: [], results: [{...base, show: 'open', items: [{name: 'The preview', url: 'https://x', note: null}]}], layout: [['x']]}), run: 'r', at: NOW}, needs: []})}), 80).rows.flat().some(s => s.link === 'https://x'), open);
	const words = one({id: 'x', title: 'Title', folded: false, show: 'text', markdown: 'Is it on? Then **stop**.\n\n```sh\necho 1\n\necho 2\n```\n\n- a\n- b'});
	check('text is Markdown, with no band of its own', ['Is it on? Then stop.', 'echo 1', 'echo 2', '• a'].every(x => words.includes(x)) && !words.includes('QUESTION'), words);
}

// ---- while it works
{
	const going = desk({going: {run: 'r2', byYou: true, steps: {count: 12, last: [{id: 'a', text: 'Fit the seal'}, {id: 'b', text: 'Measure the pressure'}]}}, news: [{id: 'n1', kind: 'news', at: NOW - 1000, text: 'The seal leaks', place: 'n1'}, {id: 'n2', kind: 'news', at: NOW, text: 'It needs a [new seal](https://x)', place: 'n2'}]});
	const rows = workRows(going, 'Fixing…', NOW - 65_000, NOW, '*', 70, false);
	const s = text(rows);
	check('what it is at, its steps and its news, the newest first', falling(s, '* Fixing… (1m 5s)', '12 steps', 'Fit the seal', 'Measure the pressure', 'It needs a new seal', 'The seal leaks'), s);
	check('in as many rows whatever it is doing', workRows({...going, going: {...going.going!, steps: {count: 0, last: []}}}, 'Fixing…', NOW, NOW, '*', 70, false).length === rows.length);
	check('in a short window it is its last step', workRows(going, 'Fixing…', NOW, NOW, '*', 70, true).length === rows.length - 3);
	check('and nothing is wider than its place', rows.every(r => widthOf(r) <= 70));
	check('nothing at all when it isn’t at work', workRows(desk(), '', NOW, NOW, '*', 70, false).length === 0);
}

process.exit(failures ? 1 : 0);
