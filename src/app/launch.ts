// What the launcher and the app's window tell t3tui through the environment.
// Each is read here once, as t3tui starts, and then removed, so that nothing
// t3tui starts (shells, t3, claude) inherits it: T3TUI_RESUME names a file
// that can hold unsent text.

const take = (name: string): string | null => {
	const value = process.env[name];
	delete process.env[name];
	return value === undefined || value === '' ? null : value;
};

// The file a restart leaves its state in for the next copy (app/resume.ts).
// A release's launcher (scripts/launcher.sh) names it; a checkout run with
// tsx has none.
export const RESUME_FILE = take('T3TUI_RESUME');
// Whether this is the t3tui app's own window (dock/alacritty.toml sets it),
// where shortcuts are ⌘ keys.
export const DOCK = take('T3TUI_DOCK') === '1';
// The process of the app's window (dock/build-app.sh), which a restart
// waits to see gone before it reopens the app. Null outside the app.
export const APP_PID = take('T3TUI_APP_PID');
