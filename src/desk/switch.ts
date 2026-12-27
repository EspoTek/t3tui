import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {RELEASE} from '../app/build.ts';
import {localConnection, localToken, runningServer} from '../t3/backend.ts';
import type {RpcConnection} from '../t3/rpc.ts';
import {SERVER} from './tools/index.ts';

// `t3tui agent-tools on` and `off`: whether this machine's T3 gives its agents
// the tools, as an entry among the MCP servers in T3's own settings, which it
// hands to Claude, Codex and Antigravity alike. It is a setting of each
// machine's T3, so each machine is switched on by itself, unless T3's settings
// are kept in step between them. A thread has them from its next turn on, since
// T3 starts an agent's session again when its servers change; a turn that is
// running loses the ones it had, and a message to an agent with background work is
// refused until that has ended. So the setting is written when you say on or off
// and never otherwise: an update of the tools reaches agents without it (server.ts).
type McpServerEntry = {enabled: boolean; transport?: {type: string; command?: string; args?: string[]; env?: {name: string; value: string}[]}};

// How T3 starts them. For an installed t3tui that is found under the home folder
// as it starts, so that the setting is the same on every machine: some people
// keep T3's settings in step between theirs, where one machine's path would be
// wrong on the next. A checkout is only ever on this one.
//
// Builds 118 and 119 wrote which build they were after it, as a comment. Such a
// setting runs the same program, and is left as it is.
type Launch = {command: string; args: string[]};
const SH = '/bin/sh';
const EXEC = 'exec "$HOME/.local/bin/t3tui" agent-tools';
const CHECKOUT = fileURLToPath(new URL('../../bin/t3tui', import.meta.url));
export const launch = (installed: boolean): Launch => (installed ? {command: SH, args: ['-c', EXEC]} : {command: CHECKOUT, args: ['agent-tools']});
// The program behind a setting.
export const programOf = (t: Partial<Launch>): string => (t.command === SH && t.args?.[1]?.startsWith(EXEC) ? join(homedir(), '.local/bin/t3tui') : String(t.command));

type Settings = {mcpServers: Record<string, McpServerEntry>};
const withT3 = async <T>(work: (conn: RpcConnection) => Promise<T>): Promise<T> => {
	const conn = localConnection(localToken(runningServer()));
	try {
		return await work(conn);
	} finally {
		conn.close();
	}
};
// T3 changes only the servers named, and takes one out for null.
const write = (conn: RpcConnection, entry: McpServerEntry | null) => conn.call('server.updateSettings', {patch: {mcpServers: {[SERVER]: entry}}});

export const switchTools = (to: 'on' | 'off' | 'status'): Promise<string> =>
	withT3(async conn => {
		const now = (await conn.call<Settings>('server.getSettings', {})).mcpServers[SERVER];
		if (to === 'status') {
			if (!now?.enabled) return 'off';
			const command = programOf(now.transport ?? {});
			// T3 says nothing when it can't start one; its agents just lack the tools.
			return existsSync(command) ? `on: T3 runs ${command}` : `on, but there is no ${command} any more, so agents get no tools: run \`t3tui agent-tools on\` again, or \`off\``;
		}
		if (to === 'off') {
			await write(conn, null);
			return 'off: agents on this machine no longer get the tools';
		}
		// A T3 on another data folder than ~/.t3 has to be named to the tools, which
		// read it; T3 names the usual one to its agents' shells as well.
		const data = process.env['T3CODE_HOME'];
		const env = data === undefined || data === join(homedir(), '.t3') ? [] : [{name: 'T3CODE_HOME', value: data}];
		const start = launch(RELEASE !== null);
		if (!existsSync(programOf(start))) throw new Error(`there is no t3tui at ${programOf(start)} for T3 to run`);
		if (now?.enabled && now.transport && programOf(now.transport) === programOf(start) && JSON.stringify(now.transport.env) === JSON.stringify(env)) return 'on already: nothing was changed';
		await write(conn, {enabled: true, transport: {type: 'stdio', ...start, env}});
		return 'on: agents on this machine have the tools from your next message to them. Claude asks before each use in manual, accept edits and plan mode unless ~/.claude/settings.json allows it: {"permissions": {"allow": ["mcp__t3tui"]}}';
	});
