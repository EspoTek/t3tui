import {execFile} from 'node:child_process';
import {accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {fileSha512} from './manifest.ts';

// Installs a release of t3tui. There is one installer, and both ways in use
// it: /update (updater.ts), after the download's SHA-512 matched the signed
// manifest, and scripts/install.sh, which unpacks the release it downloaded
// and has that copy install itself (installSelf, `t3tui --install-self`).
// Nothing here checks the signature or the download's hash, so nothing here
// may be reached with a file that hasn't been checked. tests/update-test.mts
// and tests/install-self-test.mts drive these functions over scratch copies.
//
// The new copy is unpacked beside the installed one and completed: the
// runtime it lists (t3tui-runtime.txt: Node, and in the app Alacritty) is
// taken from the installed copy when the archive leaves it out, as the slim
// archive /update downloads does, and every file of that runtime must match
// the SHA-512 the listing gives. It is then checked: it must name itself as
// the expected build (its marker file, t3tui-release.txt) and run and report
// that build. It is then swapped in with one atomic rename
// that exchanges the two, made by the helper the new copy carries
// (exchange.c). The previous copy waits beside the new one until a new build
// has started, which removes it (removeLeftovers). Copies that are still
// running are not disturbed: a running program keeps the files it has open,
// and anything it looks up later by path finds the new copy there.
//
// What is replaced or deleted must itself be a release of t3tui: a folder
// with the expected name that holds the marker. So a copy unpacked straight
// into a folder of your own (tar --strip-components=1 -C ~/.local) is
// refused, instead of ~/.local being swapped out and deleted.

// A build of t3tui: the commit it was made from, and its number in the
// order builds were made (see manifest.ts).
export type Build = {commit: string; build: number};

// Every program is run by its full path, in a folder the installer chose,
// with this as its whole environment: nothing is looked up through the
// folder t3tui was started in or through your PATH. (GNU tar finds gzip
// through PATH, which is why there is one at all.)
const CHILD_ENV = {PATH: '/usr/bin:/bin'};

const run = (program: string, args: string[], cwd: string): Promise<string> =>
	new Promise((resolve, reject) => {
		if (!isAbsolute(program)) return reject(new Error(`${program} would be looked up through PATH; the installer runs programs by their full path only`));
		execFile(program, args, {cwd, env: CHILD_ENV, timeout: 120_000, maxBuffer: 1 << 20}, (error, stdout, stderr) => {
			if (error) return reject(new Error(`${basename(program)} ${args[0] ?? ''} failed: ${(stderr || error.message).trim().split('\n').slice(-3).join(' / ')}`));
			resolve(stdout);
		});
	});

// The file every release carries to say what it is, written by
// scripts/build-payload.sh: one line, "t3tui <kind> <commit> <build number>".
export const MARKER = 't3tui-release.txt';
const MARKER_LINE = /^t3tui ([a-z0-9-]+) ([0-9a-f]{40}) ([1-9][0-9]{0,14})\n$/;

// The runtime listing every release carries beside its marker, written by
// scripts/build-linux.sh and dock/build-app.sh: what sha512sum prints for
// the files the release takes from Node's and Alacritty's own releases, by
// their paths in the copy. They stay byte for byte the same from build to
// build until their pinned version changes, and they are nearly all of a
// release's size, so /update takes them from the installed copy instead of
// downloading them again.
export const RUNTIME = 't3tui-runtime.txt';
// A relative path whose every part is a plain name, so it stays inside the copy.
const RUNTIME_LINE = /^([0-9a-f]{128}) {2}((?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*)$/;
export const runtimeListingOf = (copy: string, platform: Platform) => join(copy, platform.payload, RUNTIME);

// The files the runtime listing in `copy` names: each one's path in the copy
// and its SHA-512.
export const readRuntime = (copy: string, platform: Platform): {path: string; sha512: string}[] => {
	const listing = runtimeListingOf(copy, platform);
	const lines = readFileSync(listing, 'latin1').split('\n');
	if (lines.pop() !== '') throw new Error(`${listing} does not end its last line`);
	if (!lines.length) throw new Error(`${listing} lists no files`);
	return lines.map(line => {
		const m = RUNTIME_LINE.exec(line);
		if (!m) throw new Error(`${listing} has a malformed line: ${JSON.stringify(line.slice(0, 80))}`);
		return {path: m[2]!, sha512: m[1]!};
	});
};

// Completes the copy unpacked at `staged` with the runtime files its archive
// left out, taken from the installed copy at `installed`, and checks every
// runtime file it then holds against its listing. A file is copied as a
// clone where the file system can make one (APFS, btrfs), which costs no
// space and no time, and keeps its mode, so node stays a program.
const completeRuntime = async (staged: string, installed: string | null, platform: Platform) => {
	for (const {path, sha512} of readRuntime(staged, platform)) {
		const at = join(staged, path);
		const taken = !existsSync(at);
		if (taken) {
			if (installed === null) throw new Error(`the download leaves out ${path}, and there is no installed copy to take it from`);
			mkdirSync(dirname(at), {recursive: true});
			copyFileSync(join(installed, path), at, constants.COPYFILE_FICLONE);
		}
		if ((await fileSha512(at)) !== sha512) throw new Error(`${path} ${taken ? 'in the installed copy' : 'in the download'} does not match the SHA-512 in the new build's runtime listing`);
	}
};

// What differs between the two kinds of release (.github/workflows/build.yml
// builds one of each).
export type Platform = {
	// What the marker calls this kind of release.
	kind: 'macos-arm64' | 'linux-x64';
	// The file names of a commit's artifacts, as the manifest lists them: the
	// whole release, which scripts/install.sh installs and /update installs
	// when the runtime has changed; the slim archive, which is the same
	// release without the files its runtime listing names, and which /update
	// installs when the installed copy has those files already; and the
	// runtime listing itself, whose SHA-512 in the manifest is how /update
	// tells which of the two it needs.
	asset: (commit: string) => string;
	slimAsset: (commit: string) => string;
	runtimeAsset: (commit: string) => string;
	// The one folder the archive holds, which is also the only name an
	// installed copy may have.
	inner: string;
	// Where the payload (launcher, Node, bundle, marker, helper) sits in a copy.
	payload: string;
	// The installed copy that the bundle at `bundle` (…/t3tui.mjs) belongs to.
	targetOf: (bundle: string) => string;
	extract: (artifact: string, into: string) => Promise<void>;
	// Checks of an unpacked copy beyond its marker and running it; `target` is
	// the installed copy it will replace, or null when there is none. Throws
	// with the reason.
	check: (staged: string, target: string | null) => Promise<void>;
};

const launcherOf = (copy: string, platform: Platform) => join(copy, platform.payload, 'bin/t3tui');
// The bundle a running copy was started from, as its process names it.
export const bundleOf = (copy: string, platform: Platform) => join(copy, platform.payload, 't3tui.mjs');

const bundleId = async (app: string) => (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(app, 'Contents/Info.plist')], app)).trim();

