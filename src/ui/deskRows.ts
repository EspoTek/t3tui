import stringWidth from 'string-width';
import {numberIn} from '../desk/tools/result.ts';
import {COUNTED, isErrand, type Desk, type Need, type Secret, type News, type NewsKind, type Reply, type Result} from '../desk/desk.ts';
import {plain, tableText} from '../desk/words.ts';
import {copy} from './copy.ts';
import {markdownRows} from './markdown.tsx';
import type {Row, Span} from './rows.ts';
import {c, g} from './theme.ts';
import {SAID, duration, plainRows} from './Transcript.tsx';

// What a thread has for you, as rows (rows.ts): its news, its lists and its
// results. Only functions from what there is to what is drawn, so that the
// panes (Desk.tsx) have nothing to work out.

// ------------------------------------------------------------- clicks

// Something in these rows that a click does is a link of its own kind, on every
// span it covers, so clicks, menus and the panes work as they do for any other
// link (see links.ts). `on` is what it is about.
export type DeskAction = {
	do: 'read' | 'answer' | 'moreNeeds' | 'earlier' | 'fold' | 'pin' | 'foldAll' | 'conversation' | 'results' | 'output';
	on: string;
};
const SCHEME = 'desk:';
export const deskLink = (what: DeskAction['do'], on = ''): string => `${SCHEME}${what}:${on}`;
export const deskAction = (link: string): DeskAction | null => {
	if (!link.startsWith(SCHEME)) return null;
	const [what, ...on] = link.slice(SCHEME.length).split(':');
	return {do: what as DeskAction['do'], on: on.join(':')};
};

// ------------------------------------------------------------- laying out

export const widthOf = (row: Row) => row.reduce((n, s) => n + stringWidth(s.text), 0);
const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
export const cut = (text: string, w: number): string => {
	if (w <= 0) return '';
	if (stringWidth(text) <= w) return text;
	let out = '';
	let used = 1;
	for (const {segment} of graphemes.segment(text)) {
		const n = stringWidth(segment);
		if (used + n > w) break;
		out += segment;
		used += n;
	}
	return `${out.trimEnd()}…`;
};
// A row cut or padded to exactly `w` columns, on a background and as one link
// where it is given either.
const fit = (row: Row, w: number, bg?: string, link?: string): Row => {
	const out: Row = [];
	let used = 0;
	for (const s of row) {
		const n = stringWidth(s.text);
		const text = used + n > w ? cut(s.text, w - used) : s.text;
		if (text) out.push({...s, text, ...(bg && !s.backgroundColor && {backgroundColor: bg}), ...(link && !s.link && {link})});
		used += stringWidth(text);
		if (used >= w || text !== s.text) break;
	}
	if (used < w) out.push({text: ' '.repeat(w - used), chrome: true, ...(bg && {backgroundColor: bg}), ...(link && {link})});
	return out;
};
// Spans at both ends of a row, the ones on the left giving way.
export const ends = (w: number, left: Row, right: Row): Row => {
	const r = widthOf(right);
	return [...fit(left, Math.max(0, w - r - (r ? 1 : 0))), ...(r ? [{text: ' ', chrome: true}, ...right] : [])];
};
// Text on at most `most` rows, ending in … when there is more.
export const clamped = (text: string, w: number, most: number, style: Omit<Span, 'text'>): Row[] => {
	const rows = plainRows(text, w, style);
	if (rows.length <= most) return rows;
	const last = rows[most - 1]!.map(s => s.text).join('');
	return [...rows.slice(0, most - 1), [{...style, text: cut(`${last.trimEnd()}………`, Math.min(w, stringWidth(last.trimEnd()) + 1))}]];
};
const headingRow = (text: string, w: number, color: string, right = ''): Row => ends(w, [{text: text.toUpperCase(), color, bold: true}], right ? [{text: right, color: c.muted}] : []);

