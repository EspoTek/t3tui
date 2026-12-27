import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// What t3tui remembers about the desks (src/desk) that isn't in the threads: up
// to when you have seen each thread's news, the results you pinned, and
// whether the news column is shown. A file of its own, only for this machine:
// the settings file is synced to machines whose t3tui may be older, and refuses
// anything it doesn't know.
//
//   {
//     "seen": {"<thread id>": 1798293600000},
//     "pins": {"<thread id>": ["tool:chip-prices"]},
//     "hidden": false
//   }
//
// T3TUI_DESK names a different file (the tests use a scratch one).
const file = () => process.env['T3TUI_DESK'] ?? join(homedir(), '.config', 't3tui', 'desk.json');
type Kept = {seen: Record<string, number>; pins: Record<string, string[]>; hidden: boolean};
// Threads remembered at most, those seen last.
const KEEP = 500;

const read = (): Kept => {
	const FILE = file();
	if (!existsSync(FILE)) return {seen: {}, pins: {}, hidden: false};
	let kept: Partial<Kept> | null;
	try {
		kept = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<Kept> | null;
	} catch (e) {
		throw new Error(`${FILE} is not valid JSON (${(e as Error).message}); fix or delete it`);
	}
	if (typeof kept?.seen !== 'object' || typeof kept.pins !== 'object' || typeof kept.hidden !== 'boolean') throw new Error(`${FILE} doesn't hold what t3tui keeps there (seen, pins and hidden); fix or delete it`);
	return kept as Kept;
};
let kept: Kept | null = null;
const now = (): Kept => (kept ??= read());
// Another window of t3tui may have written it since, so a change goes on top of
// the file as it is.
const change = (fn: (k: Kept) => Kept) => {
	const next = fn(existsSync(file()) ? read() : now());
	const newest = Object.entries(next.seen).sort((a, b) => b[1] - a[1]).slice(0, KEEP);
	kept = {...next, seen: Object.fromEntries(newest)};
	const FILE = file();
	mkdirSync(dirname(FILE), {recursive: true});
	const part = `${FILE}.${process.pid}`;
	writeFileSync(part, JSON.stringify(kept, null, '\t') + '\n', {mode: 0o600});
	renameSync(part, FILE);
};

// `lastWroteAt`: you have read what a thread said before you last wrote in it.
export const seenUpTo = (threadId: string, lastWroteAt: number | null): number => Math.max(now().seen[threadId] ?? 0, lastWroteAt ?? 0);
export const markSeen = (threadId: string, at: number) => {
	if (at > (now().seen[threadId] ?? 0)) change(k => ({...k, seen: {...k.seen, [threadId]: Math.max(at, k.seen[threadId] ?? 0)}}));
};
// One list for every thread with none, so that it is the same list each time.
const NONE: string[] = [];
export const pinsOf = (threadId: string): string[] => now().pins[threadId] ?? NONE;
export const togglePin = (threadId: string, result: string) =>
	change(k => {
		const pins = k.pins[threadId] ?? [];
		const next = pins.includes(result) ? pins.filter(p => p !== result) : [...pins, result];
		const {[threadId]: _old, ...others} = k.pins;
		return {...k, pins: next.length ? {...others, [threadId]: next} : others};
	});
export const newsHidden = (): boolean => now().hidden;
export const hideNews = (hidden: boolean) => change(k => ({...k, hidden}));
