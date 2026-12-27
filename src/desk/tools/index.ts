import {ask} from './ask.ts';
import {EARLIER} from './earlier.ts';
import {handOver} from './hand_over.ts';
import {progress} from './progress.ts';
import {showMeasurements, showOptions, showPage, showTheirList} from './show.ts';
import {tell} from './tell.ts';
import type {DeskTool} from './tool.ts';

// One that is to be used differently gets another name: a conversation that is already
// going has a tool with a new name at once, description and all, and never hears that
// one it knew is described another way (Claude Code 2.1.358, tried 27 Dec 2026).
export const TOOLS: DeskTool[] = [handOver, tell, ask, showOptions, showMeasurements, showTheirList, showPage, progress];

// The name of the MCP server they come from (T3's setting, see switch.ts),
// which every agent puts in front of a tool's name in its own way: Claude
// calls mcp__t3tui__show_page, Codex t3tui.show_page.
export const SERVER = 't3tui';
export const deskTool = (toolName: string): DeskTool | undefined => {
	const own = /^(?:mcp__|mcp_)?t3tui(?:__|[._:/-]|\s*·\s*)(\w+)$/i.exec(toolName.trim())?.[1];
	return own === undefined ? undefined : [...TOOLS, ...EARLIER].find(t => t.name === own.toLowerCase());
};
