// The self-updater end to end (src/update): the same module the app runs,
// given a throwaway signing key and a server on 127.0.0.1 that serves
// made-up releases from a scratch folder. Covers the manifest's signature,
// the artifact's SHA-512, the install and what is left beside it, and every
// way a release is refused with the installed copy untouched.
//   npx tsx tests/update-test.mts
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync, sign, createHash} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {parseSignedManifest, requireAsset} from '../src/update/manifest.ts';
import {LINUX, MACOS, installedCommit, previousPath, removeLeftovers, type Platform} from '../src/update/install.ts';
import {createUpdater, type Progress} from '../src/update/updater.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
// The message a promise or a function fails with, or null if it doesn't fail.
const failure = async (fn: () => unknown): Promise<string | null> => {
	try {
		await fn();
	} catch (error) {
		return (error as Error).message;
	}
	return null;
};
const refused = async (name: string, fn: () => unknown, saying: string) => {
	const message = await failure(fn);
	check(name, message !== null && message.includes(saying), `got ${JSON.stringify(message)}, want an error saying ${JSON.stringify(saying)}`);
};

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 't3tui-update-test-')));
const OLD = '1'.repeat(40);
const NEW = '2'.repeat(40);
const OTHER = '3'.repeat(40);

// ---- a throwaway key, and manifests signed the way CI signs them

const keyPair = () => {
	const {publicKey, privateKey} = generateKeyPairSync('ed25519');
	return {privateKey, hex: publicKey.export({format: 'der', type: 'spki'}).subarray(-32).toString('hex')};
};
const key = keyPair();
const stranger = keyPair();
const signed = (body: string, by = key) => `${body}signature ${sign(null, Buffer.from(body), by.privateKey).toString('hex')}\n`;
const sha512 = (file: string) => createHash('sha512').update(readFileSync(file)).digest('hex');
const HASH = 'ab'.repeat(64);

// ---- the manifest

{
	const body = `${NEW}\n${HASH}  t3tui-macos-arm64-${NEW}.zip\n${'cd'.repeat(64)}  t3tui-linux-x64-${NEW}.tar.gz\n`;
	const good = signed(body);
	const m = parseSignedManifest(good, key.hex);
	check('a signed manifest gives its commit and every hash', m.commit === NEW && m.sha512.size === 2 && m.sha512.get(`t3tui-macos-arm64-${NEW}.zip`) === HASH);
	const parse = (text: string, hex = key.hex) => () => parseSignedManifest(text, hex);
	await refused('a manifest signed with another key is refused', parse(signed(body, stranger)), 'does not verify');
	await refused('a manifest checked against another key is refused', parse(good, stranger.hex), 'does not verify');
	await refused('a changed commit is refused', parse(good.replace(NEW, OTHER)), 'does not verify');
	await refused('a changed hash is refused', parse(good.replace(HASH, 'ef'.repeat(64))), 'does not verify');
	await refused('an added line is refused', parse(good.replace('signature ', `${HASH}  extra.zip\nsignature `)), 'does not verify');
	await refused('a manifest with no signature is refused', parse(body), 'no signature line');
	await refused('text after the signature is refused', parse(`${good}${HASH}  more.zip\n`), 'after its signature');
	await refused('a signature of the wrong length is refused', parse(`${body}signature abcd\n`), 'malformed');
	await refused('a signed manifest with no artifacts is refused', parse(signed(`${NEW}\n`)), 'lists no artifacts');
	await refused('a signed manifest whose first line is not a commit is refused', parse(signed(`latest\n${HASH}  a.zip\n`)), 'not a commit SHA');
	await refused('a signed manifest with a malformed line is refused', parse(signed(`${NEW}\n${HASH} a b.zip\n`)), 'malformed line');
	await refused('a signed manifest that lists a file twice is refused', parse(signed(`${NEW}\n${HASH}  a.zip\n${HASH}  a.zip\n`)), 'twice');
	await refused('a path in place of a file name is refused', parse(signed(`${NEW}\n${HASH}  ../a.zip\n`)), 'malformed line');
	await refused('a public key that is not 64 hex characters is refused', parse(good, 'abc'), '64 hex');

	const file = join(scratch, 'artifact.bin');
	writeFileSync(file, 'the artifact');
	const listing = parseSignedManifest(signed(`${NEW}\n${sha512(file)}  artifact.bin\n`), key.hex);
	check('a file that matches its hash passes', (await failure(() => requireAsset(listing, 'artifact.bin', file))) === null);
	writeFileSync(file, 'the artifact, changed');
	await refused('a file that does not match its hash is refused', () => requireAsset(listing, 'artifact.bin', file), 'does not match the SHA-512');
	await refused('a file the manifest does not list is refused', () => requireAsset(listing, 'other.bin', file), 'does not list other.bin');
}

