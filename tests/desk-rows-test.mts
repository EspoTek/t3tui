// How the inbox, its lists and a message are laid out (src/ui/deskRows.ts): every
// row fits its column at any width, what doesn't fit is said and never just missing,
// and what the keys step through is what is on screen.
//   npx tsx tests/desk-rows-test.mts
import {EMPTY, type Desk, type Need, type Note, type Result, type Todo, type Turn} from '../src/desk/desk.ts';
import {deskAction, etaText, inboxRows, listRows, messageRows, resultRows, resultsRows, turnKey, widthOf} from '../src/ui/deskRows.ts';
import type {Row} from '../src/ui/rows.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail));
};
const text = (rows: Row[]) => rows.map(r => r.map(s => s.text).join(''));
const shown = (rows: Row[]) => text(rows).join('\n');

const NOW = new Date(2026, 11, 26, 18, 30).getTime();
const min = (n: number) => NOW - n * 60_000;
const note = (id: string, ago: number, more: Partial<Note> = {}): Note => ({id, kind: 'did', at: min(ago), text: `Finished the ${id} part of it, which took a while longer than anyone thought it would when this began`, detail: null, place: id, takenBack: null, ...more});
const turn = (id: string, ago: number, more: Partial<Turn> = {}): Turn => ({id, at: min(ago), yours: {text: `Do ${id} for me please, when you have the time for it`, at: min(ago + 3), place: `u-${id}`}, line: `The ${id} part is done, and it holds up under everything that was thrown at it today.`, answered: false, takenBack: null, reply: {text: `The ${id} part is done, and it holds up under everything that was thrown at it today. Nothing is committed.\n\nMore of it.`, at: min(ago), place: `a-${id}`}, going: false, notes: [], results: [], asked: [], ...more});
const twenty = Array.from({length: 20}, (_, i) => note(`n${i}`, 200 - i * 5));
const opts = {on: null, open: null, seenAt: 0, allNeeds: false, passedOpen: false};
const need = (id: string, kind: Need['kind'], more: Partial<Need> = {}): Need => ({id, key: id, kind, text: `Should the ${id} part of it go ahead before the other one has been measured?`, why: `Because ${id} holds up the rest.`, options: [], command: null, lookAt: null, turn: 'now', place: id, at: min(9), ...more});
const of = (d: Partial<Desk>): Desk => ({...EMPTY, ...d});
const five = [need('a', 'question'), need('b', 'action'), need('c', 'action'), need('d', 'question'), need('e', 'action')];
const old = [turn('t1', 900), turn('t2', 600, {line: null, reply: null, notes: [note('f', 600, {kind: 'failed', text: 'signed out'})]}), turn('t3', 500)];

// ---- the inbox -----------------------------------------------------------------------------
for (const w of [34, 45, 62, 100])
	for (const height of [5, 12, 30, 80])
		for (const seenAt of [0, min(140), NOW])
			for (const on of [null, 'turn:now', 'a', 'n3', 'turn:t1']) {
				const d = of({turns: [...old, turn('now', 0, {notes: [...twenty, note('日本語のテキスト', 1)]})], since: 3, needs: five, passed: [need('p', 'question')], needsAre: 'said'});
				const {rows, at, order} = inboxRows(d, w, height, NOW, {...opts, seenAt, on, passedOpen: on === null});
				const wide = rows.filter(r => widthOf(r) > w);
				const wrong = order.filter(id => !at.has(id) || at.get(id)!.from > at.get(id)!.to || at.get(id)!.to >= rows.length);
				if (wide.length || wrong.length) check(`the inbox at ${w}×${height}, seen ${seenAt}, on ${on}`, false, {wide: text(wide), wrong});
			}
