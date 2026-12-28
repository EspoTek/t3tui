import {existsSync, mkdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir, userInfo} from 'node:os';
import {dirname, join} from 'node:path';
import type {Platform} from '../update/install.ts';
import {commandOf, must, run, xml} from '../update/nightly.ts';
import {BEAT_MS, storedIndex} from './store.ts';

// `t3tui pages on`, `off` and `status`: whether something writes the pages of this
// machine's threads (writer.ts). It is a service of yours that runs whether or not a
// t3tui is open, so that a page is there when you come to a thread hours later: on Linux
// a systemd user service, on a Mac a launchd agent, which runs in your own session, where
// Claude Code's sign-in can be read. It is for a machine that runs T3, and each is
// switched on by itself.
const LAUNCHD_LABEL = 'local.t3tui.pages';
const SYSTEMD_UNIT = 't3tui-pages';

export const serviceFile = (kind: Platform['kind'], home: string): {path: string; text: string} => {
	if (kind === 'linux-x64')
		return {
			path: join(home, '.config/systemd/user', `${SYSTEMD_UNIT}.service`),
			// It ends by itself when an update of t3tui has put a newer one in its place.
			text: `[Unit]
Description=Write the pages of T3 Code's threads for t3tui

[Service]
ExecStart=%h/.local/bin/t3tui pages run
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`,
		};
	const log = xml(join(home, 'Library/Logs/t3tui-pages.log'));
	return {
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
		<string>pages</string>
		<string>run</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>StandardOutPath</key>
	<string>${log}</string>
	<key>StandardErrorPath</key>
	<string>${log}</string>
</dict>
</plist>
`,
	};
};
export const logsHint = (kind: Platform['kind']) => (kind === 'linux-x64' ? `journalctl --user -u ${SYSTEMD_UNIT}` : '~/Library/Logs/t3tui-pages.log');

const domain = () => `gui/${userInfo().uid}`;
const stop = async (kind: Platform['kind']) => {
	if (kind === 'linux-x64') return must('/usr/bin/systemctl', ['--user', 'disable', '--now', `${SYSTEMD_UNIT}.service`]);
	if ((await run('/bin/launchctl', ['print', `${domain()}/${LAUNCHD_LABEL}`])).code === 0) await must('/bin/launchctl', ['bootout', `${domain()}/${LAUNCHD_LABEL}`]);
};
export const switchPages = async (to: 'on' | 'off' | 'status', kind: Platform['kind'], home = homedir()): Promise<string> => {
	const file = serviceFile(kind, home);
	const there = existsSync(file.path);
	if (to === 'status') {
		if (!there) return 'off';
		const index = storedIndex();
		return index && Date.now() - index.at < 2 * BEAT_MS ? 'on' : `on, but it isn't running; its log says why: ${logsHint(kind)}`;
	}
	if (to === 'off') {
		if (!there) return 'off already: nothing was changed';
		await stop(kind);
		unlinkSync(file.path);
		if (kind === 'linux-x64') await must('/usr/bin/systemctl', ['--user', 'daemon-reload']);
		return 'off: the pages there are stay as they are, and no new ones are written here';
	}
	const command = commandOf(home);
	if (!existsSync(command)) throw new Error(`${command} is missing, and the service runs t3tui through it; install t3tui with scripts/install.sh to make it`);
	if (there) await stop(kind);
	mkdirSync(dirname(file.path), {recursive: true});
	writeFileSync(file.path, file.text);
	if (kind === 'linux-x64') {
		await must('/usr/bin/systemctl', ['--user', 'daemon-reload']);
		await must('/usr/bin/systemctl', ['--user', 'enable', '--now', `${SYSTEMD_UNIT}.service`]);
	} else await must('/bin/launchctl', ['bootstrap', domain(), file.path]);
	return `on: this machine's threads get their pages from now on, the ones you haven't settled first. Log: ${logsHint(kind)}`;
};
