// Runs every deterministic check (npm test). None of them needs a T3 server:
// they drive t3tui's own modules with made-up input, and the updater's with a
// throwaway key and a server on 127.0.0.1.
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const tests = [
	'editor-test.mts',
	'keywords-test.mts',
	'order-test.mts',
	'selection-test.mts',
	'markdown-test.mts',
	'requests-test.tsx',
	'settle-guard-test.tsx',
	'tapir-test.tsx',
	'update-policy-test.mts',
	'update-test.mts',
	'install-self-test.mts',
	'resume-test.mts',
	'effort-test.mts',
	'history-test.mts',
	'listed-test.mts',
	'continue-test.mts',
	'activity-test.mts',
	// Checks the quarantine mark and Gatekeeper's verdict, which only macOS has.
	...(process.platform === 'darwin' ? ['fetched-test.mts'] : []),
];
const tsx = join(import.meta.dirname, '../node_modules/.bin/tsx');
const failed: string[] = [];
for (const [i, test] of tests.entries()) {
	const started = Date.now();
	process.stdout.write(`[${i + 1}/${tests.length}] ${test} … `);
	// The prompts are drawn through Ink, which writes colours only when told a
	// terminal takes them, and which holds back every frame but the last when
	// it finds itself in CI; the checks read frames as a terminal shows them.
	const run = spawnSync(tsx, [join(import.meta.dirname, test)], {encoding: 'utf8', env: {...process.env, FORCE_COLOR: '3', CI: 'false'}});
	const output = `${run.stdout}${run.stderr}`;
	const passes = (output.match(/^PASS/gm) ?? []).length;
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (run.status === 0) {
		console.log(`ok (${passes ? `${passes} checks, ` : ''}${seconds}s)`);
		continue;
	}
	failed.push(test);
	console.log(`FAILED (exit ${run.status ?? run.signal}, ${seconds}s)`);
	// Only what went wrong: the failing checks and anything that isn't a check line.
	console.log(
		output
			.split('\n')
			.filter(line => !line.startsWith('PASS'))
			.join('\n')
			.trimEnd(),
	);
}
if (failed.length) {
	console.error(`\n${failed.length} of ${tests.length} failed: ${failed.join(', ')}`);
	process.exit(1);
}
console.log(`\nall ${tests.length} passed`);
