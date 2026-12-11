import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runProgram} from './programs.ts';

// Puts text on the clipboard of the machine you are sitting at. Run on that
// machine, that is pbcopy on a Mac and wl-copy on Linux (in a Wayland
// session), which is told the text is plain: left to guess, it offers text
// that looks like a web page as one. Over SSH t3tui runs on another machine,
// whose clipboard is no use to you, so the text goes to your terminal instead
// as an OSC 52 sequence, which the terminal puts on its own clipboard
// (Alacritty and the t3tui app do; Terminal.app has no support for it).
//
// T3TUI_COPY names another program for the tests, which must leave your
// clipboard alone; it is given the text on its standard input, as pbcopy is.
const named = process.env['T3TUI_COPY'];
const [COPY, COPY_ARGS]: [string, string[]] = named !== undefined ? [named, []] : process.platform === 'darwin' ? ['pbcopy', []] : ['wl-copy', ['--type', 'text/plain']];

export const copyToClipboard = (text: string): Promise<void> => {
	if (process.env['SSH_TTY']) {
		process.stdout.write(`\u001b]52;c;${Buffer.from(text).toString('base64')}\u0007`);
		return Promise.resolve();
	}
	return runProgram(COPY, COPY_ARGS, {input: text}).catch((e: Error) => {
		throw new Error(`Couldn't copy: ${e.message.split('\n')[0]}`);
	});
};

// Puts an image file on the clipboard, for pasting into another app. On a
// Mac, AppKit reads the file and offers it in the forms other apps take
// (writeObjects with an NSImage); on Linux, wl-copy offers the file's own
// bytes as its type. OSC 52 carries only text, so over SSH there is no way to
// reach your clipboard. With T3TUI_COPY the stand-in is given the bytes.
const WRITE_IMAGE = `
ObjC.import('AppKit');
function run(argv) {
	const image = $.NSImage.alloc.initWithContentsOfFile(argv[0]);
	if (image.isNil()) throw new Error('not an image AppKit can read: ' + argv[0]);
	const pb = $.NSPasteboard.generalPasteboard;
	pb.clearContents;
	if (!pb.writeObjects($([image]))) throw new Error('the pasteboard refused the image');
	return '';
}`;

export const copyImageToClipboard = async (file: string, mimeType: string): Promise<void> => {
	if (process.env['SSH_TTY']) throw new Error('Over SSH t3tui runs on another machine, and a terminal can only be handed text to copy, not an image');
	if (named !== undefined) return runProgram(named, [], {input: await readFile(file)});
	if (process.platform === 'darwin') return void (await run('osascript', ['-l', 'JavaScript', '-e', WRITE_IMAGE, file]));
	return runProgram('wl-copy', ['--type', mimeType], {input: await readFile(file)}).catch((e: Error) => {
		throw new Error(`Couldn't copy: ${e.message.split('\n')[0]}`);
	});
};

// Runs a program and resolves to what it printed, or rejects with the first
// line of what it said went wrong.
const run = (program: string, args: string[]): Promise<string> =>
	new Promise((resolve, reject) =>
		execFile(program, args, (err, stdout, stderr) => (err ? reject(new Error(`${program} failed: ${(stderr || err.message).trim().split('\n')[0]}`)) : resolve(stdout))),
	);

