import stringWidth from 'string-width';
import {numberIn} from '../desk/tools/show.ts';
import type {Body, ListItem} from '../desk/tools/tool.ts';
import {isErrand, latestOf, type Desk, type Need, type Note, type NoteKind, type Result, type Secret, type Turn} from '../desk/desk.ts';
import {opening, plain, tableText} from '../desk/words.ts';
import {copy} from './copy.ts';
import {markdownRows} from './markdown.tsx';
import type {Row, Span} from './rows.ts';
import {c, g} from './theme.ts';
import {SAID, duration, plainRows} from './Transcript.tsx';

// What a thread has for you, as rows (rows.ts): the inbox, its lists, and one
// message whole. Only functions from what there is to what is drawn, so that the
// panes (Desk.tsx) have nothing to work out.

// ------------------------------------------------------------- clicks

// Something in these rows that a click does is a link of its own kind, on every
// span it covers, so clicks, menus and the panes work as they do for any other
// link (see links.ts). `on` is what it is about.
export type DeskAction = {
	do: 'read' | 'answer' | 'dismiss' | 'moreNeeds' | 'passed' | 'fold' | 'pin' | 'conversation' | 'message' | 'shown' | 'output';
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

// ------------------------------------------------------------- the inbox

export const FOUND = SAID.found.color;
const REPLIED = {glyph: '↩', color: c.bullet};
const MARKS: Record<NoteKind, {glyph: string; color: string}> = {
	found: SAID.found,
	did: SAID.did,
	decided: SAID.decided,
	problem: SAID.problem,
	correction: {glyph: '≠', color: c.attention},
	failed: {glyph: g.cross, color: c.err},
	sent: {glyph: '▪', color: c.bullet},
	page: {glyph: '▣', color: FOUND},
};
// What the keys and clicks know a turn by, beside the notes (by their ids) and
// what needs you (by its key).
const TURN = 'turn:';
export const turnKey = (t: Pick<Turn, 'id'>): string => `${TURN}${t.id}`;
const noteText = (n: Note) => (n.kind === 'failed' ? `${copy.desk.failed}: ${n.text}` : plain(n.text));
const quoted = (text: string) => `“${text}”`;

// One line of the inbox: its mark, its words and when, in at most `most` rows, or in
// full where you are on it. It is struck out once its agent has taken it back.
const lineRows = (mark: {glyph: string; color?: string}, text: string, at: number, w: number, now: number, {here, quiet, gone, most, link}: {here: boolean; quiet: boolean; gone: boolean; most: number; link: string}): Row[] => {
	const tone = here ? c.accent : quiet || gone ? c.muted : undefined;
	const struck = gone ? {strikethrough: true} : {};
	const words = clamped(text, w - 2 - WHEN, here ? 40 : most, {color: tone, ...(here && {bold: true}), ...struck});
	return words.map((row, i) => fit(ends(w, [{text: i ? '  ' : `${mark.glyph} `, color: quiet && !here ? c.muted : mark.color, bold: !i, chrome: true}, ...row], i ? [] : [{text: when(at, now), color: here ? c.accent : c.muted, chrome: true}]), w, here ? c.userBg : undefined, link));
};

type Placed = {rows: Row[]; at: [string, {from: number; to: number}][]};
// Its latest message: what you had asked, in a line, and what it comes to, which is
// its agent's own answer or else how the reply opens, and is cut only where it would
// take more than `most` rows. `open` is that the right
// side shows it.
const latestRows = (t: Turn, w: number, now: number, most: number, here: boolean, open: boolean): Placed => {
	const words = clamped(t.answered || !t.reply ? t.line! : opening(t.reply.text), w - 2, here ? 40 : Math.max(2, most - 2), {bold: true, color: here ? c.accent : c.text});
	const rows = [
		headingRow(t.yours ? copy.desk.answer : copy.desk.latest, w, c.ok, when(t.at, now)),
		...(t.yours ? [[{text: cut(quoted(t.yours.text), w), color: c.muted, italic: true}]] : []),
		...words.map((row, i): Row => [{text: i ? '  ' : `${REPLIED.glyph} `, color: open ? c.accent : REPLIED.color, bold: true, chrome: true}, ...row]),
	];
	return {rows: rows.map(row => fit(row, w, here ? c.userBg : undefined, deskLink('read', turnKey(t)))), at: [[turnKey(t), {from: 0, to: rows.length - 1}]]};
};

// Something that needs you, with a cross at its end that dismisses it. A click
// anywhere else in it opens its question.
const CROSS = 2;
const DISMISS = '×';
const needRows = (n: Need, w: number, here: boolean, whole: boolean): Row[] => {
	const {glyph, color} = SAID[n.kind];
	const link = deskLink('answer', n.key);
	const words = clamped(n.text, w - 2 - CROSS, here ? 30 : 3, {bold: true, color: here ? c.accent : c.text});
	// Its prompt says why, and is up while you are on it. What you do elsewhere has
	// none up until then.
	const why = n.why === null || here || !whole || !isErrand(n) ? [] : clamped(plain(n.why), w - 2 - CROSS, 3, {color: c.muted});
	const bg = here ? c.userBg : undefined;
	return [
		...words.map((row, i) => ends(w, [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...row], i ? [] : [{text: DISMISS, color: c.muted, link: deskLink('dismiss', n.key), chrome: true}])),
		...why.map(row => [{text: '  ', chrome: true}, ...row]),
	].map(row => fit(row, w, bg, link));
};
// A secret T3 asks for, with why, and that it is typed into the prompt below: that
// prompt is up whenever there is one, so there is nothing for a click to do.
const BELOW = 7;
const secretRows = (s: Secret, w: number): Row[] => {
	const {glyph, color} = SAID.question;
	const words = clamped(s.label, w - 2 - BELOW, 3, {bold: true, color: c.text});
	const why = s.reason.trim() ? clamped(plain(s.reason), w - 2, 3, {color: c.muted}) : [];
	return [
		...words.map((row, i) => ends(w, [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...row], i ? [] : [{text: copy.desk.typeBelow, color: c.muted, chrome: true}])),
		...why.map(row => [{text: '  ', chrome: true}, ...row]),
	].map(row => fit(row, w));
};
// Everything waiting on you, whole when it fits in `most` rows, then without what
// is under each errand, and then as many as fit, with a line that brings out the
// rest. What waited on you when you last wrote is a quiet line under it (`passed`
// opens it): what you wrote may have settled it, and only its agent can tell. That
// nothing needs you is said only when its agent has said so.
export const waitingRows = ({needs, secrets, passed, needsAre}: Pick<Desk, 'needs' | 'secrets' | 'passed' | 'needsAre'>, w: number, most: number, {on, all, open}: {on: string | null; all: boolean; open: boolean}): Placed => {
	const out: Placed = {rows: [], at: []};
	const put = (n: Need, own: Row[]) => {
		out.at.push([n.key, {from: out.rows.length, to: out.rows.length + own.length - 1}]);
		out.rows.push(...own);
	};
	// The secrets come first and always whole: the agent is held up until you answer.
	const asked = secrets.flatMap(s => secretRows(s, w));
	if (needs.length || secrets.length) {
		const size = (of: Row[][]) => 1 + asked.length + of.reduce((n, x) => n + x.length, 0);
		const whole = needs.map(n => needRows(n, w, on === n.key, true));
		const list = size(whole) <= most ? whole : needs.map(n => needRows(n, w, on === n.key, false));
		const room = all || size(list) <= most ? Infinity : most - 1;
		out.rows.push(headingRow(copy.desk.needsYou, w, c.attention, String(secrets.length + needs.length)), ...asked);
		let shown = 0;
		for (const own of list) {
			if (shown && out.rows.length + own.length > room && on !== needs[shown]!.key) break;
			put(needs[shown]!, own);
			shown++;
		}
		if (shown < needs.length) out.rows.push(fit([{text: `▸ ${copy.desk.moreNeeds(needs.length - shown)}`, color: c.attention}], w, undefined, deskLink('moreNeeds')));
	} else if (needsAre === 'said' && !passed.length) out.rows.push([{text: `${g.check} `, color: c.ok, chrome: true}, {text: copy.desk.nothingNeeded, color: c.muted}]);
	if (passed.length) {
		out.rows.push(fit([{text: `${open ? '▾' : '▸'} ${copy.desk.passed(passed.length)}`, color: c.muted}], w, undefined, deskLink('passed')));
		for (const n of passed) if (open || on === n.key) put(n, needRows(n, w, on === n.key, false));
	}
	return out;
};

// The inbox of a thread, top to bottom: its latest message, what needs you, its
// news since you last wrote, and a line for each turn before that. A turn's own
// notes are news while they are, and after that they are in its message. What you
// have seen is quiet, and stays where it is. Being on a line (`on`) changes nothing
// for the others: it takes the rows it needs, and the pane scrolls. `at` is the
// rows each one is on, and `order` all of them top to bottom, as ⌥↑ and ⌥↓ step
// through them.
export type InboxLayout = {rows: Row[]; at: Map<string, {from: number; to: number}>; order: string[]};
export type InboxState = {on: string | null; open: string | null; seenAt: number; passedOpen: boolean; allNeeds: boolean};
// The most of the pane that its latest message and what needs you take.
// The rows of one line of the news, of which there are few: it isn't worth sending if
// its point is cut off.
const MOST_NEWS = 2;
const MOST_LATEST = 0.4;
const MOST_NEEDS = 0.75;
export const inboxRows = (desk: Pick<Desk, 'turns' | 'since' | 'needs' | 'secrets' | 'passed' | 'needsAre'>, w: number, height: number, now: number, {on, open, seenAt, passedOpen, allNeeds}: InboxState): InboxLayout => {
	const out: InboxLayout = {rows: [], at: new Map(), order: []};
	const put = ({rows, at}: Placed) => {
		if (!rows.length) return;
		if (out.rows.length) out.rows.push([]);
		for (const [key, {from, to}] of at) {
			out.at.set(key, {from: from + out.rows.length, to: to + out.rows.length});
			out.order.push(key);
		}
		out.rows.push(...rows);
	};
	const since = desk.turns.slice(desk.since);
	// Not one from before you last wrote: that is what you were answering.
	const latest = latestOf({turns: since});
	if (latest) put(latestRows(latest, w, now, Math.floor(height * MOST_LATEST), on === turnKey(latest), open === latest.id));
	put(waitingRows(desk, w, Math.max(3, Math.floor(height * MOST_NEEDS) - out.rows.length), {on, all: allNeeds, open: passedOpen}));

	const section = (heading: Row, most: number, lines: {key: string; mark: {glyph: string; color?: string}; text: string; at: number; quiet: boolean; gone: boolean}[]) => {
		const s: Placed = {rows: [heading], at: []};
		for (const l of lines) {
			const own = lineRows(l.mark, l.text, l.at, w, now, {here: on === l.key, quiet: l.quiet, gone: l.gone, most, link: deskLink('read', l.key)});
			s.at.push([l.key, {from: s.rows.length, to: s.rows.length + own.length - 1}]);
			s.rows.push(...own);
		}
		if (lines.length) put(s);
	};
	const replies = since.filter(t => t !== latest && t.line !== null).map(t => ({key: turnKey(t), mark: REPLIED, text: t.line!, at: t.at, quiet: t.at <= seenAt, gone: t.takenBack !== null}));
	const notes = since.flatMap(t => t.notes.map(n => ({key: n.id, mark: MARKS[n.kind], text: noteText(n), at: n.at, quiet: n.at <= seenAt, gone: n.takenBack !== null})));
	const news = [...replies, ...notes].sort((a, b) => a.at - b.at).reverse();
	const fresh = news.filter(n => !n.quiet).length;
	section(headingRow(copy.desk.news, w, FOUND, fresh ? String(fresh) : ''), MOST_NEWS, news);
	const before = desk.turns.slice(0, desk.since).reverse().flatMap(t => {
		const note = t.line === null ? t.notes.at(-1) : undefined;
		if (t.line === null && !note) return [];
		// The one the right side has open keeps its mark lit, so you can tell which it is.
		const mark = note ? MARKS[note.kind] : REPLIED;
		return [{key: turnKey(t), mark: open === t.id ? {...mark, color: c.accent} : mark, text: t.line ?? noteText(note!), at: t.at, quiet: t.at <= seenAt && open !== t.id, gone: t.takenBack !== null}];
	});
	// A turn that failed the same way as the one after it says nothing new.
	const once = before.filter((l, i) => l.mark.glyph !== MARKS.failed.glyph || l.text !== before[i - 1]?.text || on === l.key);
	section(headingRow(copy.desk.earlier, w, c.muted), 1, once);
	return out;
};

// ------------------------------------------------------------- one message

const rule = (w: number, name: string): Row => [{text: `── `, color: c.subtle, chrome: true}, {text: name, color: c.muted, bold: true}, {text: ` ${'─'.repeat(Math.max(0, w - stringWidth(name) - 4))}`, color: c.subtle, chrome: true}];
// A turn as one message, whole: its reply, the results it filed, what you were
// asked and said, and what it told you on the way, newest first as in the inbox. A
// turn still going on has no reply, and is what it has told you so far. `others`
// are the results it had filed before, a line each until you open one. `at` is
// where each note and result is, for the line you are on.
export type MessageState = {on: string | null; seenAt: number; now: number; pinned: (r: Result) => boolean; opened: (r: Result) => boolean};
export const messageRows = (t: Turn, others: Result[], w: number, {on, seenAt, now, pinned, opened}: MessageState): {rows: Row[]; at: Map<string, {from: number; to: number}>} => {
	const rows: Row[] = [];
	const at = new Map<string, {from: number; to: number}>();
	const gap = () => rows.length && rows.push([]);
	// What has turned out wrong in it comes before all of it.
	const back = [t.takenBack, ...t.notes.map(n => n.takenBack)].filter(x => x !== null);
	for (const now of new Set(back.map(b => b.now))) rows.push(...plainRows(copy.desk.takenBack(now), w - 2, {color: c.attention}).map((r, i): Row => [{text: i ? '  ' : `${MARKS.correction.glyph} `, color: c.attention, bold: true, chrome: true}, ...r]));
	if (rows.length) rows.push([]);
	if (t.reply) rows.push(...markdownRows(t.reply.text, w));
	else if (t.answered) rows.push(...plainRows(t.line!, w, {bold: true}));
	const table = (r: Result, open: boolean) => {
		const from = rows.length;
		rows.push(...resultRows(r, w, {open, pinned: pinned(r), here: on === `result:${r.id}`, marked: r.at > seenAt}));
		at.set(`result:${r.id}`, {from, to: rows.length - 1});
	};
	for (const r of t.results.filter(r => !pinned(r))) {
		gap();
		table(r, true);
	}
	if (t.asked.length) {
		gap();
		rows.push(rule(w, copy.desk.youAnswered), []);
		for (const {question, answer} of t.asked) rows.push(...plainRows(question, w - 2, {color: c.muted}).map((r, i): Row => [{text: i ? '  ' : '? ', color: c.muted, chrome: true}, ...r]), ...plainRows(plain(answer), w - 2).map((r, i): Row => [{text: i ? '  ' : '→ ', color: c.accent, chrome: true}, ...r]));
	}
	const notes = [...t.notes].reverse();
	if (notes.length) {
		if (rows.length) {
			gap();
			rows.push(rule(w, copy.desk.onTheWay));
		}
		for (const n of notes) {
			gap();
			const from = rows.length;
			const {glyph, color} = MARKS[n.kind];
			const here = on === n.id;
			// A message it sent you opens with the words of its line.
			const whole = n.kind === 'sent' && n.detail !== null;
			rows.push(...plainRows(whole ? copy.desk.wroteToYou : noteText(n), w - 2 - WHEN, {bold: true, color: here ? c.accent : undefined}).map((r, i) => fit(ends(w, [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...r], i ? [] : [{text: when(n.at, now), color: c.muted, chrome: true}]), w, here ? c.userBg : undefined)));
			if (n.link) rows.push([{text: '  ', chrome: true}, {text: copy.desk.openPage, color: c.accent, underline: true, link: n.link}]);
			if (n.detail) rows.push(...markdownRows(n.detail, w - 2).map((r): Row => [{text: '  ', chrome: true}, ...r]));
			at.set(n.id, {from, to: rows.length - 1});
		}
	}
	if (others.length) {
		gap();
		rows.push(rule(w, copy.desk.otherResults));
		for (const r of others) table(r, opened(r));
	}
	return {rows, at};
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

type Table = Extract<Body, {form: 'table'}>;
// A value that has changed since the last version of the table, with what it was.
const withOld = ({rows, before}: Table & {before: string[][] | null}, i: number, j: number): string => {
	const now = rows[i]![j]!;
	const row = before?.find(b => b[0] === rows[i]![0]);
	return row && j > 0 && row[j] !== now ? `${now} *(${copy.desk.was(plain(row[j]!))})*` : now;
};
// One column as bars: the best one starred, the chosen one marked, and the goal
// drawn through them. The other columns go under each row.
const barRows = (r: Table & {before: string[][] | null}, w: number): Row[] => {
	const m = r.measure!;
	const values = r.rows.map(row => numberIn(row[m.column]!)!);
	const top = Math.max(...values.map(Math.abs), Math.abs(m.goal ?? 0)) || 1;
	const shown = r.rows.map((_, i) => plain(withOld(r, i, m.column)));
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
				.map((_, j) => ({v: plain(withOld(r, i, j)), j}))
				.filter(x => x.j !== 0 && x.j !== m.column && x.v)
				.map(({v, j}) => (v.length < 14 && numberIn(v) !== null ? `${plain(r.columns[j]!)} ${v}` : v))]
				.join(` ${g.dot} `);
			const name = cut(plain(row[0]!), nameW);
			const value = cut(shown[i]!, valueW);
			return [
				fit([
					{text: i === r.picked ? '◆ ' : strong ? '★ ' : '  ', color: i === r.picked ? c.attention : c.ok, chrome: true},
					{text: name + ' '.repeat(Math.max(0, nameW - stringWidth(name))), bold: strong || i === r.picked, color: strong ? c.ok : undefined},
					{text: '  '},
					{text: ' '.repeat(Math.max(0, valueW - stringWidth(value))) + value, bold: strong || i === r.picked},
					{text: ' ', chrome: true},
					...bar,
				], w),
				...(notes ? plainRows(notes, w - 2, {color: c.muted}).map((x): Row => [{text: '  ', chrome: true}, ...x]) : []),
			];
		}),
		[
			...(r.picked === null ? [] : [{text: '◆ ', color: c.attention}, {text: `${copy.desk.picked}   `, color: c.muted}]),
			{text: '★ ', color: c.ok},
			{text: copy.desk.best, color: c.muted},
			...(m.goal === null ? [] : [{text: '   ┊ ', color: c.attention}, {text: copy.desk.goal(String(m.goal)), color: c.muted}]),
		],
	];
};
// A list of yours, with where each thing stands.
const STANDS: Record<ListItem['state'], {glyph: string; color: string | undefined}> = {
	done: {glyph: '☑', color: c.ok},
	ready: {glyph: '◪', color: c.ok},
	doing: {glyph: '◐', color: c.working},
	open: {glyph: '☐', color: c.muted},
	yours: {glyph: '☐', color: c.attention},
	dropped: {glyph: '–', color: c.muted},
};
const itemRows = (i: ListItem, w: number): Row[] => {
	const {glyph, color} = STANDS[i.state];
	return [
		...plainRows(i.text, w - 2, {bold: i.state === 'yours', color: i.state === 'dropped' ? c.muted : undefined}).map((row, n): Row => [{text: n ? '  ' : `${glyph} `, color, chrome: true}, ...row]),
		...(i.note ? plainRows(plain(i.note), w - 2, {color: i.state === 'yours' ? c.attention : c.muted}).map((row): Row => [{text: '  ', chrome: true}, ...row]) : []),
	];
};
export const resultBody = (r: Result, w: number, marked: boolean): Row[] => {
	const {body} = r;
	const head = r.takeaway ? [...plainRows(r.takeaway, w), []] : [];
	if (body.form === 'page') return [...head, ...markdownRows(body.markdown, w)];
	if (body.form === 'list') return [...head, ...body.items.flatMap(i => itemRows(i, w))];
	const t = {...body, before: marked ? r.before : null};
	if (t.measure) return [...head, [{text: plain(t.columns[t.measure.column]!), color: c.muted}], ...barRows(t, w)];
	// The one it recommends is marked and in bold, whatever else its cells say.
	const rows = t.rows.map((row, i) => row.map((_, j) => (i === t.picked && j === 0 ? `◆ **${plain(withOld(t, i, j))}**` : withOld(t, i, j))));
	return [...head, ...markdownRows(tableText(t.columns, rows), w), ...(t.picked === null ? [] : [[], [{text: '◆ ', color: c.attention}, {text: copy.desk.picked, color: c.muted}] as Row])];
};
// The most that the end of a result's row takes: the pin, and the dot that
// says something in it has changed.
const TITLE_END = copy.desk.pinned.length + 3;
// One result: its name, which folds it to a line that still says what it came to,
// and the table under it. `here` is that you are on the line about it.
export const resultRows = (r: Result, w: number, {open, pinned, here, marked}: {open: boolean; pinned: boolean; here: boolean; marked: boolean}): Row[] => {
	const bg = here ? c.userBg : undefined;
	const fold = deskLink('fold', r.id);
	const end: Row = [...(marked && r.before ? [{text: '● ', color: c.accent, chrome: true}] : []), {text: pinned ? copy.desk.pinned : copy.desk.pin, color: pinned ? c.attention : c.muted, bold: pinned, link: deskLink('pin', r.id), chrome: true}];
	if (!open) return [fit(ends(w, [{text: '▸ ', color: c.muted, chrome: true}, {text: r.title, bold: true, color: here ? c.accent : undefined}, ...(r.takeaway ? [{text: `  ${r.takeaway}`, color: c.muted}] : [])], end), w, bg, fold)];
	return [
		...plainRows(r.title, w - 2 - TITLE_END, {bold: true, color: here ? c.accent : c.attention}).map((row, i) => fit(i ? [{text: '  ', chrome: true}, ...row] : ends(w, [{text: '▾ ', color: c.muted, chrome: true}, ...row], end), w, bg, fold)),
		[],
		...resultBody(r, w, marked),
	];
};
// Several, one under the other: what the agent has up on the right, the newest first,
// or the ones you pinned. `at` is the row each starts on.
export const resultsRows = (results: Result[], w: number, {on, seenAt, opened, pinned}: {on: string | null; seenAt: number; opened: (r: Result) => boolean; pinned: (r: Result) => boolean}): {rows: Row[]; at: Map<string, {from: number; to: number}>} => {
	const rows: Row[] = [];
	const at = new Map<string, {from: number; to: number}>();
	for (const [i, r] of results.entries()) {
		if (i) rows.push([]);
		const key = `result:${r.id}`;
		const own = resultRows(r, w, {open: opened(r), pinned: pinned(r), here: on === key, marked: r.at > seenAt});
		at.set(key, {from: rows.length, to: rows.length + own.length - 1});
		rows.push(...own);
	}
	return {rows, at};
};

