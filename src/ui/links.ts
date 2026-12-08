import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {Asset, ThreadLink} from './model.ts';

// What a click on a Markdown link in the conversation can open. T3 tells its
// agents to link every file they cite by its absolute path, with the line
// after a colon where they mean one ("[http.ts:42](/abs/path/http.ts:42)"),
// and every thread they mention by the link T3 gives them for it
// ("t3-thread://v2/<machine>/<thread>"), so those and web addresses are the
// links t3tui opens. Any other target (a relative path, say) is drawn as link
// text and can't be clicked.
//
// The lines t3tui draws itself for a page an agent rendered, an image it
// returned or a file attached to a message link to that T3 asset with a
// scheme of t3tui's own (see assetLink). Markdown never gets to use it: an
// agent's link to that scheme is drawn as text that can't be clicked.

export type LinkTarget = {kind: 'file'; path: string} | {kind: 'url'; url: string} | {kind: 'asset'; asset: Asset} | {kind: 'thread'; link: ThreadLink};

const ASSET = 't3tui-asset:';
export const assetLink = (asset: Asset): string => ASSET + encodeURIComponent(JSON.stringify(asset));

// T3's link to a thread names the machine by T3's id for it, then the thread
// by its id there, both as T3 writes them (T3 Code 0.1.12, which also reads
// an older v1 form naming the thread alone; T3 hands its agents v2).
const THREAD = 't3-thread://v2/';
const threadLink = (target: string): ThreadLink | null => {
	const [environmentId, threadId] = target.slice(THREAD.length).split(/\/(.*)/s);
	return environmentId && threadId ? {environmentId, threadId} : null;
};

export const linkTarget = (target: string): LinkTarget | null => {
	if (target.startsWith(ASSET)) return {kind: 'asset', asset: JSON.parse(decodeURIComponent(target.slice(ASSET.length))) as Asset};
	if (/^https?:\/\//i.test(target)) return {kind: 'url', url: target};
	if (target.startsWith(THREAD)) {
		const link = threadLink(target);
		return link && {kind: 'thread', link};
	}
	// The line (and column) an agent adds after the path isn't part of the file's name.
	if (target.startsWith('/')) return {kind: 'file', path: target.replace(/(:\d+){1,2}$/, '')};
	return null;
};

// Whether a link in an agent's Markdown can be clicked: a file, a web
// address or a thread. A link to t3tui's own scheme is never read, whatever it holds.
export const markdownOpens = (target: string): boolean => !target.startsWith(ASSET) && linkTarget(target) !== null;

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
