// A running program called `t3` for the tests, since t3tui logs in with the
// program this machine's T3 server runs (serverT3 in src/t3/backend.ts), which
// it asks the system for. It has to be compiled: a script's program is its
// interpreter. Asked for a login (`t3 auth ...`) it prints "login"; run with
// nothing it waits, as the server, until it is stopped.
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export const fakeT3Process = async (dir: string) => {
	const bin = join(dir, 'fake-t3');
	mkdirSync(bin);
	const source = join(bin, 't3.c');
	const program = join(bin, 't3');
	writeFileSync(source, '#include <stdio.h>\n#include <unistd.h>\nint main(int argc, char **argv) { if (argc > 1) { puts("login"); return 0; } pause(); return 0; }\n');
	execFileSync('cc', ['-o', program, source], {stdio: 'inherit'});
	const child = spawn(program, {stdio: 'ignore'});
	await once(child, 'spawn');
	const stop = async () => {
		const gone = once(child, 'exit');
		child.kill('SIGKILL');
		await gone;
	};
	process.on('exit', () => child.kill('SIGKILL'));
	return {program, pid: child.pid!, stop};
};
