// t3tui: a keyboard-driven terminal client for T3 Code servers.
// Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.

// First, so that a request to restart is caught from the start (see the file).
import {onRestartAsked} from './restart-signal.ts';
import {spawn} from 'node:child_process';
import {homedir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {useMemo} from 'react';
import {Box, Text, useApp, useInput, usePaste, useWindowSize, type Instance} from 'ink';
import {render} from '../ui/spinners.ts';
import {KITTY_KEYBOARD, KeyBusContext, createBus} from '../ui/keys.tsx';
import {BackendContext} from '../ui/backend.tsx';
import {Workspace} from '../ui/Workspace.tsx';
import {createT3Backend} from '../t3/backend.ts';
import {c} from '../ui/theme.ts';
import {DISABLE_REPORTS, mouseStdin} from '../ui/mouse.ts';
import type {Backend} from '../ui/model.ts';
import {MANIFEST_URL, RELEASE, RESTART_CODE, UPDATE_PUBLIC_KEY} from './build.ts';
import {APP_PID, DOCK, RESUME_FILE} from './launch.ts';
import {LOG_FILE, log} from './log.ts';
import {RESUME_DIR, requireResumeFile, saveResume, sweepResumes, takeResume, type Release, type Session} from './resume.ts';
import {createUpdater} from '../update/updater.ts';
import {alive, installSelf, platformOf, removeLeftovers} from '../update/install.ts';
import {declineNightly, installNightly, nightlyState} from '../update/nightly.ts';

const UNOFFICIAL = 'Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.';
const MIN_COLS = 80;
const MIN_ROWS = 20;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`t3tui: a terminal client for T3 Code servers
${UNOFFICIAL}

Usage: t3tui            open t3tui
       t3tui link       give t3tui a login on each linked machine (over ssh)
       t3tui update     update t3tui, this machine's T3 and the agents T3 runs
                        now; T3's restart waits up to 90 minutes for turns in
                        progress to end
       t3tui update --install-schedule
                        run \`t3tui update\` at 03:00 every night
       t3tui whereami   for an agent in a T3 thread: print the machine your last
                        message there was sent from, and when
       t3tui agent-tools on | off | status
                        give this machine's agents the tools they tell you
                        things with while they work, or take them away
       t3tui pages on | off | status
                        have this machine's threads written up as pages after
                        each turn, by Claude, or stop that
       t3tui --version  print the commit this build was made from
       t3tui --build    print the build number (increases with each build)

Needs a running T3 Code server on this machine (the background
service from \`t3 up\`, or \`t3 serve\`). Inside t3tui, press ? for shortcuts.`);
	process.exit(0);
}

// The commit and nothing else, so scripts can compare it. Builds from before
// there was a build number check an update by this line alone, so it stays
// as it is and the number has a flag of its own.
if (process.argv.includes('--version')) {
	console.log(RELEASE?.commit ?? 'dev build');
	process.exit(0);
}
if (process.argv.includes('--build')) {
	console.log(RELEASE?.build ?? 'dev build');
	process.exit(0);
}

// What scripts/install.sh hands over to, once it has downloaded a release,
// checked its SHA-512 and unpacked it: this copy installs the archive it
// came from, with the installer /update uses (src/update/install.ts).
if (process.argv[2] === '--install-self') {
	const [artifact, target] = process.argv.slice(3);
	try {
		if (RELEASE === null) throw new Error('only a release build installs itself');
		if (process.argv.length !== 5 || !artifact || !target || !isAbsolute(artifact) || !isAbsolute(target)) throw new Error('usage: t3tui --install-self <archive> <where to install it>, both as full paths');
		await installSelf(artifact, target, RELEASE, platformOf(process.platform, process.arch), join(homedir(), '.local/bin/t3tui'), line => console.log(`install: ${line}`));
	} catch (error) {
		console.error(`install: ${(error as Error).message}`);
		process.exit(1);
	}
	process.exit(0);
}

