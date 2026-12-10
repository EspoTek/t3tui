import {spawn, execFile} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {SERVER_RUNTIME_FILE, T3_HOME, localConnection, localToken} from '../t3/backend.ts';

// `t3tui update`'s second half: bringing this machine's T3 up to date.
//
// `t3 update` run with no terminal and without --yes downloads the newest
// release, checks it against T3's database, and switches the t3 command and
// the background service's definition to it, but leaves the server that is
// running alone: "Not a terminal, so the service keeps running its current
// version". So the download happens at once, and only the restart, which
// interrupts every turn in progress on this machine, waits: for no turn to be
// running, checked once a minute, for at most TURN_WAIT_MINUTES. After that
// T3 is restarted anyway, and T3's "Continue threads after restarts" carries
// on the turns it interrupted.
//
// The version the service runs is in T3's server-runtime.json
// (`serverVersion`), and the version installed is what the t3 command now
// reports, so a restart is due exactly when the two differ. That includes a
// restart a previous night left due, or a `t3 update` you declined to restart.

export const TURN_WAIT_MINUTES = 90;
export const CHECK_EVERY_MS = 60_000;
// How long the restarted server has to come back and report the new version.
export const COME_BACK_MS = 120_000;

// The server running on this machine, as server-runtime.json describes it.
export type Running = {version: string; serviceManaged: boolean};

// Everything updateT3 does to the world, so the tests can drive it with a
// made-up T3 and clock.
export type T3World = {
	// `t3 update`, as above.
	update: () => Promise<void>;
	// The version the t3 command reports.
	installed: () => Promise<string>;
	// The server running now; null while there is none, as during a restart.
	runningOrNull: () => Running | null;
	// The titles of the threads with a turn in progress on this machine.
	busy: () => Promise<string[]>;
	// `t3 service restart`.
	restart: () => Promise<void>;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	say: (line: string) => void;
};

const minutes = (ms: number) => Math.floor(ms / 60_000);

export const updateT3 = async (w: T3World) => {
	await w.update();
	const want = await w.installed();
	const was = w.runningOrNull();
	if (was === null) throw new Error('no T3 server is running on this machine, so there is nothing to restart into the new version');
	if (was.version === want) return w.say(`T3 is up to date (${want})`);
	if (!was.serviceManaged) throw new Error(`T3 ${want} is installed, but the server running here (${was.version}) was started by hand rather than by T3's background service, so t3tui can't restart it; stop it and start it again`);

	const start = w.now();
	for (;;) {
		const busy = await w.busy();
		if (!busy.length) break;
		const waited = w.now() - start;
		const turns = `${busy.length} ${busy.length === 1 ? 'turn is' : 'turns are'} running (${busy.map(t => JSON.stringify(t)).join(', ')})`;
		if (waited >= TURN_WAIT_MINUTES * 60_000) {
			w.say(`${turns} after ${TURN_WAIT_MINUTES} minutes; restarting T3 anyway, and T3 will continue them once it is back`);
			break;
		}
		w.say(`${turns}, so T3 waits before restarting (${minutes(waited)} of ${TURN_WAIT_MINUTES} minutes)`);
		await w.sleep(CHECK_EVERY_MS);
	}

	w.say(`restarting T3's background service from ${was.version} to ${want}`);
	await w.restart();
	const restarted = w.now();
	for (;;) {
		const now = w.runningOrNull();
		if (now?.version === want) break;
		if (w.now() - restarted >= COME_BACK_MS) throw new Error(`T3's background service was restarted, but ${COME_BACK_MS / 1000} seconds later ${now === null ? 'no server is running' : `the server still reports ${now.version}`}, not ${want}`);
		await w.sleep(2000);
	}
	// It answers as well as starting: it lists its threads to a new connection.
	await w.busy();
	w.say(`T3 ${want} is running`);
};

// ---------------------------------------------------------------- the real world

// The t3 command, which `t3 up` and T3's installer put here. Its full path,
// because launchd and systemd run `t3tui update` with no PATH of yours.
export const t3Command = (home: string) => {
	const t3 = join(home, '.local/bin/t3');
	if (!existsSync(t3)) throw new Error(`${t3} is missing; t3tui updates T3 with T3's own t3 command, which T3's installer (curl -fsSL https://t3.codes/install.sh | sh) puts there`);
	return t3;
};

