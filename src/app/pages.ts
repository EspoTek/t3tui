// The page writer as a program of its own (`t3tui pages run`, see src/pages/writer.ts),
// with a bundle of its own in a release: it runs all the time, and without the rest of
// t3tui it takes a third less memory.
import {fileURLToPath} from 'node:url';
import {findClaude} from '../pages/claude.ts';
import {runWriter} from '../pages/writer.ts';

declare const __T3TUI_PAGES__: boolean | undefined;

try {
	await runWriter(findClaude, typeof __T3TUI_PAGES__ === 'boolean' ? fileURLToPath(import.meta.url) : null, line => console.log(`${new Date().toISOString()} ${line}`));
	process.exit(0);
} catch (error) {
	console.error(`t3tui pages: ${(error as Error).message}`);
	process.exit(1);
}
