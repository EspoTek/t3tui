// The self-updater end to end (src/update): the same module the app runs,
// given a throwaway signing key and a server on 127.0.0.1 that serves
// made-up releases from a scratch folder. Covers the manifest's signature
// and build number, the artifact's SHA-512, the install and what is left
// beside it, and every way a release is refused with the installed copy
// untouched.
//   npx tsx tests/update-test.mts
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {parseSignedManifest, requireAsset} from '../src/update/manifest.ts';
import {LINUX, MACOS, MARKER, RUNTIME, alive, preflight, previousPath, readRelease, readRuntime, removeLeftovers, runtimeListingOf, type Build, type Platform} from '../src/update/install.ts';
import {MANIFEST_MISSING, createUpdater, download, type Progress} from '../src/update/updater.ts';
import {check, failed, failure, fileSha512, keyPair, makeCopy, makeScratch, manifestBody, buildLine, pack, packRelease, refused, sha512, signedBy, startServer, type CopyOptions} from './releases.mts';
import {until} from './until.mts';

const scratch = makeScratch('t3tui-update-test');
const A = '1'.repeat(40);
const B = '2'.repeat(40);
const C = '3'.repeat(40);
// The installed build, and builds made before and after it.
const OLD: Build = {commit: A, build: 10};
const NEW: Build = {commit: B, build: 11};

const key = keyPair();
const stranger = keyPair();
const signed = (body: string | Buffer, by = key) => signedBy(body, by);
const HASH = 'ab'.repeat(64);

// ---- the manifest

{
	const body = manifestBody(NEW, [
		[`t3tui-macos-arm64-${B}.zip`, HASH],
		[`t3tui-linux-x64-${B}.tar.gz`, 'cd'.repeat(64)],
	]);
	const good = signed(body);
	const m = parseSignedManifest(good, key.hex);
	check('a signed manifest gives its commit, its build number and every hash', m.commit === B && m.build === 11 && m.sha512.size === 2 && m.sha512.get(`t3tui-macos-arm64-${B}.zip`) === HASH);
	// Builds from before the build number read the first line as the commit
	// and every other line of the body as an artifact's sha512sum line.
	const before = body.split('\n').slice(1, -1);
	check('builds from before the build number can still read it', before.every(line => /^([0-9a-f]{128}) [ *]([A-Za-z0-9._-]+)$/.test(line)) && new Set(before.map(line => line.slice(130))).size === before.length);
	const parse = (text: string | Buffer, hex = key.hex) => () => parseSignedManifest(Buffer.from(text), hex);
	const edit = (from: string, to: string) => good.toString('latin1').replace(from, to);
	await refused('a manifest signed with another key is refused', parse(signed(body, stranger)), 'does not verify');
	await refused('a manifest checked against another key is refused', parse(good, stranger.hex), 'does not verify');
	await refused('a changed commit is refused', parse(edit(B, C)), 'does not verify');
	await refused('a changed hash is refused', parse(edit(HASH, 'ef'.repeat(64))), 'does not verify');
	await refused('a changed build number is refused', parse(edit('build-11', 'build-99')), 'does not verify');
	await refused('an added line is refused', parse(edit('signature ', `${HASH}  extra.zip\nsignature `)), 'does not verify');
	await refused('a manifest with no signature is refused', parse(body), 'no signature line');
	await refused('text after the signature is refused', parse(`${good.toString('latin1')}${HASH}  more.zip\n`), 'after its signature');
	await refused('a signature of the wrong length is refused', parse(`${body}signature abcd\n`), 'malformed');
	await refused('a signed manifest with no artifacts is refused', parse(signed(`${B}\n${buildLine(11)}`)), 'lists no artifacts');
	await refused('a signed manifest whose first line is not a commit is refused', parse(signed(`latest\n${buildLine(11)}${HASH}  a.zip\n`)), 'not a commit SHA');
	await refused('a signed manifest with no build number is refused', parse(signed(`${B}\n${HASH}  a.zip\n`)), 'does not give a build number');
	await refused('a build line whose hash is not the number’s is refused', parse(signed(`${B}\n${HASH}  build-11\n${HASH}  a.zip\n`)), 'does not carry the hash of 11');
	await refused('a build number of zero is refused', parse(signed(`${B}\n${sha512('0\n')}  build-0\n${HASH}  a.zip\n`)), 'does not give a build number');
	await refused('a second build line is refused', parse(signed(`${B}\n${buildLine(11)}${buildLine(12)}${HASH}  a.zip\n`)), 'malformed line');
	await refused('a signed manifest with a malformed line is refused', parse(signed(`${B}\n${buildLine(11)}${HASH} a b.zip\n`)), 'malformed line');
	await refused('a signed manifest that lists a file twice is refused', parse(signed(`${B}\n${buildLine(11)}${HASH}  a.zip\n${HASH}  a.zip\n`)), 'twice');
	await refused('a path in place of a file name is refused', parse(signed(`${B}\n${buildLine(11)}${HASH}  ../a.zip\n`)), 'malformed line');
	await refused('a public key that is not 64 hex characters is refused', parse(good, 'abc'), '64 hex');
	// Signed exactly as served, with a byte that is not text: the signature
	// holds over the raw bytes, and the manifest is then refused for them.
	const raw = Buffer.concat([Buffer.from(body), Buffer.from([0xff, 0x0a])]);
	await refused('the signature is checked over the bytes as served, and a manifest that is not ASCII is refused', () => parseSignedManifest(signed(raw), key.hex), 'not ASCII');

	const file = join(scratch, 'artifact.bin');
	writeFileSync(file, 'the artifact');
	const listing = parseSignedManifest(signed(manifestBody(NEW, [['artifact.bin', fileSha512(file)]])), key.hex);
	check('a file that matches its hash passes', (await failure(() => requireAsset(listing, 'artifact.bin', file))) === null);
	writeFileSync(file, 'the artifact, changed');
	await refused('a file that does not match its hash is refused', () => requireAsset(listing, 'artifact.bin', file), 'does not match the SHA-512');
	await refused('a file the manifest does not list is refused', () => requireAsset(listing, 'other.bin', file), 'does not list other.bin');
}

