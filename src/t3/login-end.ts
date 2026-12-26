// When an agent's sign-in on a machine runs out, which T3 doesn't say. Claude
// Code does, in `claude auth status` (loginExpiresAt), so t3tui runs that on
// the machine, in a terminal of the machine's T3 that nothing shows. Not over
// ssh: on a Mac the sign-in is in the login keychain, which an ssh session
// can't open, so there it says nobody is signed in. T3 runs in your own
// session, where it can. T3 also gives the terminal the agent's own settings,
// so an agent with a config folder of its own is asked about its own sign-in.
// Codex and Antigravity have no command that says when theirs run out.
import {randomUUID} from 'node:crypto';
import {ConnectionLost, type RpcConnection} from './rpc.ts';

// T3 types the command into your login shell. The space in front and the
// unset keep it out of that shell's history: the space where the shell writes
// each line as it runs, the unset where it writes them all as it exits.
const COMMAND = ' unset HISTFILE; claude auth status; exit\r';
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

type TerminalEvent = {type: string; data?: string; snapshot?: {history: string}};

export const readLoginEnd = async (conn: RpcConnection, providerInstanceId: string, cwd: string): Promise<number | null> => {
	// T3 keeps a terminal for any id it is given; one of its own for each read.
	const id = randomUUID();
	const terminal = {threadId: `t3tui-login-${id}`, terminalId: `t3tui-login-${id}`};
	const size = {cols: 200, rows: 50};
	await conn.call('terminal.open', {...terminal, ...size, cwd, providerInstanceId});
	let stop = () => {};
	let timer: NodeJS.Timeout | undefined;
	try {
		const shown = new Promise<string>((resolve, reject) => {
			let text = '';
			let asked = false;
			timer = setTimeout(() => reject(new Error(`claude auth status didn’t finish within ${ANSWER_WITHIN_MS / 1000} s`)), ANSWER_WITHIN_MS);
			stop = conn.stream(
				'terminal.attach',
				() => ({...terminal, ...size}),
				values => {
					for (const v of values as TerminalEvent[]) {
						text += v.data ?? v.snapshot?.history ?? '';
						if (v.type === 'exited') resolve(text);
					}
				},
				e => reject(e ?? new Error('T3 closed the terminal before claude auth status finished')),
				// Asked for again after a dropped connection, which lost what came between.
				() => {
					if (asked) reject(new ConnectionLost('the connection dropped while reading when a sign-in runs out'));
					asked = true;
				},
			);
		});
		// Both at once, so that neither failing goes unheard while the other is awaited.
		const [text] = await Promise.all([shown, conn.call('terminal.write', {...terminal, data: COMMAND})]);
		return loginEndIn(text);
	} finally {
		clearTimeout(timer);
		stop();
		await conn.call('terminal.close', {...terminal, deleteHistory: true});
	}
};
