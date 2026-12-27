// How news, lists and results are laid out (src/ui/deskRows.ts): every row fits
// its column at any width, what doesn't fit is said and never just missing, and
// what the keys step through is what is on screen.
//   npx tsx tests/desk-rows-test.mts
import {EMPTY, type Desk, type Need, type News, type Result, type Todo} from '../src/desk/desk.ts';
import {REPLY, deskAction, etaText, listRows, newsRows, resultRows, widthOf} from '../src/ui/deskRows.ts';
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
const news = (id: string, ago: number, more: Partial<News> = {}): News => ({id, kind: 'did', at: min(ago), text: `Finished the ${id} part of it, which took a while longer than anyone thought it would when this began`, detail: null, place: id, ...more});
const twenty = Array.from({length: 20}, (_, i) => news(`n${i}`, 200 - i * 5));
const opts = {on: null, seenAt: 0, earlier: false, allNeeds: false};

// ---- what needs you, and the news -----------------------------------------------------------
const need = (id: string, kind: Need['kind'], more: Partial<Need> = {}): Need => ({id, key: id, kind, text: `Should the ${id} part of it go ahead before the other one has been measured?`, why: `Because ${id} holds up the rest.`, options: [], command: null, place: id, at: min(9), ...more});
const of = (d: Partial<Desk>): Desk => ({...EMPTY, ...d});
const five = [need('a', 'question'), need('b', 'action'), need('c', 'action'), need('d', 'question'), need('e', 'action')];
for (const w of [34, 45, 62, 100])
	for (const height of [5, 12, 30, 80])
		for (const seenAt of [0, min(140), NOW]) {
			const d = of({news: [...twenty, news('日本語のテキスト', 1), news('q', 0, {kind: 'answer', detail: 'Yes, but only after the other one'})], needs: five, needsAre: 'unsaid'});
			const {rows, at, order} = newsRows(d, w, height, NOW, {...opts, seenAt});
			const wide = rows.filter(r => widthOf(r) > w);
			const wrong = order.filter(id => !at.has(id) || at.get(id)!.from > at.get(id)!.to || at.get(id)!.to >= rows.length);
			if (wide.length || wrong.length) check(`the column at ${w}×${height}, seen ${seenAt}`, false, {wide: text(wide), wrong});
		}