check('it fits every width and height it was tried at', true);
{
	const d = of({turns: [...old, turn('now', 1, {notes: twenty})], since: 3, needs: five, needsAre: 'said', todo: [{text: 'Its own', state: 'open'}]});
	const {rows, at, order} = inboxRows(d, 50, 200, NOW, opts);
	const says = text(rows);
	const heads = says.filter(r => /^[A-Z][A-Z ]+[A-Z](\s|$)/.test(r)).map(r => r.trim().replace(/\s+/g, ' '));
	check('its latest message, what needs you, the news, and the turns before', heads.join() === 'ANSWER 18:29,NEEDS YOU 5,NEWS 20,EARLIER', heads);
	check('from top to bottom, the newest first', order.slice(0, 7).join() === 'turn:now,a,b,c,d,e,n19' && order.slice(-4).join() === 'n0,turn:t3,turn:t2,turn:t1', order);
	check('the latest says what you had asked, and how its whole reply opens', says[1]!.startsWith('“Do now for me please') && shown(rows).replace(/\s+/g, ' ').includes('thrown at it today. Nothing is committed.'), says.slice(0, 7));
	check('each line of the news is two rows at most, and each turn before it one', twenty.every(n => at.get(n.id)!.to - at.get(n.id)!.from === 1) && old.map(turnKey).every(k => at.get(k)!.from === at.get(k)!.to), [...at]);
	check('cut where it doesn’t fit, at the width it has', says[at.get('n0')!.to]!.includes('…') && widthOf(rows[at.get('n0')!.to]!) === 50, says[at.get('n0')!.to]);
	check('a turn that failed says how', says[at.get('turn:t2')!.from]!.startsWith('✗ The turn failed: signed out'), says[at.get('turn:t2')!.from]);
	check('what is the agent’s to do isn’t in it', !shown(rows).includes('Its own'));
	check('no line of it starts with a caret', !says.some(r => /^[❯›>]/.test(r)));
	const answered = inboxRows(of({turns: [turn('now', 1, {line: 'Yes, black is earth.', answered: true})], needsAre: 'said'}), 50, 40, NOW, opts);
	check('an answer the agent gave stands for the reply', text(answered.rows)[2]!.startsWith('↩ Yes, black is earth.') && text(answered.rows).at(-1)!.includes('Nothing needs you'), text(answered.rows));
	const itself = inboxRows(of({turns: [turn('now', 1, {yours: null})]}), 50, 40, NOW, opts);
	check('one the agent began by itself answers nothing of yours', text(itself.rows)[0]!.startsWith('LATEST') && !shown(itself.rows).includes('“'), text(itself.rows));
	const on = inboxRows(d, 50, 200, NOW, {...opts, on: 'n19'});
	const {from, to} = on.at.get('n19')!;
	check('the one you are on is there in full, and takes no row from the others', to > from && !text(on.rows).slice(from, to + 1).join('').includes('…') && twenty.slice(0, -1).every(n => on.at.get(n.id)!.to - on.at.get(n.id)!.from === 1), text(on.rows));
	const gone = inboxRows(of({turns: [turn('was', 90, {takenBack: {now: 'Another.'}}), turn('now', 1)], since: 1}), 50, 40, NOW, opts);
	check('one its agent took back is struck out', gone.rows[gone.at.get('turn:was')!.from]!.some(s => s.strikethrough && s.text.startsWith('The was part')), text(gone.rows));
}
{
	// After you write, what it said before is no answer to that, and nothing is lost.
	const d = of({turns: [...old, turn('now', 0, {line: null, reply: null, going: true})], since: 3, passed: five.slice(0, 2)});
	const {rows, order} = inboxRows(d, 50, 40, NOW, opts);
	check('while it works on what you wrote, nothing from before counts as the answer, or as waiting', !shown(rows).includes('ANSWER') && !shown(rows).includes('NEEDS YOU') && !shown(rows).includes('Nothing needs you'), text(rows));
	check('what it had asked is a line, and the messages before are there', shown(rows).includes('▸ 2 asked before you wrote') && order.join() === 'turn:t3,turn:t2,turn:t1', text(rows));
	check('which opens', inboxRows(d, 50, 40, NOW, {...opts, passedOpen: true}).order.slice(0, 2).join() === 'a,b');
	const failed = [1, 2, 3].map(i => turn(`f${i}`, 100 - i, {line: null, reply: null, notes: [note(`x${i}`, 100 - i, {kind: 'failed', text: 'You’ve hit your usage limit.'})]}));
	check('the same failure over and over is said once', inboxRows(of({turns: [...old, ...failed, turn('now', 0)], since: 6}), 50, 60, NOW, opts).order.join() === 'turn:now,turn:f3,turn:t3,turn:t2,turn:t1');
}

