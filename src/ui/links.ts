import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

// What a click on a Markdown link in the conversation can open. T3 tells its
// agents to link every file they cite by its absolute path, with the line
// after a colon where they mean one ("[http.ts:42](/abs/path/http.ts:42)"),
// so those and web addresses are the links t3tui opens. Any other target (a
// relative path, a t3-thread:// link) is drawn as link text and can't be clicked.

export type LinkTarget = {kind: 'file'; path: string} | {kind: 'url'; url: string};

export const linkTarget = (target: string): LinkTarget | null => {
	if (/^https?:\/\//i.test(target)) return {kind: 'url', url: target};
	// The line (and column) an agent adds after the path isn't part of the file's name.
	if (target.startsWith('/')) return {kind: 'file', path: target.replace(/(:\d+){1,2}$/, '')};
	return null;
};

// macOS's `open` shows a file in the app that owns its type and a web address
// in the browser. T3TUI_OPEN names another program for the tests, which must
// not start apps on the desktop.
const OPEN = process.env['T3TUI_OPEN'] ?? 'open';
const run = promisify(execFile);

export const openOnThisMac = async (what: string): Promise<void> => {
	await run(OPEN, [what]).catch((e: Error & {stderr?: string}) => {
		throw new Error((e.stderr || e.message).trim().split('\n')[0]);
	});
};
