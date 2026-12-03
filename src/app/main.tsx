// t3tui: a keyboard-driven terminal client for T3 Code servers.
// Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.

import {useMemo} from 'react';
import {Box, Text, render, useInput, useWindowSize} from 'ink';
import {KeyBusContext, createBus} from '../ui/keys.tsx';
import {BackendContext} from '../ui/backend.tsx';
import {Workspace} from '../ui/Workspace.tsx';
import {createT3Backend} from '../t3/backend.ts';
import {c} from '../ui/theme.ts';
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
	const {bus, dispatch} = useMemo(createBus, []);
	useInput((input, key) => dispatch(input, key));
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

let backend: Backend;
try {
	backend = createT3Backend();
} catch (error) {
	console.error(`t3tui: ${(error as Error).message}`);
	process.exit(1);
}
render(<App backend={backend} />, {alternateScreen: true, incrementalRendering: true});
