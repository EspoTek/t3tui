// Claude Code asked for one answer: with no tools, no settings of yours and nothing saved,
// for JSON in a given shape.
import {execFileSync, spawn} from 'node:child_process';
import {userInfo} from 'node:os';
import * as z from 'zod/v4';
import type {Spend} from './log.ts';

// A service is started without your PATH, so your login shell is asked where claude is.
export const findClaude = (): string => {
	const {shell} = userInfo();
	const out = execFileSync(shell ?? '/bin/sh', ['-lc', 'command -v claude'], {encoding: 'utf8', timeout: 20_000}).trim().split('\n').at(-1) ?? '';
	if (!out.startsWith('/')) throw new Error('there is no `claude` on this machine for your login shell to run');
	return out;
};

export type Question = {model: string; effort: string; system: string; schema: string; input: string; cwd: string; timeout: number; signal: AbortSignal};
// `value` is the answer, or null when it gave none, and then `wrong` says why.
export type Answer = {value: unknown; wrong: string | null; spend: Spend[]};

const count = z.number().int().nonnegative();
const said = z.object({
	is_error: z.boolean(),
	result: z.string().optional(),
	// Left out when something went wrong.
	structured_output: z.unknown().optional(),
	modelUsage: z.record(z.string(), z.object({inputTokens: count, cacheCreationInputTokens: count, cacheReadInputTokens: count, outputTokens: count, costUSD: z.number(), costBasis: z.string()})),
});
// It was asked, and what that used isn't known.
const UNSAID: Spend[] = [{model: 'use not reported', input: 0, cacheWrite: 0, cacheRead: 0, output: 0, usd: null}];
const saidIn = (out: string) => {
	try {
		return JSON.parse(out) as unknown;
	} catch (e) {
		if (e instanceof SyntaxError) return null;
		throw e;
	}
};

// Another agent's session may have started this, and its settings are not for here.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|T3CODE_)/.test(k)));
export const askClaude = (claude: string, q: Question): Promise<Answer> =>
	new Promise((resolve, reject) => {
		q.signal.throwIfAborted();
		const args = ['-p', '--model', q.model, '--effort', q.effort, '--system-prompt', q.system, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json', '--json-schema', q.schema];
		const child = spawn(claude, args, {cwd: q.cwd, env, signal: q.signal, timeout: q.timeout, stdio: ['pipe', 'pipe', 'pipe']});
		let out = '';
		let err = '';
		let failed: NodeJS.ErrnoException | null = null;
		child.stdout.setEncoding('utf8').on('data', chunk => (out += chunk));
		child.stderr.setEncoding('utf8').on('data', chunk => (err += chunk));
		child.stdin.on('error', e => (failed ??= e));
		child.on('error', e => (failed = e));
		// Even when it is stopped, its folder is in use until it has closed.
		child.on('close', (code, killed) => {
			if (failed && (failed as NodeJS.ErrnoException).syscall?.startsWith('spawn')) return reject(new Error(`couldn't run ${claude}: ${failed.message}`));
			const answer = said.safeParse(saidIn(out));
			// It says what went wrong, such as a usage limit, in its answer too.
			if (answer.success) {
				const spend = Object.entries(answer.data.modelUsage).map(([model, u]): Spend => ({model, input: u.inputTokens, cacheWrite: u.cacheCreationInputTokens, cacheRead: u.cacheReadInputTokens, output: u.outputTokens, usd: u.costBasis === 'list' ? u.costUSD : null}));
				return resolve(answer.data.is_error ? {value: null, wrong: `Claude couldn't write it: ${String(answer.data.result).slice(0, 300)}`, spend} : {value: answer.data.structured_output, wrong: null, spend});
			}
			const why = killed ? `Claude was stopped (${killed}) after ${Math.round(q.timeout / 1000)} seconds at most` : code !== 0 ? `Claude ended with ${code}: ${(err || out).trim().split('\n').at(-1)!.slice(0, 300)}` : `Claude's answer has another shape than expected: ${answer.error.issues.slice(0, 3).map(i => `${i.path.join('.') || 'all of it'}: ${i.message}`).join('; ')}`;
			resolve({value: null, wrong: why, spend: UNSAID});
		});
		child.stdin.end(q.input);
	});
