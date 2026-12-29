// Where a machine keeps its threads' pages: a folder of t3tui's own, with a file for
// each thread and an index of them all. The writer is the only one that writes there
// (writer.ts). Every t3tui reads them through that machine's T3, which hands over a file
// from any folder (projects.readFile), so a page needs no port, no ssh and no login of
// its own, and is there wherever the thread is.
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import type {Page} from './page.ts';
import type {ThreadLog} from './work.ts';

// From the home folder, which T3 names on any machine.
export const FOLDER = '.local/state/t3tui/pages';
export const INDEX = 'index.json';
export const fileOf = (threadId: string): string => `${encodeURIComponent(threadId)}.json`;

// `run` is the turn it was written after, which places it in the thread: what was said
// since isn't on it. `seconds` is how long it took to write. `log` is what stands beside
// the page, which one written by an older t3tui doesn't have.
export type Stored = {thread: string; run: string; at: number; seconds: number; page: Page; log?: ThreadLog};
// Enough of the page of every thread that isn't put away, for the thread list. The page
// of one that is stays in its own file. `writing`: the turn a page is being written
// for. `problem`: why there is none for the last turn, when writing it failed.
export type Listed = {
	page: {run: string; at: number; settle: Page['settle']; yours: {id: string; text: string}[]} | null;
	writing: string | null;
	problem: {run: string; text: string} | null;
};
// `at` is when the writer last looked, which is how you can tell that it has stopped, and
// `pid` which process it is.
export type Index = {version: 1; at: number; pid: number; threads: Record<string, Listed>};
export const BEAT_MS = 30_000;

export const folder = () => process.env['T3TUI_PAGES'] ?? join(homedir(), FOLDER);
const write = (name: string, value: unknown) => {
	const file = join(folder(), name);
	const part = `${file}.${process.pid}`;
	mkdirSync(folder(), {recursive: true, mode: 0o700});
	writeFileSync(part, JSON.stringify(value), {mode: 0o600});
	renameSync(part, file);
};
// A file that isn't there is a thread, or a machine, without a page yet.
const readOrNull = <T>(name: string): T | null => {
	const file = join(folder(), name);
	return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
};
export const storedPage = (threadId: string) => readOrNull<Stored>(fileOf(threadId));
export const storedIndex = () => readOrNull<Index>(INDEX);
export const storePage = (s: Stored) => write(fileOf(s.thread), s);
export const storeIndex = (i: Index) => write(INDEX, i);
export const listedFor = (s: Stored): Listed => ({page: {run: s.run, at: s.at, settle: s.page.settle, yours: s.page.yours.map(({id, text}) => ({id, text}))}, writing: null, problem: null});
// The pages of threads that are gone go too.
export const dropPagesBut = (left: ReadonlySet<string>) => {
	const kept = new Set([INDEX, ...[...left].map(fileOf)]);
	for (const name of existsSync(folder()) ? readdirSync(folder()) : []) if (name.endsWith('.json') && !kept.has(name)) unlinkSync(join(folder(), name));
};
