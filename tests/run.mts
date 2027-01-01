// Runs every deterministic check (npm test). None of them needs a T3 server:
// they drive t3tui's own modules with made-up input, and the updater's with a
// throwaway key and a server on 127.0.0.1.
//
// Every file runs at once, each in its own process, so the whole run takes
// about as long as the slowest file. A check therefore can't lean on how long
// anything takes on a busy machine: it waits for what it is waiting on
// (acted.mts for what Ink draws, until.mts for the rest), never a sleep.
import {spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// A check that forgets to say where this goes must not write your own.
const scratch = mkdtempSync(join(tmpdir(), 't3tui-tests-'));
process.on('exit', () => rmSync(scratch, {recursive: true, force: true}));

const tests = [
	'editor-test.mts',
	'keywords-test.mts',
	'order-test.mts',
	'kick-test.tsx',
	'selection-test.mts',
	'markdown-test.mts',
	'requests-test.tsx',
	'prompt-mouse-test.tsx',
	'context-menu-test.tsx',
	'programs-test.mts',
	'settle-guard-test.tsx',
	'search-test.tsx',
	'kitty-keys-test.tsx',
	'tapir-test.tsx',
	'spinners-test.tsx',
	'update-policy-test.mts',
	'update-test.mts',
	'install-self-test.mts',
	'resume-test.mts',
	'effort-test.mts',
	'model-args-test.tsx',
	'model-refresh-test.tsx',
	'history-test.mts',
	'thread-history-test.tsx',
	'listed-test.mts',
	'start-order-test.mts',
	'continue-test.mts',
	'conversation-test.mts',
	'sent-from-test.mts',
	'compact-test.tsx',
	'rewind-test.mts',
	'activity-test.mts',
	'defaults-test.mts',
	'settings-test.tsx',
	'syncing-test.tsx',
	'logins-test.tsx',
	'login-end-test.mts',
	'claude-login-test.mts',
	'find-test.mts',
	'find-bar-test.tsx',
	'btw-test.tsx',
	'all-done-test.tsx',
	'new-thread-keys-test.tsx',
	'switching-test.tsx',
	'move-test.tsx',
	'nightly-test.mts',
	'providers-test.mts',
	'nightly-dialog-test.tsx',
	'liveness-test.mts',
	'keep-ready-test.mts',
	'desk-test.mts',
	'desk-answers-test.mts',
	'page-rows-test.mts',
	'log-test.mts',
	'page-screen-test.tsx',
	'pages-test.mts',
	'agent-tools-test.mts',
	'agent-tools-update-test.mts',
	'mode-test.mts',
	'mode-line-test.tsx',
	'usage-view-test.tsx',
	'usage-test.mts',
	'usage-windows-test.mts',
	'usage-folders-test.mts',
	// Checks the quarantine mark and Gatekeeper's verdict, which only macOS has.
	...(process.platform === 'darwin' ? ['fetched-test.mts'] : []),
];
const tsx = join(import.meta.dirname, '../node_modules/.bin/tsx');
const secondsSince = (at: number) => ((Date.now() - at) / 1000).toFixed(1);

type Ran = {status: number | string; stdout: string; stderr: string; seconds: string};
// The slowest file takes about 30 seconds, and 140 on a GitHub Mac at its slowest.
// One still going after this long is stuck: it is ended and fails, where it would
// otherwise hold the whole run, and a release with it, for as long as CI lets it.
const LIMIT_MS = 5 * 60_000;
const run = (test: string) =>
	new Promise<Ran>((done, fail) => {
		const started = Date.now();
		// The prompts are drawn through Ink, which writes colours only when told a
		// terminal takes them, and which holds back every frame but the last when
		// it finds itself in CI; the checks read frames as a terminal shows them.
		const child = spawn(tsx, [join(import.meta.dirname, test)], {env: {...process.env, FORCE_COLOR: '3', CI: 'false', T3TUI_DESK: join(scratch, `${test}.desk.json`), T3TUI_LOG: join(scratch, `${test}.log.sqlite`)}, timeout: LIMIT_MS});
		let stdout = '';
		let stderr = '';
		child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
		child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
		child.on('error', fail);
		child.on('close', (code, signal) => done({status: code ?? signal ?? 'no exit status', stdout, stderr, seconds: secondsSince(started)}));
	});

const started = Date.now();
console.log(`running ${tests.length} files at once`);
const failed: string[] = [];
let finished = 0;
await Promise.all(
	tests.map(async test => {
		const {status, stdout, stderr, seconds} = await run(test);
		const output = `${stdout}${stderr}`;
		const passes = (output.match(/^PASS/gm) ?? []).length;
		finished++;
		if (status === 0) {
			console.log(`[${finished}/${tests.length}] ${test} … ok (${passes ? `${passes} checks, ` : ''}${seconds}s)`);
			return;
		}
		failed.push(test);
		console.log(`[${finished}/${tests.length}] ${test} … FAILED (exit ${status}, ${seconds}s)`);
		// Only what went wrong: the failing checks and anything that isn't a check line.
		console.log(
			output
				.split('\n')
				.filter(line => !line.startsWith('PASS'))
				.join('\n')
				.trimEnd(),
		);
	}),
);
if (failed.length) {
	console.error(`\n${failed.length} of ${tests.length} failed in ${secondsSince(started)}s: ${failed.join(', ')}`);
	process.exit(1);
}
console.log(`\nall ${tests.length} passed in ${secondsSince(started)}s`);
