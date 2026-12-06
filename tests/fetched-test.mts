// A file fetched from another machine: the path an agent wrote can't put it
// anywhere but a new folder under the fetched root, and the copy can't be run.
//   npx tsx tests/fetched-test.mts
// Nothing is opened: the checks are stat, xattr and spctl.
import {execFileSync, spawnSync} from 'node:child_process';
import {chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 't3tui-fetched-test-')));
const root = join(scratch, 'fetched');
// A stand-in for a file of the user's that a traversal would aim at.
const victim = join(scratch, 'victim.zshrc');
writeFileSync(victim, 'ORIGINAL\n');
process.env['T3TUI_FETCHED'] = root;
const {saveFetchedCopy, FETCHED_ROOT} = await import('../src/t3/fetched.ts');

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, detail);
};
const show = (p: string) => p.replace(scratch, '<scratch>');

console.log('root:', show(FETCHED_ROOT));
const evil = [
	'/../../../../../../../../Users/someone/.zshrc',
	`/tmp/../../../../../..${victim}`,
	`${'../'.repeat(12)}${victim.slice(1)}`,
	'/a/b/../../../victim.zshrc',
	'/remote/dir/..\\..\\victim.zshrc',
	'/remote/dir/report.pdf',
];
for (const path of evil) {
	const file = saveFetchedCopy(path, Buffer.from('FETCHED\n'));
	const real = realpathSync(file);
	const dir = dirname(real);
	console.log(`  ${JSON.stringify(path)}\n    -> ${show(real)}`);
	check('lands in a new folder directly under the root', dirname(dir) === realpathSync(root) && /^file-/.test(basename(dir)));
	check('keeps only the last part of the name', basename(real) === path.split('/').pop());
}
check('the file a traversal aimed at is untouched', readFileSync(victim, 'utf8') === 'ORIGINAL\n');
check('nothing was written outside the root', !existsSync(join(scratch, '.zshrc')) && !existsSync(join(scratch, 'Users')));
const twice = [saveFetchedCopy('/x/same.txt', Buffer.from('1')), saveFetchedCopy('/y/same.txt', Buffer.from('2'))];
check('two files with one name get a folder each', dirname(twice[0]!) !== dirname(twice[1]!) && readFileSync(twice[0]!, 'utf8') === '1' && readFileSync(twice[1]!, 'utf8') === '2');
for (const bad of ['/', '/a/..', '..', '', '/a/.']) {
	let threw = '';
	try {
		saveFetchedCopy(bad, Buffer.from('x'));
	} catch (e) {
		threw = (e as Error).message;
	}
	check(`a path with no file name is refused: ${JSON.stringify(bad)}`, threw !== '', threw);
}

// A script an agent might link to. It must not be runnable by a click.
const script = saveFetchedCopy('/remote/run-me.command', Buffer.from('#!/bin/sh\necho pwned\n'));
const mode = statSync(script).mode & 0o777;
console.log(`  ls -l: ${execFileSync('/bin/ls', ['-l', script], {encoding: 'utf8'}).trim().replace(scratch, '<scratch>')}`);
check('no executable bit', (mode & 0o111) === 0, `mode ${mode.toString(8)}`);
const mark = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', script], {encoding: 'utf8'}).trim();
console.log(`  xattr -p com.apple.quarantine: ${mark}`);
check('carries the quarantine mark', /^0081;[0-9a-f]+;t3tui;$/.test(mark));
const spctl = (file: string) => {
	const r = spawnSync('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-v', file], {encoding: 'utf8'});
	return {status: r.status, text: `${r.stdout}${r.stderr}`.trim().replace(scratch, '<scratch>')};
};
const assessed = spctl(script);
console.log(`  spctl --assess --type open (quarantined copy): exit ${assessed.status}: ${assessed.text}`);
check('Gatekeeper rejects the fetched script', assessed.status !== 0 && /rejected/.test(assessed.text));
// For comparison, what the same script looks like written the old way: executable and unmarked.
const plain = join(scratch, 'old-way.command');
writeFileSync(plain, '#!/bin/sh\necho pwned\n');
chmodSync(plain, 0o755);
const old = spawnSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', plain], {encoding: 'utf8'});
console.log(`  control (executable, unmarked): mode ${(statSync(plain).mode & 0o777).toString(8)}, xattr: ${old.stderr.trim().replace(scratch, '<scratch>')}`);
process.exit(failures ? 1 : 0);
