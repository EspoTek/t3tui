// What t3tui keeps of its own work, on each machine, in a database of its own:
// - `asks` and `spend`: every time the page writer asked Claude (write.ts), with what it
//   sent, what came back, what was wrong with that, and what it used. Claude Code keeps no
//   record of these (nothing of them is saved as a session), so this is the only one, and
//   the Usage view reads `spend` from it (src/usage/folders.ts).
// - `seen`: what you did with the pages on this machine, which says what a page had too
//   much or too little of: how long you looked, what you unfolded, whether you went on to
//   the conversation.
// Nothing is taken out of it. A page comes to about 10 KB. The words you answered or wrote
// aren't in here: T3 has those.
import {mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync} from 'node:zlib';

// From the home folder. The Usage view looks for it there on every machine.
export const LOG = '.local/state/t3tui/log.sqlite';
const SHAPE = `
	CREATE TABLE IF NOT EXISTS asks (
		id INTEGER PRIMARY KEY, at INTEGER NOT NULL, ms INTEGER NOT NULL,
		thread TEXT NOT NULL, run TEXT NOT NULL, title TEXT NOT NULL,
		input BLOB NOT NULL, output TEXT, wrong TEXT
	);
	CREATE INDEX IF NOT EXISTS asks_thread ON asks (thread, at);
	CREATE TABLE IF NOT EXISTS spend (
		ask INTEGER NOT NULL REFERENCES asks (id), at INTEGER NOT NULL, model TEXT NOT NULL,
		input INTEGER NOT NULL, cache_write INTEGER NOT NULL, cache_read INTEGER NOT NULL, output INTEGER NOT NULL, usd REAL
	);
	CREATE INDEX IF NOT EXISTS spend_at ON spend (at);
	CREATE TABLE IF NOT EXISTS seen (
		id INTEGER PRIMARY KEY, at INTEGER NOT NULL, what TEXT NOT NULL, about TEXT, ms INTEGER,
		thread TEXT NOT NULL, run TEXT, cols INTEGER NOT NULL, rows INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS seen_thread ON seen (thread, at);
`;
let open: DatabaseSync | null = null;
const log = (): DatabaseSync => {
	if (open) return open;
	const file = process.env['T3TUI_LOG'] ?? join(homedir(), LOG);
	mkdirSync(dirname(file), {recursive: true, mode: 0o700});
	const db = new DatabaseSync(file, {timeout: 5000});
	db.exec(SHAPE);
	return (open = db);
};

// What one model used for one answer, in Claude Code's own count. `usd` is at list prices,
// and null when it isn't known: Claude has no price for the model, or it was stopped
// before it said what it had used.
export type Spend = {model: string; input: number; cacheWrite: number; cacheRead: number; output: number; usd: number | null};
// `output` is what came back, which is the page unless something was `wrong`.
export type Ask = {at: number; ms: number; thread: string; run: string; title: string; input: string; output: string | null; wrong: string | null; spend: Spend[]};
export const logAsk = (a: Ask) => {
	const db = log();
	db.exec('BEGIN IMMEDIATE');
	try {
		const {lastInsertRowid: id} = db.prepare('INSERT INTO asks (at, ms, thread, run, title, input, output, wrong) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(a.at, a.ms, a.thread, a.run, a.title, gzipSync(a.input), a.output, a.wrong);
		const add = db.prepare('INSERT INTO spend (ask, at, model, input, cache_write, cache_read, output, usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
		for (const s of a.spend) add.run(id, a.at, s.model, s.input, s.cacheWrite, s.cacheRead, s.output, s.usd);
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
};

// Something you did on a thread's page. `run` is the turn the page was written after.
// - read: it was on screen for `ms`
// - unfold, passed: you opened a folded result, or what was asked before you wrote
// - link: you followed one
// - conversation: you went on to the conversation
// - picked, words: you answered with one of the answers given, or with your own
// - done, dismiss: as the page calls them
// - wrote: you sent a message of your own from it
// - settle: ready, open or no page, by what it said when you settled the thread
export type Seen = {what: 'read' | 'unfold' | 'passed' | 'link' | 'conversation' | 'picked' | 'words' | 'done' | 'dismiss' | 'wrote' | 'settle'; about?: string; ms?: number; thread: string; run: string | null; cols: number; rows: number};
export const logSeen = (s: Seen) => {
	log().prepare('INSERT INTO seen (at, what, about, ms, thread, run, cols, rows) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(Date.now(), s.what, s.about ?? null, s.ms ?? null, s.thread, s.run, s.cols, s.rows);
};
