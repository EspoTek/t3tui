import {createWriteStream, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream} from 'node:stream/web';
import {fileSha512, parseSignedManifest, requireAsset, type Manifest} from './manifest.ts';
import {Schedule, TICK, afterCheckFailed, afterCheckOk, initialState, mayCheckInBackground, type Clocks, type State} from './policy.ts';
import {install, preflight, requireTarget, runtimeListingOf, type Build, type Platform} from './install.ts';

// The self-updater. It checks the signed manifest at launch, on the schedule
// in policy.ts and when you ask (/update), and it downloads and installs only
// when you ask. Everything it needs to know comes in through Config: there is
// no other way to point it somewhere, and the tests call this same module
// with a throwaway key and a server of their own.

export type Config = {
	// Where latest.txt is; the artifacts are beside it.
	manifestUrl: string;
	// The Ed25519 public key (64 hex characters) the manifest must be signed with.
	publicKey: string;
	// This build: the commit it was made from and its number.
	build: Build;
	platform: Platform;
	// The installed copy this build runs from, which an update replaces.
	target: string;
	// For what is never shown: a scheduled check that failed, and clearing
	// up after an install that failed once the new copy was in place.
	log: (line: string) => void;
};

export type Progress = {step: 'checking'} | {step: 'downloading'; received: number; total: number | null} | {step: 'verifying'} | {step: 'installing'};

export type Updater = {
	subscribe: (fn: () => void) => () => void;
	snapshot: () => State;
	// The check at launch, and the schedule from then on.
	start: () => void;
	stop: () => void;
	// Checks now and, if there is a newer build, installs it. 'installed' means
	// the copy on disk is the newest and this one should restart; 'current'
	// that there is no newer build than this one. Throws the reason for
	// anything that went wrong, with the installed copy as it was.
	update: (onProgress: (p: Progress) => void) => Promise<'current' | 'installed'>;
};

const MANIFEST_TIMEOUT_MS = 20_000;
const MANIFEST_MAX_BYTES = 64 * 1024;
// A download that receives nothing for this long is given up.
const STALL_MS = 60_000;
const ARTIFACT_MAX_BYTES = 1024 * 1024 * 1024;

// What /update says when latest.txt isn't on the release page.
export const MANIFEST_MISSING = 'the release page has no manifest at the moment, which happens briefly while a new build is being published; try /update again in a minute';

const clocks = (): Clocks => ({mono: performance.now() / 1000, wall: Date.now() / 1000});

const fetchManifest = async (config: Config): Promise<Manifest> => {
	const res = await fetch(config.manifestUrl, {redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS)});
	// CI replaces latest.txt by deleting it and uploading the new one, so for
	// a few seconds of each publish it isn't there.
	if (res.status === 404) throw new Error(MANIFEST_MISSING);
	if (!res.ok) throw new Error(`${config.manifestUrl} answered ${res.status}`);
	if (!res.body) throw new Error(`${config.manifestUrl} answered with nothing`);
	const tooLarge = (size: string) => new Error(`the update manifest is ${size}, which is too large to be one`);
	const length = res.headers.get('content-length');
	if (length !== null && Number(length) > MANIFEST_MAX_BYTES) {
		await res.body.cancel();
		throw tooLarge(`${length} bytes`);
	}
	// Read no further than the limit, whatever the server said or sends.
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of res.body) {
		size += chunk.length;
		if (size > MANIFEST_MAX_BYTES) throw tooLarge(`more than ${MANIFEST_MAX_BYTES} bytes`);
		chunks.push(chunk);
	}
	return parseSignedManifest(Buffer.concat(chunks), config.publicKey);
};

// Downloads `url` to the file `to`, which may grow to `maxBytes` and no
// further. Every way it can fail rejects: the server's answer, a stall, a
// download that is too large or ends early, and a failed write (a full disk),
// which pipeline() passes on instead of leaving it to crash the process.
export const download = async (url: string, to: string, maxBytes: number, onProgress: (received: number, total: number | null) => void) => {
	const abort = new AbortController();
	let stall = setTimeout(() => abort.abort(), STALL_MS);
	try {
		const res = await fetch(url, {redirect: 'follow', signal: abort.signal});
		if (!res.ok) throw new Error(`${url} answered ${res.status}`);
		if (!res.body) throw new Error(`${url} answered with nothing`);
		const tooLarge = () => new Error(`${url} is larger than any t3tui release`);
		const length = res.headers.get('content-length');
		const total = length === null ? null : Number(length);
		if (total !== null && total > maxBytes) {
			await res.body.cancel();
			throw tooLarge();
		}
		let received = 0;
		onProgress(0, total);
		const counted = new Transform({
			transform(chunk: Buffer, _encoding, done) {
				clearTimeout(stall);
				stall = setTimeout(() => abort.abort(), STALL_MS);
				received += chunk.length;
				if (received > maxBytes) return done(tooLarge());
				onProgress(received, total);
				done(null, chunk);
			},
		});
		await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), counted, createWriteStream(to, {mode: 0o600}));
		if (total !== null && received !== total) throw new Error(`${url} ended after ${received} of ${total} bytes`);
	} catch (error) {
		if (abort.signal.aborted) throw new Error(`the download stalled: nothing arrived from ${new URL(url).host} for ${STALL_MS / 1000} seconds`);
		throw error;
	} finally {
		clearTimeout(stall);
	}
};

