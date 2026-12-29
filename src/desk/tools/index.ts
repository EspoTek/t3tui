import {ask} from './ask.ts';
import {EARLIER} from './earlier.ts';
import {jobs, tries} from './log.ts';
import {news} from './news.ts';
import type {DeskTool} from './tool.ts';
import {withdraw} from './withdraw.ts';

// One that is to be used differently gets another name: a conversation that is already
// going has a tool with a new name at once, description and all, and never hears that
// one it knew is described another way (Claude Code 2.1.358, tried 27 Dec 2026).
export const TOOLS: DeskTool[] = [news, ask, withdraw, tries, jobs];

// The name of the MCP server they come from (T3's setting, see switch.ts),
// which every agent puts in front of a tool's name in its own way: Claude
// calls mcp__t3tui__ask_while_you_work, Codex t3tui.ask_while_you_work.
export const SERVER = 't3tui';
export const deskTool = (toolName: string): DeskTool | undefined => {
	const own = /^(?:mcp__|mcp_)?t3tui(?:__|[._:/-]|\s*·\s*)(\w+)$/i.exec(toolName.trim())?.[1];
	return own === undefined ? undefined : [...TOOLS, ...EARLIER].find(t => t.name === own.toLowerCase());
};