// Writes the image on a Mac pasteboard to a file and prints its MIME type, or
// prints nothing when there is no image T3 takes. A file copied in Finder
// counts as its contents when it is a PNG, JPEG, GIF or WebP; Finder also puts
// the file's icon on the clipboard, which is never what you meant. Other
// images (a screenshot, an image copied in a browser or Preview) come as PNG,
// or as TIFF, which is turned into PNG.
const READ_IMAGE = `
ObjC.import('AppKit');
function run(argv) {
	const out = argv[0];
	const pb = argv[1] ? $.NSPasteboard.pasteboardWithName(argv[1]) : $.NSPasteboard.generalPasteboard;
	const types = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp'};
	const url = pb.stringForType($.NSPasteboardTypeFileURL);
	if (!url.isNil()) {
		const path = $.NSURL.URLWithString(url).path.js;
		const type = types[path.split('.').pop().toLowerCase()];
		if (!type) return '';
		if (!$.NSData.dataWithContentsOfFile(path).writeToFileAtomically(out, true)) throw new Error('could not copy ' + path);
		return type;
	}
	let data = pb.dataForType($.NSPasteboardTypePNG);
	if (data.isNil()) {
		const tiff = pb.dataForType($.NSPasteboardTypeTIFF);
		if (tiff.isNil()) return '';
		data = $.NSBitmapImageRep.imageRepWithData(tiff).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
	}
	if (!data.writeToFileAtomically(out, true)) throw new Error('could not write ' + out);
	return 'image/png';
}`;

// T3's own client sends no image longer than this on its longest side, and
// shrinks any that is; T3 takes no image file over MAX_BYTES.
const MAX_SIDE = 2000;
const MAX_BYTES = 10 * 1024 * 1024;

// T3TUI_PASTEBOARD names a private pasteboard for the tests to read from,
// which leaves your clipboard alone.
const PASTEBOARD = process.env['T3TUI_PASTEBOARD'] ?? '';

// The text on a Mac pasteboard, as JSON: a string, or null when it holds no
// text. osascript adds a newline to what it prints, and JSON keeps the text
// exact and tells "no text" apart from an empty line.
const READ_TEXT = `
ObjC.import('AppKit');
function run(argv) {
	const pb = argv[0] ? $.NSPasteboard.pasteboardWithName(argv[0]) : $.NSPasteboard.generalPasteboard;
	const s = pb.stringForType($.NSPasteboardTypeString);
	return JSON.stringify(s.isNil() ? null : s.js);
}`;

// The text on the clipboard of this Mac, for ⌘⇧V in the t3tui app, or null
// when there is none (an image, say).
export const readClipboardText = async (): Promise<string | null> => {
	if (process.env['SSH_TTY']) throw new Error('Over SSH t3tui runs on another machine, so it can’t read the clipboard of the Mac you’re at');
	if (process.platform !== 'darwin') throw new Error('Pasting with cmd+shift+v needs a Mac’s clipboard; this machine has none t3tui can read');
	return JSON.parse(await run('osascript', ['-l', 'JavaScript', '-e', READ_TEXT, PASTEBOARD])) as string | null;
};

// The image on the clipboard of this Mac, for Ctrl+V, or null when there is
// none. It passes through a private folder that is removed straight after.
export const readClipboardImage = async (): Promise<{mimeType: string; data: Buffer} | null> => {
	if (process.env['SSH_TTY']) throw new Error('Over SSH t3tui runs on another machine, so it can’t read an image from the clipboard of the Mac you’re at');
	if (process.platform !== 'darwin') throw new Error('Pasting an image needs a Mac’s clipboard; this machine has none t3tui can read');
	const dir = await mkdtemp(join(tmpdir(), 't3tui-paste-'));
	try {
		const file = join(dir, 'image');
		const mimeType = (await run('osascript', ['-l', 'JavaScript', '-e', READ_IMAGE, file, PASTEBOARD])).trim();
		if (!mimeType) return null;
		const size = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]);
		const side = (name: string) => {
			const m = new RegExp(`${name}: (\\d+)`).exec(size);
			if (!m) throw new Error(`sips gave no ${name} for the pasted image: ${size.trim()}`);
			return Number(m[1]);
		};
		// sips -Z enlarges a smaller image too, so it is only run on a larger one.
		if (Math.max(side('pixelWidth'), side('pixelHeight')) > MAX_SIDE) await run('sips', ['-Z', String(MAX_SIDE), file]);
		const data = await readFile(file);
		if (data.length > MAX_BYTES) throw new Error(`That image is ${(data.length / 1024 / 1024).toFixed(1)} MB, and T3 takes images up to 10 MB`);
		return {mimeType, data};
	} finally {
		await rm(dir, {recursive: true});
	}
};
