// t3tui: a keyboard-driven terminal client for T3 Code servers.
// Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.

import {appendFileSync, mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {useMemo} from 'react';
import {Box, Text, render, useApp, useInput, usePaste, useWindowSize, type Instance} from 'ink';
import {KeyBusContext, createBus} from '../ui/keys.tsx';
import {BackendContext} from '../ui/backend.tsx';
import {Workspace} from '../ui/Workspace.tsx';
import {createT3Backend} from '../t3/backend.ts';
import {c} from '../ui/theme.ts';
import {DISABLE_MOUSE, ENABLE_MOUSE, mouseStdin} from '../ui/mouse.ts';
import type {Backend} from '../ui/model.ts';

const UNOFFICIAL = 'Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.';
const MIN_COLS = 80;
const MIN_ROWS = 20;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
	console.log(`t3tui: a terminal client for T3 Code servers
${UNOFFICIAL}

Usage: t3tui          open t3tui
       t3tui link     give t3tui a login on each linked machine (over ssh)

Needs a running T3 Code server on this machine (the desktop app, \`t3 serve\` or
the background service from \`t3 up\`). Inside t3tui, press ? for shortcuts.`);
	process.exit(0);
}

const App = ({backend}: {backend: Backend}) => {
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
				<Workspace width={columns} height={rows} />
			</BackendContext.Provider>
		</KeyBusContext.Provider>
	);
};

if (process.argv[2] === 'link') {
	const {link} = await import('./link.ts');
	await link();
	process.exit();
}

// Where a crash is written down, so it can still be read after the window
// that showed it has closed.
const CRASH_LOG = process.platform === 'darwin' ? join(homedir(), 'Library/Logs/t3tui.log') : join(homedir(), '.local/state/t3tui/t3tui.log');

// A crash must never just make the window vanish. t3tui draws on the
// alternate screen, and anything printed there is wiped when the terminal
// leaves it. So a crash first unmounts Ink, which puts the terminal back and
// leaves the alternate screen; only then is the error printed on the normal
// screen and appended to CRASH_LOG.
let app: Instance | undefined;
let crashed: Error | undefined;
const report = (error: unknown) => {
	const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
	process.stderr.write(`\nt3tui crashed: ${text}\n(also written to ${CRASH_LOG})\n`);
	mkdirSync(dirname(CRASH_LOG), {recursive: true});
	appendFileSync(CRASH_LOG, `${new Date().toISOString()} t3tui crashed: ${text}\n\n`);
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

// Mouse reporting stays on only while t3tui runs; the exit handler also runs
// after a crash, so the shell never gets wheel reports as junk text.
process.stdout.write(ENABLE_MOUSE);
process.on('exit', () => process.stdout.write(DISABLE_MOUSE));

app = render(<App backend={backend} />, {alternateScreen: true, incrementalRendering: true, exitOnCtrlC: false, stdin: mouseStdin(process.stdin)});
// An error thrown while drawing ends the app through Ink, which has left the
// alternate screen by the time this runs.
app.waitUntilExit().then(() => (crashed ? report(crashed) : process.exit(0)), report);