// t3tui.app, zipped with ditto so its signature survives.
export const MACOS: Platform = {
	kind: 'macos-arm64',
	asset: commit => `t3tui-macos-arm64-${commit}.zip`,
	slimAsset: commit => `t3tui-macos-arm64-${commit}-slim.zip`,
	runtimeAsset: commit => `t3tui-macos-arm64-${commit}-runtime.txt`,
	inner: 't3tui.app',
	payload: 'Contents/Resources',
	targetOf: bundle => dirname(dirname(dirname(bundle))),
	extract: async (artifact, into) => void (await run('/usr/bin/ditto', ['-x', '-k', artifact, into], into)),
	check: async (staged, target) => {
		if (target !== null) {
			const [got, want] = [await bundleId(staged), await bundleId(target)];
			if (got !== want) throw new Error(`the downloaded app is ${got}, not ${want}`);
		}
		// The app is signed ad hoc, which names no one: this proves the bundle
		// is whole and sealed as macOS wants before it will run it, and says
		// nothing about who made it. The SHA-512 in the signed manifest is the
		// only check of that.
		await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged], dirname(staged));
	},
};

// A folder holding the launcher, Node and the bundle, as a tarball.
export const LINUX: Platform = {
	kind: 'linux-x64',
	asset: commit => `t3tui-linux-x64-${commit}.tar.gz`,
	slimAsset: commit => `t3tui-linux-x64-${commit}-slim.tar.gz`,
	runtimeAsset: commit => `t3tui-linux-x64-${commit}-runtime.txt`,
	inner: 't3tui',
	payload: '.',
	targetOf: bundle => dirname(bundle),
	extract: async (artifact, into) => void (await run('/usr/bin/tar', ['-xzf', artifact, '-C', into], into)),
	check: async () => {},
};

