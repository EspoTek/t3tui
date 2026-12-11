import {execFileSync} from 'node:child_process';
import {closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {basename, extname, join, posix} from 'node:path';

// Where a file fetched from another machine is kept on this Mac so it can be
// opened. Its path and its contents both come from an agent on that machine,
// so neither is trusted:
//
//   - Nothing of the remote path is used but its last part. The copy goes
//     into a new directory of its own, made here, so no path an agent writes
//     (however many ".." it has) can name a file outside that directory, and
//     two files with one name never meet.
//   - The copy can't be run. It is written without the executable bit, and it
//     carries macOS's quarantine mark, the one a browser puts on a download,
//     so Gatekeeper steps in when the file is something `open` would launch
//     (a .command, a .terminal, an app) instead of show.
//
// The file keeps its own name, so `open` still picks the app by its extension.

// T3TUI_FETCHED names another folder for the tests.
export const FETCHED_ROOT = process.env['T3TUI_FETCHED'] ?? join(tmpdir(), 't3tui');

// The quarantine mark as macOS writes it: flags, when (hex seconds), who.
// 0081 is a download that hasn't been approved yet. Linux has no such mark;
// there the copy is only kept from being run, by its mode.
const quarantine = () => `0081;${Math.floor(Date.now() / 1000).toString(16)};t3tui;`;

// Writes a new file that can't be run: made empty and marked before anything
// is in it, so the contents are never on disk without the mark. 'wx' refuses
// a name that already exists, which is thrown as EEXIST.
const writeMarked = (file: string, contents: Buffer) => {
	closeSync(openSync(file, 'wx', 0o600));
	if (process.platform === 'darwin') execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', quarantine(), file]);
	writeFileSync(file, contents);
};

export const saveFetchedCopy = (remotePath: string, contents: Buffer): string => {
	const name = posix.basename(remotePath);
	if (name === '' || name === '.' || name === '..' || name.includes('\0')) throw new Error(`Can't open ${remotePath} because it doesn't name a file`);
	mkdirSync(FETCHED_ROOT, {recursive: true, mode: 0o700});
	const file = join(mkdtempSync(join(FETCHED_ROOT, 'file-')), name);
	writeMarked(file, contents);
	return file;
};

// The Downloads folder of whoever runs t3tui: ~/Downloads on a Mac, and on
// Linux the one the desktop names (xdg-user-dir, which says the home folder
// when none is named). T3TUI_DOWNLOADS names another folder for the tests.
const downloadsFolder = (): string =>
	process.env['T3TUI_DOWNLOADS'] ?? (process.platform === 'darwin' ? join(homedir(), 'Downloads') : execFileSync('xdg-user-dir', ['DOWNLOAD'], {encoding: 'utf8'}).trim());

// Puts a copy of a file that is on this machine (a file of a thread here, or
// one fetched by saveFetchedCopy) in Downloads, under its own name, or as a
// browser does when that is taken: "report (1).pdf", "report (2).pdf". It is
// marked as a download as the fetched copy is. Returns where it went.
export const saveToDownloads = (from: string): string => {
	const contents = readFileSync(from);
	const folder = downloadsFolder();
	const ext = extname(from);
	const stem = basename(from, ext);
	for (let n = 0; ; n++) {
		const file = join(folder, n ? `${stem} (${n})${ext}` : `${stem}${ext}`);
		try {
			writeMarked(file, contents);
			return file;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
};

// A page an agent made (with html_render, or an MCP app) opens in your
// browser from a file of its own. T3 Code shows such pages in a frame that
// keeps them away from everything else; a policy put first in the page does
// the same here. The page can still draw with its own scripts and styles and
// with ones from https addresses, but it can't fetch, send, post or frame
// anything, and nothing on plain http (this Mac's own services, T3's server
// among them) can be reached at all.
const PAGE_POLICY =
	"default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'";

export const lockDownPage = (contents: Buffer): Buffer => {
	const html = contents.toString('utf8');
	const meta = `<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">`;
	// Straight after the doctype, so it is in force before anything the page loads.
	const doctype = /^﻿?\s*<!doctype[^>]*>/i.exec(html);
	return Buffer.from(doctype ? `${doctype[0]}${meta}${html.slice(doctype[0].length)}` : `${meta}${html}`, 'utf8');
};