// t3 runs its own helpers (systemctl, launchctl, ps) through PATH, so it
// gets the system's folders and nothing from yours.
const T3_ENV = () => ({...process.env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin'});

// Runs t3 with no terminal, passing on what it prints a line at a time.
const runT3 = (t3: string, args: string[], say: (line: string) => void): Promise<void> =>
	new Promise((resolve, reject) => {
		const child = spawn(t3, args, {stdio: ['ignore', 'pipe', 'pipe'], env: T3_ENV()});
		const pass = (stream: NodeJS.ReadableStream) => {
			let rest = '';
			stream.setEncoding('utf8');
			stream.on('data', (d: string) => {
				const lines = (rest + d).split(/\r?\n|\r/);
				rest = lines.pop()!;
				for (const l of lines) if (l.trim()) say(`t3: ${l.trimEnd()}`);
			});
			stream.on('end', () => rest.trim() && say(`t3: ${rest.trimEnd()}`));
		};
		pass(child.stdout);
		pass(child.stderr);
		child.on('error', reject);
		child.on('close', (code, signal) => (code === 0 ? resolve() : reject(new Error(`t3 ${args.join(' ')} ${signal ? `was ended by ${signal}` : `exited with ${code}`}`))));
	});

// What `t3 --version` prints: "t3 v0.1.12".
export const parseT3Version = (printed: string) => {
	const m = /^t3 v([0-9A-Za-z.+-]+)\n?$/.exec(printed);
	if (!m) throw new Error(`t3 --version printed ${JSON.stringify(printed.slice(0, 80))}, not "t3 v<version>"`);
	return m[1]!;
};

export const parseRunning = (text: string, file: string): Running => {
	const o = JSON.parse(text) as {serverVersion?: unknown; serviceManaged?: unknown};
	if (typeof o.serverVersion !== 'string' || typeof o.serviceManaged !== 'boolean') throw new Error(`${file} has no serverVersion or serviceManaged`);
	return {version: o.serverVersion, serviceManaged: o.serviceManaged};
};

type ShellThread = {title: string; activeRunId: string | null};
type ShellItem = {kind: string; snapshot?: {threads: ShellThread[]}};

// The t3 of the version the server runs, which T3 keeps in its runtime folder.
// Only that one may mint a login while the server runs: once `t3 update` has
// moved the t3 command on, the newer t3 refuses ("Another T3 Code process ...
// owns userdata, and this CLI would change its database schema. Use the `t3`
// that matches the running server").
export const serverT3 = (t3Home: string, version: string) => join(t3Home, 'runtime', 'versions', version, 't3');

// The threads with a turn in progress, from one fresh look at this machine's
// server. A thread that only waits (on a background command, a subagent or
// another thread) has no active run, so it doesn't hold the restart up.
const LOOK_MS = 30_000;
const busyThreads = (token: string): Promise<string[]> =>
	new Promise((resolve, reject) => {
		const conn = localConnection(token);
		const threads: ShellThread[] = [];
		const done = (fn: () => void) => {
			clearTimeout(timer);
			conn.close();
			fn();
		};
		const timer = setTimeout(() => done(() => reject(new Error(`T3 didn't list its threads within ${LOOK_MS / 1000} seconds`))), LOOK_MS);
		conn.stream(
			'orchestration.subscribeShell',
			{requestCompletionMarker: true},
			values => {
				for (const v of values as ShellItem[]) {
					if (v.kind === 'snapshot') threads.push(...v.snapshot!.threads);
					if (v.kind === 'synchronized') return done(() => resolve(threads.filter(t => t.activeRunId !== null).map(t => t.title)));
				}
			},
			error => error && done(() => reject(error)),
		);
	});

const t3Version = (t3: string): Promise<string> =>
	new Promise((resolve, reject) =>
		execFile(t3, ['--version'], {env: T3_ENV(), timeout: 60_000}, (error, stdout) => (error ? reject(new Error(`t3 --version failed: ${error.message}`)) : resolve(parseT3Version(stdout)))),
	);

export const realT3World = (home: string, say: (line: string) => void): T3World => {
	const t3 = t3Command(home);
	const file = SERVER_RUNTIME_FILE;
	// Missing while the service restarts, which is the one time it may be.
	const runningOrNull = () => (existsSync(file) ? parseRunning(readFileSync(file, 'utf8'), file) : null);
	// One login for each version of the server, minted the first time it is
	// needed, rather than one a minute while turns run.
	const tokens = new Map<string, string>();
	const tokenFor = (version: string) => {
		const minter = serverT3(T3_HOME, version);
		if (!existsSync(minter)) throw new Error(`the server runs T3 ${version}, but ${minter} is missing, and only that version's t3 can log in to it`);
		const token = tokens.get(version) ?? localToken(minter);
		tokens.set(version, token);
		return token;
	};
	return {
		update: () => runT3(t3, ['update'], say),
		installed: () => t3Version(t3),
		runningOrNull,
		busy: () => {
			const running = runningOrNull();
			if (running === null) throw new Error('no T3 server is running on this machine to ask about its threads');
			return busyThreads(tokenFor(running.version));
		},
		restart: () => runT3(t3, ['service', 'restart'], say),
		sleep: ms => new Promise(done => setTimeout(done, ms)),
		now: () => Date.now(),
		say,
	};
};
