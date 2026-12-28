import {spawn} from 'node:child_process';

// Runs an agent's program for one answer, with what it is to read on stdin, and gives
// back what it printed.
export const askProgram = (
	command: string,
	args: string[],
	input: string,
	cwd: string,
	signal: AbortSignal,
	env = process.env,
	failOnStderr?: {match: RegExp; message: string},
	timeout = 90_000,
): Promise<string> =>
	new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const child = spawn(command, args, {cwd, env, signal, timeout, stdio: ['pipe', 'pipe', 'pipe']});
		let out = '';
		let err = '';
		let failure: Error | undefined;
		child.stdout.setEncoding('utf8').on('data', chunk => (out += chunk));
		child.stderr.setEncoding('utf8').on('data', chunk => {
			err += chunk;
			if (!failure && failOnStderr && failOnStderr.match.test(err)) {
				failure = new Error(failOnStderr.message);
				child.kill();
			}
		});
		// Even on cancellation, wait for close before removing the working
		// directory or letting the next classifier start.
		child.on('error', e => { failure = new Error(`Couldn't run ${command}: ${e.message}`); });
		child.stdin.on('error', e => { failure ??= e; });
		child.on('close', (code, killed) => {
			if (failure) return reject(failure);
			if (killed) return reject(new Error(`${command} stopped (${killed})`));
			// Codex echoes the entire prompt on stderr. Never show it in a dialog.
			if (code !== 0) return reject(new Error(`${command} exited with ${code}: ${(err || out).trim().split('\n').at(-1)!.slice(0, 300)}`));
			resolve(out);
		});
		child.stdin.end(input);
	});