const two = (n: number) => String(n).padStart(2, '0');
export const clock = (at: number) => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`;
// The time today, the day this week, and the date before that.
export const when = (at: number, now: number): string => {
	const d = new Date(at);
	if (d.toDateString() === new Date(now).toDateString()) return clock(at);
	return now - at < 6 * 86_400_000 ? d.toLocaleDateString('en-AU', {weekday: 'short'}) : d.toLocaleDateString('en-AU', {day: 'numeric', month: 'short'});
};
const WHEN = 6;

// ------------------------------------------------------------- news

export const FOUND = SAID.found.color;
const MARKS: Record<NewsKind, {glyph: string; color: string}> = {
	found: SAID.found,
	did: SAID.did,
	decided: SAID.decided,
	problem: SAID.problem,
	result: SAID.result,
	failed: {glyph: g.cross, color: c.err},
	sent: {glyph: '▪', color: c.bullet},
	page: {glyph: '▣', color: FOUND},
	answer: {glyph: '↳', color: c.muted},
};

const labelOf = (n: News) => (n.kind === 'failed' ? `${copy.desk.failed}: ${n.text}` : n.kind === 'answer' && n.detail ? `${n.text} ${copy.desk.you}${plain(n.detail)}` : n.text);
// One message: its mark, its words and when, on one line, or in full when you
// are on it.
const newsRow = (n: News, w: number, now: number, here: boolean, seen: boolean): Row[] => {
	const {glyph, color} = MARKS[n.kind];
	const tone = here ? c.accent : seen || !COUNTED.has(n.kind) ? c.muted : undefined;
	const words: Row[] = here ? plainRows(labelOf(n), w - 2 - WHEN, {color: tone, bold: true}) : [[{text: cut(labelOf(n).replace(/\s+/g, ' '), w - 2 - WHEN), color: tone}]];
	return words.map((row, i) =>
		fit(ends(w, [{text: i ? '  ' : `${glyph} `, color: seen && !here ? c.muted : color, bold: !i, chrome: true}, ...row], i ? [] : [{text: when(n.at, now), color: here ? c.accent : c.muted, chrome: true}]), w, here ? c.userBg : undefined, deskLink('read', n.id)),
	);
};

// ------------------------------------------------------------- what needs you

// The word at the end of each says what a click does: a question is answered, and
// something only you can do is done.
const DO = 7;
const needRow = (n: Need, w: number, here: boolean, whole: boolean): Row[] => {
	const {glyph, color} = SAID[n.kind];
	const words = clamped(n.text, w - 2 - DO, here ? 30 : 3, {bold: true, color: here ? c.accent : c.text});
	// The prompt says why a question is asked; what you do elsewhere has no prompt up.
	const why = n.why === null || !(here || (whole && isErrand(n))) ? [] : clamped(plain(n.why), w - 2, here ? 30 : 3, {color: c.muted});
	return [
		...words.map((row, i) => ends(w, [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...row], i ? [] : [{text: n.kind === 'question' ? copy.desk.answerIt : copy.desk.doneIt, color: c.accent, chrome: true}])),
		...why.map(row => [{text: '  ', chrome: true}, ...row]),
	].map(row => fit(row, w, here ? c.userBg : undefined, deskLink('answer', n.key)));
};
// A secret T3 asks for, with why, and that it is typed into the prompt below: that
// prompt is up whenever there is one, so there is nothing for a click to do.
const secretRow = (s: Secret, w: number): Row[] => {
	const {glyph, color} = SAID.question;
	const words = clamped(s.label, w - 2 - DO, 3, {bold: true, color: c.text});
	const why = s.reason.trim() ? clamped(plain(s.reason), w - 2, 3, {color: c.muted}) : [];
	return [
		...words.map((row, i) => ends(w, [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...row], i ? [] : [{text: copy.desk.typeBelow, color: c.muted, chrome: true}])),
		...why.map(row => [{text: '  ', chrome: true}, ...row]),
	].map(row => fit(row, w));
};
// Everything waiting on you, whole when it fits in `most` rows, then without what
// is under each errand, and then as many as fit, with a line that brings out the
// rest. When the agent ended its turn without saying, that is said, and leads to
// its reply (REPLY): an empty list would mislead, and an old one might.
export const REPLY = 'reply';
type Placed = {rows: Row[]; at: [string, {from: number; to: number}][]};
// The answer to what you last asked, over everything else, with what you asked in a
// line above it. A click goes to the whole reply. It is cut only where it would take
// more than `most` rows.
export const answerRows = (a: Reply, w: number, now: number, most: number, here: boolean): Placed => {
	const words = clamped(plain(a.text), w, here ? 40 : Math.max(2, most - 2), {bold: true, color: here ? c.accent : c.text});
	const rows = [headingRow(copy.desk.answer, w, c.ok, when(a.at, now)), ...(a.asked === null ? [] : [[{text: cut(a.asked, w), color: c.muted, italic: true}]]), ...words];
	return {rows: rows.map(row => fit(row, w, here ? c.userBg : undefined, deskLink('read', REPLY))), at: [[REPLY, {from: 0, to: rows.length - 1}]]};
};
export const needRows = ({needs, secrets, needsAre}: Pick<Desk, 'needs' | 'secrets' | 'needsAre'>, w: number, most: number, on: string | null, all: boolean): Placed => {
	const unsaid = needsAre === 'unsaid' ? plainRows(copy.desk.unsaid, w, {color: on === REPLY ? c.accent : c.muted}).map(row => fit(row, w, on === REPLY ? c.userBg : undefined, deskLink('read', REPLY))) : [];
	const out: Placed = {rows: [], at: []};
	// The secrets come first and always whole: the agent is held up until you answer.
	const asked = secrets.flatMap(s => secretRow(s, w));
	if (needs.length || secrets.length) {
		const size = (of: Row[][]) => 1 + asked.length + of.reduce((n, x) => n + x.length, 0) + unsaid.length;
		const whole = needs.map(n => needRow(n, w, on === n.key, true));
		const list = size(whole) <= most ? whole : needs.map(n => needRow(n, w, on === n.key, false));
		const room = all || size(list) <= most ? Infinity : most - unsaid.length - 1;
		out.rows.push(headingRow(copy.desk.needsYou, w, c.attention, String(secrets.length + needs.length)), ...asked);
		let shown = 0;
		for (const own of list) {
			if (shown && out.rows.length + own.length > room && on !== needs[shown]!.key) break;
			out.at.push([needs[shown]!.key, {from: out.rows.length, to: out.rows.length + own.length - 1}]);
			out.rows.push(...own);
			shown++;
		}
		if (shown < needs.length) out.rows.push(fit([{text: `▸ ${copy.desk.moreNeeds(needs.length - shown)}`, color: c.attention}], w, undefined, deskLink('moreNeeds')));
	} else if (needsAre === 'said') out.rows.push([{text: `${g.check} `, color: c.ok, chrome: true}, {text: copy.desk.nothingNeeded, color: c.muted}]);
	if (unsaid.length) {
		out.at.push([REPLY, {from: out.rows.length, to: out.rows.length + unsaid.length - 1}]);
		out.rows.push(...unsaid);
	}
	return out;
};

// What needs you, then the news with the newest first. What you have seen folds
// into one line, which `earlier` opens. Being on a message (`on`) changes nothing
// for the others: it takes the rows it needs, and the pane scrolls. `at` is the
// rows each one is on, and `order` all of them top to bottom, as ⌥↑ and ⌥↓ step
// through them.
export type NewsLayout = {rows: Row[]; at: Map<string, {from: number; to: number}>; order: string[]};
// The most of the pane that what needs you takes while there is news as well.
const MOST_NEEDS = 0.7;
// And the answer to what you asked, of all of it.
const MOST_ANSWER = 0.5;
export const newsRows = (desk: Pick<Desk, 'answer' | 'news' | 'needs' | 'secrets' | 'needsAre'>, w: number, height: number, now: number, {on, seenAt, earlier, allNeeds}: {on: string | null; seenAt: number; earlier: boolean; allNeeds: boolean}): NewsLayout => {
	const news = [...desk.news].reverse();
	const fresh = news.filter(n => n.at > seenAt);
	const seen = news.filter(n => n.at <= seenAt);
	const answer = desk.answer && answerRows(desk.answer, w, now, Math.floor(height * MOST_ANSWER), on === REPLY);
	const top = answer ? answer.rows.length + 1 : 0;
	const needs = needRows(desk, w, news.length ? Math.max(3, Math.floor(height * MOST_NEEDS) - top) : Math.max(3, height - top), on, allNeeds);
	const rows: Row[] = [...(answer ? [...answer.rows, ...(needs.rows.length || news.length ? [[]] : [])] : []), ...needs.rows];
	// The line that leads to the reply when an agent hasn't said is under the answer
	// that does.
	const placed: Placed['at'] = [...(answer?.at ?? []), ...needs.at.filter(([key]) => !answer || key !== REPLY).map(([key, {from, to}]): Placed['at'][number] => [key, {from: from + top, to: to + top}])];
	const at: NewsLayout['at'] = new Map(placed);
	const order: string[] = placed.map(([key]) => key);
	if (!news.length) return {rows, at, order};
	const put = (n: News, old: boolean) => {
		const own = newsRow(n, w, now, on === n.id, old);
		at.set(n.id, {from: rows.length, to: rows.length + own.length - 1});
		order.push(n.id);
		rows.push(...own);
	};
	const count = fresh.filter(n => COUNTED.has(n.kind)).length;
	if (rows.length) rows.push([]);
	rows.push(headingRow(copy.desk.news, w, FOUND, count ? String(count) : ''));
	for (const n of fresh) put(n, false);
	if (seen.length) {
		if (fresh.length) rows.push([]);
		rows.push(fit([{text: `${earlier ? '▾' : '▸'} ${copy.desk.earlier(seen.length)}`, color: c.muted}], w, undefined, deskLink('earlier')));
		// One you are on is there, folded or not.
		for (const n of seen) if (earlier || n.id === on) put(n, true);
	}
	return {rows, at, order};
};

// ------------------------------------------------------------- lists

const STATE = {open: {glyph: '☐', color: c.muted}, doing: {glyph: '◐', color: c.working}, done: {glyph: '☑', color: c.ok}} as const;
// What the agent has left to do, and what isn't tested yet, whole. Where they don't
// fit in `most` rows, each keeps its heading and says how many it leaves out.
export const listRows = (desk: Pick<Desk, 'todo' | 'untested'>, w: number, most: number): Row[] => {
	const left = desk.todo.filter(t => t.state !== 'done');
	const done = desk.todo.filter(t => t.state === 'done').length;
	const item = (glyph: string, color: string | undefined, text: string) => plainRows(text, w - 2).map((row, i) => fit([{text: i ? '  ' : `${glyph} `, color, chrome: true}, ...row], w));
	const sections: {head: Row; brief: Row; items: Row[][]}[] = [];
	if (left.length)
		sections.push({
			head: headingRow(copy.desk.todo, w, c.shimmer, done ? copy.desk.done(done) : ''),
			brief: headingRow(copy.desk.todo, w, c.shimmer, copy.desk.brief(left.length)),
			items: left.map(t => item(STATE[t.state].glyph, STATE[t.state].color, t.text)),
		});
	if (desk.untested.length) sections.push({head: headingRow(copy.desk.untested, w, c.shimmer, String(desk.untested.length)), brief: headingRow(copy.desk.untested, w, c.shimmer, String(desk.untested.length)), items: desk.untested.map(t => item('○', c.attention, t))});
	if (!sections.length || most < 2) return [];
	const whole = sections.flatMap((s, i) => [...(i ? [[] as Row] : []), s.head, ...s.items.flat()]);
	if (whole.length <= most) return whole;
	// Shared out: each section gets its heading and an even part of the rest, or,
	// where that is next to nothing, a heading that says how many there are.
	const each = Math.max(1, Math.floor(most / sections.length));
	if (each < 4) return sections.map(s => s.brief).slice(0, most);
	return sections
		.flatMap(s => {
			const rows: Row[] = [s.head];
			let n = 0;
			for (const own of s.items) {
				if (rows.length + own.length + (n + 1 < s.items.length ? 1 : 0) > each) break;
				rows.push(...own);
				n++;
			}
			const more = s.items.length - n;
			// None of them: the heading says how many there are, and whose.
			if (!n && more) return [s.brief];
			if (more) rows.push([{text: `  ${copy.desk.more(more)}`, color: c.muted}]);
			return rows;
		})
		.slice(0, most);
};

// ------------------------------------------------------------- results

// A value that has changed since the last version of the table, with what it was.
const withOld = (r: Result, i: number, j: number, marked: boolean): string => {
	const now = r.rows[i]![j]!;
	const row = marked && r.before?.find(b => b[0] === r.rows[i]![0]);
	return row && j > 0 && row[j] !== now ? `${now} *(${copy.desk.was(plain(row[j]!))})*` : now;
};
// One column as bars: the best one starred, the chosen one marked, and the goal
// drawn through them. The other columns go under each row.
const barRows = (r: Result, w: number, marked: boolean): Row[] => {
	const m = r.measure!;
	const values = r.rows.map(row => numberIn(row[m.column]!)!);
	const top = Math.max(...values.map(Math.abs), Math.abs(m.goal ?? 0)) || 1;
	const shown = r.rows.map((_, i) => plain(withOld(r, i, m.column, marked)));
	// A value that comes with an explanation is cut in its column, and there in
	// full among the notes under the row.
	const valueW = Math.min(Math.max(...shown.map(s => stringWidth(s))), Math.max(8, Math.floor(w / 3)));
	const nameW = Math.min(Math.max(...r.rows.map(row => stringWidth(plain(row[0]!)))), Math.max(8, Math.floor((w - valueW) * 0.45)));
	const barW = w - nameW - valueW - 5;
	const best = values.indexOf(m.better === 'lower' ? Math.min(...values) : Math.max(...values));
	const goalAt = m.goal === null || barW < 4 ? -1 : Math.min(barW - 1, Math.round((Math.abs(m.goal) / top) * barW));
	const met = (v: number) => m.goal !== null && (m.better === 'lower' ? v <= m.goal : v >= m.goal);
	return [
		...r.rows.flatMap((row, i): Row[] => {
			const n = values[i] === 0 ? 0 : Math.max(1, Math.round((Math.abs(values[i]!) / top) * barW));
			const color = i === best || met(values[i]!) ? c.ok : FOUND;
			const strong = i === best;
			const bar: Row = [];
			if (barW >= 4)
				for (let x = 0; x < barW; x++) {
					const cell: Span = x === goalAt ? {text: '┊', color: c.attention} : {text: x < n ? '▇' : ' ', color};
					const last = bar.at(-1);
					if (last && last.color === cell.color) last.text += cell.text;
					else bar.push({...cell, chrome: true});
				}
			const cutShort = stringWidth(shown[i]!) > valueW;
			const notes = [...(cutShort ? [shown[i]!] : []), ...row
				.map((_, j) => ({v: plain(withOld(r, i, j, marked)), j}))
				.filter(x => x.j !== 0 && x.j !== m.column && x.v)
				.map(({v, j}) => (v.length < 14 && numberIn(v) !== null ? `${plain(r.columns[j]!)} ${v}` : v))]
				.join(` ${g.dot} `);
			const name = cut(plain(row[0]!), nameW);
			const value = cut(shown[i]!, valueW);
			return [
				fit([
					{text: i === m.picked ? '◆ ' : strong ? '★ ' : '  ', color: i === m.picked ? c.attention : c.ok, chrome: true},
					{text: name + ' '.repeat(Math.max(0, nameW - stringWidth(name))), bold: strong || i === m.picked, color: strong ? c.ok : undefined},
					{text: '  '},
					{text: ' '.repeat(Math.max(0, valueW - stringWidth(value))) + value, bold: strong || i === m.picked},
					{text: ' ', chrome: true},
					...bar,
				], w),
				...(notes ? plainRows(notes, w - 2, {color: c.muted}).map((x): Row => [{text: '  ', chrome: true}, ...x]) : []),
			];
		}),
		[
			...(m.picked === null ? [] : [{text: '◆ ', color: c.attention}, {text: `${copy.desk.picked}   `, color: c.muted}]),
			{text: '★ ', color: c.ok},
			{text: copy.desk.best, color: c.muted},
			...(m.goal === null ? [] : [{text: '   ┊ ', color: c.attention}, {text: copy.desk.goal(String(m.goal)), color: c.muted}]),
		],
	];
};
export const resultBody = (r: Result, w: number, marked: boolean): Row[] => [
	...(r.takeaway ? [...plainRows(r.takeaway, w), []] : []),
	...(r.measure ? [[{text: plain(r.columns[r.measure.column]!), color: c.muted}] as Row, ...barRows(r, w, marked)] : markdownRows(tableText(r.columns, r.rows.map((row, i) => row.map((_, j) => withOld(r, i, j, marked)))), w)),
];
// The most that the end of a result's row takes: the pin, and the dot that
// says something in it has changed.
const TITLE_END = copy.desk.pinned.length + 3;
export const titleOf = (r: Result) => r.title ?? (r.columns.map(plain).filter(Boolean).join(` ${g.dot} `) || copy.desk.noTitle);

// Every result, the pinned ones first and then the newest. A result's name
// folds it to a line, which still says what it came to. `on` is the one a
// message you are reading is about, which is open while you are on it.
export const resultRows = (results: Result[], w: number, {pinned, folded, on, seenAt}: {pinned: (r: Result) => boolean; folded: (r: Result, nth: number) => boolean; on: string | null; seenAt: number}): {rows: Row[]; at: Map<string, number>} => {
	const rows: Row[] = [];
	const at = new Map<string, number>();
	let before: boolean | null = null;
	for (const r of [...results.filter(pinned), ...results.filter(x => !pinned(x))]) {
		const here = r.id === on;
		const open = here || !folded(r, results.indexOf(r));
		if (before && open) rows.push([], [{text: '─'.repeat(w), color: c.subtle, chrome: true}], []);
		else if (before !== null && before !== open) rows.push([]);
		before = open;
		at.set(r.id, rows.length);
		const isPinned = pinned(r);
		const gist = open ? '' : (r.takeaway ?? (r.title === null ? '' : r.columns.map(plain).filter(Boolean).join(` ${g.dot} `)));
		rows.push(
			fit(
				ends(
					w,
					[{text: open ? '▾ ' : '▸ ', color: c.muted, chrome: true}, {text: titleOf(r), bold: true, color: here ? c.accent : open ? c.attention : undefined}, ...(gist ? [{text: `  ${gist}`, color: c.muted}] : [])],
					[
						...(r.at > seenAt && r.before ? [{text: '● ', color: c.accent, chrome: true}] : []),
						{text: isPinned ? copy.desk.pinned : copy.desk.pin, color: isPinned ? c.attention : c.muted, bold: isPinned, link: deskLink('pin', r.id), chrome: true},
					],
				),
				w,
				here ? c.userBg : undefined,
				deskLink('fold', r.id),
			),
		);
		if (!open) continue;
		// The row takes as much of the name as fits, and the rest goes under it.
		const lines = plainRows(titleOf(r), w - 2 - TITLE_END, {bold: true, color: here ? c.accent : c.attention});
		if (lines.length > 1) {
			const last = rows.length - 1;
			rows[last] = fit(ends(w, [{text: '▾ ', color: c.muted, chrome: true}, ...lines[0]!], rows[last]!.filter(s => s.link === deskLink('pin', r.id) || s.text === '● ')), w, here ? c.userBg : undefined, deskLink('fold', r.id));
			rows.push(...lines.slice(1).map(x => fit([{text: '  ', chrome: true}, ...x], w, here ? c.userBg : undefined, deskLink('fold', r.id))));
		}
		rows.push([], ...resultBody(r, w, r.at > seenAt));
	}
	return {rows, at};
};

// ------------------------------------------------------------- the edges

// A name on the left and things to click on the right. What is said beside the
// name is left out where there isn't the room for it, and then the keys.
export const barRow = (w: number, name: string, about: string, items: {text: string; key?: string; link: string}[]): Row => {
	const left = (said: string): Row => [{text: name.toUpperCase(), color: FOUND, bold: true, chrome: true}, ...(said ? [{text: `  ${said}`, color: c.muted, chrome: true}] : [])];
	const right = (keys: boolean) => items.flatMap((x, i): Row => [...(i ? [{text: '   ', chrome: true}] : []), {text: x.text, color: c.accent, link: x.link, chrome: true}, ...(keys && x.key ? [{text: ` ${x.key}`, color: c.muted, link: x.link, chrome: true}] : [])]);
	const fits = (l: Row, r: Row) => widthOf(l) + 1 + widthOf(r) <= w;
	const keys = fits(left(''), right(true));
	return ends(w, fits(left(about), right(keys)) ? left(about) : left(''), right(keys));
};
// When the agent expects to finish, and how much later that is than it first said.
export const etaText = (eta: Desk['eta'], now: number): {text: string; late: boolean} | null => {
	// One given in a turn that has ended, and gone by, says nothing any more.
	if (!eta || (eta.over && eta.finish <= now)) return null;
	const slip = Math.round((eta.finish - eta.first) / 60_000);
	return {text: `${eta.finish > now ? copy.desk.eta(clock(eta.finish)) : copy.desk.etaPast(clock(eta.finish))}${slip >= 5 ? `, ${copy.desk.later(duration(slip * 60))}` : ''}`, late: eta.finish <= now || slip >= 5};
};
