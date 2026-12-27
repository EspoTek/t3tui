import {needsYou} from './needs_you.ts';
import {news} from './news.ts';
import {result} from './result.ts';
import {todo} from './todo.ts';
import type {DeskTool} from './tool.ts';

export const TOOLS: DeskTool[] = [needsYou, news, todo, result];

// The name of the MCP server they come from (T3's setting, see switch.ts),
// which every agent puts in front of a tool's name in its own way: Claude
// calls mcp__t3tui__news, Codex t3tui.news.
export const SERVER = 't3tui';
export const deskTool = (toolName: string): DeskTool | undefined => {
	const own = /^(?:mcp__|mcp_)?t3tui(?:__|[._:/-]|\s*·\s*)(\w+)$/i.exec(toolName.trim())?.[1];
	return own === undefined ? undefined : TOOLS.find(t => t.name === own.toLowerCase());
};
