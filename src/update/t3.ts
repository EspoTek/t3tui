import {spawn, execFile} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {SERVER_RUNTIME_FILE, localConnection, localToken, parseRunning, type Running} from '../t3/backend.ts';
import type {Platform} from './install.ts';

// `t3tui update`'s second part: bringing this machine's T3 up to date.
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
	if (!was.serviceManaged) throw new Error(`T3 ${want} is installed, but the server running here (${was.version}) isn't run by T3's background service, so t3tui can't restart it. If you started it with \`t3 serve\`, stop it and start it again`);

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

type ShellThread = {title: string; activeRunId: string | null};
type ShellItem = {kind: string; snapshot?: {threads: ShellThread[]}};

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
			() => ({requestCompletionMarker: true}),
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

// T3's own restart can't unload its launch agent on macOS 15: it runs
// `launchctl bootout --wait`, and macOS 15's launchctl has no --wait (27's
// has), so it refuses the command as a usage error (exit 64). T3 carries on
// regardless, and its `launchctl bootstrap` then fails (exit 5) because the
// old job still holds the label, leaving the old server running. That is T3's bug
// pingdotgg/t3code#11995, still open; the workaround here is the one its
// maintainers give there. On every Mac t3tui unloads the job itself first,
// with a plain bootout, and waits until launchd no longer lists it; T3's
// restart then finds nothing to unload (its bootout fails as optional, with
// 64 on macOS 15 and "no such process" on 27) and loads the job afresh from
// the plist `t3 update` rewrote for the new version.
//
// launchctl's `kickstart -k` would restart the server too, but it keeps the
// job launchd loaded, so the old version's launcher and PATH stay in force.
const LAUNCH_AGENT = 'com.t3tools.t3code.service';
// As long as T3 itself allows a stop to take, beyond the job's own
// 90-second ExitTimeOut.
export const UNLOAD_MS = 120_000;

// What launchctl answered: its exit status and everything it printed.
export type Launchctl = (args: string[]) => Promise<{code: number; output: string}>;

const launchctl: Launchctl = args =>
	new Promise((resolve, reject) =>
		execFile('/bin/launchctl', args, {timeout: 30_000}, (error, stdout, stderr) => {
			if (error && typeof error.code !== 'number') return reject(new Error(`launchctl ${args.join(' ')} failed: ${error.message}`));
			resolve({code: error ? (error.code as number) : 0, output: `${stdout}${stderr}`.trim()});
		}),
	);

// launchctl print's exit when the job isn't loaded (ESRCH as launchctl reports it).
const NOT_LOADED = 113;

export const unloadLaunchAgent = async (run: Launchctl, uid: number, say: (line: string) => void, sleep: (ms: number) => Promise<void>, now: () => number) => {
	const target = `gui/${uid}/${LAUNCH_AGENT}`;
	say(`unloading ${target} first, which T3's own restart can't do on macOS 15 (pingdotgg/t3code#11995)`);
	const out = await run(['bootout', target]);
	if (out.code !== 0) throw new Error(`launchctl bootout ${target} exited with ${out.code}: ${out.output}`);
	const start = now();
	for (;;) {
		const print = await run(['print', target]);
		if (print.code === NOT_LOADED) return;
		if (print.code !== 0) throw new Error(`launchctl print ${target} exited with ${print.code}: ${print.output}`);
		if (now() - start >= UNLOAD_MS) throw new Error(`launchctl still lists ${target} ${UNLOAD_MS / 1000} seconds after unloading it, so T3 is stopping but can't be started again yet; once it is gone, run t3 service restart`);
		await sleep(1000);
	}
};

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const now = () => Date.now();

export const realT3World = (home: string, kind: Platform['kind'], say: (line: string) => void): T3World => {
	const t3 = t3Command(home);
	const file = SERVER_RUNTIME_FILE;
	// Missing while the service restarts, which is the one time it may be.
	const runningOrNull = () => (existsSync(file) ? parseRunning(readFileSync(file, 'utf8'), file) : null);
	// One login for each version of the server, minted the first time it is
	// needed, rather than one a minute while turns run.
	const tokens = new Map<string, string>();
	const tokenFor = (running: Running) => {
		const token = tokens.get(running.version) ?? localToken(running);
		tokens.set(running.version, token);
		return token;
	};
	return {
		update: () => runT3(t3, ['update'], say),
		installed: () => t3Version(t3),
		runningOrNull,
		busy: () => {
			const running = runningOrNull();
			if (running === null) throw new Error('no T3 server is running on this machine to ask about its threads');
			return busyThreads(tokenFor(running));
		},
		restart: async () => {
			if (kind === 'macos-arm64') await unloadLaunchAgent(launchctl, process.getuid!(), say, sleep, now);
			await runT3(t3, ['service', 'restart'], say);
		},
		sleep,
		now,
		say,
	};
};
