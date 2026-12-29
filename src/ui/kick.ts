// When a kicked thread comes back: the times to choose from, reading one you type, and
// how one is written. T3 Code's Snooze menu offers the same ones.
import * as chrono from 'chrono-node';
import {copy} from './copy.ts';
import {KICKED_FOR_GOOD} from './model.ts';
import {clock} from './pageRows.ts';

const MORNING = 9;
const EVENING = 18;
const HOUR_MS = 3_600_000;

export type KickChoice = {key: string; label: string; until: number};
// Soonest first, without those that have passed today, then for good.
export const kickChoices = (now: number): KickChoice[] => {
	const d = new Date(now);
	const on = (days: number, hour: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime();
	const monday = ((1 - d.getDay() + 7) % 7) || 7;
	const timed: KickChoice[] = [
		{key: 'hour', label: copy.kick.hour, until: now + HOUR_MS},
		{key: 'hours', label: copy.kick.hours, until: now + 3 * HOUR_MS},
		{key: 'evening', label: copy.kick.evening, until: on(0, EVENING)},
		{key: 'tomorrow', label: copy.kick.tomorrow, until: on(1, MORNING)},
		// On a Sunday that is tomorrow, which is there already.
		...(monday === 1 ? [] : [{key: 'monday', label: copy.kick.monday, until: on(monday, MORNING)}]),
	];
	return [...timed.filter(x => x.until > now).sort((a, b) => a.until - b.until), {key: 'good', label: copy.kick.forGood, until: KICKED_FOR_GOOD}];
};

// The time in what you typed ("3pm", "fri 9:30", "2 jan", "in 45 min"), days before
// months. All of it has to be part of the time, so that nothing you typed is passed over.
// A day alone means its morning, and a morning or an evening the hour the list gives it.
export const timeIn = (typed: string, now: number): {at: number} | {problem: 'unread' | 'passed'} => {
	const text = typed.trim().replace(/^(until|till|at|on)\s+/i, '');
	const [found] = chrono.en.GB.parse(text, new Date(now), {forwardDate: true});
	if (!found || found.text !== text) return {problem: 'unread'};
	const date = found.date();
	const tags = found.tags();
	const part = [...tags].find(t => /^casualReference\/(morning|afternoon|evening|tonight|midnight|noon)$/.test(t))?.split('/')[1];
	if (!found.start.isCertain('hour')) {
		if (part === undefined || part === 'morning') date.setHours(MORNING, 0, 0, 0);
		else if (part === 'evening') date.setHours(EVENING, 0, 0, 0);
	}
	return date.getTime() > now ? {at: date.getTime()} : {problem: 'passed'};
};

const WEEK_MS = 6 * 24 * HOUR_MS;
// The time today, the day and time this week, and the date after that, with its year only
// once that could be mistaken; `short` leaves the time off a date, for the thread list.
export const backAt = (until: number, now: number, short = false): string => {
	const d = new Date(until);
	if (d.toDateString() === new Date(now).toDateString()) return clock(until);
	if (until - now < WEEK_MS) return `${d.toLocaleDateString('en-AU', {weekday: 'short'})} ${clock(until)}`;
	const year = until - now < 300 * 24 * HOUR_MS ? undefined : ('numeric' as const);
	const day = d.toLocaleDateString('en-AU', {day: 'numeric', month: 'short', year});
	return short ? day : `${day} ${clock(until)}`;
};
