import {execFile} from 'node:child_process';

// Puts text on the clipboard of the machine you are sitting at. Run on this
// Mac, that is pbcopy. Over SSH t3tui runs on another machine, whose clipboard
// is no use to you, so the text goes to your terminal instead as an OSC 52
// sequence, which the terminal puts on its own clipboard (Alacritty and the
// t3tui app do; Terminal.app has no support for it).
//
// T3TUI_COPY names another program for the tests, which must leave your
// clipboard alone; it is given the text on its standard input, as pbcopy is.
const COPY = process.env['T3TUI_COPY'] ?? 'pbcopy';

export const copyToClipboard = (text: string): Promise<void> => {
	if (process.env['SSH_TTY']) {
		process.stdout.write(`\u001b]52;c;${Buffer.from(text).toString('base64')}\u0007`);
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const child = execFile(COPY, [], (err, _stdout, stderr) => (err ? reject(new Error(`Couldn't copy: ${(stderr || err.message).trim().split('\n')[0]}`)) : resolve()));
		child.stdin!.end(text);
	});
};