// ---- what needs you -----------------------------------------------------------------------
{
	const d = of({needs: five, needsAre: 'said'});
	const {rows} = inboxRows(d, 50, 200, NOW, opts);
	check('an errand says why under it, and a question leaves that to its prompt', shown(rows).includes('Because b holds') && !shown(rows).includes('Because a holds'), text(rows));
	check('and so does a command to run', !shown(inboxRows(of({needs: [need('x', 'action', {command: {text: 'ls', on: null}})]}), 50, 200, NOW, opts).rows).includes('Because x holds'));
	check('and an errand you are on does too', !shown(inboxRows(d, 50, 200, NOW, {...opts, on: 'b'}).rows).includes('Because b holds'));
	const crosses = rows.flatMap(r => r.flatMap(s => (s.link && s.text.trim() === '×' ? [deskAction(s.link)!] : [])));
	check('each can be dismissed at its end, and opened anywhere else', crosses.map(a => `${a.do}:${a.on}`).join() === 'dismiss:a,dismiss:b,dismiss:c,dismiss:d,dismiss:e' && rows[1]!.some(s => s.link && deskAction(s.link)!.do === 'answer'), crosses);
	const tight = inboxRows(d, 50, 13, NOW, opts);
	check('where they don’t all fit it says how many more', /▸ \d more/.test(shown(tight.rows)) && tight.order[0] === 'a', text(tight.rows));
	const all = inboxRows(d, 50, 13, NOW, {...opts, allNeeds: true});
	check('and a click brings them out', !/▸ \d more/.test(shown(all.rows)) && all.order.length === 5, all.order);
	const says = (x: Partial<Desk>) => inboxRows(of(x), 50, 12, NOW, opts);
	check('an agent that said so: nothing needs you', shown(says({needsAre: 'said'}).rows).includes('Nothing needs you'));
	check('one that didn’t: nothing is claimed', says({needsAre: 'unsaid'}).rows.length === 0 && says({}).rows.length === 0);
}

// ---- lists ----------------------------------------------------------------------------------
const todo: Todo[] = [{text: 'Measure the old one', state: 'done'}, {text: 'Lay out the supply so that it all stays under three millimetres tall', state: 'doing'}, {text: 'Plug the board in', state: 'open'}, {text: 'Find a programmer', state: 'open'}];
const untested = ['Anything on real hardware', 'USB at the top speed', 'Noise on the inputs'];
for (const w of [34, 45, 62])
	for (let most = 0; most <= 24; most++) {
		const rows = listRows({todo, untested}, w, most);
		if (rows.length > most || rows.some(r => widthOf(r) > w)) check(`lists in ${most} rows of ${w}`, false, text(rows));
		if (most >= 2 && !(shown(rows).includes('TO DO') && shown(rows).includes('NOT TESTED YET'))) check(`both lists named in ${most} rows of ${w}`, false, text(rows));
	}
check('the lists keep to the rows they are given, and both are always named', true);
{
	const rows = text(listRows({todo, untested}, 50, 24));
	check('what is done is only counted', rows[0]!.includes('1 done') && !rows.join().includes('Measure the old one'), rows);
	const some = text(listRows({todo, untested: [...untested, 'The range', 'The noise', 'The heat', 'The case']}, 50, 11));
	check('a list none of which fits says how many', text(listRows({todo: [{text: 'Copy the whole of it over to the server and then run the installer there as root', state: 'open'}], untested}, 26, 8)).some(r => /1 left/.test(r)), text(listRows({todo: [{text: 'Copy the whole of it over to the server and then run the installer there as root', state: 'open'}], untested}, 26, 8)));
	check('and what doesn’t fit', some.some(r => /\d more/.test(r)), some);
	check('in next to no room each is a line', JSON.stringify(text(listRows({todo, untested}, 40, 4)).map(r => r.replace(/\s+/g, ' ').trim())) === '["TO DO 3 left","NOT TESTED YET 3"]', text(listRows({todo, untested}, 40, 4)));
	check('nothing in them, nothing there', listRows({todo: [], untested: []}, 40, 20).length === 0);
}

