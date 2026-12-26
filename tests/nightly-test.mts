// The nightly update: the job's files on each kind of machine, whether t3tui
// offers to install it, and `t3tui update`'s T3 half (src/update/t3.ts)
// driven against a made-up T3 and clock: what it does when T3 is up to date,
// when turns are running, when they outlast the wait, and when the restart
// doesn't bring the new version up. No T3, no network, no sleeps.
//   npx tsx tests/nightly-test.mts
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {NIGHTLY_HOUR, commandOf, declineNightly, declinedFile, nightlyState, scheduleFiles} from '../src/update/nightly.ts';
import {CHECK_EVERY_MS, COME_BACK_MS, TURN_WAIT_MINUTES, UNLOAD_MS, parseT3Version, unloadLaunchAgent, updateT3, type Launchctl, type T3World} from '../src/update/t3.ts';
import {localToken, parseRunning, serverT3, type Running} from '../src/t3/backend.ts';
import {fakeT3Process} from './fake-t3.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const rejects = async (fn: () => Promise<unknown>): Promise<string | null> => {
	try {
		await fn();
	} catch (error) {
		return (error as Error).message;
	}
	return null;
};

// ---- the job's files

{
	const home = '/home/someone';
	const [timer, service, ...more] = scheduleFiles('linux-x64', home);
	same('linux: a timer and a service, and nothing else', [timer?.path, service?.path, more.length], [`${home}/.config/systemd/user/t3tui-update.timer`, `${home}/.config/systemd/user/t3tui-update.service`, 0]);
	check('linux: the timer fires at 03:00', timer!.text.includes('OnCalendar=*-*-* 03:00:00') && NIGHTLY_HOUR === 3, timer!.text);
	check('linux: a night missed while the machine was off runs once it is back', timer!.text.includes('Persistent=true'));
	check('linux: the timer is enabled under timers.target', timer!.text.includes('WantedBy=timers.target'));
	check('linux: the service runs `t3tui update` through the installer’s link', service!.text.includes('ExecStart=%h/.local/bin/t3tui update'));
	check('linux: a oneshot, which has no start timeout to cut the 90-minute wait short', service!.text.includes('Type=oneshot'));
}
{
	const home = '/Users/some & one';
	const [plist, ...more] = scheduleFiles('macos-arm64', home);
	same('mac: one launchd agent in LaunchAgents', [plist?.path, more.length], [`${home}/Library/LaunchAgents/local.t3tui.update.plist`, 0]);
	const text = plist!.text;
	check('mac: it runs the link with `update`', text.includes('<string>/Users/some &amp; one/.local/bin/t3tui</string>\n\t\t<string>update</string>'), text);
	check('mac: at 03:00', /<key>Hour<\/key>\s*<integer>3<\/integer>\s*<key>Minute<\/key>\s*<integer>0<\/integer>/.test(text));
	check('mac: what it prints goes to a log under ~/Library/Logs', text.includes('<string>/Users/some &amp; one/Library/Logs/t3tui-update.log</string>'));
	check('mac: a home folder with & in it is written as XML', !/&(?!amp;)/.test(text.replace(/<!DOCTYPE[^>]*>/, '')));
}

// ---- whether t3tui offers it

{
	const home = mkdtempSync(join(tmpdir(), 't3tui-nightly-'));
	for (const kind of ['linux-x64', 'macos-arm64'] as const) {
		rmSync(join(home, '.config'), {recursive: true, force: true});
		rmSync(join(home, 'Library'), {recursive: true, force: true});
		same(`${kind}: offered while neither installed nor declined`, nightlyState(kind, home), 'absent');
		declineNightly(home);
		same(`${kind}: not offered once declined`, nightlyState(kind, home), 'declined');
		check(`${kind}: the decline is kept apart from settings.json, which is copied between machines`, declinedFile(home).endsWith('/.config/t3tui/nightly-update-declined') && readFileSync(declinedFile(home), 'utf8').length > 0);
		const first = scheduleFiles(kind, home)[0]!;
		mkdirSync(join(first.path, '..'), {recursive: true});
		writeFileSync(first.path, first.text);
		same(`${kind}: installed once its file is there, declined or not`, nightlyState(kind, home), 'installed');
	}
	check('the job runs ~/.local/bin/t3tui', commandOf(home) === join(home, '.local/bin/t3tui'));
	rmSync(home, {recursive: true});
}

// ---- what T3 says about itself

