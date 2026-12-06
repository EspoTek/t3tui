import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// What you send is saved, as Claude Code saves its history, so ↑ still finds it
// after a restart: one JSON line per message in a file only you can read, kept
// by project as Claude Code keeps its history by folder. Only what was sent is
// written. What you type and don't send never touches the disk.
//
// T3TUI_HISTORY names a different file (the tests use a scratch one).

type Sent = {text: string; at: number; project: string};

const FILE = process.env['T3TUI_HISTORY'] ?? join(homedir(), '.config', 't3tui', 'history.jsonl');
// The file is cut back to KEEP lines once it passes LIMIT, and ↑ reaches the
// last PER_PROJECT messages of a project, as Claude Code's reaches 100.
const LIMIT = 2000;
const KEEP = 1000;
const PER_PROJECT = 100;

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

// The messages sent in a project, oldest first.
export const sentIn = (project: string): {text: string; at: number}[] =>
	all()
		.filter(e => e.project === project)
		.slice(-PER_PROJECT);

export const recordSent = (text: string, project: string) => {
	const entry: Sent = {text, at: Date.now(), project};
	all().push(entry);
	mkdirSync(dirname(FILE), {recursive: true});
	appendFileSync(FILE, JSON.stringify(entry) + '\n', {mode: 0o600});
};
