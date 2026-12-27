import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as z from 'zod/v4';
import {RELEASE} from '../app/build.ts';
import {localConnection, localToken, runningServer} from '../t3/backend.ts';
import type {RpcConnection} from '../t3/rpc.ts';
import {INSTRUCTIONS} from './instructions.ts';
import {SERVER, TOOLS} from './tools/index.ts';

// `t3tui agent-tools on` and `off`: whether this machine's T3 gives its agents
// the tools, as an entry among the MCP servers in T3's own settings, which it
// hands to Claude, Codex and Antigravity alike. It is a setting of each
// machine's T3, so each machine is switched on by itself, unless T3's settings
// are kept in step between them. A thread has them from its next turn on, since
// T3 starts an agent's session again when its servers change; a turn that is
// running loses the ones it had.
type McpServerEntry = {enabled: boolean; transport?: {type: string; command?: string; args?: string[]; env?: {name: string; value: string}[]}};

// How T3 starts them. For an installed t3tui that is found under the home folder
// as it starts, so that the setting is the same on every machine: some people
// keep T3's settings in step between theirs, where one machine's path would be
// wrong on the next. A checkout is only ever on this one.
//
// After the `#`, for nobody but t3tui: the build that wrote it, and which tools it
// has. T3 0.1.18 remembers for hours what a command offered, and an open thread
// keeps the program it was started with, so under the same command an update of
// t3tui leaves agents with the tools from before it. Claude then has a call sent
// back and tries again; Codex gives up on it.
type Launch = {command: string; args: string[]};
const SH = '/bin/sh';
const EXEC = 'exec "$HOME/.local/bin/t3tui" agent-tools';
const CHECKOUT = fileURLToPath(new URL('../../bin/t3tui', import.meta.url));
export const TOOLS_MARK = createHash('sha256')
	.update(JSON.stringify([INSTRUCTIONS, ...TOOLS.map(t => [t.name, t.description, z.toJSONSchema(t.input)])]))
	.digest('hex')
	.slice(0, 8);
export const launch = (build: number | null): Launch => (build === null ? {command: CHECKOUT, args: ['agent-tools']} : {command: SH, args: ['-c', `${EXEC} # ${build} ${TOOLS_MARK}`]});
// The build and the tools a setting is from, for an installed t3tui's; the one
// build 116 wrote says neither. Null for any other.
const writtenBy = (t: Partial<Launch>): {build: number; tools: string} | null => {
	const line = t.command === SH && t.args?.length === 2 && t.args[0] === '-c' ? t.args[1]! : '';
	if (!line.startsWith(EXEC)) return null;
	const [, build, tools] = /^ # (\d+) ([0-9a-f]+)$/.exec(line.slice(EXEC.length)) ?? [];
	return {build: Number(build ?? 0), tools: tools ?? ''};
};
// Whether a setting is to be written again by this build: when it is from an older
// one with other tools. Never from a newer one, which may be a machine that was
// updated first, or two machines would go on undoing each other's.
export const isStale = (t: Partial<Launch>, build: number): boolean => {
	const by = writtenBy(t);
	return by !== null && by.build < build && by.tools !== TOOLS_MARK;
};
// The program behind a setting.
const programOf = (t: Partial<Launch>): string => (writtenBy(t) ? join(homedir(), '.local/bin/t3tui') : String(t.command));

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

// As an installed t3tui starts: when the tools are on and this build has newer ones
// than the setting is from, agents get those from their next turn.
export const renewTools = (build: number): Promise<void> =>
	withT3(async conn => {
		const now = (await conn.call<Settings>('server.getSettings', {})).mcpServers[SERVER];
		if (now?.enabled && now.transport && isStale(now.transport, build)) await write(conn, {...now, transport: {...now.transport, ...launch(build)}});
	});

export const switchTools = (to: 'on' | 'off' | 'status'): Promise<string> =>
	withT3(async conn => {
		if (to === 'status') {
			const now = (await conn.call<Settings>('server.getSettings', {})).mcpServers[SERVER];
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
		const start = launch(RELEASE && RELEASE.build);
		if (!existsSync(programOf(start))) throw new Error(`there is no t3tui at ${programOf(start)} for T3 to run`);
		await write(conn, {enabled: true, transport: {type: 'stdio', ...start, env}});
		return 'on: agents on this machine have the tools from your next message to them. Claude asks before each use in manual, accept edits and plan mode unless ~/.claude/settings.json allows it: {"permissions": {"allow": ["mcp__t3tui"]}}';
	});