// ---- made-up releases on a server

const server = await startServer();
const {base, requests} = server;

// One round for a kind of release: an installed copy at OLD, a served folder
// to publish into, and an updater pointed at both.
const round = (platform: Platform, name: string) => {
	const dir = mkdtempSync(join(scratch, `${name}-`));
	const served = join(dir, 'served');
	mkdirSync(served);
	server.serve(served);
	const target = join(dir, 'installed', platform.inner);
	makeCopy(scratch, target, platform, OLD);
	const logged: string[] = [];
	const updater = (running = OLD) => createUpdater({manifestUrl: `${base}/latest.txt`, publicKey: key.hex, build: running, platform, target, log: line => logged.push(line)});
	let made = 0;
	// Publishes the copy at `copy` as CI does: the artifacts, then the manifest that names them.
	const publishCopy = (build: Build, copy: string) => {
		const release = packRelease(served, platform, build.commit, copy);
		writeFileSync(join(served, 'latest.txt'), signed(manifestBody(build, release.lines)));
		return release;
	};
	// Publishes a release made up for `build`.
	const publish = (build: Build, options: CopyOptions = {}) => {
		const copy = join(dir, `build-${++made}`, platform.inner);
		makeCopy(scratch, copy, platform, build, options);
		return publishCopy(build, copy);
	};
	const leftovers = () => readdirSync(dirname(target)).filter(n => n !== platform.inner);
	const installed = () => readRelease(target, platform);
	// The installed copy is OLD and nothing has been left beside it.
	const untouched = () => installed().build === OLD.build && installed().commit === OLD.commit && leftovers().length === 0;
	// The installed copy's stand-in for Node.
	const node = join(target, platform.payload, 'node');
	return {dir, served, target, node, updater, publish, publishCopy, logged, leftovers, installed, untouched};
};
const nothing = () => {};

