import type {Asset, ThreadLink} from './model.ts';
import {pathToFileURL} from 'node:url';
import {runProgram} from './programs.ts';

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

// A file's `line` is the one the agent cited after its path, or null.
export type LinkTarget = {kind: 'file'; path: string; line: number | null} | {kind: 'url'; url: string} | {kind: 'asset'; asset: Asset} | {kind: 'thread'; link: ThreadLink};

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
// The link T3 gives its agents for a thread, for pasting into a message.
export const threadLinkText = ({environmentId, threadId}: ThreadLink): string => `${THREAD}${environmentId}/${threadId}`;

export const linkTarget = (target: string): LinkTarget | null => {
	if (target.startsWith(ASSET)) return {kind: 'asset', asset: JSON.parse(decodeURIComponent(target.slice(ASSET.length))) as Asset};
	if (/^https?:\/\//i.test(target)) return {kind: 'url', url: target};
	if (target.startsWith(THREAD)) {
		const link = threadLink(target);
		return link && {kind: 'thread', link};
	}
	// The line (and column) an agent adds after the path isn't part of the file's name.
	if (target.startsWith('/')) {
		const cited = /:(\d+)(?::\d+)?$/.exec(target);
		return {kind: 'file', path: cited ? target.slice(0, cited.index) : target, line: cited ? Number(cited[1]) : null};
	}
	return null;
};

// Whether a link in an agent's Markdown can be clicked: a file, a web
// address or a thread. A link to t3tui's own scheme is never read, whatever it holds.
export const markdownOpens = (target: string): boolean => !target.startsWith(ASSET) && linkTarget(target) !== null;

// What shows a file in the app that owns its type and a web address in the
// browser: macOS's `open`, and xdg-open on Linux. T3TUI_OPEN names another
// program for the tests, which must not start apps on the desktop.
const OPEN = process.env['T3TUI_OPEN'] ?? (process.platform === 'darwin' ? 'open' : 'xdg-open');
// xdg-open stays until the app it started is closed, so one still running
// after this long has opened what it was given (see programs.ts).
const OPENED_AFTER_MS = 2000;

export const openOnThisMachine = (what: string): Promise<void> =>
	runProgram(OPEN, [what], {lingers: OPENED_AFTER_MS}).catch((e: Error) => {
		// The last line is the program's own account of what went wrong; before
		// it, xdg-open lists every browser it tried.
		throw new Error(e.message.split('\n').at(-1));
	});

// Shows a file in the folder it is in, picked out: Finder's "Show in
// Finder" (`open -R`), and on Linux the freedesktop file manager call that
// Nautilus, Dolphin, Thunar and Nemo all answer (ShowItems), sent with
// gdbus. Its arguments are GVariant text, in which a JSON string is a string.
// T3TUI_REVEAL names another program for the tests, given the path.
const REVEAL: [string, (path: string) => string[]] = process.env['T3TUI_REVEAL']
	? [process.env['T3TUI_REVEAL'], path => [path]]
	: process.platform === 'darwin'
		? ['open', path => ['-R', path]]
		: [
				'gdbus',
				path => ['call', '--session', '--dest', 'org.freedesktop.FileManager1', '--object-path', '/org/freedesktop/FileManager1', '--method', 'org.freedesktop.FileManager1.ShowItems', `[${JSON.stringify(pathToFileURL(path).href)}]`, '""'],
			];

export const revealOnThisMachine = (path: string): Promise<void> =>
	runProgram(REVEAL[0], REVEAL[1](path)).catch((e: Error) => {
		throw new Error(`Couldn't show ${path}: ${e.message.split('\n').at(-1)}`);
	});
