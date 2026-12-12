// `t3tui update`: updates t3tui, this machine's T3 and the agents T3 runs,
// without opening t3tui.
// The nightly job runs it (update/nightly.ts), and you can too.
//
// t3tui goes first, with the same updater /update uses: checked against the
// signed manifest, installed in place of the copy this runs from, and every
// t3tui open on this machine asked to restart as the new build, as the
// installer asks them. Then T3 (update/t3.ts), whose restart waits for the
// turns in progress. Then the agents T3 runs (update/providers.ts), last so
// that it is the server T3 now runs that checks them again. The three are
// independent, so a failure in one doesn't keep the others from running; any
// one failing makes the command exit with 1, so the job's log and status
// show it.
//
// `t3tui update --install-schedule` installs the nightly job instead.

import {homedir, userInfo} from 'node:os';
import type {Build, Platform} from '../update/install.ts';
import {askToRestart, readRelease} from '../update/install.ts';
import {createUpdater, type Progress} from '../update/updater.ts';
import {installNightly, logsHint, NIGHTLY_HOUR} from '../update/nightly.ts';
import {realT3World, updateT3} from '../update/t3.ts';
import {realProvidersWorld, updateProviders} from '../update/providers.ts';
import {MANIFEST_URL, UPDATE_PUBLIC_KEY} from './build.ts';
import {log} from './log.ts';

// Each line with the time, since the Mac's job writes them to a plain file.
const say = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

const updateSelf = async (build: Build, platform: Platform, target: string) => {
	const updater = createUpdater({manifestUrl: MANIFEST_URL, publicKey: UPDATE_PUBLIC_KEY, build, platform, target, log});
	let last: Progress['step'] | null = null;
	const result = await updater.update(p => {
		if (p.step === last) return;
		last = p.step;
		say(`t3tui: ${p.step}`);
	});
	if (result === 'current') return say(`t3tui is up to date (build ${build.build})`);
	say(`t3tui: installed build ${readRelease(target, platform).build} in place of build ${build.build}`);
	await askToRestart(target, platform, line => say(`t3tui: ${line}`));
};

export const updateCommand = async (args: string[], build: Build | null, platform: Platform, target: string): Promise<number> => {
	if (build === null) throw new Error('a dev build never updates itself; run t3tui update from an installed t3tui');
	if (args.length === 1 && args[0] === '--install-schedule') {
		await installNightly(platform.kind);
		console.log(`Installed: t3tui update will run at ${String(NIGHTLY_HOUR).padStart(2, '0')}:00 every night. Its output goes to ${logsHint(platform.kind, homedir())}.`);
		return 0;
	}
	if (args.length) throw new Error(`t3tui update takes no arguments other than --install-schedule, not ${args.join(' ')}`);

	let failed = 0;
	const step = async (what: string, fn: () => Promise<void>) => {
		try {
			await fn();
		} catch (error) {
			failed++;
			say(`${what} failed: ${(error as Error).message}`);
		}
	};
	await step('updating t3tui', () => updateSelf(build, platform, target));
	await step('updating T3', () => updateT3(realT3World(homedir(), platform.kind, say)));
	await step('updating the agents T3 runs', () => updateProviders(realProvidersWorld(platform.kind, userInfo().username, say)));
	return failed ? 1 : 0;
};