const endToEnd = async (platform: Platform, label: string) => {
	{
		const r = round(platform, label);
		r.publish(OLD);
		check(`${label}: nothing newer is reported as current`, (await r.updater().update(nothing)) === 'current');
		check(`${label}: nothing is downloaded when there is nothing newer`, requests.join() === '/latest.txt');

		r.publish(NEW);
		const node = readFileSync(r.node);
		requests.length = 0;
		const steps: Progress['step'][] = [];
		const result = await r.updater().update(p => {
			if (steps.at(-1) !== p.step) steps.push(p.step);
		});
		check(`${label}: a newer build is installed`, result === 'installed' && r.installed().build === 11 && r.installed().commit === B);
		check(`${label}: with the runtime the installed copy has, only the slim archive is downloaded`, requests.join() === `/latest.txt,/${platform.slimAsset(B)}`, requests.join());
		check(`${label}: the runtime it leaves out is taken from the installed copy, and is still a program`, readFileSync(r.node).equals(node) && (statSync(r.node).mode & 0o111) === 0o111);
		check(`${label}: it says what it is doing, in order`, steps.join() === 'checking,downloading,verifying,installing', steps.join());
		check(`${label}: the previous copy waits beside the new one`, readRelease(previousPath(r.target), platform).build === 10 && r.leftovers().join() === `.${platform.inner}.previous`, r.leftovers().join());
		removeLeftovers(r.target, platform);
		check(`${label}: a new build removes the previous copy`, r.leftovers().length === 0 && r.installed().build === 11);
		removeLeftovers(r.target, platform);
		check(`${label}: with nothing left over, removing is not an error`, true);

		// A second window still running the old build: the copy on disk is already new.
		requests.length = 0;
		check(`${label}: a build already installed by another window is not downloaded again`, (await r.updater().update(nothing)) === 'installed' && requests.join() === '/latest.txt', requests.join());
	}
	{
		// The release page serves an older signed build: a manifest that was
		// current once, or one published out of order.
		const r = round(platform, label);
		r.publish({commit: C, build: 9});
		const u = r.updater();
		check(`${label}: an older signed build is not installed`, (await u.update(nothing)) === 'current' && r.untouched() && requests.join() === '/latest.txt', requests.join());
		check(`${label}: and is not offered`, !u.snapshot().available && u.snapshot().latest?.build === 9);
		r.publish({commit: C, build: 10});
		check(`${label}: another commit with this build's number is not an update`, (await r.updater().update(nothing)) === 'current' && r.untouched());
		// The same commit built again counts as newer.
		r.publish({commit: A, build: 12});
		check(`${label}: a later build of the same commit is installed`, (await r.updater().update(nothing)) === 'installed' && r.installed().build === 12 && r.installed().commit === A);
	}
	{
		// A newer Node: the runtime the installed copy has is not the new build's.
		const r = round(platform, label);
		r.publish(NEW, {runtime: 'v2'});
		check(`${label}: with a new runtime, the whole release is downloaded`, (await r.updater().update(nothing)) === 'installed' && r.installed().build === 11 && requests.join() === `/latest.txt,/${platform.asset(B)}`, requests.join());
		check(`${label}: and the new runtime is installed`, readFileSync(r.node, 'utf8').includes('node v2'));
	}
	{
		// The installed copy's runtime was changed after it was installed, and
		// its listing wasn't: the slim archive is downloaded, and what it would
		// take from the installed copy is refused.
		const r = round(platform, label);
		r.publish(NEW);
		writeFileSync(r.node, '#!/bin/sh\n# changed\nexit 0\n');
		await refused(`${label}: an installed runtime that no longer matches its listing is refused`, () => r.updater().update(nothing), `${join(platform.payload, 'node')} in the installed copy does not match`);
		check(`${label}: and the installed copy is otherwise untouched`, r.untouched(), r.leftovers().join());
	}
	{
		const r = round(platform, label);
		const {slim} = r.publish(NEW);
		writeFileSync(slim, Buffer.concat([readFileSync(slim), Buffer.from('tampered')]));
		await refused(`${label}: a tampered slim archive is refused`, () => r.updater().update(nothing), 'does not match the SHA-512');
		const {full} = r.publish(NEW, {runtime: 'v2'});
		writeFileSync(full, Buffer.concat([readFileSync(full), Buffer.from('tampered')]));
		await refused(`${label}: a tampered whole release is refused`, () => r.updater().update(nothing), 'does not match the SHA-512');
		check(`${label}: and the installed copy is untouched`, r.untouched(), r.leftovers().join());
	}
	{
		const r = round(platform, label);
		r.publish(NEW);
		const manifest = join(r.served, 'latest.txt');
		// Someone with the release page points the manifest at an artifact of their own.
		const theirs = join(r.dir, 'theirs', platform.inner);
		makeCopy(scratch, theirs, platform, NEW);
		writeFileSync(join(theirs, platform.payload, 'theirs'), 'not what CI built');
		const swapped = pack(r.served, platform, B, theirs);
		writeFileSync(manifest, readFileSync(manifest, 'latin1').replace(new RegExp(`^[0-9a-f]{128}(  t3tui-)`, 'm'), `${fileSha512(swapped)}$1`));
		requests.length = 0;
		await refused(`${label}: a tampered manifest is refused`, () => r.updater().update(nothing), 'does not verify');
		check(`${label}: and nothing was downloaded or run`, requests.join() === '/latest.txt' && r.untouched(), requests.join());

		writeFileSync(manifest, signed(manifestBody(NEW, [[platform.asset(B), fileSha512(swapped)]]), stranger));
		await refused(`${label}: a manifest signed with another key is refused`, () => r.updater().update(nothing), 'does not verify');
		check(`${label}: and the installed copy is untouched`, r.untouched(), r.leftovers().join());
	}
	{
		// Signed and intact, but the copy inside is not the build the manifest names.
		const r = round(platform, label);
		r.publish(NEW, {reports: {commit: C, build: 11}});
		await refused(`${label}: a copy that reports another commit is refused`, () => r.updater().update(nothing), `not ${B}`);
		check(`${label}: and the installed copy is untouched`, r.untouched(), r.leftovers().join());
		r.publish(NEW, {reports: {commit: B, build: 7}});
		await refused(`${label}: a copy that reports another build number is refused`, () => r.updater().update(nothing), 'reports build "7", not 11');
		r.publish(NEW, {marker: `t3tui ${platform.kind} ${B} 12\n`});
		await refused(`${label}: a copy whose marker names another build is refused`, () => r.updater().update(nothing), 'not build 11');
		r.publish(NEW, {marker: null});
		await refused(`${label}: a copy without a marker is refused`, () => r.updater().update(nothing), 'is not a t3tui release');
		r.publish(NEW, {marker: `t3tui some-other-kind ${B} 11\n`});
		await refused(`${label}: a copy of another kind of release is refused`, () => r.updater().update(nothing), `not a ${platform.kind} one`);
		check(`${label}: and the installed copy is untouched after all of them`, r.untouched(), r.leftovers().join());
	}
	{
		const r = round(platform, label);
		writeFileSync(join(r.served, 'latest.txt'), signed(manifestBody(NEW, [[`t3tui-for-something-else-${B}.zip`, HASH]])));
		await refused(`${label}: a release with no artifact for this machine is refused`, () => r.updater().update(nothing), 'does not list');
		const {lines} = r.publish(NEW);
		writeFileSync(join(r.served, 'latest.txt'), signed(manifestBody(NEW, lines.filter(([name]) => name !== platform.slimAsset(B)))));
		await refused(`${label}: a release with no slim archive for this machine is refused`, () => r.updater().update(nothing), `does not list ${platform.slimAsset(B)}`);
		r.publish(NEW);
		rmSync(join(r.served, platform.slimAsset(B)));
		await refused(`${label}: an artifact that is missing from the server is reported`, () => r.updater().update(nothing), 'answered 404');
		check(`${label}: and the installed copy is untouched`, r.untouched(), r.leftovers().join());
	}
	{
		// What is replaced must be an installed t3tui. Here the release was
		// unpacked straight into a folder that holds other things, the way
		// `tar --strip-components=1 -C ~/.local` leaves it.
		const r = round(platform, label);
		const prefix = join(r.dir, 'home/.local');
		makeCopy(scratch, prefix, platform, OLD);
		mkdirSync(join(prefix, 'share/important'), {recursive: true});
		writeFileSync(join(prefix, 'share/important/data.txt'), 'yours');
		r.publish(NEW);
		requests.length = 0;
		const flat = createUpdater({manifestUrl: `${base}/latest.txt`, publicKey: key.hex, build: OLD, platform, target: prefix, log: nothing});
		await refused(`${label}: a copy that is not in a folder of its own is not replaced`, () => flat.update(nothing), `is not named ${platform.inner}`);
		check(`${label}: nothing was downloaded, moved or deleted`, requests.join() === '/latest.txt' && readFileSync(join(prefix, 'share/important/data.txt'), 'utf8') === 'yours' && readdirSync(join(r.dir, 'home')).join() === '.local', readdirSync(join(r.dir, 'home')).join());
		// Something already sits where a previous copy would wait.
		const beside = previousPath(prefix);
		mkdirSync(beside);
		writeFileSync(join(beside, 'data.txt'), 'yours too');
		await refused(`${label}: and nothing beside it is deleted as its previous copy`, () => removeLeftovers(prefix, platform), `is not named ${platform.inner}`);
		check(`${label}: which is still there`, readFileSync(join(beside, 'data.txt'), 'utf8') === 'yours too');

		// The right name, but not a release: no marker.
		const plain = join(r.dir, 'plain', platform.inner);
		makeCopy(scratch, plain, platform, OLD, {marker: null});
		writeFileSync(join(plain, 'data.txt'), 'yours');
		const unmarked = createUpdater({manifestUrl: `${base}/latest.txt`, publicKey: key.hex, build: OLD, platform, target: plain, log: nothing});
		await refused(`${label}: a folder with the right name and no marker is not replaced`, () => unmarked.update(nothing), 'is not a t3tui release');
		check(`${label}: and is as it was`, readFileSync(join(plain, 'data.txt'), 'utf8') === 'yours' && readdirSync(dirname(plain)).join() === platform.inner);

		// Beside a real install: a folder named like the previous copy, or like
		// an unpacking folder, that no install made.
		const previous = previousPath(r.target);
		mkdirSync(previous);
		writeFileSync(join(previous, 'data.txt'), 'yours');
		await refused(`${label}: a folder named like the previous copy that is not a release is not deleted`, () => removeLeftovers(r.target, platform), 'is not a t3tui release');
		check(`${label}: and is as it was`, readFileSync(join(previous, 'data.txt'), 'utf8') === 'yours');
		rmSync(previous, {recursive: true});
		// A process id that is not in use: far above any the system gives out.
		const lookalike = join(dirname(r.target), `.${platform.inner}.staging-2000000000`);
		mkdirSync(lookalike);
		writeFileSync(join(lookalike, 'data.txt'), 'yours');
		await refused(`${label}: a folder named like an unpacking folder that no install made is not deleted`, () => removeLeftovers(r.target, platform), 'was not made by a t3tui install');
		await refused(`${label}: nor by the next update`, () => r.updater().update(nothing), 'was not made by a t3tui install');
		check(`${label}: and is as it was, with the installed copy`, readFileSync(join(lookalike, 'data.txt'), 'utf8') === 'yours' && r.installed().build === 10);
	}
	{
		// Every program the installer runs is named in full and run with a
		// PATH of its own, so nothing planted where t3tui was started, or on
		// your PATH, is run. (The updater used to run `python3 -c`, which
		// looks in the current folder for what it imports.)
		const r = round(platform, label);
		r.publish(NEW);
		const planted = join(r.dir, 'planted');
		const ran = join(r.dir, 'RAN');
		mkdirSync(planted);
		for (const tool of ['python3', 'tar', 'gzip', 'ditto', 'codesign', 'plutil', 'unzip', 'open', 'node', 't3tui-exchange']) {
			writeFileSync(join(planted, tool), `#!/bin/sh\necho ${tool} >> '${ran}'\nexit 1\n`);
			chmodSync(join(planted, tool), 0o755);
		}
		writeFileSync(join(planted, 'ctypes.py'), `open(${JSON.stringify(ran)}, 'a').write('ctypes.py\\n')\n`);
		const [cwd, path] = [process.cwd(), process.env['PATH']];
		process.chdir(planted);
		process.env['PATH'] = `${planted}:.:${path}`;
		let result: string;
		try {
			result = await r.updater().update(nothing);
		} finally {
			process.chdir(cwd);
			process.env['PATH'] = path;
		}
		check(`${label}: nothing in the current folder or on PATH is run by an update`, result === 'installed' && r.installed().build === 11 && !existsSync(ran), existsSync(ran) ? readFileSync(ran, 'utf8') : result);
	}
	{
		// Something goes wrong after the swap: the previous copy can't be
		// kept, because a folder that is not a release is in its place.
		const r = round(platform, label);
		r.publish(NEW);
		const previous = previousPath(r.target);
		mkdirSync(previous);
		writeFileSync(join(previous, 'data.txt'), 'yours');
		check(`${label}: a failure after the swap is not a failed update`, (await r.updater().update(nothing)) === 'installed' && r.installed().build === 11);
		check(`${label}: it is logged, and what was in the way is still there`, r.logged.length === 1 && r.logged[0]!.includes('build 11 is installed') && r.logged[0]!.includes('keeping the previous copy') && readFileSync(join(previous, 'data.txt'), 'utf8') === 'yours', r.logged.join(' | '));
		check(`${label}: and nothing else is left behind`, r.leftovers().join() === `.${platform.inner}.previous`, r.leftovers().join());
		await refused(`${label}: the new build's start reports what it can't clear up`, () => removeLeftovers(r.target, platform), 'is not a t3tui release');
	}
	{
		// /update asked for twice at once: one runs.
		const r = round(platform, label);
		r.publish(NEW);
		const u = r.updater();
		const [first, second] = await Promise.all([failure(() => u.update(nothing)), failure(() => u.update(nothing))]);
		check(`${label}: a second update while one is under way is refused`, first === null && second === 'an update is already in progress' && requests.filter(q => q !== '/latest.txt').length === 1 && r.installed().build === 11, `${first} / ${second} / ${requests.join()}`);
		check(`${label}: and another may run once it has finished`, (await failure(() => u.update(nothing))) === null);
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
		check(`${label}: a check that fails in the background is logged and offers nothing`, !none.snapshot().available && r.logged.length === 1 && r.logged[0]!.includes(MANIFEST_MISSING), r.logged.join());
		// CI takes latest.txt away for a moment as it replaces it.
		await refused(`${label}: /update while the manifest is missing says that it is`, () => r.updater().update(nothing), 'the release page has no manifest at the moment');
		r.publish(NEW);
		const u = r.updater();
		u.start();
		await settled(u);
		check(`${label}: the check at launch finds a newer build and installs nothing`, u.snapshot().available && u.snapshot().latest?.build === 11 && r.untouched() && requests.every(q => q === '/latest.txt'));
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
		r.publish(NEW, {bundleId: 'local.someone.else'});
		await refused('app: an app with another bundle id is refused', () => r.updater().update(nothing), 'local.someone.else, not local.t3tui.test');
		check('app: and the installed app is untouched', r.untouched());
	}
	{
		// An app changed after it was sealed, in a manifest that is itself properly signed.
		const r = round(MACOS, 'app');
		const copy = join(r.dir, 'broken', MACOS.inner);
		makeCopy(scratch, copy, MACOS, NEW);
		writeFileSync(join(copy, 'Contents/Resources/added-later'), 'x');
		r.publishCopy(NEW, copy);
		await refused('app: an app whose seal is broken is refused', () => r.updater().update(nothing), 'codesign --verify failed');
		check('app: and the installed app is untouched', r.untouched());
	}
}

