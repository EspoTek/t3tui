// A terminal of a machine's T3 that nothing shows, for asking that machine's
// Claude Code something its T3 doesn't say (login-end.ts) or does another way
// (claude-login.ts). Not over ssh: on a Mac the sign-in is in the login keychain,
// which an ssh session can't open, so there it says nobody is signed in. T3 runs
// in your own session, where it can. T3 also gives the terminal the agent's own
// settings, so an agent with a config folder of its own gets its own sign-in.
import {randomUUID} from 'node:crypto';
import {ConnectionLost, type RpcConnection} from './rpc.ts';

type TerminalEvent = {type: string; data?: string; snapshot?: {history: string}; exitCode?: number | null};
export type HiddenTerminal = {write: (data: string) => Promise<unknown>; close: () => Promise<void>};

// T3 types the command into your login shell. The space in front and the
// unset keep it out of that shell's history: the space where the shell writes
// each line as it runs, the unset where it writes them all as it exits. The
// shell ends with it, and with its exit code.
export const typed = (command: string): string => ` unset HISTFILE; ${command}; exit\r`;

// `onText` gets everything it has shown so far, each time there is more.
export const openHidden = async (
	conn: RpcConnection,
	providerInstanceId: string,
	cwd: string,
	on: {onText?: (text: string) => void; onExit: (text: string, code: number | null) => void; onFail: (e: Error) => void},
): Promise<HiddenTerminal> => {
	// T3 keeps a terminal for any id it is given; one of its own each time.
	const id = randomUUID();
	const terminal = {threadId: `t3tui-login-${id}`, terminalId: `t3tui-login-${id}`};
	const size = {cols: 200, rows: 50};
	await conn.call('terminal.open', {...terminal, ...size, cwd, providerInstanceId});
	let text = '';
	let asked = false;
	const stop = conn.stream(
		'terminal.attach',
		() => ({...terminal, ...size}),
		values => {
			for (const v of values as TerminalEvent[]) {
				text += v.data ?? v.snapshot?.history ?? '';
				if (v.type === 'exited') on.onExit(text, v.exitCode ?? null);
				else on.onText?.(text);
			}
		},
		e => on.onFail(e ?? new Error('T3 closed the terminal before claude had finished')),
		// Asked for again after a dropped connection, which lost what came between.
		() => {
			if (asked) on.onFail(new ConnectionLost('the connection to the machine dropped'));
			asked = true;
		},
	);
	return {
		write: data => conn.call('terminal.write', {...terminal, data}),
		close: async () => {
			stop();
			await conn.call('terminal.close', {...terminal, deleteHistory: true});
		},
	};
};