// ---- results ------------------------------------------------------------------------------------
const chips: Result = {id: 'chips', turn: 'now', place: 'p1', at: min(5), title: 'Price of the chip', takeaway: 'The PY32 is a tenth of the price.', up: true, body: {form: 'table', columns: ['Chip', 'Price', 'Notes'], rows: [['ATXMEGA32A4U', '$4.53', 'today'], ['AT32F423', '$0.84', ''], ['PY32F071', '$0.41', '8-bit only at the top speed']], measure: {column: 1, better: 'lower', goal: 1}, picked: 2}, before: [['ATXMEGA32A4U', '$4.53', 'today'], ['AT32F423', '$0.94', ''], ['PY32F071', '$0.41', '']]};
const table: Result = {id: 'x', turn: 't1', place: 'p2', at: min(9), title: 'Where it is', takeaway: null, up: true, body: {form: 'table', columns: ['Machine', 'Build'], rows: [['mini', '`105`'], ['air', '**113**']], measure: null, picked: null}, before: null};
const withBody = (r: Result, more: Partial<Extract<Result['body'], {form: 'table'}>>): Result => ({...r, body: {...(r.body as Extract<Result['body'], {form: 'table'}>), ...more}});
const plain = {open: true, pinned: false, here: false, marked: true};
for (const w of [30, 48, 75, 140])
	for (const r of [chips, withBody(chips, {measure: null}), table, {...chips, body: {form: 'list', items: [{text: 'The button, which cut the question short every single time it was pressed', state: 'ready', note: 'Fixed, and not on your phone yet, since that needs the cable'}, {text: 'The map', state: 'yours', note: null}]}}, {...chips, body: {form: 'page', markdown: '1. Open the lid and **photograph** what is under it, from above.\n2. Close it.'}}, {...table, title: 'A very long title that says everything there is to say about this table and then goes on to say it again'}] as Result[])
		for (const open of [true, false]) {
			const rows = resultRows(r, w, {...plain, open});
			if (rows.some(x => widthOf(x) > w)) check(`a result ${w} wide`, false, text(rows.filter(x => widthOf(x) > w)));
		}
check('results fit every width they were tried at', true);
{
	const long = withBody({...chips, before: null}, {rows: [['✅ Map', '25 ms', ''], ['東京本店', '140 ms (median of 5 runs on the mini, spread 12 ms, cold cache)', ''], ['Scan', '1520 ms', '']], measure: {column: 1, better: 'lower', goal: null}, picked: null});
	for (const w of [30, 46, 60, 100]) {
		const rows = resultRows(long, w, plain);
		const bars = rows.filter(r => r.some(s => s.text.includes('▇')));
		const starts = bars.map(r => widthOf(r.slice(0, r.findIndex(s => s.text.includes('▇')))));
		check(`a long value leaves the bars their place, level, ${w} wide`, rows.every(r => widthOf(r) <= w) && (w < 46 || bars.length === 3) && new Set(starts).size <= 1, text(rows));
		check(`and is there in full under them, ${w} wide`, shown(rows).replace(/\s+/g, ' ').includes('spread 12 ms'), text(rows));
	}
	const change = withBody({...chips, before: null}, {columns: ['Way', 'Change'], rows: [['Map', '−62%'], ['Sort', '−8%'], ['Leave it', '0%']], measure: {column: 1, better: 'lower', goal: null}, picked: null});
	check('a real minus sign counts, so the star is on the right row', text(resultRows(change, 60, plain)).some(r => r.startsWith('★ Map')), text(resultRows(change, 60, plain)));
}
{
	const rows = resultRows(chips, 80, plain);
	const all = shown(rows);
	check('bars, with the goal, the best and the one picked', all.includes('▇') && all.includes('┊') && all.includes('◆ PY32F071') && all.includes('goal 1'), all);
	check('and what each was, once it has changed', all.includes('$0.84 (was $0.94)') && !all.includes('$4.53 (was'), all);
	check('until you have seen it', !shown(resultRows(chips, 80, {...plain, marked: false})).includes('(was'));
	const folded = text(resultRows(chips, 80, {...plain, open: false}));
	check('folded it is a line that still says what it came to', folded.length === 1 && folded[0]!.includes('a tenth of the price'), folded);
	const links = new Set(rows.flatMap(r => r.flatMap(s => (s.link ? [s.link] : []))));
	check('a click on its name folds it, and one on the pin pins it', JSON.stringify([...links].map(deskAction).map(a => a!.do).sort()) === '["fold","pin"]', [...links]);
	const both = resultsRows([chips, table], 80, {on: null, seenAt: 0, opened: () => true, pinned: x => x === table});
	check('several are one under the other, and a pinned one says so', text(both.rows).filter(r => r.trimEnd().endsWith('pinned')).length === 1 && text(both.rows)[both.at.get('result:x')!.from]!.includes('Where it is'), text(both.rows));
	const picked = shown(resultRows(withBody(chips, {measure: null}), 80, plain));
	check('the one it recommends is marked in a comparison', picked.includes('◆ PY32F071') && picked.includes('picked'), picked);
	const list = shown(resultRows({...chips, body: {form: 'list', items: [{text: 'The button', state: 'ready', note: 'not on your phone yet'}, {text: 'The map', state: 'dropped', note: null}]}}, 80, plain));
	check('a list of yours says where each stands', list.includes('◪ The button') && list.includes('not on your phone yet') && list.includes('– The map'), list);
}

