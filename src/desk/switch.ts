import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {RELEASE} from '../app/build.ts';
import {localConnection, localToken, runningServer} from '../t3/backend.ts';
import {SERVER} from './tools/index.ts';

// `t3tui agent-tools on` and `off`: whether this machine's T3 gives its agents
// the tools, as an entry among the MCP servers in T3's own settings, which it
// hands to Claude, Codex and Antigravity alike. It is a setting of each
// machine's T3, so each machine is switched on by itself, unless T3's settings
// are kept in step between them. A thread has them from its next turn on, since
// T3 starts an agent's session again when its servers change; a turn that is
// running loses the ones it had.
type McpServerEntry = {enabled: boolean; transport?: {type: string; command?: string; args?: string[]}};

// How T3 starts them. For an installed t3tui that is found under the home folder
// as it starts, so that the setting is the same on every machine: some people
// keep T3's settings in step between theirs, where one machine's path would be
// wrong on the next. A checkout is only ever on this one.
type Launch = {command: string; args: string[]};
const INSTALLED: Launch = {command: '/bin/sh', args: ['-c', 'exec "$HOME/.local/bin/t3tui" agent-tools']};
const CHECKOUT = fileURLToPath(new URL('../../bin/t3tui', import.meta.url));
export const launch = (release: boolean): Launch => (release ? INSTALLED : {command: CHECKOUT, args: ['agent-tools']});
// The program behind a setting.
const programOf = (t: {command?: string; args?: string[]}): string => (t.command === INSTALLED.command && t.args?.join() === INSTALLED.args.join() ? join(homedir(), '.local/bin/t3tui') : String(t.command));

export const switchTools = async (to: 'on' | 'off' | 'status'): Promise<string> => {
	const conn = localConnection(localToken(runningServer()));
	try {
		const {mcpServers} = await conn.call<{mcpServers: Record<string, McpServerEntry>}>('server.getSettings', {});
		const now = mcpServers[SERVER];
		if (to === 'status') {
			if (!now?.enabled) return 'off';
			const command = programOf(now.transport ?? {});
			// T3 says nothing when it can't start one; its agents just lack the tools.
			return existsSync(command) ? `on: T3 runs ${command}` : `on, but there is no ${command} any more, so agents get no tools: run \`t3tui agent-tools on\` again, or \`off\``;
		}
		// T3 changes only the servers named, and takes one out for null. A T3 on
		// another data folder than ~/.t3 has to be named to the tools, which read it;
		// T3 names the usual one to its agents' shells as well.
		const data = process.env['T3CODE_HOME'];
		const env = data === undefined || data === join(homedir(), '.t3') ? [] : [{name: 'T3CODE_HOME', value: data}];
		const start = launch(RELEASE !== null);
		if (to === 'on' && !existsSync(programOf(start))) throw new Error(`there is no t3tui at ${programOf(start)} for T3 to run`);
		await conn.call('server.updateSettings', {patch: {mcpServers: {[SERVER]: to === 'on' ? {enabled: true, transport: {type: 'stdio', ...start, env}} : null}}});
		return to === 'on' ? 'on: agents on this machine have the tools from your next message to them. Claude asks before each use in manual, accept edits and plan mode unless ~/.claude/settings.json allows it: {"permissions": {"allow": ["mcp__t3tui"]}}' : 'off: agents on this machine no longer get the tools';
	} finally {
		conn.close();
	}
};
