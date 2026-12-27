// What T3 runs beside an agent that has t3tui's tools (`t3tui agent-tools`,
// see src/desk). It has a file of its own, and a bundle of its own in a
// release, because T3 starts one for every agent session: without the rest of
// t3tui it takes a third less memory.
import {agentTools} from '../desk/server.ts';

// Where the tools are, from here: another bundle in a release
// (scripts/build-payload.sh), which an update replaces while this runs.
declare const __T3TUI_OFFER__: string | undefined;

try {
	await agentTools(new URL(typeof __T3TUI_OFFER__ === 'string' ? __T3TUI_OFFER__ : '../desk/offer.ts', import.meta.url));
} catch (error) {
	console.error(`t3tui agent-tools: ${(error as Error).message}`);
	process.exit(1);
}
// T3 ends it by closing what it reads from.
process.stdin.once('end', () => process.exit(0));