const App = ({backend, session}: {backend: Backend; session: Session}) => {
	const {columns, rows} = useWindowSize();
	const {bus, dispatch, paste} = useMemo(createBus, []);
	const {exit} = useApp();
	useInput((input, key) => dispatch(input, key, exit));
	// Asks the terminal to mark pasted text, so a paste arrives whole here and
	// a line break inside it is never taken for Enter.
	usePaste(paste);
	if (columns < MIN_COLS || rows < MIN_ROWS) {
		return (
			<Box width={columns} height={rows} justifyContent="center" alignItems="center">
				<Text color={c.attention}>
					This window is {columns}×{rows}; t3tui needs at least {MIN_COLS}×{MIN_ROWS}.
				</Text>
			</Box>
		);
	}
	return (
		<KeyBusContext.Provider value={bus}>
			<BackendContext.Provider value={backend}>
				<Workspace width={columns} height={rows} session={session} />
			</BackendContext.Provider>
		</KeyBusContext.Provider>
	);
};

if (process.argv[2] === 'link') {
	const {link} = await import('./link.ts');
	await link();
	process.exit();
}

if (process.argv[2] === 'whereami') {
	const {whereami} = await import('./whereami.ts');
	try {
		await whereami();
		process.exit(0);
	} catch (error) {
		console.error(`t3tui whereami: ${(error as Error).message}`);
		process.exit(1);
	}
}

// The tools themselves (`t3tui agent-tools` with nothing after it) are a
// program of their own, which the launcher runs instead of this one.
if (process.argv[2] === 'agent-tools') {
	const to = process.argv[3];
	try {
		if (to !== 'on' && to !== 'off' && to !== 'status') throw new Error('usage: t3tui agent-tools on | off | status');
		const {switchTools} = await import('../desk/switch.ts');
		console.log(`t3tui agent-tools: ${await switchTools(to)}`);
		process.exit(0);
	} catch (error) {
		console.error(`t3tui agent-tools: ${(error as Error).message}`);
		process.exit(1);
	}
}

// What writes the pages (`t3tui pages run`) is one as well.
if (process.argv[2] === 'pages') {
	const to = process.argv[3];
	try {
		if (to !== 'on' && to !== 'off' && to !== 'status') throw new Error('usage: t3tui pages on | off | status');
		const platform = platformOf(process.platform, process.arch);
		const {switchPages} = await import('../pages/service.ts');
		console.log(`t3tui pages: ${await switchPages(to, platform.kind)}`);
		process.exit(0);
	} catch (error) {
		console.error(`t3tui pages: ${(error as Error).message}`);
		process.exit(1);
	}
}

if (process.argv[2] === 'update') {
	const {updateCommand} = await import('./update-command.ts');
	const platform = platformOf(process.platform, process.arch);
	try {
		process.exit(await updateCommand(process.argv.slice(3), RELEASE, platform, platform.targetOf(fileURLToPath(import.meta.url))));
	} catch (error) {
		console.error(`t3tui update: ${(error as Error).message}`);
		process.exit(1);
	}
}

// What a restart left for this start is taken before anything else can go
// wrong: the file holds unsent text and must not outlive the start it was
// written for. Files that no start picked up are removed here too.
if (RELEASE !== null && RESUME_FILE === null) throw new Error('this build of t3tui has to be started by its launcher (T3TUI_RESUME is not set)');
const resumeFile = RESUME_FILE === null ? null : requireResumeFile(RESUME_FILE, RESUME_DIR);
const resume = resumeFile === null ? null : takeResume(resumeFile, RESUME_DIR);
sweepResumes(RESUME_DIR, resumeFile, Date.now(), alive);

