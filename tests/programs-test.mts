// How t3tui runs the desktop's programs (src/ui/programs.ts), against shell
// scripts that behave as the real ones were seen to on Linux: xdg-open, which
// stays for as long as the app it started, and wl-copy, which leaves a copy of
// itself behind holding what it was given to write to. Neither may keep
// t3tui waiting, and a program that fails must be heard.
//   npx tsx tests/programs-test.mts
import {chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runProgram} from '../src/ui/programs.ts';
import {until} from './until.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const dir = mkdtempSync(join(tmpdir(), 't3tui-programs-'));
// runProgram keeps its files in the temporary folder, which the other tests
// npm test runs at the same time use too. This one has its own, to count in.
process.env['TMPDIR'] = dir;
const script = (name: string, body: string) => {
	const file = join(dir, name);
	writeFileSync(file, `#!/bin/sh\n${body}\n`);
	chmodSync(file, 0o755);
	return file;
};
// How a run ended: 'done', or what it was rejected with.
const ended = (run: Promise<void>) => run.then(() => 'done', (e: Error) => e.message);
// The files a run keeps what its program writes in; none may be left behind.
const kept = () => readdirSync(tmpdir()).filter(name => name.startsWith('t3tui-said-')).length;
// A script names its process in a file once it has got that far, which on a
// busy machine can be after runProgram has stopped waiting for it.
const named = (pidFile: string) => until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'));
const stop = (pidFile: string) => process.kill(Number(readFileSync(pidFile, 'utf8')));

same('a program that does its job resolves', await ended(runProgram(script('ok', 'exit 0'), [])), 'done');
const got = join(dir, 'got');
await runProgram(script('reads', `printf '%s|' "$1" > "${got}"; cat >> "${got}"`), ['an argument'], {input: 'line one\nline two'});
same('it is given its arguments, and its input on standard input', readFileSync(got, 'utf8'), 'an argument|line one\nline two');
same('one that fails rejects with what it wrote', await ended(runProgram(script('fails', 'echo "tried this" >&2; echo "no method available" >&2; exit 3'), [])), 'tried this\nno method available');
same('one that fails without a word rejects with how it ended', await ended(runProgram(script('silent', 'exit 4'), [])), `${join(dir, 'silent')} ended with status 4`);
check('one that isn’t there rejects with why it couldn’t be run', (await ended(runProgram(join(dir, 'missing'), []))).startsWith(`Couldn't run ${join(dir, 'missing')}: `));
same('one that ends without reading its input is judged by its status', await ended(runProgram(script('deaf', 'exit 0'), [], {input: 'x'.repeat(1_000_000)})), 'done');

// xdg-open: still running after `lingers`, it has opened what it was given.
const stays = join(dir, 'stays.pid');
const lingering = runProgram(script('stays', `echo $$ > "${stays}"; echo "chatter from the app" >&2; exec sleep 600`), [], {lingers: 200});
same('a program that stays for as long as the app it started resolves once it has lingered', await ended(lingering), 'done');
await named(stays);
check('and is left running', (() => {
	try {
		return process.kill(Number(readFileSync(stays, 'utf8')), 0);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
		throw e;
	}
})());
stop(stays);
same('one that fails before it has lingered still rejects', await ended(runProgram(script('fails-fast', 'echo "file does not exist" >&2; exit 2'), [], {lingers: 60_000})), 'file does not exist');

// wl-copy: the copy it leaves behind keeps its output open, and nobody waits for it.
const behind = join(dir, 'behind.pid');
const left = runProgram(script('leaves', `cat > /dev/null; (echo $$ > /dev/null; sleep 600 & echo $! > "${behind}")`), [], {input: 'text'});
same('a program that leaves a copy of itself behind resolves when it ends itself', await ended(left), 'done');
check('and what it left behind is still there', await named(behind));
stop(behind);

same('no file a program wrote to is left behind', kept(), 0);
rmSync(dir, {recursive: true});
console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
