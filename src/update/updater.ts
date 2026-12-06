import {createWriteStream, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {parseSignedManifest, requireAsset, type Manifest} from './manifest.ts';
import {Schedule, TICK, afterCheckFailed, afterCheckOk, initialState, mayCheckInBackground, type Clocks, type State} from './policy.ts';
import {install, installedCommit, preflight, type Platform} from './install.ts';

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
	// The commit this build was made from.
	commit: string;
	platform: Platform;
	// The installed copy this build runs from, which an update replaces.
	target: string;
	// For what is never shown: a scheduled check that failed.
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
	// that this build is the newest. Throws the reason for anything that went
	// wrong, with the running copy still in place.
	update: (onProgress: (p: Progress) => void) => Promise<'current' | 'installed'>;
};

const MANIFEST_TIMEOUT_MS = 20_000;
const MANIFEST_MAX_BYTES = 64 * 1024;
// A download that receives nothing for this long is given up.
const STALL_MS = 60_000;
const ARTIFACT_MAX_BYTES = 1024 * 1024 * 1024;

const clocks = (): Clocks => ({mono: performance.now() / 1000, wall: Date.now() / 1000});

const fetchManifest = async (config: Config): Promise<Manifest> => {
	const res = await fetch(config.manifestUrl, {redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS)});
	if (!res.ok) throw new Error(`${config.manifestUrl} answered ${res.status}`);
	const bytes = Buffer.from(await res.arrayBuffer());
	if (bytes.length > MANIFEST_MAX_BYTES) throw new Error(`the update manifest is ${bytes.length} bytes, which is too large to be one`);
	return parseSignedManifest(bytes.toString('utf8'), config.publicKey);
};

const download = async (url: string, to: string, onProgress: (received: number, total: number | null) => void) => {
	const abort = new AbortController();
	let stall = setTimeout(() => abort.abort(), STALL_MS);
	try {
		const res = await fetch(url, {redirect: 'follow', signal: abort.signal});
		if (!res.ok) throw new Error(`${url} answered ${res.status}`);
		if (!res.body) throw new Error(`${url} answered with nothing`);
		const length = res.headers.get('content-length');
		const total = length === null ? null : Number(length);
		const file = createWriteStream(to, {mode: 0o600});
		let received = 0;
		onProgress(0, total);
		for await (const chunk of res.body) {
			clearTimeout(stall);
			stall = setTimeout(() => abort.abort(), STALL_MS);
			received += chunk.length;
			if (received > ARTIFACT_MAX_BYTES) throw new Error(`${url} is larger than any t3tui release`);
			if (!file.write(chunk)) await once(file, 'drain');
			onProgress(received, total);
		}
		file.end();
		await once(file, 'finish');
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

	const check = (): Promise<Manifest> => {
		if (checking) return checking;
		schedule.checked(clocks());
		set({...state, phase: 'checking'});
		checking = fetchManifest(config).then(
			found => {
				checking = null;
				set(afterCheckOk(state, found, config.commit));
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
			if (state.phase === 'working') throw new Error('an update is already under way');
			onProgress({step: 'checking'});
			const manifest = await check();
			if (manifest.commit === config.commit) return 'current';
			set({...state, phase: 'working'});
			const work = mkdtempSync(join(tmpdir(), 't3tui-update-'));
			try {
				// Another window of t3tui may have installed it already.
				if ((await installedCommit(config.target, config.platform)) === manifest.commit) return 'installed';
				preflight(config.target);
				const asset = config.platform.asset(manifest.commit);
				if (!manifest.sha512.has(asset)) throw new Error(`the update manifest for ${manifest.commit.slice(0, 7)} does not list ${asset}`);
				const artifact = join(work, asset);
				await download(new URL(asset, config.manifestUrl).href, artifact, (received, total) => onProgress({step: 'downloading', received, total}));
				onProgress({step: 'verifying'});
				await requireAsset(manifest, asset, artifact);
				onProgress({step: 'installing'});
				await install(artifact, config.target, manifest.commit, config.platform);
				return 'installed';
			} finally {
				rmSync(work, {recursive: true, force: true});
				set({...state, phase: 'idle'});
			}
		},
	};
};
