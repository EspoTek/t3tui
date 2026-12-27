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
// machine's T3, so each machine is switched on by itself, by the t3tui
// installed there: one that is too old to have the tools can't be told to run
// them. A thread has them from its next turn on, since T3 starts an agent's
// session again when its servers change.
type McpServerEntry = {enabled: boolean; transport?: {type: string; command?: string; args?: string[]}};

// This copy of t3tui: the installed launcher, or the checkout's own.
const program = (): string => {
	const path = RELEASE === null ? fileURLToPath(new URL('../../bin/t3tui', import.meta.url)) : join(homedir(), '.local/bin/t3tui');
	if (!existsSync(path)) throw new Error(`there is no t3tui at ${path} for T3 to run`);
	return path;
};

export const switchTools = async (to: 'on' | 'off' | 'status'): Promise<string> => {
	const conn = localConnection(localToken(runningServer()));
	try {
		const {mcpServers} = await conn.call<{mcpServers: Record<string, McpServerEntry>}>('server.getSettings', {});
		const now = mcpServers[SERVER];
		if (to === 'status') {
			if (!now?.enabled) return 'off';
			const command = String(now.transport?.command);
			// T3 says nothing when it can't start one; its agents just lack the tools.
			return existsSync(command) ? `on: T3 runs ${command}` : `on, but there is no ${command} any more, so agents get no tools: run \`t3tui agent-tools on\` again, or \`off\``;
		}
		// T3 changes only the servers named, and takes one out for null. A T3 on
		// another data folder than ~/.t3 has to be named to the tools, which read it.
		const env = process.env['T3CODE_HOME'] === undefined ? [] : [{name: 'T3CODE_HOME', value: process.env['T3CODE_HOME']}];
		await conn.call('server.updateSettings', {patch: {mcpServers: {[SERVER]: to === 'on' ? {enabled: true, transport: {type: 'stdio', command: program(), args: ['agent-tools'], env}} : null}}});
		return to === 'on' ? 'on: agents on this machine have the tools from your next message to them. Claude asks before each use in manual, accept edits and plan mode unless ~/.claude/settings.json allows it: {"permissions": {"allow": ["mcp__t3tui"]}}' : 'off: agents on this machine no longer get the tools';
	} finally {
		conn.close();
	}
};