// ---- one message ------------------------------------------------------------------------------
{
	const state = {on: null, seenAt: 0, now: NOW, pinned: () => false, opened: () => false};
	const whole = turn('now', 1, {notes: [note('n1', 20, {text: 'Found the cause.', detail: 'It was the **fuse**.'}), note('n2', 5, {text: 'Fixed it.'})], results: [chips], asked: [{question: 'Which one?', answer: 'The **left** one'}]});
	for (const w of [30, 48, 75, 140]) {
		const {rows} = messageRows(whole, [table], w, state);
		if (rows.some(r => widthOf(r) > w)) check(`a message ${w} wide`, false, text(rows.filter(r => widthOf(r) > w)));
	}
	const {rows, at} = messageRows(whole, [table], 80, state);
	const order = ['The now part is done', 'More of it.', 'Price of the chip', '▇', 'Which one?', '→ The left one', 'Fixed it.', 'Found the cause.', 'It was the fuse.', 'Where it is'].map(x => shown(rows).indexOf(x));
	check('a message is its reply, its results, what you were asked, and its news in full, newest first', order.every((x, i) => x > (order[i - 1] ?? -1)), {order, rows: text(rows)});
	check('what it took back is said before all of it', text(messageRows({...whole, takenBack: {now: 'It was the relay.'}}, [], 80, state).rows)[0]!.includes('Now: It was the relay.'));
	check('and one from an earlier message is a line, and no more', text(rows).at(-1)!.startsWith('▸ Where it is') && !shown(rows).includes('113'), text(rows).at(-1));
	check('which opens', shown(messageRows(whole, [table], 80, {...state, opened: () => true}).rows).includes('113'));
	check('each note is where the line you are on leads', text(rows)[at.get('n1')!.from]!.includes('Found the cause.') && text(rows)[at.get('result:chips')!.from]!.includes('Price of the chip'), [...at]);
	check('a result you pinned is over it, and not in it as well', !shown(messageRows(whole, [], 80, {...state, pinned: () => true}).rows).includes('Price of the chip'));
	const sent = shown(messageRows({...whole, notes: [note('m', 3, {kind: 'sent', text: 'Close that page.', detail: 'Close that page. **You** don’t need it.'})]}, [], 80, state).rows);
	check('a message it sent you while it worked is there once, whole', sent.split('Close that page.').length === 2 && sent.includes('You don’t need it.'), sent);
	const going = text(messageRows({...whole, reply: null, line: null, going: true, results: [], asked: []}, [], 80, state).rows);
	check('one still going on is what it has told you so far', going[0]!.includes('Fixed it.') && !going.join().includes('On the way'), going);
}
check('a link that isn’t the desk’s is left alone', deskAction('https://example.com') === null && deskAction('/a/b.ts:3') === null);

// ---- when it is done --------------------------------------------------------------------------------
const eta = (finish: number, first: number, over = false) => etaText({finish, first, at: NOW, over}, NOW);
check('when it expects to finish', eta(NOW + 60 * 60_000, NOW + 60 * 60_000)?.text === 'done about 19:30' && !eta(NOW + 60 * 60_000, NOW + 60 * 60_000)!.late);
check('and how far that has slipped', eta(NOW + 60 * 60_000, NOW)?.text === 'done about 19:30, 1h 0m later than it first said' && eta(NOW + 60 * 60_000, NOW)!.late, eta(NOW + 60 * 60_000, NOW));
check('or that it is past', eta(NOW - 60_000, NOW - 60_000)?.text === 'was due 18:29');
check('but not in a later turn than the one it was given in', eta(NOW - 60_000, NOW - 60_000, true) === null && eta(NOW + 60_000, NOW + 60_000, true) !== null);

process.exit(failures ? 1 : 0);
