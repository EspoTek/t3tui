// What a made-up release's launcher runs for `--install-self` in
// tests/install-self-test.mts: the installer a real release runs
// (installSelf, as src/app/main.tsx calls it), with the made-up release's
// commit and build number in place of the ones a real bundle has baked in.
import {homedir} from 'node:os';
import {join} from 'node:path';
import {installSelf, platformOf} from '../src/update/install.ts';

const [flag, artifact, target] = process.argv.slice(2);
const commit = process.env['T3TUI_TEST_COMMIT'];
const build = Number(process.env['T3TUI_TEST_BUILD']);
if (flag !== '--install-self' || !artifact || !target || !commit || !Number.isInteger(build)) throw new Error('usage: T3TUI_TEST_COMMIT=… T3TUI_TEST_BUILD=… install-self-driver.mts --install-self <archive> <target>');
try {
	await installSelf(artifact, target, {commit, build}, platformOf(process.platform, process.arch), join(homedir(), '.local/bin/t3tui'), line => console.log(`install: ${line}`));
} catch (error) {
	console.error(`install: ${(error as Error).message}`);
	process.exit(1);
}
