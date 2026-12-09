import {existsSync, readFileSync} from 'node:fs';
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// Where a new thread starts, chosen with /settings. It is kept in a file of
// its own, apart from the tokens and the history, so that it can be copied
// or synced to your other machines as it is: it names machines by the id T3
// knows each one by and projects by their T3 ids, which are the same from
// whichever machine t3tui runs on.
//
//   {"defaultMachine": "last" | "<environment id>", "defaultProject": "last" | "none" | "<project id>"}
//
// "last" is the machine you used last and the project you opened last, which
// is where t3tui starts a new thread when there is no file. "none" is T3's
// No project. A project is one of the default machine's, so naming a project
// needs a machine named too.
//
// T3TUI_SETTINGS names a different file (the tests use a scratch one).
export const SETTINGS_FILE = process.env['T3TUI_SETTINGS'] ?? join(homedir(), '.config', 't3tui', 'settings.json');

export type DefaultMachine = {kind: 'last'} | {kind: 'machine'; environmentId: string};
export type DefaultProject = {kind: 'last'} | {kind: 'none'} | {kind: 'project'; projectId: string};
export type Settings = {defaultMachine: DefaultMachine; defaultProject: DefaultProject};

// With no settings file, as before there were settings.
export const UNSET: Settings = {defaultMachine: {kind: 'last'}, defaultProject: {kind: 'last'}};

// A settings file t3tui can't use, with what is wrong with it.
export class SettingsError extends Error {}

const KEYS = ['defaultMachine', 'defaultProject'];

export const parseSettings = (text: string, file: string): Settings => {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		throw new SettingsError(`${file} isn't valid JSON (${(e as Error).message}); fix it or delete it`);
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SettingsError(`${file} should hold a JSON object with ${KEYS.join(' and ')}`);
	const o = raw as Record<string, unknown>;
	const unknown = Object.keys(o).filter(k => !KEYS.includes(k));
	if (unknown.length) throw new SettingsError(`${file} has settings t3tui doesn't know: ${unknown.join(', ')}`);
	for (const k of KEYS) if (typeof o[k] !== 'string' || !o[k]) throw new SettingsError(`${file} needs ${k} as a non-empty string`);
	const machine = o['defaultMachine'] as string;
	const project = o['defaultProject'] as string;
	const settings: Settings = {
		defaultMachine: machine === 'last' ? {kind: 'last'} : {kind: 'machine', environmentId: machine},
		defaultProject: project === 'last' ? {kind: 'last'} : project === 'none' ? {kind: 'none'} : {kind: 'project', projectId: project},
	};
	if (settings.defaultProject.kind === 'project' && settings.defaultMachine.kind === 'last') throw new SettingsError(`${file} names a project in defaultProject, so defaultMachine has to name its machine instead of "last"`);
	return settings;
};

export const settingsText = (s: Settings): string =>
	JSON.stringify(
		{
			defaultMachine: s.defaultMachine.kind === 'last' ? 'last' : s.defaultMachine.environmentId,
			defaultProject: s.defaultProject.kind === 'project' ? s.defaultProject.projectId : s.defaultProject.kind,
		},
		null,
		2,
	) + '\n';

// Read each time it is needed, so a change that arrives from another machine
// applies to the next new thread without a restart.
export const readSettings = (file = SETTINGS_FILE): Settings => (existsSync(file) ? parseSettings(readFileSync(file, 'utf8'), file) : UNSET);

// Written whole and moved into place, so nothing ever reads half a file.
export const writeSettings = async (s: Settings, file = SETTINGS_FILE): Promise<void> => {
	await mkdir(dirname(file), {recursive: true});
	const tmp = join(dirname(file), `.settings-${process.pid}.tmp`);
	await writeFile(tmp, settingsText(s));
	await rename(tmp, file);
};