// ---- made-up releases

// A copy of "t3tui" as a release lays it out: its launcher prints the commit.
const makeCopy = (dir: string, platform: Platform, commit: string, bundleId = 'local.t3tui.test') => {
	const launcher = join(dir, platform.launcher);
	mkdirSync(dirname(launcher), {recursive: true});
	writeFileSync(launcher, `#!/bin/sh\necho ${commit}\n`);
	chmodSync(launcher, 0o755);
	if (platform !== MACOS) return;
	mkdirSync(join(dir, 'Contents/MacOS'), {recursive: true});
	writeFileSync(join(dir, 'Contents/MacOS/t3tui'), '#!/bin/sh\nexit 0\n');
	chmodSync(join(dir, 'Contents/MacOS/t3tui'), 0o755);
	writeFileSync(
		join(dir, 'Contents/Info.plist'),
		`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string><key>CFBundleExecutable</key><string>t3tui</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
	);
	execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', dir], {stdio: 'pipe'});
};
// Packs a copy as the artifact CI would publish for `commit`, in the served folder.
const pack = (served: string, platform: Platform, commit: string, copy: string) => {
	const artifact = join(served, platform.asset(commit));
	if (platform === MACOS) execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', copy, artifact]);
	else execFileSync('tar', ['-czf', artifact, '-C', dirname(copy), platform.inner]);
	return artifact;
};

let requests: string[] = [];
let served = '';
const server = createServer((req, res) => {
	requests.push(req.url!);
	const file = join(served, req.url!);
	if (!existsSync(file)) return void res.writeHead(404).end();
	const data = readFileSync(file);
	res.writeHead(200, {'content-length': data.length}).end(data);
});
await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// One round for a kind of release: an installed copy at OLD, a served folder
// to publish into, and an updater pointed at both.
const round = (platform: Platform, name: string) => {
	const dir = mkdtempSync(join(scratch, `${name}-`));
	served = join(dir, 'served');
	mkdirSync(served);
	const target = join(dir, 'installed', platform.inner);
	makeCopy(target, platform, OLD);
	const logged: string[] = [];
	const updater = (commit = OLD) => createUpdater({manifestUrl: `${base}/latest.txt`, publicKey: key.hex, commit, platform, target, log: line => logged.push(line)});
	// Publishes a release: the artifact, then the manifest that names it.
	const publish = (commit: string, reports = commit, bundleId?: string) => {
		const copy = join(dir, `build-${commit.slice(0, 4)}-${reports.slice(0, 4)}`, platform.inner);
		makeCopy(copy, platform, reports, bundleId);
		const artifact = pack(served, platform, commit, copy);
		writeFileSync(join(served, 'latest.txt'), signed(`${commit}\n${sha512(artifact)}  ${platform.asset(commit)}\n`));
		return artifact;
	};
	const leftovers = () => readdirSync(dirname(target)).filter(n => n !== platform.inner);
	requests = [];
	return {target, updater, publish, logged, leftovers};
};

const endToEnd = async (platform: Platform, label: string) => {
	{
		const r = round(platform, label);
		r.publish(OLD);
		check(`${label}: nothing newer is reported as current`, (await r.updater().update(() => {})) === 'current');
		check(`${label}: nothing is downloaded when there is nothing newer`, requests.join() === '/latest.txt');

		r.publish(NEW);
		const steps: Progress['step'][] = [];
		const result = await r.updater().update(p => {
			if (steps.at(-1) !== p.step) steps.push(p.step);
		});
		check(`${label}: a newer build is installed`, result === 'installed' && (await installedCommit(r.target, platform)) === NEW);
		check(`${label}: it says what it is doing, in order`, steps.join() === 'checking,downloading,verifying,installing', steps.join());
		check(`${label}: the previous copy waits beside the new one`, (await installedCommit(previousPath(r.target), platform)) === OLD && r.leftovers().join() === `.${platform.inner}.previous`, r.leftovers().join());
		removeLeftovers(r.target);
		check(`${label}: a new build removes the previous copy`, r.leftovers().length === 0 && (await installedCommit(r.target, platform)) === NEW);
		removeLeftovers(r.target);
		check(`${label}: with nothing left over, removing is not an error`, true);

		// A second window still running the old build: the copy on disk is already new.
		requests = [];
		check(`${label}: a build already installed by another window is not downloaded again`, (await r.updater().update(() => {})) === 'installed' && requests.join() === '/latest.txt', requests.join());
	}
	{
		const r = round(platform, label);
		const artifact = r.publish(NEW);
		writeFileSync(artifact, Buffer.concat([readFileSync(artifact), Buffer.from('tampered')]));
		await refused(`${label}: a tampered artifact is refused`, () => r.updater().update(() => {}), 'does not match the SHA-512');
		check(`${label}: and the installed copy is untouched`, (await installedCommit(r.target, platform)) === OLD && r.leftovers().length === 0, r.leftovers().join());
	}
	{
		const r = round(platform, label);
		r.publish(NEW);
		const manifest = join(served, 'latest.txt');
		// Someone with the release page points the manifest at an artifact of their own.
		const theirs = join(dirname(served), 'theirs', platform.inner);
		makeCopy(theirs, platform, NEW);
		writeFileSync(join(theirs, platform.launcher), '#!/bin/sh\ntouch "$0.ran"\necho ' + NEW + '\n');
		const swapped = pack(served, platform, NEW, theirs);
		writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/^[0-9a-f]{128}/m, sha512(swapped)));
		await refused(`${label}: a tampered manifest is refused`, () => r.updater().update(() => {}), 'does not verify');
		check(`${label}: and nothing was downloaded or run`, requests.join() === '/latest.txt' && (await installedCommit(r.target, platform)) === OLD && r.leftovers().length === 0, requests.join());

		writeFileSync(manifest, signed(`${NEW}\n${sha512(swapped)}  ${platform.asset(NEW)}\n`, stranger));
		await refused(`${label}: a manifest signed with another key is refused`, () => r.updater().update(() => {}), 'does not verify');
	}
	{
		const r = round(platform, label);
		// Signed and intact, but the copy inside is not the build the manifest names.
		r.publish(NEW, OTHER);
		await refused(`${label}: a copy that reports another commit is refused`, () => r.updater().update(() => {}), `not ${NEW}`);
		check(`${label}: and the installed copy is untouched`, (await installedCommit(r.target, platform)) === OLD && r.leftovers().length === 0, r.leftovers().join());
	}
	{
		const r = round(platform, label);
		writeFileSync(join(served, 'latest.txt'), signed(`${NEW}\n${HASH}  t3tui-for-something-else-${NEW}.zip\n`));
		await refused(`${label}: a release with no artifact for this machine is refused`, () => r.updater().update(() => {}), 'does not list');
		r.publish(NEW);
		rmSync(join(served, platform.asset(NEW)));
		await refused(`${label}: an artifact that is missing from the server is reported`, () => r.updater().update(() => {}), 'answered 404');
		check(`${label}: and the installed copy is untouched`, (await installedCommit(r.target, platform)) === OLD && r.leftovers().length === 0, r.leftovers().join());
	}
	{
		// The check at launch, in the background.
		const r = round(platform, label);
		const settled = (u: ReturnType<typeof r.updater>) =>
			new Promise<void>(done => {
				const stop = u.subscribe(() => {
					if (u.snapshot().phase !== 'idle') return;
					stop();
					// After whoever started the check has heard how it went.
					setImmediate(done);
				});
			});
		const none = r.updater();
		none.start();
		await settled(none);
		none.stop();
		check(`${label}: a check that fails in the background is logged and offers nothing`, !none.snapshot().available && r.logged.length === 1 && r.logged[0]!.includes('answered 404'), r.logged.join());
		r.publish(NEW);
		const u = r.updater();
		u.start();
		await settled(u);
		check(`${label}: the check at launch finds a newer build and installs nothing`, u.snapshot().available && u.snapshot().latest?.commit === NEW && (await installedCommit(r.target, platform)) === OLD && requests.every(q => q === '/latest.txt'));
		await refused(`${label}: the updater can't be started twice`, () => u.start(), 'twice');
		u.stop();
	}
};

