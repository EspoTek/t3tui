// One page, written by Sonnet, and everything about that in the log (log.ts).
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WRITER} from './brief.ts';
import {askClaude} from './claude.ts';
import {logAsk} from './log.ts';
import {PAGE_SCHEMA, pageShape, problemsOf, type Page} from './page.ts';

// Tried on 22 turns of 27 and 28 December 2026: as good as Opus, for half the usage, and
// Haiku was clearly worse. The alias is the newest Sonnet there is.
const MODEL = 'sonnet';
const EFFORT = 'medium';
const TIMEOUT_MS = 180_000;
const TRIES = 2;

// What is wrong with an answer, or the page it is.
const read = (value: unknown): {page: Page} | {wrong: string[]} => {
	const shaped = pageShape.safeParse(value);
	if (!shaped.success) return {wrong: shaped.error.issues.slice(0, 5).map(i => `${i.path.join('.') || 'the page'}: ${i.message}`)};
	const wrong = problemsOf(shaped.data);
	return wrong.length ? {wrong} : {page: shaped.data};
};
export const writePage = async (claude: string, about: {thread: string; run: string; title: string}, input: string, signal: AbortSignal): Promise<Page> => {
	const cwd = mkdtempSync(join(tmpdir(), 't3tui-page-'));
	try {
		let wrong: string[] = [];
		for (let n = 0; n < TRIES; n++) {
			const at = Date.now();
			const asked = wrong.length ? `${input}\n\nYour last try couldn't be shown: ${wrong.join('; ')}. Put that right.` : input;
			const answer = await askClaude(claude, {model: MODEL, effort: EFFORT, system: WRITER, schema: PAGE_SCHEMA, input: asked, cwd, timeout: TIMEOUT_MS, signal});
			const got = answer.wrong === null ? read(answer.value) : null;
			wrong = got && 'wrong' in got ? got.wrong : [];
			logAsk({...about, at, ms: Date.now() - at, input: asked, output: answer.value === null ? null : JSON.stringify(answer.value), wrong: answer.wrong ?? (wrong.join('; ') || null), spend: answer.spend});
			signal.throwIfAborted();
			if (answer.wrong !== null) throw new Error(answer.wrong);
			if (got && 'page' in got) return got.page;
		}
		throw new Error(`it came out wrong twice: ${wrong.join('; ')}`);
	} finally {
		rmSync(cwd, {recursive: true, force: true});
	}
};
