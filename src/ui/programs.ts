import {spawn} from 'node:child_process';
import {closeSync, mkdtempSync, openSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Runs one of the desktop's own programs for t3tui: the one that opens a file
// or a web address in the app that owns it (links.ts), the one that puts text
// on the clipboard (clipboard.ts). It resolves once the program has done its
// job, and rejects with what the program wrote when it failed, or with why it
// couldn't be started. `input` is given to the program on its standard input.
//
// Two of the Linux programs don't end when their job is done, which decides
// how all of them are run:
//
//   - xdg-open runs the app it picked and stays until that app is closed. So
//     with `lingers`, a program still running after that many milliseconds
//     has done its job. (When xdg-open fails it fails at once: 14 ms for a
//     file that isn't there, on the machine this was written on.)
//   - wl-copy leaves a copy of itself behind to hand the text to whatever
//     pastes it, and that copy keeps open whatever wl-copy was given to write
//     to. Given a pipe, the wait for the pipe to close lasts until something
//     else is copied. So what a program writes goes to a file, which can stay
//     open with nobody waiting on it. A pipe closed early would be worse: a
//     program still running is killed the next time it writes to one.
//
// The program is started apart from t3tui (detached), so quitting t3tui takes
// neither the app you opened nor the text you copied with it.
export const runProgram = (program: string, args: string[], {input, lingers}: {input?: string | Buffer; lingers?: number} = {}): Promise<void> =>
	new Promise((resolve, reject) => {
		const dir = mkdtempSync(join(tmpdir(), 't3tui-said-'));
		const file = join(dir, 'said');
		const said = openSync(file, 'wx', 0o600);
		const child = spawn(program, args, {stdio: [input === undefined ? 'ignore' : 'pipe', 'ignore', said], detached: true});
		let over = false;
		// Settles once: with what the program wrote, when it failed, and with
		// the file it wrote to gone either way.
		const end = (failure: ((written: string) => Error) | null) => {
			if (over) return;
			over = true;
			clearTimeout(timer);
			const written = readFileSync(file, 'utf8').trim();
			closeSync(said);
			rmSync(dir, {recursive: true});
			if (failure) reject(failure(written));
			else resolve();
		};
		const timer =
			lingers === undefined
				? undefined
				: setTimeout(() => {
						// Still running, so it is showing what it was asked to: no longer t3tui's to wait for.
						child.unref();
						end(null);
					}, lingers);
		child.once('error', e => end(() => new Error(`Couldn't run ${program}: ${e.message}`)));
		child.once('exit', (code, signal) => end(code === 0 ? null : written => new Error(written || `${program} ended with ${signal ?? `status ${code}`}`)));
		if (input === undefined) return;
		// A program that ends before it has read everything breaks the pipe. How
		// it went is told by its status, which comes next, so that is what settles.
		child.stdin!.on('error', () => {});
		child.stdin!.end(input);
	});