// The tarball kind installs the same way on either system.
await endToEnd(LINUX, 'tarball');
if (process.platform === 'darwin') {
	await endToEnd(MACOS, 'app');
	{
		const r = round(MACOS, 'app');
		r.publish(NEW, NEW, 'local.someone.else');
		await refused('app: an app with another bundle id is refused', () => r.updater().update(() => {}), 'local.someone.else, not local.t3tui.test');
		check('app: and the installed app is untouched', (await installedCommit(r.target, MACOS)) === OLD && r.leftovers().length === 0);
	}
	{
		// An app changed after it was signed, in a manifest that is itself properly signed.
		const r = round(MACOS, 'app');
		const copy = join(dirname(served), 'broken', MACOS.inner);
		makeCopy(copy, MACOS, NEW);
		writeFileSync(join(copy, 'Contents/Resources/added-later'), 'x');
		const artifact = pack(served, MACOS, NEW, copy);
		writeFileSync(join(served, 'latest.txt'), signed(`${NEW}\n${sha512(artifact)}  ${MACOS.asset(NEW)}\n`));
		await refused('app: an app whose signature is broken is refused', () => r.updater().update(() => {}), 'codesign --verify failed');
		check('app: and the installed app is untouched', (await installedCommit(r.target, MACOS)) === OLD && r.leftovers().length === 0);
	}
}

server.close();
rmSync(scratch, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
