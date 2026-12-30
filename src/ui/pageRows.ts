import stringWidth from 'string-width';
import type {Desk, Need, Secret} from '../desk/desk.ts';
import {plain, tableText} from '../desk/words.ts';
import {YOURS, type Page, type PageResult} from '../pages/page.ts';
import {copy} from './copy.ts';
import type {Standing} from './model.ts';
import {markdownRows} from './markdown.tsx';
import type {Row, Span} from './rows.ts';
import {c, reply as look} from './theme.ts';
import {duration, plainRows} from './Transcript.tsx';

// A thread's page (src/pages) as rows (rows.ts): the three things it always says, on top,
// then its results in the form and the place its writer gave them. Only functions from
// what there is to what is drawn, so that the pane (PageView.tsx) has nothing to work out.

// ------------------------------------------------------------- clicks

// Something in these rows that a click does is a link of its own kind, on every
// span it covers, so clicks, menus and the panes work as they do for any other
// link (see links.ts). `on` is what it is about.
export type DeskAction = {do: 'answer' | 'done' | 'dismiss' | 'fold' | 'passed' | 'settle' | 'conversation' | 'page' | 'output'; on: string};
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
// A row cut or padded to exactly `w` columns, on a background if it is given one.
export const fit = (row: Row, w: number, bg?: string): Row => {
	const out: Row = [];
	let used = 0;
	for (const s of row) {
		const n = stringWidth(s.text);
		const text = used + n > w ? cut(s.text, w - used) : s.text;
		if (text) out.push({...s, text, ...(bg && !s.backgroundColor && {backgroundColor: bg})});
		used += stringWidth(text);
		if (used >= w || text !== s.text) break;
	}
	if (used < w) out.push({text: ' '.repeat(w - used), chrome: true, ...(bg && {backgroundColor: bg})});
	return out;
};
// Spans at both ends of a row, the ones on the left giving way.
export const ends = (w: number, left: Row, right: Row): Row => {
	const r = widthOf(right);
	return [...fit(left, Math.max(0, w - r - (r ? 1 : 0))), ...(r ? [{text: ' ', chrome: true}, ...right] : [])];
};
const two = (n: number) => String(n).padStart(2, '0');
export const clock = (at: number) => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`;
// The time today, the day this week, and the date before that.
export const when = (at: number, now: number): string => {
	const d = new Date(at);
	if (d.toDateString() === new Date(now).toDateString()) return clock(at);
	return now - at < 6 * 86_400_000 ? d.toLocaleDateString('en-AU', {weekday: 'short'}) : d.toLocaleDateString('en-AU', {day: 'numeric', month: 'short'});
};
const gap: Row = [];
export const muted = (rows: Row[]): Row[] => rows.map(row => row.map(s => (s.link ? s : {...s, color: c.muted})));
// Rows set in by a mark on the first of them, or on every one (`edge`).
export const under = (mark: Span, rows: Row[], edge = false): Row[] => rows.map((row, i) => [i && !edge ? {text: ' '.repeat(stringWidth(mark.text)), chrome: true} : {...mark, chrome: true}, ...row]);
export const linked = (rows: Row[], link: string): Row[] => rows.map(row => row.map(s => (s.link ? s : {...s, link})));
// Markdown without what a reply gives its first paragraph and its questions, which is a
// band across the page: a paragraph is drawn as a list item with its bullet taken off.
const OWN_KIND = /^\s*([-*+] |\d+[.)] |#{1,6} |\||>|```)/;
export const prose = (text: string, w: number): Row[] =>
	text
		.trim()
		.split(/\n{2,}(?=(?:[^`]*```[^`]*```)*[^`]*$)/)
		.flatMap((part, i) => {
			const rows = OWN_KIND.test(part) ? markdownRows(part, w) : markdownRows(`- ${part.replace(/\n/g, '\n  ')}`, w + 2).map(row => row.map((s, j) => (j === 0 ? {...s, text: s.text.slice(2)} : s)).filter(s => s.text));
			return i ? [gap, ...rows] : rows;
		});

// ------------------------------------------------------------- the results

// A column of a table is as wide as its cells need, so a narrow page is what wraps it.
const table = (r: Extract<PageResult, {show: 'table'}>, w: number): Row[] => [
	...markdownRows(tableText(r.columns, r.rows.map((row, i) => row.map((cell, j) => (i === r.pick && j === 0 ? `◆ **${cell}**` : cell)))), w),
	...(r.pick === null ? [] : [[{text: '◆ ', color: c.attention}, {text: copy.page.picked, color: c.muted}]]),
];
const bars = (r: Extract<PageResult, {show: 'bars'}>, w: number): Row[] => {
	const top = Math.max(...r.bars.map(b => Math.abs(b.value))) || 1;
	const best = (r.better === 'lower' ? Math.min : Math.max)(...r.bars.map(b => b.value));
	const values = r.bars.map(b => `${b.value} ${r.unit}`.trim());
	const valueW = Math.max(...values.map(v => stringWidth(v)));
	const nameW = Math.min(Math.max(...r.bars.map(b => stringWidth(b.name))), Math.max(8, Math.floor((w - valueW) * 0.45)));
	const barW = Math.max(0, w - nameW - valueW - 5);
	return r.bars.flatMap((b, i) => {
		const strong = b.value === best;
		const color = strong ? c.ok : c.accent;
		const n = b.value === 0 ? 0 : Math.max(1, Math.round((Math.abs(b.value) / top) * barW));
		const value = cut(values[i]!, valueW);
		return [
			fit([{text: strong ? '★ ' : '  ', color: c.ok, chrome: true}, ...fit([{text: b.name, bold: strong}], nameW), {text: '  '}, {text: ' '.repeat(valueW - stringWidth(value)) + value, bold: strong}, {text: ' ', chrome: true}, {text: '▇'.repeat(Math.min(n, barW)), color, chrome: true}], w),
			...(b.note ? muted(under({text: '  '}, plainRows(b.note, w - 2, {}))) : []),
		];
	});
};
// Figures side by side, each over what it counts.
const FIGURE_W = 30;
const numbers = (r: Extract<PageResult, {show: 'numbers'}>, w: number): Row[] => {
	const cw = Math.min(FIGURE_W, Math.floor((w - 3 * (r.items.length - 1)) / r.items.length));
	const cells = r.items.map(i => [[{text: i.value, color: '#ffffff', bold: true}], ...plainRows(i.what, cw, {color: c.muted})]);
	return Array.from({length: Math.max(...cells.map(x => x.length))}, (_, n) => cells.flatMap((x, i) => [...(i ? [{text: '   ', chrome: true}] : []), ...fit(x[n] ?? [], cw)]));
};
export const STANDS = {done: ['☑', c.ok], doing: ['◐', c.working], next: ['☐', c.muted], yours: ['◆', c.attention], problem: ['!', c.err], dropped: ['–', c.muted]} as const;
const list = (r: Extract<PageResult, {show: 'list'}>, w: number): Row[] =>
	r.items.flatMap(i => {
		const [glyph, color] = STANDS[i.state];
		return under({text: `${glyph} `, color}, [...plainRows(plain(i.text), w - 2, {bold: i.state === 'yours' || i.state === 'problem', ...(i.state === 'dropped' && {color: c.muted})}), ...(i.note ? muted(prose(i.note, w - 2)) : [])]);
	});
const TIMES = {done: ['✓', c.ok], now: ['●', c.working], next: ['○', c.muted], yours: ['◆', c.attention]} as const;
const MOST_WHEN = 20;
const times = (r: Extract<PageResult, {show: 'times'}>, w: number): Row[] => {
	const at = Math.min(MOST_WHEN, Math.max(...r.items.map(i => stringWidth(i.when))));
	return r.items.flatMap(i => {
		const [glyph, color] = TIMES[i.state];
		const text = plainRows(plain(i.text), w - at - 4, {bold: i.state === 'yours', ...(i.state === 'done' && {color: c.muted})});
		const said = plainRows(i.when, at, {color: i.state === 'now' ? c.working : c.muted});
		return Array.from({length: Math.max(text.length, said.length)}, (_, n) => [{text: n ? '  ' : `${glyph} `, color, chrome: true}, ...fit(said[n] ?? [], at), {text: '  ', chrome: true}, ...(text[n] ?? [])]);
	});
};
const body = (r: PageResult, w: number): Row[] => {
	if (r.show === 'text') return prose(r.markdown, w);
	const says = r.says ? muted(prose(r.says, w)) : [];
	switch (r.show) {
		case 'table':
			return [...says, ...table(r, w)];
		case 'bars':
			return [...says, ...bars(r, w)];
		case 'numbers':
			return [...numbers(r, w), ...says];
		case 'list':
			return [...says, ...list(r, w)];
		case 'times':
			return [...says, ...times(r, w)];
		case 'open':
			return [...says, ...r.items.flatMap(i => under({text: '↗ ', color: c.accent}, [...prose(`[${i.name}](${i.url})`, w - 2), ...(i.note ? muted(prose(i.note, w - 2)) : [])]))];
	}
};
// A folded one is its title until you click it.
const resultRows = (r: PageResult, w: number, open: boolean, here: boolean): Row[] => {
	const title = plainRows(`${r.folded ? (open ? '▾ ' : '▸ ') : ''}${r.title}`, w, {bold: open || here, color: here ? c.accent : open ? c.attention : c.muted});
	return [...(r.folded ? linked(title, deskLink('fold', r.id)) : title), ...(open ? body(r, w) : [])];
};

// ------------------------------------------------------------- what is yours

// What waits on you has an amber edge the whole way down, brighter while it is the one
// the prompt below asks. A question's answers are in that prompt, and what speaks for and
// against it may be over the page (sidesRows.ts): then it is `argued` and not here as well.
const EDGE = '#8a6a10';
export const SIDES = {for: ['+', c.ok], against: ['−', c.err]} as const;
const sidesOf = (n: Need, w: number): Row[] => {
	if (!n.sides) return [];
	const points = (['for', 'against'] as const).flatMap(side => n.sides![side].flatMap(x => under({text: `${SIDES[side][0]} `, color: SIDES[side][1]}, prose(x, w - 2))));
	return points.length ? [gap, ...plainRows(copy.desk.sidesOf(plain(n.options[0]!.label)), w, {color: c.muted}), ...points] : [];
};
const needRows = (n: Need, w: number, here: boolean, asked: boolean, argued: boolean): Row[] => {
	const right: Row = [...(n.kind === 'action' && n.command === null ? [{text: copy.page.done, color: c.accent, link: deskLink('done', n.key), chrome: true}, {text: '  ', chrome: true}] : []), {text: '×', color: c.muted, link: deskLink('dismiss', n.key), chrome: true}];
	const inner = w - 2;
	const title = linked(plainRows(plain(n.text), inner - widthOf(right) - 2, {bold: true, ...(here && {color: c.accent})}), deskLink('answer', n.key));
	return under(
		{text: '▌ ', color: asked || here ? c.attention : EDGE},
		[
			...title.map((row, i) => (i ? row : ends(inner, row, right))),
			...(n.why ? prose(n.why, inner) : []),
			...(argued ? [] : sidesOf(n, inner)),
			...(n.how.length ? [gap, ...n.how.flatMap((t, i) => markdownRows(`${i + 1}. ${t}`, inner))] : []),
			...(n.command ? [gap, ...plainRows(n.command.text, inner, {color: c.accent})] : []),
			...(asked || !n.options.length ? [] : [gap, ...linked(n.options.flatMap(o => plainRows(`○ ${o.label}`, inner, {color: c.accent})), deskLink('answer', n.key))]),
		],
		true,
	);
};
const secretRows = (s: Secret, w: number): Row[] => under({text: '▌ ', color: c.attention}, [...plainRows(s.label, w - 2, {bold: true}), ...muted(plainRows(`${s.reason ? `${s.reason} ` : ''}(${copy.page.typeBelow})`, w - 2, {}))], true);

// ------------------------------------------------------------- the top

const LOOKS = {ready: ['✓', c.ready], yours: ['◆', c.attention], later: ['◐', '#9a9a9a'], writing: ['◌', '#9a9a9a']} as const;
export const standingText = (s: Standing): string => (s.look === 'yours' ? copy.page.forYou(s.count) : s.look === 'later' ? (s.until ? copy.page.until(s.until) : copy.page.later) : copy.page[s.look]);
// Whether the thread can be settled, which is the first thing to know of it.
export const standingRows = (s: Standing, why: string, w: number, key: string): Row[] => {
	const [glyph, color] = LOOKS[s.look];
	const chip: Span = {text: ` ${glyph} ${standingText(s).toUpperCase()} `, color: '#000000', backgroundColor: color, bold: true};
	const right: Row = s.look === 'ready' ? [{text: key, color: c.accent, bold: true, link: deskLink('settle'), chrome: true}, {text: ` ${copy.page.settles}`, color: c.muted, link: deskLink('settle'), chrome: true}] : [];
	const from = widthOf([chip]) + 2;
	return plainRows(why, Math.max(12, w - from - (right.length ? widthOf(right) + 2 : 0)), {}).map((row, i) => (i ? [{text: ' '.repeat(from), chrome: true}, ...row] : ends(w, [chip, {text: '  ', chrome: true}, ...row], right)));
};
// What you had asked stands over the answer: you may be back hours later. Pages from
// before build 128 don't say.
const answerRows = (p: Page, w: number, old: boolean): Row[] => [
	...(p.asked ? under({text: '▌ ', color: old ? c.muted : look.leadEdge}, plainRows(copy.page.asked(plain(p.asked)), w - 3, {color: c.muted}), true).map(row => fit(row, w, old ? undefined : look.leadBg)) : []),
	...under({text: '▌ ', color: old ? c.muted : look.leadEdge}, prose(p.answer, w - 3), true).map(row => fit(row.map(s => (s.link || s.chrome ? {...s, bold: true} : {...s, bold: true, color: old ? c.muted : look.leadStrong})), w, old ? undefined : look.leadBg)),
	...p.corrected.flatMap(x => [...under({text: '✗ ', color: c.err}, plainRows(plain(x.was), w - 2, {color: c.muted, strikethrough: true})), ...under({text: '  '}, prose(x.now, w - 2))]),
];

// ------------------------------------------------------------- the page

export type PageLook = {
	desk: Desk;
	// How the thread stands, or null while its agent is at work.
	standing: Standing | null;
	// Why the page isn't from the last turn, when writing that failed.
	problem: string | null;
	// The line you are on, what is asked in the prompt below, and what is open.
	on: string | null;
	asked: ReadonlySet<string>;
	// The question that is argued over the page, by its key.
	argued: string | null;
	opened: ReadonlySet<string>;
	passedOpen: boolean;
	now: number;
	settleKey: string;
};
// `at` is where each thing you can go to is, and `order` the way from one to the next.
export type PageLayout = {rows: Row[]; at: Map<string, {from: number; to: number}>; order: string[]};
export const foldKey = (id: string) => `fold:${id}`;

// Side by side takes at least this much for each, and one alone gets no wider than is
// easy to read.
const LEAST = 44;
export const WIDEST = 118;
const ACROSS = ' │ ';
// What a failure says runs on into links and numbers; the conversation has all of it.
const MOST_FAILURE = 240;
export const pageRows = ({desk, standing, problem, on, asked, argued, opened, passedOpen, now, settleKey}: PageLook, w: number): PageLayout => {
	const rows: Row[] = [];
	const at: PageLayout['at'] = new Map();
	const order: string[] = [];
	const put = (own: Row[]) => {
		if (!own.length) return;
		if (rows.length) rows.push(gap);
		rows.push(...own);
	};
	// Things under one another, with where each is from the first row of them.
	type Placed = {key: string | null; rows: Row[]}[];
	const stack = (parts: Placed): {rows: Row[]; marks: {key: string; from: number; to: number}[]} => {
		const out: Row[] = [];
		const marks: {key: string; from: number; to: number}[] = [];
		for (const p of parts.filter(p => p.rows.length)) {
			if (out.length) out.push(gap);
			if (p.key !== null) marks.push({key: p.key, from: out.length, to: out.length + p.rows.length - 1});
			out.push(...p.rows);
		}
		return {rows: out, marks};
	};
	const place = (s: ReturnType<typeof stack>) => {
		if (!s.rows.length) return;
		const from = rows.length + (rows.length ? 1 : 0);
		put(s.rows);
		for (const m of s.marks) {
			at.set(m.key, {from: from + m.from, to: from + m.to});
			order.push(m.key);
		}
	};

	const {page, needs, passed, secrets, going} = desk;
	const old = going !== null;
	const yours = (cw: number): Placed => [...secrets.map(s => ({key: null, rows: secretRows(s, cw)})), ...needs.map(n => ({key: n.key, rows: needRows(n, cw, on === n.key, asked.has(n.key), argued === n.key)}))];

	if (standing) put(standingRows(standing, standing.look === 'writing' ? copy.page.writingWhy : (page?.page.settle.why ?? ''), w, settleKey));
	if (problem !== null) put(plainRows(problem, w, {color: c.warn}));
	for (const n of desk.news.filter(n => n.kind === 'failed')) put(plainRows(cut(copy.page.failed(plain(n.text)), Math.min(MOST_FAILURE, 4 * w)), w, {color: c.err}));
	// A turn that has ended says what it came to at once, and the page follows.
	if (desk.reply?.byYou) {
		place(stack(yours(Math.min(w, WIDEST))));
		put(markdownRows(desk.reply.text, Math.min(w, WIDEST)));
		return {rows, at, order};
	}
	if (page) {
		if (old) put(plainRows(copy.page.from(when(page.at, now)), w, {color: c.muted}));
		put(answerRows(page.page, w, old));
	}
	const layout = page ? page.page.layout : [];
	// What came up since the page was written is yours too, and goes first in any case.
	const waits = needs.length + secrets.length > 0;
	for (const ids of waits && !layout[0]?.includes(YOURS) ? [[YOURS], ...layout] : layout) {
		const cells = ids
			.map(id => {
				if (id === YOURS) return (cw: number) => stack(yours(cw));
				const r = page!.page.results.find(x => x.id === id)!;
				const open = !r.folded || opened.has(r.id);
				return (cw: number) => stack([{key: r.folded ? foldKey(r.id) : null, rows: resultRows(r, cw, open, on === foldKey(r.id))}]);
			})
			.filter(cell => cell(WIDEST).rows.length);
		const cw = Math.floor((w - ACROSS.length * (cells.length - 1)) / cells.length);
		if (cells.length < 2 || cw < LEAST) {
			for (const cell of cells) place(cell(Math.min(w, WIDEST)));
			continue;
		}
		const drawn = cells.map(cell => cell(cw));
		place({
			rows: Array.from({length: Math.max(...drawn.map(d => d.rows.length))}, (_, n) => drawn.flatMap((d, i) => [...(i ? [{text: ACROSS, color: c.subtle, chrome: true}] : []), ...fit(d.rows[n] ?? [], cw)])),
			marks: drawn.flatMap(d => d.marks),
		});
	}
	// What was asked before you last wrote can still be answered.
	if (passed.length) {
		put(linked(plainRows(`${passedOpen ? '▾' : '▸'} ${copy.page.passed(passed.length)}`, w, {color: c.muted}), deskLink('passed')));
		if (passedOpen) place(stack(passed.map(n => ({key: n.key, rows: needRows(n, Math.min(w, WIDEST), on === n.key, asked.has(n.key), argued === n.key)}))));
	}
	const gave = desk.news.filter(n => n.kind === 'made' || n.kind === 'sent');
	if (gave.length) put(gave.flatMap(n => under({text: n.kind === 'made' ? '↗ ' : '✉ ', color: c.accent}, n.link ? linked(plainRows(n.text, w - 2, {color: c.accent, underline: true}), n.link) : prose(n.text, w - 2))));
	return {rows, at, order};
};

// ------------------------------------------------------------- while it works

// What the agent is at, over the page: how long it has been, its last few steps, and
// what it has told you in this turn. The steps are T3's own record of them, so they are
// there whatever the agent says. They always take the same rows, so that the page under
// them stays where it is.
const STEPS = 4;
const MOST_NEWS = 4;
export const workRows = ({going, news, withdrawn}: Desk, verb: string, startedAt: number, now: number, spinner: string, w: number, short: boolean): Row[] => {
	if (!going) return [];
	const {count, last} = going.steps;
	const told = news.filter(n => n.kind === 'news').slice(-MOST_NEWS).reverse();
	const shown = last.slice(0, short ? 1 : STEPS);
	return [
		ends(w, [{text: `${spinner} `, color: c.claude, chrome: true}, {text: verb, color: c.shimmer}, {text: ` (${duration(Math.max(0, Math.floor((now - startedAt) / 1000)))})`, color: c.muted}], count ? [{text: copy.page.steps(count), color: c.muted}] : []),
		...Array.from({length: short ? 1 : STEPS}, (_, i): Row => (shown[i] ? [{text: '  ', chrome: true}, {text: cut(shown[i]!.text, w - 2), color: i ? (i < 3 ? c.muted : c.subtle) : undefined}] : [])),
		...withdrawn.slice(-1).map((x): Row => fit([{text: `${copy.desk.withdrew(plain(x.because))} `, color: c.muted}, {text: plain(x.text), color: c.muted, strikethrough: true}], w)),
		...told.map((n): Row => fit([{text: `${clock(n.at)} `, color: c.muted}, ...(prose(n.text, 1000)[0] ?? [])], w)),
	];
};

// ------------------------------------------------------------- the conversation

// A name on the left and things to click on the right, over the conversation. The keys
// are left out before what they are for.
export const barRow = (w: number, name: string, about: string, items: {text: string; key?: string; link: string}[]): Row => {
	const left: Row = [{text: name.toUpperCase(), color: c.accent, bold: true, chrome: true}, ...(about ? [{text: `  ${about}`, color: c.muted, chrome: true}] : [])];
	const right = (keys: boolean) => items.flatMap((x, i): Row => [...(i ? [{text: '   ', chrome: true}] : []), {text: x.text, color: c.accent, link: x.link, chrome: true}, ...(keys && x.key ? [{text: ` ${x.key}`, color: c.muted, link: x.link, chrome: true}] : [])]);
	return ends(w, left, right(widthOf(left) + 1 + widthOf(right(true)) <= w));
};
