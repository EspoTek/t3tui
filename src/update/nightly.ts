import {execFile} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {homedir, userInfo} from 'node:os';
import {dirname, join} from 'node:path';
import type {Platform} from './install.ts';

// The nightly update: a job that runs `t3tui update` at 03:00 every night,
// which updates t3tui and this machine's T3 (app/update-command.ts). On Linux
// it is a systemd user timer, on a Mac a launchd agent. Both run a night that
// was missed while the machine slept once it wakes, which cron would not.
//
// A release build offers to install it when it starts and the job isn't
// there. Saying no is remembered in DECLINED, and the offer isn't made again;
// `t3tui update --install-schedule` installs it whenever you like.

export const NIGHTLY_HOUR = 3;

// What the job runs: the link the installer keeps pointing at the installed
// copy's launcher (installSelf), so the job runs whatever build is installed.
export const commandOf = (home: string) => join(home, '.local/bin/t3tui');

// Where saying no to the offer is kept. Not in settings.json, which is meant
// to be copied to your other machines as it is: this is about this machine.
export const declinedFile = (home: string) => join(home, '.config/t3tui/nightly-update-declined');

const LAUNCHD_LABEL = 'local.t3tui.update';
const SYSTEMD_UNIT = 't3tui-update';

type File = {path: string; text: string};

export const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The files that make up the job on this kind of machine. The first one is
// the file whose presence means the job is installed.
export const scheduleFiles = (kind: Platform['kind'], home: string): File[] => {
	if (kind === 'linux-x64') {
		const dir = join(home, '.config/systemd/user');
		return [
			{
				path: join(dir, `${SYSTEMD_UNIT}.timer`),
				text: `[Unit]
Description=Update t3tui and T3 Code every night

[Timer]
OnCalendar=*-*-* ${String(NIGHTLY_HOUR).padStart(2, '0')}:00:00
Persistent=true

[Install]
WantedBy=timers.target
`,
			},
			{
				path: join(dir, `${SYSTEMD_UNIT}.service`),
				// A oneshot service has no start timeout, so it may wait the 90
				// minutes `t3tui update` gives a running turn to finish.
				text: `[Unit]
Description=Update t3tui and T3 Code
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=%h/.local/bin/t3tui update
`,
			},
		];
	}
	const logFile = join(home, 'Library/Logs/t3tui-update.log');
	return [
		{
			path: join(home, 'Library/LaunchAgents', `${LAUNCHD_LABEL}.plist`),
			text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LAUNCHD_LABEL}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${xml(commandOf(home))}</string>
		<string>update</string>
	</array>
	<key>StartCalendarInterval</key>
	<dict>
		<key>Hour</key>
		<integer>${NIGHTLY_HOUR}</integer>
		<key>Minute</key>
		<integer>0</integer>
	</dict>
	<key>StandardOutPath</key>
	<string>${xml(logFile)}</string>
	<key>StandardErrorPath</key>
	<string>${xml(logFile)}</string>
</dict>
</plist>
`,
		},
	];
};

// Where to read what the last nightly run did, for the message after installing.
export const logsHint = (kind: Platform['kind'], home: string) =>
	kind === 'linux-x64' ? `journalctl --user -u ${SYSTEMD_UNIT}` : join(home, 'Library/Logs/t3tui-update.log').replace(home, '~');

export type NightlyState = 'installed' | 'declined' | 'absent';

export const nightlyState = (kind: Platform['kind'], home: string): NightlyState => {
	if (existsSync(scheduleFiles(kind, home)[0]!.path)) return 'installed';
	if (existsSync(declinedFile(home))) return 'declined';
	return 'absent';
};

export const declineNightly = (home: string) => {
	const file = declinedFile(home);
	mkdirSync(dirname(file), {recursive: true});
	writeFileSync(file, `${new Date().toISOString()}\n`);
};

// launchctl and systemctl by their full paths, as the installer runs its
// programs, with the rest of the environment kept: systemctl --user finds
// the user's service manager through XDG_RUNTIME_DIR.
export const run = (program: string, args: string[]): Promise<{code: number; stderr: string}> =>
	new Promise((resolve, reject) => {
		execFile(program, args, {env: {...process.env, PATH: '/usr/bin:/bin'}, timeout: 60_000}, (error, _stdout, stderr) => {
			if (error && typeof error.code !== 'number') return reject(new Error(`${program} ${args.join(' ')} failed: ${error.message}`));
			resolve({code: error ? (error.code as number) : 0, stderr: stderr.trim()});
		});
	});
export const must = async (program: string, args: string[]) => {
	const {code, stderr} = await run(program, args);
	if (code !== 0) throw new Error(`${program} ${args.join(' ')} exited with ${code}${stderr ? `: ${stderr}` : ''}`);
};

// Writes the job's files and starts its schedule. Run again, it writes them
// afresh and loads them again, so it also repairs a job that was edited.
export const installNightly = async (kind: Platform['kind'], home = homedir()) => {
	const command = commandOf(home);
	if (!existsSync(command)) throw new Error(`${command} is missing, and the nightly job runs t3tui through it; install t3tui with scripts/install.sh to make it`);
	for (const f of scheduleFiles(kind, home)) {
		mkdirSync(dirname(f.path), {recursive: true});
		writeFileSync(f.path, f.text);
	}
	if (kind === 'linux-x64') {
		await must('/usr/bin/systemctl', ['--user', 'daemon-reload']);
		await must('/usr/bin/systemctl', ['--user', 'enable', '--now', `${SYSTEMD_UNIT}.timer`]);
		return;
	}
	const domain = `gui/${userInfo().uid}`;
	// A job that is loaded already is unloaded first, so the file just written is the one launchd runs.
	if ((await run('/bin/launchctl', ['print', `${domain}/${LAUNCHD_LABEL}`])).code === 0) await must('/bin/launchctl', ['bootout', `${domain}/${LAUNCHD_LABEL}`]);
	await must('/bin/launchctl', ['bootstrap', domain, scheduleFiles(kind, home)[0]!.path]);
};
