// When an agent's sign-in on a machine runs out, which T3 doesn't say. Claude
// Code does, in `claude auth status` (loginExpiresAt), so t3tui runs that on
// the machine, in a terminal of its T3 (hidden-terminal.ts). Codex and
// Antigravity have no command that says when theirs run out.
import {openHidden, typed} from './hidden-terminal.ts';
import type {RpcConnection} from './rpc.ts';

const COMMAND = typed('claude auth status');
// A machine that hasn't run claude for a while has taken over 20 s.
const ANSWER_WITHIN_MS = 60_000;

// The end in what the terminal showed, in ms, or null when Claude Code gives
// none: a sign-in that has no end, such as an API key.
export const loginEndIn = (shown: string): number | null => {
	// Claude Code sets up the terminal on the line the JSON starts on.
	const json = /\{\n[\s\S]*?^\}/m.exec(shown.replaceAll('\r', ''))?.[0];
	if (json === undefined) throw new Error('claude auth status didn’t print a sign-in');
	const {loginExpiresAt: end} = JSON.parse(json) as {loginExpiresAt?: unknown};
	if (end === undefined) throw new Error('Claude Code there is older than 2.1.318, the first to say');
	if (end === null) return null;
	const at = typeof end === 'string' ? Date.parse(end) : NaN;
	if (Number.isNaN(at)) throw new Error(`claude auth status gave ${JSON.stringify(end)} as the end`);
	return at;
};

export const readLoginEnd = async (conn: RpcConnection, providerInstanceId: string, cwd: string): Promise<number | null> => {
	const {promise: shown, resolve, reject} = Promise.withResolvers<string>();
	// Heard below; until then a failure waits for that.
	shown.catch(() => {});
	const terminal = await openHidden(conn, providerInstanceId, cwd, {onExit: resolve, onFail: reject});
	const timer = setTimeout(() => reject(new Error(`claude auth status didn’t finish within ${ANSWER_WITHIN_MS / 1000} s`)), ANSWER_WITHIN_MS);
	try {
		// Both at once, so that neither failing goes unheard while the other is awaited.
		const [text] = await Promise.all([shown, terminal.write(COMMAND)]);
		return loginEndIn(text);
	} finally {
		clearTimeout(timer);
		await terminal.close();
	}
};
