import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import type {Dismissed, Need} from '../desk/desk.ts';

// What t3tui remembers about the pages (src/pages) that isn't in the threads: what you
// dismissed, and whether threads open on their conversation instead. A file of its own,
// only for this machine: the settings file is synced to machines whose t3tui may be older,
// and refuses anything it doesn't know.
//
//   {
//     "dismissed": {"<thread id>": [{"id": "plug-it-in", "text": "Plug it in", "at": 1798293600000}]},
//     "hidden": false
//   }
//
// T3TUI_DESK names a different file (the tests use a scratch one).
const file = () => process.env['T3TUI_DESK'] ?? join(homedir(), '.config', 't3tui', 'pages.json');
type Kept = {dismissed: Record<string, Dismissed[]>; hidden: boolean};
// Threads remembered at most, those you dismissed something in last, and what in each.
const KEEP = 500;
const KEEP_DISMISSED = 40;

const read = (): Kept => {
	const FILE = file();
	if (!existsSync(FILE)) return {dismissed: {}, hidden: false};
	let kept: Partial<Kept> | null;
	try {
		kept = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<Kept> | null;
	} catch (e) {
		throw new Error(`${FILE} is not valid JSON (${(e as Error).message}); fix or delete it`);
	}
	if (typeof kept?.dismissed !== 'object' || typeof kept.hidden !== 'boolean') throw new Error(`${FILE} doesn't hold what t3tui keeps there (dismissed and hidden); fix or delete it`);
	return kept as Kept;
};
let kept: Kept | null = null;
const now = (): Kept => (kept ??= read());
// Another window of t3tui may have written it since, so a change goes on top of
// the file as it is.
const change = (fn: (k: Kept) => Kept) => {
	const next = fn(existsSync(file()) ? read() : now());
	const newest = Object.entries(next.dismissed).sort((a, b) => (b[1].at(-1)?.at ?? 0) - (a[1].at(-1)?.at ?? 0)).slice(0, KEEP);
	kept = {...next, dismissed: Object.fromEntries(newest)};
	const FILE = file();
	mkdirSync(dirname(FILE), {recursive: true});
	const part = `${FILE}.${process.pid}`;
	writeFileSync(part, JSON.stringify(kept, null, '\t') + '\n', {mode: 0o600});
	renameSync(part, FILE);
};

// What you took off a thread's page without answering it (see desk.ts). One list for
// every thread with none, so that it is the same list each time.
const NOTHING: Dismissed[] = [];
export const dismissedIn = (threadId: string): Dismissed[] => now().dismissed[threadId] ?? NOTHING;
export const dismiss = (threadId: string, needs: Pick<Need, 'id' | 'text'>[]) =>
	change(k => {
		const before = (k.dismissed[threadId] ?? []).filter(d => !needs.some(n => n.id === d.id && n.text === d.text));
		return {...k, dismissed: {...k.dismissed, [threadId]: [...before, ...needs.map(({id, text}) => ({id, text, at: Date.now()}))].slice(-KEEP_DISMISSED)}};
	});
export const pagesHidden = (): boolean => now().hidden;
export const hidePages = (hidden: boolean) => change(k => ({...k, hidden}));
