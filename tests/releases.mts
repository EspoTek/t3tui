// What the updater's and the installer's tests share: a throwaway signing
// key, manifests signed the way CI signs them, made-up releases laid out and
// packed as real ones are, and a server on 127.0.0.1 to publish them on.
import {execFileSync} from 'node:child_process';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {MACOS, MARKER, readRuntime, runtimeListingOf, type Build, type Platform} from '../src/update/install.ts';

export const ROOT = join(import.meta.dirname, '..');
export const TSX = join(ROOT, 'node_modules/.bin/tsx');

let failures = 0;
export const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
export const failed = () => failures > 0;
// The message a promise or a function fails with, or null if it doesn't fail.
export const failure = async (fn: () => unknown): Promise<string | null> => {
	try {
		await fn();
	} catch (error) {
		return (error as Error).message;
	}
	return null;
};
export const refused = async (name: string, fn: () => unknown, saying: string) => {
	const message = await failure(fn);
	check(name, message !== null && message.includes(saying), `got ${JSON.stringify(message)}, want an error saying ${JSON.stringify(saying)}`);
};

export const makeScratch = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)));

// ---- a throwaway key, and manifests signed the way CI signs them

export const keyPair = () => {
	const {publicKey, privateKey} = generateKeyPairSync('ed25519');
	return {privateKey, hex: publicKey.export({format: 'der', type: 'spki'}).subarray(-32).toString('hex')};
};
export type Key = ReturnType<typeof keyPair>;
export const signedBy = (body: string | Buffer, by: Key) => Buffer.concat([Buffer.from(body), Buffer.from(`signature ${sign(null, Buffer.from(body), by.privateKey).toString('hex')}\n`)]);
export const sha512 = (data: string | Buffer) => createHash('sha512').update(data).digest('hex');
export const fileSha512 = (file: string) => sha512(readFileSync(file));
// The build line: what sha512sum prints for a file build-<n> holding the number.
export const buildLine = (build: number) => `${sha512(`${build}\n`)}  build-${build}\n`;
// A manifest's body: the commit, the build line, then a line per artifact.
export const manifestBody = (at: Build, artifacts: [name: string, hash: string][]) => `${at.commit}\n${buildLine(at.build)}${artifacts.map(([name, hash]) => `${hash}  ${name}\n`).join('')}`;

// ---- made-up releases

// The exchange helper every release carries, compiled once for this run.
let helper: string | null = null;
const exchangeHelper = (scratch: string) => {
	if (helper === null) {
		helper = join(scratch, 't3tui-exchange');
		execFileSync(join(ROOT, 'scripts/build-exchange.sh'), [helper], {stdio: 'pipe'});
	}
	return helper;
};

export type CopyOptions = {
	// What the launcher prints for --version and --build, when not the build itself.
	reports?: {commit: string; build: number | string};
	// The marker's one line, or null for a copy without one.
	marker?: string | null;
	bundleId?: string;
	// A line of shell the launcher runs for --install-self.
	installSelf?: string;
	// Which runtime the copy carries: copies with the same one carry the same
	// runtime files. 'v1' when not given.
	runtime?: string;
};