same('t3 --version is read', parseT3Version('t3 v0.1.12\n'), '0.1.12');
same('a nightly version is read whole', parseT3Version('t3 v0.1.16-nightly.20261209.5980\n'), '0.1.16-nightly.20261209.5980');
check('anything else from t3 --version is refused', (() => {
	try {
		parseT3Version('0.1.12\n');
		return false;
	} catch {
		return true;
	}
})());
// As T3 0.1.12 writes it.
same(
	'server-runtime.json is read',
	parseRunning('{"version":1,"pid":1181,"port":3773,"origin":"http://127.0.0.1:3773","startedAt":"2026-12-07T07:01:02.955Z","serviceManaged":true,"serverVersion":"0.1.12","managedPolicy":null,"ownerId":"x"}\n', 'f'),
	{version: '0.1.12', pid: 1181, serviceManaged: true},
);
// As T3 0.1.17 wrote it for `t3 serve`, and 0.1.12 (the desktop app's) likewise.
same(
	"a server T3's service doesn't run: serviceManaged is left out, and means no",
	parseRunning('{"version":1,"pid":98256,"host":"127.0.0.1","port":3999,"origin":"http://127.0.0.1:3999","startedAt":"2026-12-25T23:13:33.535Z","serverVersion":"0.1.17","managedPolicy":null,"ownerId":"x"}\n', 'f'),
	{version: '0.1.17', pid: 98256, serviceManaged: false},
);
check('a serviceManaged that is neither true nor false is refused', (() => {
	try {
		parseRunning('{"pid":1,"serverVersion":"0.1.17","serviceManaged":null}', 'f');
		return false;
	} catch {
		return true;
	}
})());
check('a server-runtime.json without the version is refused', (() => {
	try {
		parseRunning('{"pid":1,"serviceManaged":true}', 'f');
		return false;
	} catch {
		return true;
	}
})());

// Once `t3 update` has moved the t3 command on, only the running version's t3
// can log in to the server (found on the Air, 0.1.12 serving and 0.1.15 installed).
// Which one that is, the system says, of a real process: T3's folder needn't hold it.
{
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 't3tui-server-t3-')));
	const server = await fakeT3Process(dir);
	const running: Running = {version: '0.1.17', pid: server.pid, serviceManaged: false};
	same("the login is minted by the t3 the server's process runs", serverT3(server.pid), server.program);
	same('and is what that t3 prints', localToken(running), 'login');
	await server.stop();
	const gone = await rejects(async () => localToken(running));
	check('a server that crashed and left its file: said to have stopped', gone !== null && gone.includes('has stopped') && gone.includes(String(server.pid)), String(gone));
	rmSync(dir, {recursive: true});
	// The desktop app's server is the app; here, the node running this test.
	const other = await rejects(async () => localToken({...running, pid: process.pid}));
	check("a server that isn't run by t3 is refused, not run", other !== null && other.includes("desktop app's own server isn't supported") && other.includes(realpathSync(process.execPath)), String(other));
}

// ---- unloading T3's launch agent on a Mac, against a made-up launchctl
// whose answers are launchctl's own, recorded on macOS 15.5 and 27.2.1.

const BOOTED_OUT = {code: 0, output: ''};
const LOADED = {code: 0, output: 'gui/501/com.t3tools.t3code.service = {\n\tactive count = 1\n\tstate = running'};
const GONE = {code: 113, output: 'Bad request.\nCould not find service "com.t3tools.t3code.service" in domain for user gui: 501'};
const NO_SUCH = {code: 3, output: 'Boot-out failed: 3: No such process'};

// A launchctl that answers `bootout` with `bootout` and the n-th `print` with prints(n).
const fakeLaunchctl = (bootout: {code: number; output: string}, prints: (n: number) => {code: number; output: string}) => {
	const calls: string[] = [];
	let printed = 0;
	const run: Launchctl = async args => {
		calls.push(args.join(' '));
		return args[0] === 'bootout' ? bootout : prints(printed++);
	};
	return {run, calls};
};
const unload = async (l: ReturnType<typeof fakeLaunchctl>) => {
	let clock = 0;
	const said: string[] = [];
	const error = await rejects(() => unloadLaunchAgent(l.run, 501, line => void said.push(line), async ms => void (clock += ms), () => clock));
	return {error, said, seconds: clock / 1000};
};

{
	const l = fakeLaunchctl(BOOTED_OUT, n => (n < 3 ? LOADED : GONE));
	const r = await unload(l);
	check('the launch agent is booted out without --wait, which macOS 15 refuses', r.error === null && l.calls[0] === 'bootout gui/501/com.t3tools.t3code.service', `${r.error} ${l.calls[0]}`);
	same('and t3tui waits until launchd no longer lists it', [l.calls.length, r.seconds], [5, 3]);
	check('and says why it does this itself', r.said.some(s => s.includes('#11995')), r.said.join(' | '));
}
{
	const l = fakeLaunchctl(NO_SUCH, () => GONE);
	const r = await unload(l);
	check('a launch agent that is not loaded is an error, not taken as unloaded', r.error?.includes('exited with 3') === true && l.calls.length === 1, `${r.error}`);
}
{
	const l = fakeLaunchctl(BOOTED_OUT, () => LOADED);
	const r = await unload(l);
	check(`a job still listed after ${UNLOAD_MS / 1000} seconds is an error that says how to bring T3 back`, r.error?.includes('t3 service restart') === true && r.seconds === UNLOAD_MS / 1000, `${r.error} after ${r.seconds}s`);
}
{
	const l = fakeLaunchctl(BOOTED_OUT, () => ({code: 5, output: 'Input/output error'}));
	const r = await unload(l);
	check('an unexpected answer from launchctl print is an error', r.error?.includes('exited with 5') === true, `${r.error}`);
}

