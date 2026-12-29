// One page, written by Sonnet, and everything about that in the log (log.ts).
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WRITER} from './brief.ts';
import {askClaude} from './claude.ts';
import {logAsk} from './log.ts';
import {moneyProblems, PAGE_SCHEMA, problemsOf, writtenShape, type Page} from './page.ts';
import type {SaidTurn} from './threads.ts';
import {logWith, problemsOfLog, type LogSaid, type ThreadLog} from './work.ts';

// Tried on 22 turns of 27 and 28 December 2026: as good as Opus, for half the usage, and
// Haiku was clearly worse. The alias is the newest Sonnet there is.
const MODEL = 'sonnet';
const EFFORT = 'medium';
const TIMEOUT_MS = 180_000;
const TRIES = 2;

// What is given to write from. `turns` are those the input has, `log` is the thread's as it
// was, and `unread` how many turns are in neither.
export type Given = {input: string; turns: SaidTurn[]; log: ThreadLog; unread: number};

// What is wrong with an answer, or what it is.
const read = (value: unknown, {log, turns}: Given): {page: Page; said: LogSaid} | {wrong: string[]} => {
	const shaped = writtenShape.safeParse(value);
	if (!shaped.success) return {wrong: shaped.error.issues.slice(0, 5).map(i => `${i.path.join('.') || 'the page'}: ${i.message}`)};
	const {log: said, ...page} = shaped.data;
	const wrong = [...problemsOf(page), ...problemsOfLog(said, log, turns, page.settle.ready), ...moneyProblems(shaped.data)];
	return wrong.length ? {wrong} : {page, said};
};
export const writePage = async (claude: string, about: {thread: string; run: string; title: string}, given: Given, signal: AbortSignal): Promise<{page: Page; log: ThreadLog}> => {
	const {input, turns, log, unread} = given;
	const cwd = mkdtempSync(join(tmpdir(), 't3tui-page-'));
	try {
		let wrong: string[] = [];
		for (let n = 0; n < TRIES; n++) {
			const at = Date.now();
			const asked = wrong.length ? `${input}\n\nYour last try couldn't be shown: ${wrong.join('; ')}. Put that right.` : input;
			const answer = await askClaude(claude, {model: MODEL, effort: EFFORT, system: WRITER, schema: PAGE_SCHEMA, input: asked, cwd, timeout: TIMEOUT_MS, signal});
			const got = answer.wrong === null ? read(answer.value, given) : null;
			wrong = got && 'wrong' in got ? got.wrong : [];
			logAsk({...about, at, ms: Date.now() - at, input: asked, output: answer.value === null ? null : JSON.stringify(answer.value), wrong: answer.wrong ?? (wrong.join('; ') || null), spend: answer.spend});
			signal.throwIfAborted();
			if (answer.wrong !== null) throw new Error(answer.wrong);
			if (got && 'page' in got) return {page: got.page, log: logWith(log, got.said, turns, unread)};
		}
		throw new Error(`it came out wrong twice: ${wrong.join('; ')}`);
	} finally {
		rmSync(cwd, {recursive: true, force: true});
	}
};