// A copy of "t3tui" as a release lays it out: the launcher prints the build,
// and the marker, the exchange helper and the runtime sit beside it. The
// runtime stands in for the Node a release carries: a program the launcher
// runs before it answers, so a copy whose runtime is missing, or can't be
// run, reports nothing, and Node's license. Its listing is written as the
// build scripts write it.
export const makeCopy = (scratch: string, dir: string, platform: Platform, build: Build, options: CopyOptions = {}) => {
	const payload = join(dir, platform.payload);
	const launcher = join(payload, 'bin/t3tui');
	const reports = options.reports ?? build;
	mkdirSync(dirname(launcher), {recursive: true});
	writeFileSync(launcher, `#!/bin/sh\n"$(dirname "$(readlink -f "$0")")/../node" || exit 70\ncase "$1" in\n--version) echo ${reports.commit} ;;\n--build) echo ${reports.build} ;;\n--install-self) ${options.installSelf ?? 'exit 64'} ;;\nesac\n`);
	chmodSync(launcher, 0o755);
	const marker = options.marker === undefined ? `t3tui ${platform.kind} ${build.commit} ${build.build}\n` : options.marker;
	if (marker !== null) writeFileSync(join(payload, MARKER), marker);
	copyFileSync(exchangeHelper(scratch), join(payload, 't3tui-exchange'));
	chmodSync(join(payload, 't3tui-exchange'), 0o755);
	const runtime = options.runtime ?? 'v1';
	const files: [string, string][] = [
		['NODE-LICENSE', `the license of node ${runtime}\n`],
		['node', `#!/bin/sh\n# node ${runtime}\nexit 0\n`],
	];
	for (const [name, content] of files) writeFileSync(join(payload, name), content);
	chmodSync(join(payload, 'node'), 0o755);
	writeFileSync(runtimeListingOf(dir, platform), files.map(([name, content]) => `${sha512(content)}  ${join(platform.payload, name)}\n`).join(''));
	if (platform !== MACOS) return;
	mkdirSync(join(dir, 'Contents/MacOS'), {recursive: true});
	writeFileSync(join(dir, 'Contents/MacOS/t3tui'), '#!/bin/sh\nexit 0\n');
	chmodSync(join(dir, 'Contents/MacOS/t3tui'), 0o755);
	writeFileSync(
		join(dir, 'Contents/Info.plist'),
		`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${options.bundleId ?? 'local.t3tui.test'}</string><key>CFBundleExecutable</key><string>t3tui</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
	);
	execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', dir], {stdio: 'pipe'});
};

// Packs a copy as the artifact CI would publish for `commit`, in the served
// folder: the whole release, or the archive named `name`.
export const pack = (served: string, platform: Platform, commit: string, copy: string, name = platform.asset(commit)) => {
	const artifact = join(served, name);
	if (platform === MACOS) execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', copy, artifact]);
	else execFileSync('/usr/bin/tar', ['-czf', artifact, '-C', dirname(copy), platform.inner]);
	return artifact;
};

// Packs a copy as the three artifacts CI publishes for `commit`, as the build
// scripts make them: the whole release, the slim archive without the files
// its runtime listing names, and the listing. Returns each one's path and
// the manifest lines that name them.
export const packRelease = (served: string, platform: Platform, commit: string, copy: string) => {
	const full = pack(served, platform, commit, copy);
	const slimCopy = join(mkdtempSync(join(dirname(dirname(copy)), 'slim-')), platform.inner);
	cpSync(copy, slimCopy, {recursive: true, verbatimSymlinks: true});
	for (const {path} of readRuntime(copy, platform)) rmSync(join(slimCopy, path));
	const slim = pack(served, platform, commit, slimCopy, platform.slimAsset(commit));
	const listing = join(served, platform.runtimeAsset(commit));
	copyFileSync(runtimeListingOf(copy, platform), listing);
	const lines: [string, string][] = [
		[platform.asset(commit), fileSha512(full)],
		[platform.slimAsset(commit), fileSha512(slim)],
		[platform.runtimeAsset(commit), fileSha512(listing)],
	];
	return {full, slim, listing, lines};
};

// ---- an update server on 127.0.0.1

// Serves the files of whatever folder `serve()` was last given, and keeps the
// paths asked for. `route` answers a path itself.
export const startServer = async () => {
	let served = '';
	const requests: string[] = [];
	const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>();
	const server = createServer((req, res) => {
		requests.push(req.url!);
		const route = routes.get(req.url!);
		if (route) return route(req, res);
		const file = join(served, req.url!);
		if (!existsSync(file)) return void res.writeHead(404).end();
		const data = readFileSync(file);
		res.writeHead(200, {'content-length': data.length}).end(data);
	});
	await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
	return {
		base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		requests,
		serve: (folder: string) => {
			served = folder;
			requests.length = 0;
		},
		route: (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => routes.set(path, handler),
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
};