// ------------------------------------------------------------- the edges

// A name on the left and things to click on the right. What is said beside the
// name is cut to the room there is for it, and the keys are left out before that.
const LEAST_ABOUT = 12;
export const barRow = (w: number, name: string, about: string, items: {text: string; key?: string; link: string}[]): Row => {
	const left = (said: string): Row => [{text: name.toUpperCase(), color: FOUND, bold: true, chrome: true}, ...(said ? [{text: `  ${said}`, color: c.muted, chrome: true}] : [])];
	const right = (keys: boolean) => items.flatMap((x, i): Row => [...(i ? [{text: '   ', chrome: true}] : []), {text: x.text, color: c.accent, link: x.link, chrome: true}, ...(keys && x.key ? [{text: ` ${x.key}`, color: c.muted, link: x.link, chrome: true}] : [])]);
	const fits = (l: Row, r: Row) => widthOf(l) + 1 + widthOf(r) <= w;
	const keys = fits(left(cut(about, LEAST_ABOUT)), right(true));
	const room = w - widthOf(left('')) - widthOf(right(keys)) - 4;
	return ends(w, left(room < LEAST_ABOUT ? '' : cut(about, room)), right(keys));
};
// When the agent expects to finish, and how much later that is than it first said.
export const etaText = (eta: Desk['eta'], now: number): {text: string; late: boolean} | null => {
	// One given in a turn that has ended, and gone by, says nothing any more.
	if (!eta || (eta.over && eta.finish <= now)) return null;
	const slip = Math.round((eta.finish - eta.first) / 60_000);
	return {text: `${eta.finish > now ? copy.desk.eta(clock(eta.finish)) : copy.desk.etaPast(clock(eta.finish))}${slip >= 5 ? `, ${copy.desk.later(duration(slip * 60))}` : ''}`, late: eta.finish <= now || slip >= 5};
};
