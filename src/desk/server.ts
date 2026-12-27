import {watchFile} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {McpServer, type RegisteredTool} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';
import type * as z from 'zod/v4';

// `t3tui agent-tools`: the MCP server T3 starts beside each agent once the tools
// are switched on (switch.ts). It lives as long as the agent's session, which can
// be days, so what it offers is a file it loads (offer.ts) and not part of it: an
// update of t3tui puts another file in that place, and it takes that one up and
// says so. From then on every call is answered by the new version.
//
// Nothing about how T3 starts it may change for that. T3 starts an agent's session
// again when a server's setting is another one, and refuses your message instead
// while the agent has background work, which that would end (27 Dec 2026).
//
// What an agent then knows of the tools (tried 27 Dec 2026, T3 0.1.18): Codex 0.180
// has them all as they are now from its next turn. Claude Code 2.1.358 has a tool
// that is new at once, even in the middle of a turn, but knows a tool it had as it
// was when the conversation began, also after its process was started again. So a
// call as any version took it has to go on working (tests/agent-tools-taken.json).
// What the server says of itself (`instructions`) is read once, at the start.
export type Offer = {
	server: string;
	instructions: string;
	tools: {
		name: string;
		description: string;
		input: z.ZodType;
		annotations: {readOnlyHint: boolean; openWorldHint: boolean};
		meta: Record<string, unknown>;
		call: (threadId: string, input: unknown) => {content: {type: 'text'; text: string}[]; isError?: boolean};
	}[];
};
const LOOK_EVERY_MS = 5000;

export const agentTools = async (file: URL) => {
	const load = async (version: string): Promise<Offer> => ((await import(`${file.href}?${version}`)) as {offer: Offer}).offer;
	let offer = await load('first');
	const threadId = process.env['T3CODE_THREAD_ID'];
	if (!threadId) throw new Error('T3CODE_THREAD_ID is not set: T3 starts this for an agent in one of its threads');

	let put = () => {};
	serveStdio(() => {
		// One word to the agent for an update, however many tools it touches.
		const server = new McpServer({name: offer.server, title: 't3tui', version: '1.0.0'}, {instructions: offer.instructions, debouncedNotificationMethods: ['notifications/tools/list_changed']});
		const there = new Map<string, RegisteredTool>();
		put = () => {
			for (const [name, tool] of there)
				if (!offer.tools.some(t => t.name === name)) {
					tool.remove();
					there.delete(name);
				}
			for (const {name, description, input, annotations, meta, call} of offer.tools) {
				const callback = async (sent: unknown) => call(threadId, sent);
				const tool = there.get(name);
				if (tool) tool.update({description, paramsSchema: input, annotations, _meta: meta, callback});
				else there.set(name, server.registerTool(name, {description, inputSchema: input, annotations, _meta: meta}, callback));
			}
		};
		put();
		return server;
	});

	// The path is looked at, not the file: an update swaps the whole folder it is in.
	// One that doesn't load ends this program, and T3 starts the installed one at the
	// agent's next call.
	watchFile(fileURLToPath(file), {interval: LOOK_EVERY_MS, persistent: false}, async now => {
		// t3tui was removed from this machine. The agent keeps what it has.
		if (now.ino === 0) return;
		offer = await load(`${now.ino}-${now.mtimeMs}`);
		put();
	});
};
