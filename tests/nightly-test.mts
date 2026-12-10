// The nightly update: the job's files on each kind of machine, whether t3tui
// offers to install it, and `t3tui update`'s T3 half (src/update/t3.ts)
// driven against a made-up T3 and clock: what it does when T3 is up to date,
// when turns are running, when they outlast the wait, and when the restart
// doesn't bring the new version up. No T3, no network, no sleeps.
//   npx tsx tests/nightly-test.mts
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {NIGHTLY_HOUR, commandOf, declineNightly, declinedFile, nightlyState, scheduleFiles} from '../src/update/nightly.ts';
import {CHECK_EVERY_MS, COME_BACK_MS, TURN_WAIT_MINUTES, parseRunning, parseT3Version, serverT3, updateT3, type Running, type T3World} from '../src/update/t3.ts';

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
	{version: '0.1.12', serviceManaged: true},
);
check('a server-runtime.json without the version is refused', (() => {
	try {
		parseRunning('{"serviceManaged":true}', 'f');
		return false;
	} catch {
		return true;
	}
})());

// Once `t3 update` has moved the t3 command on, only the running version's t3
// can log in to the server (found on the Air, 0.1.12 serving and 0.1.15 installed).
same("the login is minted by the t3 of the server's version, in T3's runtime folder", serverT3('/home/x/.t3', '0.1.12'), '/home/x/.t3/runtime/versions/0.1.12/t3');

// ---- updateT3 against a made-up T3

// A T3 at `from` with `to` to install, whose busy() answers come from `busyAt`
// (by how many times it has been asked), and whose restart brings up
// `restartsInto` (null: nothing comes back).
const world = (o: {from: string; to: string; serviceManaged?: boolean; busyAt?: (n: number) => string[]; restartsInto?: string | null}) => {
	let clock = 0;
	let running: Running | null = {version: o.from, serviceManaged: o.serviceManaged ?? true};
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
			running = into === null ? null : {version: into, serviceManaged: true};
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
	check('a server started by hand: refused, not restarted', why !== null && why.includes('started by hand') && !t.did.includes('restart'), String(why));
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
