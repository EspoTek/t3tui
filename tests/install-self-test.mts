// Installing t3tui (src/update/install.ts, scripts/install.sh): a release
// installing itself over nothing, over an older build and over a newer one,
// what it refuses to replace, the link it makes and the running copies it
// asks to restart. Then the bootstrap itself, scripts/install.sh, run as a
// user runs it against a release on 127.0.0.1, with a scratch home folder.
//   npx tsx tests/install-self-test.mts
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {MANIFEST_URL} from '../src/app/build.ts';
import {LINUX, MACOS, bundleOf, installSelf, platformOf, previousPath, readRelease, type Build, type Platform} from '../src/update/install.ts';
import {ROOT, TSX, check, failed, makeCopy, makeScratch, manifestBody, pack, packRelease, refused, startServer} from './releases.mts';

const scratch = makeScratch('t3tui-install-test');
const A = '1'.repeat(40);
const B = '2'.repeat(40);
const OLD: Build = {commit: A, build: 10};
const NEW: Build = {commit: B, build: 11};
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));

// Stands in for a t3tui running from the copy at `target`: a process whose
// command line names that copy's bundle, as a real one's does, and which
// notes the request to restart in `asked` and ends.
const runningCopy = async (target: string, platform: Platform, asked: string) => {
	const ready = `${asked}.ready`;
	const child = spawn('/bin/sh', ['-c', `trap 'echo asked > "${asked}"; exit 0' USR2; echo > "${ready}"; while :; do sleep 0.05; done`, bundleOf(realpathSync(target), platform)], {stdio: 'ignore'});
	for (let i = 0; i < 100 && !existsSync(ready); i++) await wait(50);
	if (!existsSync(ready)) throw new Error('the stand-in for a running t3tui did not start');
	return child;
};
const wasAsked = async (asked: string) => {
	for (let i = 0; i < 100 && !existsSync(asked); i++) await wait(50);
	return existsSync(asked);
};

// ---- a release installing itself

const installing = async (platform: Platform, label: string) => {
	const dir = mkdtempSync(join(scratch, `${label}-`));
	const link = join(dir, 'home/.local/bin/t3tui');
	const target = join(dir, 'home/apps', platform.inner);
	let made = 0;
	const release = (build: Build) => {
		const copy = join(dir, `build-${++made}`, platform.inner);
		makeCopy(scratch, copy, platform, build);
		return pack(dirname(dirname(copy)), platform, `${build.commit}-${made}`, copy);
	};
	const said: string[] = [];
	const run = (build: Build, to = target) => installSelf(release(build), to, build, platform, link, line => said.push(line));
	const launcher = join(target, platform.payload, 'bin/t3tui');

	await run(OLD);
	check(`${label}: a first install puts the release where nothing was, making the folders it needs`, readRelease(target, platform).build === 10 && readdirSync(dirname(target)).join() === platform.inner, readdirSync(dirname(target)).join());
	check(`${label}: and links t3tui to its launcher`, readlinkSync(link) === launcher && spawnSync(link, ['--build'], {encoding: 'utf8'}).stdout.trim() === '10');
	check(`${label}: and says so`, said.join('\n').includes('installed build 10 (1111111)') && said.join('\n').includes(`linked ${link}`), said.join(' | '));

	said.length = 0;
	const asked = join(dir, 'asked');
	const running = await runningCopy(target, platform, asked);
	await run(OLD);
	check(`${label}: the build that is installed already is left as it is`, said[0]!.includes('build 10 (1111111) is already installed') && readdirSync(dirname(target)).join() === platform.inner, said.join(' | '));
	check(`${label}: and a running copy is not disturbed`, !existsSync(asked) && running.exitCode === null);

	said.length = 0;
	await run(NEW);
	check(`${label}: a newer release replaces an older one`, readRelease(target, platform).build === 11 && said[0]!.includes('replaced build 10') && said[0]!.includes('with build 11 (2222222)'), said.join(' | '));
	check(`${label}: the previous copy waits beside it`, readRelease(previousPath(target), platform).build === 10);
	check(`${label}: the link still runs what is installed`, readlinkSync(link) === launcher && spawnSync(link, ['--build'], {encoding: 'utf8'}).stdout.trim() === '11');
	check(`${label}: a copy running from the one it replaced is asked to restart`, (await wasAsked(asked)) && said.join('\n').includes('asked 1 running t3tui instance to restart'), said.join(' | '));
	running.kill();

	said.length = 0;
	await run(OLD);
	check(`${label}: an older release does not replace a newer one`, readRelease(target, platform).build === 11 && said[0]!.includes('already has build 11, which is newer than build 10'), said.join(' | '));

	// What it won't replace.
	const elsewhere = join(dir, 'home/elsewhere');
	mkdirSync(elsewhere);
	writeFileSync(join(elsewhere, 'data.txt'), 'yours');
	await refused(`${label}: a target under another name is refused`, () => run(NEW, elsewhere), `installs as a folder named ${platform.inner}`);
	const taken = join(dir, 'home/taken', platform.inner);
	mkdirSync(taken, {recursive: true});
	writeFileSync(join(taken, 'data.txt'), 'yours');
	await refused(`${label}: a folder with the right name that is not a release is refused`, () => run(NEW, taken), 'is not a t3tui release');
	check(`${label}: and both are as they were`, readFileSync(join(elsewhere, 'data.txt'), 'utf8') === 'yours' && readFileSync(join(taken, 'data.txt'), 'utf8') === 'yours' && readdirSync(dirname(taken)).join() === platform.inner);

	// The slim archive leaves out the runtime, which only an installed copy can supply.
	const copy = join(dir, `build-${++made}`, platform.inner);
	makeCopy(scratch, copy, platform, NEW);
	const {slim} = packRelease(dirname(dirname(copy)), platform, `${B}-${made}`, copy);
	const fresh = join(dir, 'home/fresh', platform.inner);
	await refused(`${label}: a slim archive is refused as a first install`, () => installSelf(slim, fresh, NEW, platform, link, () => {}), 'no installed copy to take it from');
	check(`${label}: and leaves nothing behind`, readdirSync(dirname(fresh)).length === 0, readdirSync(dirname(fresh)).join());
};