check('it fits every width and height it was tried at', true);
{
	const d = of({news: twenty, needs: five, needsAre: 'said', todo: [{text: 'Its own', state: 'open'}]});
	const {rows, order} = newsRows(d, 50, 200, NOW, opts);
	check('what needs you is first, then the newest', order.slice(0, 6).join() === 'a,b,c,d,e,n19' && order.at(-1) === 'n0', order);
	check('counted, and without what is the agent’s to do', text(rows)[0]!.includes('NEEDS YOU') && text(rows)[0]!.trimEnd().endsWith('5') && !shown(rows).includes('Its own'), text(rows)[0]);
	check('an errand says why under it, and a question leaves that to its prompt', shown(rows).includes('Because b holds') && !shown(rows).includes('Because a holds'), text(rows));
	check('and so does a command to run', !shown(newsRows(of({needs: [need('x', 'action', {command: {text: 'sudo true', on: null}})]}), 50, 200, NOW, opts).rows).includes('Because x holds'));
	check('and going to a question shows it', shown(newsRows(d, 50, 200, NOW, {...opts, on: 'a'}).rows).includes('Because a holds'));
	const actions = rows.flatMap(r => r.flatMap(s => (s.link && ['answer', 'done'].includes(s.text) ? [`${deskAction(s.link)!.do}:${s.text}`] : [])));
	check('each ends in what a click does, which is to go to its prompt', actions.join() === 'answer:answer,answer:done,answer:done,answer:answer,answer:done', actions);
	const tight = newsRows(d, 50, 13, NOW, opts);
	check('where they don’t all fit it says how many more', /▸ \d more/.test(shown(tight.rows)) && tight.order[0] === 'a', text(tight.rows));
	const all = newsRows(d, 50, 13, NOW, {...opts, allNeeds: true});
	check('and a click brings them out', !/▸ \d more/.test(shown(all.rows)) && all.order.filter(k => !k.startsWith('n')).length === 5, all.order);
}
{
	const says = (d: Partial<Desk>) => newsRows(of(d), 50, 12, NOW, opts);
	check('an agent that said so: nothing needs you', shown(says({needsAre: 'said'}).rows).includes('Nothing needs you'));
	check('nothing is said of a thread that has nothing to say yet', says({}).rows.length === 0, text(says({}).rows));
	const unsaid = says({needsAre: 'unsaid'});
	check('one that ended its turn without saying: that, and the way to its reply', !shown(unsaid.rows).includes('Nothing needs you') && shown(unsaid.rows).includes('didn’t say') && unsaid.order.join() === REPLY, text(unsaid.rows));
	const old = says({needsAre: 'unsaid', needs: [need('a', 'question')]});
	check('also under what it said before', old.order.join() === `a,${REPLY}` && shown(old.rows).includes('didn’t say'), text(old.rows));
}
{
	const answer = {text: 'Yes, **black is earth**: the loose black wire beside the red and yellow, not the one that comes out of the thick black cable, which is the antenna.', asked: 'Which colour is earth? Black? I have the meter in my other hand and it is getting dark', at: min(1), place: 'c', reply: 'a', filed: false};
	const d = of({answer, news: twenty, needs: five, needsAre: 'said'});
	const {rows, order} = newsRows(d, 50, 60, NOW, opts);
	const says = text(rows);
	check('the answer to what you asked is over everything else', says[0]!.startsWith('ANSWER') && says[1]!.startsWith('Which colour is earth?') && says[2]!.startsWith('Yes, black is earth') && order.slice(0, 2).join() === `${REPLY},a`, says.slice(0, 9));
	check('whole, with what you asked in one line', shown(rows).replace(/\s+/g, ' ').includes('which is the antenna.') && says.findIndex(r => r.startsWith('NEEDS YOU')) === says.indexOf('') + 1, says.slice(0, 9));
	for (const w of [34, 50, 90]) for (const h of [6, 12, 40]) {
		const l = newsRows(d, w, h, NOW, opts);
		if (l.rows.some(r => widthOf(r) > w) || l.order.some(k => !l.at.has(k) || l.at.get(k)!.to >= l.rows.length)) check(`the answer at ${w}×${h}`, false, text(l.rows));
	}
	check('and in a small window what needs you is still there', shown(newsRows(d, 50, 12, NOW, opts).rows).includes('NEEDS YOU'));
	const alone = newsRows(of({answer, needsAre: 'said'}), 50, 40, NOW, opts);
	check('with nothing else, that nothing needs you is under it', text(alone.rows).at(-1)!.includes('Nothing needs you'), text(alone.rows));
	check('there is one way to the reply, also when the agent didn’t say what it needs', newsRows(of({answer, needsAre: 'unsaid'}), 50, 40, NOW, opts).order.join() === REPLY);
}
{
	const {rows, at} = newsRows(of({news: twenty}), 50, 12, NOW, opts);
	check('each message of the news is one line', twenty.every(n => at.get(n.id)!.from === at.get(n.id)!.to), [...at]);
	check('cut where it doesn’t fit, at the width it has', text(rows)[at.get('n0')!.from]!.includes('…') && widthOf(rows[at.get('n0')!.from]!) === 50, text(rows)[at.get('n0')!.from]);
	const on = newsRows(of({news: twenty}), 50, 12, NOW, {...opts, on: 'n19'});
	const {from, to} = on.at.get('n19')!;
	check('the one you are on is there in full', to > from && !text(on.rows).slice(from, to + 1).join('').includes('…'), text(on.rows));
	check('and takes no row from the others', twenty.slice(0, -1).every(n => on.at.get(n.id)!.from === on.at.get(n.id)!.to), [...on.at]);
}
{
	const seen = newsRows(of({news: twenty}), 50, 80, NOW, {...opts, seenAt: NOW});
	check('what you have seen folds into one line, however much room there is', seen.order.length === 0 && shown(seen.rows).includes('▸ 20 earlier'), text(seen.rows));
	const open = newsRows(of({news: twenty}), 50, 12, NOW, {...opts, seenAt: NOW, earlier: true});
	check('and opens', open.order.length === 20 && shown(open.rows).includes('▾ 20 earlier'), open.order);
	const mixed = newsRows(of({news: twenty}), 50, 12, NOW, {...opts, seenAt: min(125)});
	check('what you haven’t is counted', text(mixed.rows).find(r => r.startsWith('NEWS'))!.trimEnd().endsWith('4') && mixed.order.length === 4, text(mixed.rows));
	check('no line of it starts with a caret', !text(newsRows(of({news: [news('q', 0, {kind: 'answer', detail: 'Yes'})]}), 50, 12, NOW, opts).rows).some(r => /^[❯›>]/.test(r)));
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
const chips: Result = {id: 'tool:chips', place: 'p1', at: min(5), title: 'Price of the chip', takeaway: 'The PY32 is a tenth of the price.', columns: ['Chip', 'Price', 'Notes'], rows: [['ATXMEGA32A4U', '$4.53', 'today'], ['AT32F423', '$0.84', ''], ['PY32F071', '$0.41', '8-bit only at the top speed']], measure: {column: 1, better: 'lower', goal: 1, picked: 2}, before: [['ATXMEGA32A4U', '$4.53', 'today'], ['AT32F423', '$0.94', ''], ['PY32F071', '$0.41', '']]};
const table: Result = {id: 'reply:x', place: 'p2', at: min(9), title: 'Where it is', takeaway: null, columns: ['Machine', 'Build'], rows: [['mini', '`105`'], ['air', '**113**']], measure: null, before: null};
const plain = {pinned: () => false, folded: () => false, on: null, seenAt: 0};
for (const w of [30, 48, 75, 140])
	for (const r of [chips, {...chips, measure: null}, table, {...table, title: null}, {...table, title: 'A very long title that says everything there is to say about this table and then goes on to say it again'}])
		for (const folded of [true, false]) {
			const {rows} = resultRows([r], w, {...plain, folded: () => folded});
			if (rows.some(x => widthOf(x) > w)) check(`a result ${w} wide`, false, text(rows.filter(x => widthOf(x) > w)));
		}
check('results fit every width they were tried at', true);
{
	const long: Result = {...chips, before: null, rows: [['✅ Map', '25 ms', ''], ['東京本店', '140 ms (median of 5 runs on the mini, spread 12 ms, cold cache)', ''], ['Scan', '1520 ms', '']], measure: {column: 1, better: 'lower', goal: null, picked: null}};
	for (const w of [30, 46, 60, 100]) {
		const {rows} = resultRows([long], w, plain);
		const bars = rows.filter(r => r.some(s => s.text.includes('▇')));
		const starts = bars.map(r => widthOf(r.slice(0, r.findIndex(s => s.text.includes('▇')))));
		check(`a long value leaves the bars their place, level, ${w} wide`, rows.every(r => widthOf(r) <= w) && (w < 46 || bars.length === 3) && new Set(starts).size <= 1, text(rows));
		check(`and is there in full under them, ${w} wide`, shown(rows).replace(/\s+/g, ' ').includes('spread 12 ms'), text(rows));
	}
	const change: Result = {...chips, before: null, columns: ['Way', 'Change'], rows: [['Map', '−62%'], ['Sort', '−8%'], ['Leave it', '0%']], measure: {column: 1, better: 'lower', goal: null, picked: null}};
	check('a real minus sign counts, so the star is on the right row', text(resultRows([change], 60, plain).rows).some(r => r.startsWith('★ Map')), text(resultRows([change], 60, plain).rows));
}
{
	const {rows, at} = resultRows([chips, table], 80, plain);
	const all = shown(rows);
	check('bars, with the goal, the best and the one picked', all.includes('▇') && all.includes('┊') && all.includes('◆ PY32F071') && all.includes('goal 1'), all);
	check('and what each was, once it has changed', all.includes('$0.84 (was $0.94)') && !all.includes('$4.53 (was'), all);
	check('until you have seen it', !shown(resultRows([chips], 80, {...plain, seenAt: NOW}).rows).includes('(was'));
	check('each at the row it starts on', at.get('tool:chips') === 0 && text(rows)[at.get('reply:x')!]!.includes('Where it is'), [...at]);
	const pinned = resultRows([chips, table], 80, {...plain, pinned: r => r === table});
	check('a pinned one is first, and says so', text(pinned.rows)[0]!.includes('Where it is') && text(pinned.rows)[0]!.trimEnd().endsWith('pinned'), text(pinned.rows)[0]);
	const folded = resultRows([chips, table], 80, {...plain, folded: () => true});
	check('folded, each is a line that still says what it came to', folded.rows.length === 2 && text(folded.rows)[0]!.includes('a tenth of the price') && text(folded.rows)[1]!.includes('Machine · Build'), text(folded.rows));
	check('the one a message is about is open even so', shown(resultRows([chips, table], 80, {...plain, folded: () => true, on: 'reply:x'}).rows).includes('113'));
	const links = new Set(rows.flatMap(r => r.flatMap(s => (s.link ? [s.link] : []))));
	check('a click on its name folds it, and one on the pin pins it', JSON.stringify([...links].map(deskAction).filter(a => a?.on === 'tool:chips').map(a => a!.do).sort()) === '["fold","pin"]', [...links]);
}
check('a link that isn’t the desk’s is left alone', deskAction('https://example.com') === null && deskAction('/a/b.ts:3') === null);

// ---- when it is done --------------------------------------------------------------------------------
const eta = (finish: number, first: number, over = false) => etaText({finish, first, at: NOW, over}, NOW);
check('when it expects to finish', eta(NOW + 60 * 60_000, NOW + 60 * 60_000)?.text === 'done about 19:30' && !eta(NOW + 60 * 60_000, NOW + 60 * 60_000)!.late);
check('and how far that has slipped', eta(NOW + 60 * 60_000, NOW)?.text === 'done about 19:30, 1h 0m later than it first said' && eta(NOW + 60 * 60_000, NOW)!.late, eta(NOW + 60 * 60_000, NOW));
check('or that it is past', eta(NOW - 60_000, NOW - 60_000)?.text === 'was due 18:29');
check('but not in a later turn than the one it was given in', eta(NOW - 60_000, NOW - 60_000, true) === null && eta(NOW + 60_000, NOW + 60_000, true) !== null);

process.exit(failures ? 1 : 0);
