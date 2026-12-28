// One page, written by Sonnet: Claude Code asked once, with no tools, no settings of
// yours and nothing saved, for JSON in the shape of a page.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir, userInfo} from 'node:os';
import {join} from 'node:path';
import {askProgram} from '../t3/ask-program.ts';
import {WRITER} from './brief.ts';
import {PAGE_SCHEMA, pageShape, problemsOf, type Page} from './page.ts';

// Tried on 22 turns of 27 and 28 December 2026: as good as Opus, for half the usage, and
// Haiku was clearly worse. The alias is the newest Sonnet there is.
const MODEL = 'sonnet';
const EFFORT = 'medium';
const TIMEOUT_MS = 180_000;
const TRIES = 2;

// A service is started without your PATH, so your login shell is asked where claude is.
export const findClaude = (): string => {
	const {shell} = userInfo();
	const out = execFileSync(shell ?? '/bin/sh', ['-lc', 'command -v claude'], {encoding: 'utf8', timeout: 20_000}).trim().split('\n').at(-1) ?? '';
	if (!out.startsWith('/')) throw new Error('there is no `claude` on this machine for your login shell to run');
	return out;
};

// Another agent's session may have started this, and its settings are not for here.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|T3CODE_)/.test(k)));
const ask = async (claude: string, input: string, cwd: string, signal: AbortSignal): Promise<unknown> => {
	const args = ['-p', '--model', MODEL, '--effort', EFFORT, '--system-prompt', WRITER, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json', '--json-schema', PAGE_SCHEMA];
	const answer = JSON.parse(await askProgram(claude, args, input, cwd, signal, env, undefined, TIMEOUT_MS)) as {is_error?: boolean; result?: string; structured_output?: unknown};
	if (answer.is_error !== false) throw new Error(`Claude couldn't write it: ${String(answer.result).slice(0, 300)}`);
	return answer.structured_output;
};
// What is wrong with an answer, or the page it is.
const read = (value: unknown): {page: Page} | {wrong: string[]} => {
	const shaped = pageShape.safeParse(value);
	if (!shaped.success) return {wrong: shaped.error.issues.slice(0, 5).map(i => `${i.path.join('.') || 'the page'}: ${i.message}`)};
	const wrong = problemsOf(shaped.data);
	return wrong.length ? {wrong} : {page: shaped.data};
};
export const writePage = async (claude: string, input: string, signal: AbortSignal): Promise<Page> => {
	const cwd = mkdtempSync(join(tmpdir(), 't3tui-page-'));
	try {
		let wrong: string[] = [];
		for (let n = 0; n < TRIES; n++) {
			const answer = await ask(claude, wrong.length ? `${input}\n\nYour last try couldn't be shown: ${wrong.join('; ')}. Put that right.` : input, cwd, signal);
			const got = read(answer);
			if ('page' in got) return got.page;
			wrong = got.wrong;
		}
		throw new Error(`it came out wrong twice: ${wrong.join('; ')}`);
	} finally {
		rmSync(cwd, {recursive: true, force: true});
	}
};