// The release this machine runs. A release build only exists for these two,
// so anything else is a build that should not have a commit baked in.
export const platformOf = (platform: string, arch: string): Platform => {
	if (platform === 'darwin' && arch === 'arm64') return MACOS;
	if (platform === 'linux' && arch === 'x64') return LINUX;
	throw new Error(`there are no t3tui releases for ${platform} ${arch}`);
};

// The build the folder at `copy` says it is. Throws unless it is a real
// folder holding the marker of this kind of release.
export const readRelease = (copy: string, platform: Platform): Build => {
	// lstat: a link to a folder is not a copy, and deleting through one would
	// reach whatever it points at.
	if (!lstatSync(copy).isDirectory()) throw new Error(`${copy} is not a folder, so it is not a t3tui release`);
	const marker = join(copy, platform.payload, MARKER);
	let line: string;
	try {
		line = readFileSync(marker, 'latin1');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
		throw new Error(`${copy} is not a t3tui release (missing ${join(platform.payload, MARKER)})`);
	}
	const m = MARKER_LINE.exec(line);
	if (!m) throw new Error(`${marker} does not name a t3tui release: ${JSON.stringify(line.slice(0, 80))}`);
	if (m[1] !== platform.kind) throw new Error(`${copy} is a ${m[1]} t3tui release, not a ${platform.kind} one`);
	return {commit: m[2]!, build: Number(m[3])};
};

// The build installed at `target`. Throws unless `target` is something an
// install may replace: a release of t3tui under the one name it installs as.
export const requireTarget = (target: string, platform: Platform): Build => {
	if (basename(target) !== platform.inner) throw new Error(`${target} is not named ${platform.inner}, so the updater will not replace it; install t3tui with scripts/install.sh so it can update itself`);
	return readRelease(target, platform);
};

// Where the copy an install replaced waits until a new build has started.
export const previousPath = (target: string) => join(dirname(target), `.${basename(target)}.previous`);

// The folder an install unpacks into, beside the target and named for the
// process doing it. It holds STAGING_MARK from the moment it is made, and
// only a folder that does is ever deleted as one.
const STAGING = (target: string) => `.${basename(target)}.staging-`;
const STAGING_MARK = '.t3tui-staging';
const removeStaging = (staging: string) => {
	if (!lstatSync(staging).isDirectory() || !existsSync(join(staging, STAGING_MARK))) throw new Error(`${staging} was not made by a t3tui install, so it is left alone`);
	rmSync(staging, {recursive: true});
};

// Whether a process with this id exists.
export const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === 'ESRCH') return false;
		// It exists and belongs to someone else.
		if (code === 'EPERM') return true;
		throw error;
	}
};

// Staging folders beside `target` whose install is no longer running.
const abandonedStaging = (target: string): string[] => {
	const parent = dirname(target);
	const prefix = STAGING(target);
	return readdirSync(parent)
		.filter(name => name.startsWith(prefix) && /^[0-9]+$/.test(name.slice(prefix.length)))
		.filter(name => !alive(Number(name.slice(prefix.length))))
		.map(name => join(parent, name));
};

