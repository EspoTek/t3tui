// Days and hours for the usage report: dates in an IANA zone, and the
// whole-hour zone a window is cut in for ccusage.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const formats = new Map<string, Intl.DateTimeFormat>();
const formatIn = (tz: string): Intl.DateTimeFormat => {
	let f = formats.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'});
		formats.set(tz, f);
	}
	return f;
};

// The wall clock in `tz` at `ms`, as numbers.
const wallClock = (ms: number, tz: string) => {
	const parts: Record<string, number> = {};
	for (const p of formatIn(tz).formatToParts(ms)) if (p.type !== 'literal') parts[p.type] = Number(p.value);
	const get = (k: string) => {
		const v = parts[k];
		if (v === undefined) throw new Error(`no ${k} in the date ${ms} formatted in ${tz}`);
		return v;
	};
	return {year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second')};
};

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

// YYYY-MM-DD of a UTC midnight.
const utcDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// The date (YYYY-MM-DD) in `tz` at `ms`.
export const dateIn = (ms: number, tz: string): string => {
	const w = wallClock(ms, tz);
	return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
};

// The last `count` dates in `tz`, oldest first, ending with today's.
export const reportDays = (now: number, tz: string, count: number): string[] => {
	if (!Number.isInteger(count) || count < 1) throw new Error(`the usage report needs at least one day, not ${count}`);
	const today = Date.parse(`${dateIn(now, tz)}T00:00:00Z`);
	return Array.from({length: count}, (_, i) => utcDate(today - (count - 1 - i) * DAY));
};

// How far `tz` is ahead of UTC at `ms`.
const offsetAt = (ms: number, tz: string): number => {
	const w = wallClock(ms, tz);
	return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
};

// The moment a date (YYYY-MM-DD) begins in `tz`. The offset is looked up
// twice, so a day whose offset differs from the UTC midnight's (a change of
// summer time between the two) comes out right.
export const startOfDay = (date: string, tz: string): number => {
	const midnightUtc = Date.parse(`${date}T00:00:00Z`);
	if (Number.isNaN(midnightUtc)) throw new Error(`${date} isn't a date (YYYY-MM-DD)`);
	const guess = midnightUtc - offsetAt(midnightUtc, tz);
	return midnightUtc - offsetAt(guess, tz);
};

// A moment as ISO 8601 with an explicit offset, to the second, which
// Python's datetime.fromisoformat reads from Python 3.7 on (it reads a
// trailing Z only from 3.11).
export const isoWithOffset = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}+00:00`;

// ccusage cuts days at midnight in a time zone, so a window is read from the
// whole hour nearest its start, in the fixed zone whose midnight falls on
// that hour. IANA's Etc/GMT zones carry the opposite sign to the offset
// (Etc/GMT-2 is UTC+2); of the two zones that fit an hour (UTC+12 and UTC-12,
// say), the one from UTC-11 to UTC+12 is taken. `since` is that zone's date
// at the hour, as ccusage's --since wants it (YYYYMMDD).
export type WholeHourCut = {at: number; zone: string; since: string};
export const wholeHourCut = (start: number): WholeHourCut => {
	const at = Math.round(start / HOUR) * HOUR;
	const ahead = (24 - new Date(at).getUTCHours()) % 24;
	const offset = ahead > 12 ? ahead - 24 : ahead;
	const zone = offset === 0 ? 'Etc/GMT' : offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
	return {at, zone, since: utcDate(at + offset * HOUR).replaceAll('-', '')};
};