await installing(LINUX, 'tarball');
if (process.platform === 'darwin') await installing(MACOS, 'app');

// ---- scripts/install.sh, as a user runs it

{
	// The kind of release this machine installs, in a home folder of its own.
	const platform = platformOf(process.platform, process.arch);
	const home = join(scratch, 'home');
	const served = join(scratch, 'served');
	mkdirSync(home);
	mkdirSync(served);
	const server = await startServer();
	server.serve(served);
	const target = process.platform === 'darwin' ? join(home, 'Applications/t3tui.app') : join(home, '.local/share/t3tui');
	const link = join(home, '.local/bin/t3tui');
	let made = 0;
	// Publishes a release whose launcher installs itself with the real
	// installer (tests/install-self-driver.mts). The manifest is not signed:
	// the bootstrap can't check a signature, and must not need one.
	const publish = (build: Build) => {
		const copy = join(scratch, `published-${++made}`, platform.inner);
		makeCopy(scratch, copy, platform, build, {installSelf: `T3TUI_TEST_COMMIT=${build.commit} T3TUI_TEST_BUILD=${build.build} exec '${TSX}' '${join(ROOT, 'tests/install-self-driver.mts')}' "$@"`});
		// All that CI publishes, of which the bootstrap takes the whole release.
		const {full, lines} = packRelease(served, platform, build.commit, copy);
		writeFileSync(join(served, 'latest.txt'), `${manifestBody(build, lines)}signature ${'0'.repeat(128)}\n`);
		return full;
	};
	// The script as shipped, reading the release from the test server: its
	// one BASE line is the only thing changed.
	const servedFrom = (base: string) => {
		const script = readFileSync(join(ROOT, 'scripts/install.sh'), 'utf8');
		const line = /^BASE=.*$/m;
		if (script.match(new RegExp(line.source, 'gm'))?.length !== 1) throw new Error('scripts/install.sh must set BASE on exactly one line');
		return script.replace(line, `BASE=${base}`);
	};
	check('bootstrap: it installs from where /update looks', `${/^BASE=(.*)$/m.exec(readFileSync(join(ROOT, 'scripts/install.sh'), 'utf8'))?.[1]}/latest.txt` === MANIFEST_URL);
	// As `curl … | bash` runs it: the script on standard input. Not
	// spawnSync, which would stop this process from serving the release.
	const bootstrap = () =>
		new Promise<{status: number | null; stdout: string; stderr: string}>((done, fail) => {
			const child = spawn('/bin/bash', [], {cwd: scratch, env: {...process.env, HOME: home}});
			let [stdout, stderr] = ['', ''];
			child.stdout.on('data', chunk => (stdout += chunk));
			child.stderr.on('data', chunk => (stderr += chunk));
			child.on('error', fail);
			child.on('close', status => done({status, stdout, stderr}));
			child.stdin.end(servedFrom(server.base));
		});
	const scratchFolders = () => readdirSync(dirname(target)).filter(n => n !== platform.inner);

	publish(OLD);
	let run = await bootstrap();
	check('bootstrap: a first install works from nothing', run.status === 0 && readRelease(target, platform).build === 10 && scratchFolders().length === 0, `${run.status}\n${run.stdout}\n${run.stderr}`);
	check('bootstrap: t3tui is linked and runs', readlinkSync(link) === join(target, platform.payload, 'bin/t3tui') && spawnSync(link, ['--version'], {encoding: 'utf8'}).stdout.trim() === A);
	check('bootstrap: it says what it did', run.stdout.includes('install: the newest build is 1111111') && run.stdout.includes('install: installed build 10 (1111111)') && run.stdout.includes(`install: linked ${link}`), run.stdout);
	check('bootstrap: it ends without an error of its own', run.stderr.split('\n').every(line => !/unbound variable|command not found|No such file/.test(line)), run.stderr);

	const asked = join(scratch, 'asked');
	const running = await runningCopy(target, platform, asked);
	run = await bootstrap();
	check('bootstrap: run again, it finds the build installed already', run.status === 0 && run.stdout.includes('build 10 (1111111) is already installed') && readRelease(target, platform).build === 10, `${run.stdout}\n${run.stderr}`);
	check('bootstrap: and a running copy carries on', !existsSync(asked) && running.exitCode === null);

	publish(NEW);
	run = await bootstrap();
	check('bootstrap: a newer release replaces the installed one', run.status === 0 && readRelease(target, platform).build === 11 && run.stdout.includes('replaced build 10'), `${run.stdout}\n${run.stderr}`);
	check('bootstrap: and the running copy is asked to restart', (await wasAsked(asked)) && run.stdout.includes('asked 1 running t3tui instance to restart'), run.stdout);
	check('bootstrap: the previous copy waits beside the new one, and nothing else', scratchFolders().join() === `.${platform.inner}.previous`, scratchFolders().join());
	running.kill();

	const artifact = publish({commit: A, build: 12});
	writeFileSync(artifact, Buffer.concat([readFileSync(artifact), Buffer.from('damaged')]));
	run = await bootstrap();
	check('bootstrap: a download that does not match the manifest is refused before anything is run', run.status !== 0 && run.stderr.includes('does not match the SHA-512') && readRelease(target, platform).build === 11, `${run.status}\n${run.stdout}\n${run.stderr}`);

	// The installed copy is something else: what the bootstrap hands over to refuses it.
	rmSync(dirname(target), {recursive: true});
	mkdirSync(target, {recursive: true});
	writeFileSync(join(target, 'data.txt'), 'yours');
	publish({commit: A, build: 13});
	run = await bootstrap();
	check('bootstrap: a folder in the way that is not t3tui is refused and kept', run.status !== 0 && run.stderr.includes('is not a t3tui release') && readFileSync(join(target, 'data.txt'), 'utf8') === 'yours' && scratchFolders().length === 0, `${run.status}\n${run.stdout}\n${run.stderr}`);

	// There is one installer. The bootstrap fetches, checks the hash, unpacks
	// and hands over; it has nothing of its own that swaps, checks a copy or
	// finds running ones.
	const script = readFileSync(join(ROOT, 'scripts/install.sh'), 'utf8')
		.split('\n')
		.filter(line => !line.trimStart().startsWith('#'))
		.join('\n');
	const own = ['python', 'renamex', 'renameat', 'codesign', 'plutil', 'pgrep', 'kill ', 'mv ', 'ln ', '.previous', '.staging'].filter(word => script.includes(word));
	check('bootstrap: the script swaps, checks and signals nothing itself', own.length === 0 && script.includes('--install-self'), own.join());
	server.close();
}

rmSync(scratch, {recursive: true, force: true});
process.exit(failed() ? 1 : 0);