// What an unpacked copy reports when run: `--version` prints its commit and
// `--build` its build number.
const reportedBuild = async (copy: string, platform: Platform): Promise<{commit: string; build: string}> => {
	const launcher = launcherOf(copy, platform);
	return {commit: (await run(launcher, ['--version'], copy)).trim(), build: (await run(launcher, ['--build'], copy)).trim()};
};

// Throws, with the real reason, when `target` can't be replaced by this user.
export const preflight = (target: string) => {
	try {
		accessSync(dirname(target), constants.W_OK);
	} catch (error) {
		throw new Error(`t3tui can't replace ${basename(target)} in ${dirname(target)}: ${(error as Error).message}`, {cause: error});
	}
};

// Exchanges two paths in one atomic step, with the helper inside `copy`.
const exchange = async (copy: string, platform: Platform, a: string, b: string) => void (await run(join(copy, platform.payload, 't3tui-exchange'), [a, b], dirname(b)));

// What install() did: `was` is the build that was installed before (null if
// none was), and `replaced` whether the new one took its place.
export type Installed = {was: Build | null; replaced: boolean};

// Puts the copy in the checked `artifact`, which must be `expected`, at
// `target`: in place of the build installed there if that one is older, or
// as a first install if there is none. A build that is already installed, or
// a newer one, is left as it is. `artifact` is the whole release or its slim
// archive, whose runtime comes from the copy at `target`.
//
// Until the swap, a failure throws the reason with `target` untouched. After
// it, the new copy is installed whatever else happens: clearing up is tried
// and anything that fails is passed to `log`, and the next start clears up
// again and reports what it can't (removeLeftovers).
export const install = async (artifact: string, target: string, expected: Build, platform: Platform, log: (line: string) => void): Promise<Installed> => {
	const parent = dirname(target);
	if (!isAbsolute(target) || basename(target) !== platform.inner) throw new Error(`t3tui installs as a folder named ${platform.inner}, which ${target} is not`);
	const was = existsSync(target) ? requireTarget(target, platform) : null;
	if (was !== null && was.build >= expected.build) return {was, replaced: false};
	mkdirSync(parent, {recursive: true});
	abandonedStaging(target).forEach(removeStaging);
	const staging = join(parent, `${STAGING(target)}${process.pid}`);
	// Left by an earlier process with this one's id.
	if (existsSync(staging)) removeStaging(staging);
	mkdirSync(staging);
	writeFileSync(join(staging, STAGING_MARK), '');
	const staged = join(staging, platform.inner);
	try {
		await platform.extract(artifact, staging);
		if (!existsSync(staged)) throw new Error(`${basename(artifact)} does not hold ${platform.inner}`);
		const holds = readRelease(staged, platform);
		if (holds.commit !== expected.commit || holds.build !== expected.build) throw new Error(`the downloaded copy is build ${holds.build} of ${holds.commit.slice(0, 7)}, not build ${expected.build} of ${expected.commit.slice(0, 7)}`);
		await completeRuntime(staged, was === null ? null : target, platform);
		await platform.check(staged, was === null ? null : target);
		const reports = await reportedBuild(staged, platform);
		if (reports.commit !== expected.commit) throw new Error(`the downloaded copy reports ${JSON.stringify(reports.commit.slice(0, 60))}, not ${expected.commit}`);
		if (reports.build !== String(expected.build)) throw new Error(`the downloaded copy reports build ${JSON.stringify(reports.build.slice(0, 20))}, not ${expected.build}`);
		if (was === null) renameSync(staged, target);
		else await exchange(staged, platform, staged, target);
	} catch (error) {
		removeStaging(staging);
		throw error;
	}
	// The new copy is in place. `staged` now holds the one it replaced, if any.
	const tidy = (what: string, step: () => void) => {
		try {
			step();
		} catch (error) {
			log(`build ${expected.build} is installed at ${target}, but ${what} failed: ${(error as Error).message}`);
		}
	};
	if (was !== null)
		tidy('keeping the previous copy beside it', () => {
			const previous = previousPath(target);
			if (existsSync(previous)) {
				readRelease(previous, platform);
				rmSync(previous, {recursive: true});
			}
			renameSync(staged, previous);
		});
	tidy('removing the folder it was unpacked in', () => removeStaging(staging));
	return {was, replaced: true};
};