// ---- the manifest's size

{
	const r = round(LINUX, 'size');
	writeFileSync(join(r.served, 'latest.txt'), Buffer.alloc(200_000, 'a'));
	await refused('a manifest that says it is too large is refused unread', () => r.updater().update(nothing), 'the update manifest is 200000 bytes');
	// No length given, and it never ends.
	let sent = 0;
	let closed = false;
	server.route('/endless/latest.txt', (_req, res) => {
		res.writeHead(200);
		const more = () => {
			if (closed) return;
			sent += 16_384;
			if (res.write(Buffer.alloc(16_384, 'a'))) setImmediate(more);
			else res.once('drain', more);
		};
		res.on('close', () => (closed = true));
		more();
	});
	const endless = createUpdater({manifestUrl: `${base}/endless/latest.txt`, publicKey: key.hex, build: OLD, platform: LINUX, target: r.target, log: nothing});
	await refused('a manifest that never ends is given up at the limit', () => endless.update(nothing), 'more than 65536 bytes');
	// The server hears the client hang up in its own time.
	await until(() => closed);
	check('and the server is not read from any further', closed && sent < 8 * 1024 * 1024, `closed ${closed}, sent ${sent}`);
}

// ---- the download

{
	const r = round(LINUX, 'download');
	writeFileSync(join(r.served, 'file.bin'), Buffer.alloc(300_000, 'x'));
	const to = join(r.dir, 'file.bin');
	await download(`${base}/file.bin`, to, 1_000_000, nothing);
	check('a download arrives whole', readFileSync(to).length === 300_000);
	// A write that fails must reject the download. Left to itself the stream
	// reports it as an event nobody hears, which ends the whole process.
	await refused('a download that can’t be written is a failed download, not a crash', () => download(`${base}/file.bin`, join(r.dir, 'no-such-folder/file.bin'), 1_000_000, nothing), 'ENOENT');
	await refused('and so is one written where a folder is', () => download(`${base}/file.bin`, r.dir, 1_000_000, nothing), 'EISDIR');
	await refused('a download that says it is over the limit is refused', () => download(`${base}/file.bin`, to, 100_000, nothing), 'larger than any t3tui release');
	server.route('/unsized.bin', (_req, res) => {
		res.writeHead(200);
		res.end(Buffer.alloc(300_000, 'x'));
	});
	await refused('a download that runs over the limit is stopped', () => download(`${base}/unsized.bin`, to, 100_000, nothing), 'larger than any t3tui release');
	server.route('/short.bin', (_req, res) => {
		res.writeHead(200, {'content-length': 300_000});
		res.write(Buffer.alloc(1000, 'x'));
		setTimeout(() => res.destroy(), 50);
	});
	check('a download that is cut short is a failed download', (await failure(() => download(`${base}/short.bin`, to, 1_000_000, nothing))) !== null);
}

