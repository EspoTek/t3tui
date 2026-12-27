// Signing Claude in on a machine while its threads go on working. T3's own
// sign-in ends every Claude session on the machine before it starts, whatever
// they are in the middle of (it cut off five threads on 27 Dec 2026), and then
// runs `claude auth login`. Claude needs none of that: one that is running takes
// up a new sign-in with its next request, and has the old one until then. So
// t3tui runs the same command itself, in a terminal of the machine's T3
// (hidden-terminal.ts), and has T3 look at the sign-in again afterwards.
//
// Codex and Antigravity sign in through T3: they have no such command that takes
// a code typed on another machine.
import {randomUUID} from 'node:crypto';
import {openHidden, typed, type HiddenTerminal} from './hidden-terminal.ts';
import type {RpcConnection} from './rpc.ts';
import type {SignIn} from '../ui/model.ts';

// BROWSER keeps it from opening the page on that machine: you open it on yours.
// The rest ends a sign-in nobody finishes, since t3tui can be closed in the middle
// of one. It looks every 5 s whether claude is still there, so that it is gone soon
// after claude is, and never ends a later process that got the same number.
const MINUTES = 15;
const COMMAND = typed(`sh -c '(for i in $(seq ${MINUTES * 12}); do sleep 5; kill -0 $$ || exit; done; kill $$) </dev/null >/dev/null 2>&1 & export BROWSER=true; exec claude auth login --claudeai'`);
const ENDED = 128 + 15;

// What Claude Code 2.1.358 says on the way (tests/claude-login-test.mts).
const PLAIN = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?]*[ -/]*[@-~]|[()][A-Z0-9]|[=>78])|[\r\u000e\u000f]/g;
const PAGE = /visit:\s*(https:\/\/\S+)/;
const ASKS = 'Paste code here if prompted';
const TAKEN = 'Finishing sign-in';
const REFUSED = /Couldn't log in: (.+)/;
const linesOf = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean);
// The shell says goodbye after it.
const lastOf = (text: string) => linesOf(text).filter(l => l !== 'exit' && l !== 'logout').at(-1);

type Flow = {state: SignIn; terminal: HiddenTerminal | null; text: string; code: {from: number; taken: () => void; refused: (e: Error) => void} | null};

export type ClaudeLogins = {
	follow: (agent: string, onState: (s: SignIn) => void) => () => void;
	start: (agent: string, conn: RpcConnection, providerInstanceId: string, cwd: string) => Promise<string>;
	finish: (flowId: string, code: string) => Promise<void>;
	cancel: (flowId: string) => Promise<void>;
};

// `agent` is a key for one agent on one machine.
export const claudeLogins = (): ClaudeLogins => {
	const followers = new Map<string, Set<(s: SignIn) => void>>();
	const flows = new Map<string, Flow>();
	const flowOf = (flowId: string): Flow => {
		const flow = flows.get(flowId);
		if (!flow) throw new Error('That sign-in has ended');
		return flow;
	};
	return {
		follow: (agent, onState) => {
			const them = followers.get(agent) ?? new Set();
			followers.set(agent, them.add(onState));
			return () => void them.delete(onState);
		},
		start: async (agent, conn, providerInstanceId, cwd) => {
			const flowId = randomUUID();
			const flow: Flow = {state: {phase: 'starting', flowId, message: null, step: null}, terminal: null, text: '', code: null};
			const now = (s: Partial<SignIn>) => {
				flow.state = {...flow.state, ...s};
				followers.get(agent)?.forEach(fn => fn(flow.state));
			};
			// Closing the terminal also takes the code out of T3's record of it.
			const end = (phase: 'succeeded' | 'failed', message: string | null) => {
				if (!flows.delete(flowId)) return;
				flow.code?.taken();
				now({phase, message, step: null});
				flow.terminal?.close().catch((e: Error) => now({phase: 'failed', message: e.message}));
			};
			flows.set(flowId, flow);
			try {
				flow.terminal = await openHidden(conn, providerInstanceId, cwd, {
					onText: shown => {
						flow.text = shown.replace(PLAIN, '');
						const url = PAGE.exec(flow.text)?.[1];
						if (flow.state.phase === 'starting' && url && flow.text.includes(ASKS)) now({phase: 'waiting', step: {kind: 'browser', id: 'page', url, consent: false, pasteCode: true}});
						if (!flow.code) return;
						const since = flow.text.slice(flow.code.from);
						if (since.includes(TAKEN)) {
							flow.code.taken();
							flow.code = null;
							now({phase: 'verifying', step: null});
						} else if (since.includes(ASKS)) {
							flow.code.refused(new Error(linesOf(since.slice(0, since.indexOf(ASKS))).at(-1)));
							flow.code = null;
						}
					},
					onExit: (shown, code) => {
						const text = shown.replace(PLAIN, '');
						if (code === 0) end('succeeded', null);
						else if (code === ENDED) end('failed', `It wasn’t finished within ${MINUTES} minutes.`);
						else end('failed', REFUSED.exec(text)?.[1] ?? `claude auth login ended with ${code}: ${lastOf(text)}`);
					},
					onFail: e => end('failed', e.message),
				});
				await flow.terminal.write(COMMAND);
			} catch (e) {
				flows.delete(flowId);
				throw e;
			}
			return flowId;
		},
		// Resolves once Claude has taken the code, and rejects with what it says of one
		// that can't be right, after which it waits for another.
		finish: async (flowId, code) => {
			const flow = flowOf(flowId);
			const {promise, resolve: taken, reject: refused} = Promise.withResolvers<void>();
			flow.code = {from: flow.text.length, taken, refused};
			await Promise.all([promise, flow.terminal!.write(`${code}\r`)]);
		},
		cancel: async flowId => {
			const flow = flowOf(flowId);
			flows.delete(flowId);
			await flow.terminal!.close();
		},
	};
};
