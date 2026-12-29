import stringWidth from 'string-width';
import type {Desk} from '../desk/desk.ts';
import {figure, plain} from '../desk/words.ts';
import {logOf, type Shown} from '../pages/work.ts';
import {copy} from './copy.ts';
import {clock, cut, deskLink, ends, fit, linked, muted, prose, STANDS, under, WIDEST} from './pageRows.ts';
import type {Row} from './rows.ts';
import {c} from './theme.ts';
import {plainRows} from './Transcript.tsx';

// The log of a thread (src/pages/work.ts) as rows: what is to be done, what each try at a
// better figure came to, and what has been done, the newest first. It stands to the right
// of the page, and under it where there is no room for both.

const gap: Row = [];
const heading = (text: string, w: number): Row[] => plainRows(text, w, {color: c.attention, bold: true});

// ------------------------------------------------------------- to do

// What is yours comes from the page and what the agent has asked since, so that it goes
// the moment you have seen to it. It is said in full there, and a click goes to it.
const toDo = ({needs}: Desk, {open}: Shown, w: number): Row[] => {
	if (!needs.length && !open.length) return [];
	const [mine, mineColor] = STANDS.yours;
	return [
		...heading(copy.log.toDo, w),
		...needs.flatMap(n => linked([[{text: `${mine} `, color: mineColor, chrome: true}, {text: cut(plain(n.text), w - 2), color: mineColor}]], deskLink('answer', n.key))),
		...open.flatMap(j => {
			const [glyph, color] = STANDS[j.state];
			return under({text: `${glyph} `, color}, [...plainRows(plain(j.text), w - 2), ...(j.note ? muted(prose(j.note, w - 2)) : [])]);
		}),
	];
};

// ------------------------------------------------------------- the tries at a figure

// What it is now and what it was, and then a line for each try with a bar as long as its
// figure. The best is starred, in grey when it isn't what you have, and the first, which is
// how it was before, was neither kept nor turned down.
const tries = (climb: Shown['climbs'][number], w: number): Row[] => {
	const measured = climb.tries.flatMap(t => (t.value === null ? [] : [t.value]));
	if (!measured.length) return [];
	const said = (n: number) => figure(n, climb.unit);
	const best = (climb.better === 'lower' ? Math.min : Math.max)(...measured);
	const top = Math.max(...measured.map(Math.abs)) || 1;
	const first = climb.tries.find(t => t.value !== null)!;
	const now = climb.tries.findLast(t => t.kept && t.value !== null);
	const values = climb.tries.map(t => (t.value === null ? copy.log.noFigure : said(t.value)));
	const valueW = Math.max(...values.map(v => stringWidth(v)));
	const room = w - 2 - valueW - 2;
	const nameW = Math.min(Math.max(...climb.tries.map(t => stringWidth(plain(t.name)))), Math.max(12, Math.floor(room * 0.68)));
	const barW = Math.max(0, room - nameW - 1);
	return [
		...heading(climb.what, w),
		[
			...(now ? [{text: said(now.value!), color: '#ffffff', bold: true}, {text: ` ${copy.log.now}`, color: c.muted}] : []),
			...(now !== first ? [{text: `${now ? ', ' : ''}${copy.log.from(said(first.value!))}`, color: c.muted}] : []),
			...(climb.goal === null ? [] : [{text: ` · ${copy.log.goal(said(climb.goal))}`, color: c.muted}]),
		],
		...climb.tries
			.map((t, i): Row[] => {
				const star = t.value === best;
				const color = t.kept ? undefined : c.muted;
				const n = t.value === null || t.value === 0 ? 0 : Math.max(1, Math.round((Math.abs(t.value) / top) * barW));
				const name = plainRows(plain(t.name), nameW, {color});
				return [
					...name.map((row, line): Row => [
						line ? {text: '  ', chrome: true} : {text: star ? '★ ' : !i ? '○ ' : t.kept ? '✓ ' : '✗ ', color: t.kept && (i || star) ? c.ok : c.muted, chrome: true},
						...fit(row, nameW),
						...(line ? [] : [{text: ' '.repeat(2 + valueW - stringWidth(values[i]!)), chrome: true}, {text: values[i]!, color, bold: star}, {text: ` ${'▇'.repeat(Math.min(n, barW))}`, color: !t.kept ? c.subtle : star ? c.ok : c.accent, chrome: true}]),
					]),
					...(t.note ? muted(under({text: '  '}, prose(t.note, w - 2))) : []),
				];
			})
			.reverse()
			.flat(),
	];
};

// ------------------------------------------------------------- done

const dayOf = (at: number, now: number): string => {
	const d = new Date(at);
	return d.toDateString() === new Date(now).toDateString() ? copy.log.today : d.toLocaleDateString('en-AU', {weekday: 'short', day: 'numeric', month: 'short'});
};
const done = ({over}: Shown, unread: number, w: number, now: number): Row[] => {
	if (!over.length) return [];
	const rows: Row[] = [];
	let day = '';
	for (const j of over) {
		const its = dayOf(j.at, now);
		if (its !== day) rows.push(...(day ? [gap] : []), day ? [{text: its, color: c.muted}] : ends(w, heading(copy.log.done, w)[0]!, [{text: its, color: c.muted}]));
		day = its;
		const [glyph, color] = STANDS[j.state];
		const text = plainRows(plain(j.text), w - 8, j.state === 'dropped' ? {color: c.muted, strikethrough: true} : {});
		rows.push(...under({text: `${glyph} `, color}, [...text, ...(j.note ? muted(prose(j.note, w - 8)) : [])].map((row, i): Row => [{text: i ? '      ' : `${clock(j.at)} `, color: c.muted, chrome: true}, ...row])));
	}
	return [...rows, ...(unread ? [gap, ...plainRows(copy.log.unread(unread), w, {color: c.muted})] : [])];
};

// ------------------------------------------------------------- the log

// Null for a thread in which nothing has been done but talk, or whose page is from before
// there were any.
export const logRows = (desk: Desk, w: number, now: number): Row[] | null => {
	const {log} = desk;
	if (!log.entries.length) return null;
	const shown = logOf(log.entries);
	return [toDo(desk, shown, w), ...shown.climbs.map(x => tries(x, w)), done(shown, log.unread, w, now)].filter(part => part.length).flatMap((part, i) => (i ? [gap, ...part] : part));
};

// How wide it is beside a page in `w` columns, with what stands between the two, or null
// when it goes under it. A page has no use for more than WIDEST where its results stand
// one under another, so that is where the log's room comes from first.
export const BETWEEN = 3;
const LEAST = 36;
const MOST = 60;
const LEAST_PAGE = 72;
export const logWidth = (w: number): number | null => {
	if (w < LEAST_PAGE + BETWEEN + LEAST) return null;
	return Math.min(MOST, w - BETWEEN - LEAST_PAGE, Math.max(LEAST, Math.round(w * 0.3), w - BETWEEN - WIDEST));
};