export const createUpdater = (config: Config): Updater => {
	let state = initialState;
	const listeners = new Set<() => void>();
	const set = (next: State) => {
		state = next;
		listeners.forEach(fn => fn());
	};
	const schedule = new Schedule(clocks());
	let timer: NodeJS.Timeout | null = null;
	// The check in flight, shared by whoever asks while it runs.
	let checking: Promise<Manifest> | null = null;
	// Whether an update() is under way, from its first line to its last.
	let updating = false;

	const check = (): Promise<Manifest> => {
		if (checking) return checking;
		schedule.checked(clocks());
		set({...state, phase: 'checking'});
		checking = fetchManifest(config).then(
			found => {
				checking = null;
				set(afterCheckOk(state, found, config.build.build));
				return found;
			},
			(error: Error) => {
				checking = null;
				set(afterCheckFailed(state));
				throw new Error(`couldn't check for an update: ${error.message}`);
			},
		);
		return checking;
	};
	// A scheduled check: a failure is logged, never shown, and the last good state stays.
	const background = () => {
		check().catch((error: Error) => config.log(error.message));
	};
	const tick = () => {
		const now = clocks();
		schedule.look(now);
		const due = schedule.due(now);
		const may = mayCheckInBackground(state.phase);
		if (due && may) background();
		// Due while something else is under way: look again in a tick.
		timer = setTimeout(tick, (due && !may ? TICK : schedule.wait(clocks())) * 1000);
		timer.unref();
	};

	return {
		subscribe: fn => {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		snapshot: () => state,
		start: () => {
			if (timer) throw new Error('the updater was started twice');
			background();
			timer = setTimeout(tick, schedule.wait(clocks()) * 1000);
			timer.unref();
		},
		stop: () => {
			if (timer) clearTimeout(timer);
			timer = null;
		},
		update: async onProgress => {
			// Taken before anything is awaited, so a second call can't start too.
			if (updating) throw new Error('an update is already in progress');
			updating = true;
			try {
				onProgress({step: 'checking'});
				const manifest = await check();
				if (manifest.build <= config.build.build) return 'current';
				set({...state, phase: 'working'});
				const work = mkdtempSync(join(tmpdir(), 't3tui-update-'));
				try {
					// Refused here, before anything is downloaded, if this copy is
					// not one an update may replace.
					const installed = requireTarget(config.target, config.platform);
					// Another window of t3tui may have installed it already.
					if (installed.build >= manifest.build) return 'installed';
					preflight(config.target);
					// The installed copy has the new build's runtime when its runtime
					// listing is the one the manifest signs for the new build: then
					// only the slim archive is downloaded (about 1 MB, where the whole
					// release is 50), and install() takes the runtime from the
					// installed copy, checking each file against that listing.
					const runtime = config.platform.runtimeAsset(manifest.commit);
					const wanted = manifest.sha512.get(runtime);
					if (wanted === undefined) throw new Error(`the update manifest for ${manifest.commit.slice(0, 7)} does not list ${runtime}`);
					const same = (await fileSha512(runtimeListingOf(config.target, config.platform))) === wanted;
					const asset = same ? config.platform.slimAsset(manifest.commit) : config.platform.asset(manifest.commit);
					if (!manifest.sha512.has(asset)) throw new Error(`the update manifest for ${manifest.commit.slice(0, 7)} does not list ${asset}`);
					const artifact = join(work, asset);
					await download(new URL(asset, config.manifestUrl).href, artifact, ARTIFACT_MAX_BYTES, (received, total) => onProgress({step: 'downloading', received, total}));
					onProgress({step: 'verifying'});
					await requireAsset(manifest, asset, artifact);
					onProgress({step: 'installing'});
					await install(artifact, config.target, {commit: manifest.commit, build: manifest.build}, config.platform, config.log);
					return 'installed';
				} finally {
					rmSync(work, {recursive: true, force: true});
					set({...state, phase: 'idle'});
				}
			} finally {
				updating = false;
			}
		},
	};
};
