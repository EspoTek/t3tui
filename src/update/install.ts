import {execFile} from 'node:child_process';
import {accessSync, constants, existsSync, mkdirSync, readdirSync, renameSync, rmSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';

// Installs an already-verified update over the running copy. updater.ts calls
// install() only after the download's SHA-512 matched the signed manifest:
// nothing here checks the manifest, so nothing here may be reached with an
// unverified file. tests/update-install-test.mts drives the same functions
// over scratch copies.
//
// The new copy is unpacked beside the installed one, checked (it must run
// and report the commit the manifest named; on macOS it must also be the same
// app with a valid signature), and swapped in with one atomic rename that
// exchanges the two. The previous copy then waits beside the new one until a
// new build has started, which removes it (removeLeftovers). Copies that are
// still running are not disturbed: a running program keeps the files it has
// open, and anything it looks up later by path finds the new copy there.

const run = (program: string, args: string[]): Promise<string> =>
	new Promise((resolve, reject) => {
		execFile(program, args, {timeout: 120_000, maxBuffer: 1 << 20}, (error, stdout, stderr) => {
			if (error) return reject(new Error(`${basename(program)} ${args[0] ?? ''} failed: ${(stderr || error.message).trim().split('\n').slice(-3).join(' / ')}`));
			resolve(stdout);
		});
	});

// What differs between the two kinds of release (.github/workflows/build.yml
// builds one of each).
export type Platform = {
	// The artifact's file name for a commit, as the manifest lists it.
	asset: (commit: string) => string;
	// The one folder the archive holds: the copy to install.
	inner: string;
	// The launcher inside an installed copy.
	launcher: string;
	// The installed copy that the bundle at `bundle` (…/t3tui.mjs) belongs to.
	targetOf: (bundle: string) => string;
	extract: (artifact: string, into: string) => Promise<void>;
	// Checks of an unpacked copy beyond running it. Throws with the reason.
	check: (staged: string, target: string) => Promise<void>;
};

const bundleId = async (app: string) => (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(app, 'Contents/Info.plist')])).trim();

// t3tui.app, zipped with ditto so its signature survives.
export const MACOS: Platform = {
	asset: commit => `t3tui-macos-arm64-${commit}.zip`,
	inner: 't3tui.app',
	launcher: 'Contents/Resources/bin/t3tui',
	targetOf: bundle => {
		const app = dirname(dirname(dirname(bundle)));
		if (!app.endsWith('.app') || !existsSync(join(app, 'Contents/Info.plist'))) throw new Error(`${bundle} is not inside an app bundle, so there is nothing to update in place`);
		return app;
	},
	extract: async (artifact, into) => void (await run('/usr/bin/ditto', ['-x', '-k', artifact, into])),
	check: async (staged, target) => {
		const [got, want] = [await bundleId(staged), await bundleId(target)];
		if (got !== want) throw new Error(`the downloaded app is ${got}, not ${want}`);
		await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged]);
	},
};

// A folder holding the launcher, Node and the bundle, as a tarball.
export const LINUX: Platform = {
	asset: commit => `t3tui-linux-x64-${commit}.tar.gz`,
	inner: 't3tui',
	launcher: 'bin/t3tui',
	targetOf: bundle => dirname(bundle),
	extract: async (artifact, into) => void (await run('tar', ['-xzf', artifact, '-C', into])),
	check: async () => {},
};

// The release this machine runs. A release build only exists for these two,
// so anything else is a build that should not have a commit baked in.
export const platformOf = (platform: string, arch: string): Platform => {
	if (platform === 'darwin' && arch === 'arm64') return MACOS;
	if (platform === 'linux' && arch === 'x64') return LINUX;
	throw new Error(`there are no t3tui releases for ${platform} ${arch}`);
};

// Where the copy an install replaced waits until a new build has started.
export const previousPath = (target: string) => join(dirname(target), `.${basename(target)}.previous`);
const STAGING = (target: string) => `.${basename(target)}.staging-`;

// The commit an installed copy reports.
export const installedCommit = async (target: string, platform: Platform) => (await run(join(target, platform.launcher), ['--version'])).trim();

// Throws, in words for the screen, when `target` can't be replaced by this user.
export const preflight = (target: string) => {
	try {
		accessSync(dirname(target), constants.W_OK);
	} catch {
		throw new Error(`${dirname(target)} is not writable, so t3tui can't replace ${basename(target)} there`);
	}
};

// Exchanges two paths in one atomic step (renamex_np with RENAME_SWAP on
// macOS, renameat2 with RENAME_EXCHANGE on Linux), so the installed path
// always holds a whole copy: the old one before, the new one after. Node has
// no call for it, so it goes through python3's ctypes.
const EXCHANGE = `
import ctypes, os, sys
a, b = os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2])
libc = ctypes.CDLL(None, use_errno=True)
if sys.platform == 'darwin':
    libc.renamex_np.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    failed = libc.renamex_np(a, b, 2)
else:
    libc.renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    failed = libc.renameat2(-100, a, -100, b, 2)
if failed:
    sys.exit('exchanging %s and %s: %s' % (sys.argv[1], sys.argv[2], os.strerror(ctypes.get_errno())))
`;
export const exchange = async (a: string, b: string) => void (await run('python3', ['-c', EXCHANGE, a, b]));

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// EPERM: the process exists and belongs to someone else.
		if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
		return true;
	}
};

// Replaces `target` with the copy in the verified `artifact`, which must
// report `commit`. On failure it throws the reason with `target` untouched.
export const install = async (artifact: string, target: string, commit: string, platform: Platform) => {
	const parent = dirname(target);
	// Half-made copies of installs whose process has gone.
	for (const name of readdirSync(parent)) {
		if (!name.startsWith(STAGING(target))) continue;
		if (!alive(Number(name.slice(STAGING(target).length)))) rmSync(join(parent, name), {recursive: true, force: true});
	}
	const staging = join(parent, `${STAGING(target)}${process.pid}`);
	rmSync(staging, {recursive: true, force: true});
	mkdirSync(staging);
	try {
		await platform.extract(artifact, staging);
		const staged = join(staging, platform.inner);
		if (!existsSync(staged)) throw new Error(`${basename(artifact)} does not hold ${platform.inner}`);
		await platform.check(staged, target);
		const reports = await installedCommit(staged, platform);
		if (reports !== commit) throw new Error(`the downloaded copy reports ${JSON.stringify(reports.slice(0, 60))}, not ${commit}`);
		await exchange(staged, target);
		// `staged` is now the copy that was installed until a moment ago.
		const previous = previousPath(target);
		rmSync(previous, {recursive: true, force: true});
		renameSync(staged, previous);
	} finally {
		rmSync(staging, {recursive: true, force: true});
	}
};

// Removes the copy an install left beside `target`. A new build calls this
// once it has started; there is nothing to remove on most starts.
export const removeLeftovers = (target: string) => rmSync(previousPath(target), {recursive: true, force: true});
