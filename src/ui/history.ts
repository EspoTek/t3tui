import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// What you send is saved, as Claude Code saves its history, so ↑ still finds it
// after a restart: one JSON line per message in a file only you can read, kept
// by thread, so ↑ in a thread never finds what you sent in another. Only what
// was sent is written here; what you type and don't send never is.
//
// Lines from before December 2026 name a project in place of a thread. They are
// in no thread's history, and go as the file is cut back.
//
// T3TUI_HISTORY names a different file (the tests use a scratch one).

type Sent = {text: string; at: number; thread: string};

const FILE = process.env['T3TUI_HISTORY'] ?? join(homedir(), '.config', 't3tui', 'history.jsonl');
// The file is cut back to KEEP lines once it passes LIMIT, and ↑ reaches the
// last PER_THREAD messages of a thread, as Claude Code's reaches 100.
const LIMIT = 20_000;
const KEEP = 10_000;
const PER_THREAD = 100;

let loaded: Sent[] | null = null;
const all = (): Sent[] => {
	if (loaded) return loaded;
	if (!existsSync(FILE)) return (loaded = []);
	const lines = readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
	loaded = lines.map((line, i): Sent => {
		try {
			return JSON.parse(line) as Sent;
		} catch (e) {
			throw new Error(`${FILE} line ${i + 1} is not valid JSON (${(e as Error).message}); fix or delete that line`);
		}
	});
	if (loaded.length > LIMIT) {
		loaded = loaded.slice(-KEEP);
		writeFileSync(FILE, loaded.map(e => JSON.stringify(e)).join('\n') + '\n', {mode: 0o600});
	}
	return loaded;
};

// The messages sent in a thread, oldest first.
export const sentIn = (thread: string): {text: string; at: number}[] =>
	all()
		.filter(e => e.thread === thread)
		.slice(-PER_THREAD);

export const recordSent = (text: string, thread: string) => {
	const entry: Sent = {text, at: Date.now(), thread};
	all().push(entry);
	mkdirSync(dirname(FILE), {recursive: true});
	appendFileSync(FILE, JSON.stringify(entry) + '\n', {mode: 0o600});
};
