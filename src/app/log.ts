import {appendFileSync, mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// Where a crash is written down, so it can still be read after the window
// that showed it has closed, along with what is never shown on screen (an
// update check in the background that failed).
export const LOG_FILE = process.platform === 'darwin' ? join(homedir(), 'Library/Logs/t3tui.log') : join(homedir(), '.local/state/t3tui/t3tui.log');

export const log = (line: string) => {
	mkdirSync(dirname(LOG_FILE), {recursive: true});
	appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
};