// Removes what an install left beside `target`: the copy it replaced, and
// unpacking folders of installs that are no longer running. A new build calls
// this once it has started; there is nothing to remove on most starts. Throws
// when something is there and is not what an install leaves, which is then
// left alone.
export const removeLeftovers = (target: string, platform: Platform) => {
	const previous = previousPath(target);
	const abandoned = abandonedStaging(target);
	if (!existsSync(previous) && !abandoned.length) return;
	requireTarget(target, platform);
	if (existsSync(previous)) {
		readRelease(previous, platform);
		rmSync(previous, {recursive: true});
	}
	abandoned.forEach(removeStaging);
};

// The ids of the t3tui processes running from the copy at `target`.
const runningFrom = (target: string, platform: Platform): Promise<number[]> =>
	new Promise((resolve, reject) => {
		// As the launcher names it: the bundle's path with every link resolved.
		const bundle = bundleOf(realpathSync(target), platform);
		const pattern = bundle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		execFile('/usr/bin/pgrep', ['-f', pattern], {cwd: dirname(target), env: CHILD_ENV, timeout: 30_000}, (error, stdout, stderr) => {
			// pgrep exits with 1 when nothing matched; anything else is a failure.
			if (error && error.code !== 1) return reject(new Error(`pgrep failed, so running copies of t3tui could not be found: ${(stderr || error.message).trim()}`));
			resolve(
				stdout
					.split('\n')
					.filter(line => line !== '')
					.map(Number),
			);
		});
	});

// `t3tui --install-self <artifact> <target>`: what scripts/install.sh hands
// over to. This copy, unpacked from `artifact` and running as `self`,
// installs `artifact` at `target` with the same install() that /update uses,
// links `link` (~/.local/bin/t3tui) to it, and asks every t3tui running from
// a copy it replaced to restart as the new build (SIGUSR2; see
// app/restart-signal.ts). `say` gets what it did, a line at a time.
export const installSelf = async (artifact: string, target: string, self: Build, platform: Platform, link: string, say: (line: string) => void) => {
	const build = `build ${self.build} (${self.commit.slice(0, 7)})`;
	const {was, replaced} = await install(artifact, target, self, platform, say);
	if (replaced) say(was === null ? `installed ${build} at ${target}` : `replaced build ${was.build} at ${target} with ${build}`);
	else if (was!.build === self.build) say(`${build} is already installed at ${target}`);
	else say(`${target} already has build ${was!.build}, which is newer than ${build}, so it was left unchanged`);

	// Made beside the link and renamed over it, so `t3tui` is never missing.
	const launcher = launcherOf(target, platform);
	mkdirSync(dirname(link), {recursive: true});
	const fresh = `${link}.new-${process.pid}`;
	rmSync(fresh, {force: true});
	symlinkSync(launcher, fresh);
	renameSync(fresh, link);
	say(`linked ${link} to ${launcher}`);

	if (!replaced || was === null) return;
	await askToRestart(target, platform, say);
};

// Asks every t3tui running from the copy at `target`, other than this
// process, to restart as the build installed there now (SIGUSR2; see
// app/restart-signal.ts). `t3tui update` runs from that copy itself, which is
// why this process is left out.
export const askToRestart = async (target: string, platform: Platform, say: (line: string) => void) => {
	let asked = 0;
	for (const pid of await runningFrom(target, platform)) {
		if (pid === process.pid) continue;
		try {
			process.kill(pid, 'SIGUSR2');
			asked++;
		} catch (error) {
			// It ended between being found and being asked.
			if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
		}
	}
	if (asked) say(`asked ${asked} running t3tui ${asked === 1 ? 'instance' : 'instances'} to restart with the new build`);
};