// ---- small things the installer rests on

{
	check('this process is alive', alive(process.pid));
	check('a process id nothing has is not', !alive(2_000_000_000));
	// Process 1 belongs to root: asking about it is refused, which means it exists.
	check('a process that belongs to someone else is alive', alive(1));
	const locked = join(scratch, 'locked');
	mkdirSync(locked, {mode: 0o555});
	await refused('a folder that can’t be written to is reported with the reason', () => preflight(join(locked, 't3tui')), 'EACCES');
	await refused('and one that is not there with its own', () => preflight(join(scratch, 'missing/t3tui')), 'ENOENT');
	const copy = join(scratch, 'marker', 't3tui');
	makeCopy(scratch, copy, LINUX, OLD, {marker: 't3tui linux-x64 nonsense\n'});
	await refused('a marker that is not one line naming a build is refused', () => readRelease(copy, LINUX), 'does not name a t3tui release');
	check('the marker is named for what it is', MARKER === 't3tui-release.txt');

	const listed = join(scratch, 'listing', 't3tui');
	makeCopy(scratch, listed, LINUX, OLD);
	const runtime = readRuntime(listed, LINUX);
	check('a runtime listing gives each file’s path in the copy and its SHA-512', runtime.map(f => f.path).join() === 'NODE-LICENSE,node' && runtime.every(f => f.sha512 === fileSha512(join(listed, f.path))), JSON.stringify(runtime));
	for (const [what, path] of [
		['a path out of the copy', '../outside'],
		['a full path', '/etc/passwd'],
		['a path through a folder named ..', 'a/../../outside'],
	])
		await refused(`a runtime listing with ${what} is refused`, () => (writeFileSync(runtimeListingOf(listed, LINUX), `${'ab'.repeat(64)}  ${path}\n`), readRuntime(listed, LINUX)), 'malformed line');
	writeFileSync(runtimeListingOf(listed, LINUX), '');
	await refused('a runtime listing that lists nothing is refused', () => readRuntime(listed, LINUX), 'lists no files');
	check('the runtime listing is named for what it is', RUNTIME === 't3tui-runtime.txt');
}

server.close();
rmSync(scratch, {recursive: true, force: true});
process.exit(failed() ? 1 : 0);