// A crash must never just make the window vanish. t3tui draws on the
// alternate screen, and anything printed there is wiped when the terminal
// leaves it. So a crash first unmounts Ink, which puts the terminal back and
// leaves the alternate screen; only then is the error printed on the normal
// screen and appended to LOG_FILE.
let app: Instance | undefined;
let crashed: Error | undefined;
const report = (error: unknown) => {
	const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
	process.stderr.write(`\nt3tui crashed: ${text}\n(also written to ${LOG_FILE})\n`);
	log(`t3tui crashed: ${text}\n`);
	process.exit(1);
};
const crash = (error: unknown) => {
	// A second error while Ink is unmounting goes straight to the report.
	if (!app || crashed) return report(crashed ?? error);
	crashed = error instanceof Error ? error : new Error(String(error));
	// Ink's public unmount() drops its error argument, so the exit below
	// resolves normally and reports `crashed` itself.
	app.unmount();
};
// Closing the window takes the terminal away under t3tui, and its next write
// fails with EIO (EPIPE over ssh). That is the end of the session, not a
// crash, and there is no screen left to report to. Any other error still crashes.
const TERMINAL_GONE = new Set(['EIO', 'EPIPE']);
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
	if (TERMINAL_GONE.has(error.code ?? '')) process.exit(0);
	crash(error);
});
process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

let backend: Backend;
try {
	backend = createT3Backend();
} catch (error) {
	console.error(`t3tui: ${(error as Error).message}`);
	process.exit(1);
}

// What t3tui exits with once Ink has unmounted.
let exitCode = 0;

// The t3tui app restarts whole, so a new build's window settings and key
// bindings take effect: once this window's process has gone, the app that is
// installed by then is opened and told where the state to restore is.
const reopenApp = (target: string, resumeFile: string) => {
	if (APP_PID === null || !/^[0-9]+$/.test(APP_PID)) throw new Error("the t3tui app didn't say which process its window is (T3TUI_APP_PID), so it can't be restarted from here");
	spawn('/bin/sh', ['-c', 'while kill -0 "$1" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open --env "T3TUI_RESUME=$2" "$3"', 'sh', APP_PID, resumeFile, target], {detached: true, stdio: 'ignore', cwd: '/', env: {PATH: '/usr/bin:/bin'}}).unref();
};

let release: Release | null = null;
// What couldn't be cleared up after the update before this start.
let leftover: string | null = null;
if (RELEASE !== null) {
	const platform = platformOf(process.platform, process.arch);
	const target = platform.targetOf(fileURLToPath(import.meta.url));
	// This build has started, so the copy it replaced can go. The new build
	// is running whether or not that works, so a failure is told on screen
	// once the workspace is up, not thrown.
	try {
		removeLeftovers(target, platform);
	} catch (error) {
		leftover = (error as Error).message;
		log(`couldn't clear up after an update: ${leftover}`);
	}
	const updater = createUpdater({manifestUrl: MANIFEST_URL, publicKey: UPDATE_PUBLIC_KEY, build: RELEASE, platform, target, log});
	updater.start();
	release = {
		updater,
		restart: state => {
			saveResume(resumeFile!, RESUME_DIR, state);
			// In a plain terminal the launcher starts t3tui again in place.
			if (DOCK) reopenApp(target, resumeFile!);
			else exitCode = RESTART_CODE;
			app!.unmount();
		},
		onRestartAsked,
		nightly: {
			offer: nightlyState(platform.kind, homedir()) === 'absent',
			install: () => installNightly(platform.kind),
			decline: async () => declineNightly(homedir()),
		},
	};
}
const session: Session = {resume, release, leftover};

// Raw mode goes on before Ink draws. Ink itself turns it on only after its
// first frame, and until then the terminal's driver would print each key and
// mouse report over that frame, where it stays until that line changes.
const stdin = mouseStdin(process.stdin, process.stdout);
// Ink turns raw mode off as it unmounts, and the mouse and focus reports with
// it. A crash before Ink is up, or while it unmounts, ends without that, and
// the shell would get the reports as junk text.
process.on('exit', () => process.stdout.write(DISABLE_REPORTS));
stdin.setRawMode(true);

app = render(<App backend={backend} session={session} />, {alternateScreen: true, incrementalRendering: true, exitOnCtrlC: false, stdin, kittyKeyboard: KITTY_KEYBOARD});
// An error thrown while drawing ends the app through Ink, which has left the
// alternate screen by the time this runs.
app.waitUntilExit().then(() => (crashed ? report(crashed) : process.exit(exitCode)), report);