// ---- updateT3 against a made-up T3

// A T3 at `from` with `to` to install, whose busy() answers come from `busyAt`
// (by how many times it has been asked), and whose restart brings up
// `restartsInto` (null: nothing comes back).
const world = (o: {from: string; to: string; serviceManaged?: boolean; busyAt?: (n: number) => string[]; restartsInto?: string | null}) => {
	let clock = 0;
	let running: Running | null = {version: o.from, pid: 1, serviceManaged: o.serviceManaged ?? true};
	let installed = o.from;
	const said: string[] = [];
	const did: string[] = [];
	let asked = 0;
	const w: T3World = {
		update: async () => {
			did.push('update');
			installed = o.to;
		},
		installed: async () => installed,
		runningOrNull: () => running,
		busy: async () => (o.busyAt ?? (() => []))(asked++),
		restart: async () => {
			did.push('restart');
			const into = o.restartsInto === undefined ? o.to : o.restartsInto;
			running = into === null ? null : {version: into, pid: 2, serviceManaged: true};
		},
		sleep: async ms => void (clock += ms),
		now: () => clock,
		say: line => void said.push(line),
	};
	return {w, said, did, minutes: () => clock / 60_000};
};

{
	const t = world({from: '0.1.15', to: '0.1.15'});
	await updateT3(t.w);
	same('up to date: t3 update runs, and nothing is restarted', t.did, ['update']);
	check('up to date: it says so', t.said.at(-1) === 'T3 is up to date (0.1.15)', t.said.join('\n'));
}
{
	const t = world({from: '0.1.12', to: '0.1.15'});
	await updateT3(t.w);
	same('newer and nothing running: restarted at once', t.did, ['update', 'restart']);
	check('newer and nothing running: no wait', t.minutes() === 0, String(t.minutes()));
	check('it says what it restarted from and to, and that the new one runs', t.said.includes("restarting T3's background service from 0.1.12 to 0.1.15") && t.said.at(-1) === 'T3 0.1.15 is running', t.said.join('\n'));
}
{
	// Busy for the first three looks, then free.
	const t = world({from: '0.1.12', to: '0.1.15', busyAt: n => (n < 3 ? ['Fit Prod Within RAM Limits'] : [])});
	await updateT3(t.w);
	same('turns running: restarted once they end', t.did, ['update', 'restart']);
	check('turns running: looked again once a minute', t.minutes() === (3 * CHECK_EVERY_MS) / 60_000, String(t.minutes()));
	check('turns running: each wait names the thread and the time waited', t.said.filter(l => l.includes('"Fit Prod Within RAM Limits"') && l.includes(`of ${TURN_WAIT_MINUTES} minutes`)).length === 3, t.said.join('\n'));
}
{
	const t = world({from: '0.1.12', to: '0.1.15', busyAt: n => (n <= TURN_WAIT_MINUTES ? ['a', 'b'] : [])});
	await updateT3(t.w);
	same('turns outlasting the wait: restarted anyway', t.did, ['update', 'restart']);
	check(`turns outlasting the wait: restarted after ${TURN_WAIT_MINUTES} minutes, not later`, t.minutes() <= TURN_WAIT_MINUTES + COME_BACK_MS / 60_000 && t.said.some(l => l.startsWith(`2 turns are running ("a", "b") after ${TURN_WAIT_MINUTES} minutes; restarting T3 anyway`)), `${t.minutes()} min\n${t.said.join('\n')}`);
}
{
	const t = world({from: '0.1.12', to: '0.1.15', serviceManaged: false});
	const why = await rejects(() => updateT3(t.w));
	check('a server the service does not run: refused, not restarted', why !== null && why.includes("isn't run by T3's background service") && !t.did.includes('restart'), String(why));
}
{
	const t = world({from: '0.1.12', to: '0.1.15', restartsInto: '0.1.12'});
	const why = await rejects(() => updateT3(t.w));
	check('a restart that brings the old version back fails, and says so', why !== null && why.includes('still reports 0.1.12, not 0.1.15'), String(why));
}
{
	const t = world({from: '0.1.12', to: '0.1.15', restartsInto: null});
	const why = await rejects(() => updateT3(t.w));
	check('a restart after which no server comes back fails, and says so', why !== null && why.includes('no server is running'), String(why));
}
{
	const t = world({from: '0.1.12', to: '0.1.15'});
	t.w.runningOrNull = () => null;
	const why = await rejects(() => updateT3(t.w));
	check('no T3 running at all: fails before anything is restarted', why !== null && why.includes('no T3 server is running') && !t.did.includes('restart'), String(why));
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
