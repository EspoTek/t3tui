import {existsSync, readFileSync} from 'node:fs';
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

// Where a new thread starts, and the model it starts with, chosen with
// /settings. It is kept in a file of its own, apart from the tokens and the
// history, so that it can be copied or synced to your other machines as it
// is: it names machines by the id T3 knows each one by, projects by their T3
// ids, and a model as T3 names it in a thread's model selection (the agent
// instance and the model's slug), which are the same from whichever machine
// t3tui runs on.
//
//   {
//     "defaultMachine": "last" | "<environment id>",
//     "defaultProject": "last" | "none" | "<project id>",
//     "defaultMode": "full-access",
//     "defaultModels": [{"instanceId": "claudeAgent", "model": "claude-opus-5-5", "effort": "high"}, "last"],
//     "settleModels": [{"instanceId": "claudeAgent", "model": "haiku", "effort": null}]
//   }
//
// defaultMode is the permission mode new threads start in, by T3's name for
// it. It is left out for the mode of the thread you were in, which is also
// what a file from before there was such a setting means: a t3tui that old
// refuses a file with a setting it doesn't know, so one is only written once
// you have chosen a mode.
//
// "last" is the machine you used last, the project you opened last and the
// model and effort of the thread you were in, which is where and how t3tui
// starts a new thread when there is no file; a file from before there was a
// default model may leave defaultModel out, which is "last" too. "none" is
// T3's No project. A project is one of the default machine's, so naming a
// project needs a machine named too. `effort` is null for a model T3 offers
// no effort levels for, or to leave effort up to the agent. Settle checks
// use local agents only, historically Claude Code on its Haiku alias.
//
// T3TUI_SETTINGS names a different file (the tests use a scratch one).
export const SETTINGS_FILE = process.env['T3TUI_SETTINGS'] ?? join(homedir(), '.config', 't3tui', 'settings.json');

export type DefaultMachine = {kind: 'last'} | {kind: 'machine'; environmentId: string};
export type DefaultProject = {kind: 'last'} | {kind: 'none'} | {kind: 'project'; projectId: string};
export type DefaultMode = {kind: 'last'} | {kind: 'mode'; mode: string};
export type DefaultModel = {kind: 'last'} | {kind: 'model'; instanceId: string; model: string; effort: string | null};
export type ModelList = 'defaultModels' | 'settleModels';
export type Settings = {defaultMachine: DefaultMachine; defaultProject: DefaultProject; defaultMode: DefaultMode; defaultModels: DefaultModel[]; settleModels: DefaultModel[]};

// With no settings file, as before there were settings.
export const UNSET: Settings = {defaultMachine: {kind: 'last'}, defaultProject: {kind: 'last'}, defaultMode: {kind: 'last'}, defaultModels: [{kind: 'last'}], settleModels: [{kind: 'model', instanceId: 'claudeAgent', model: 'haiku', effort: null}]};

// A settings file t3tui can't use, with what is wrong with it.
export class SettingsError extends Error {}

const KEYS = ['defaultMachine', 'defaultProject'];
const MODEL_KEYS = ['instanceId', 'model', 'effort'];

const parseModel = (v: unknown, file: string, field: string): DefaultModel => {
	if (v === 'last') return {kind: 'last'};
	const shape = `${field} as "last" or {${MODEL_KEYS.map(k => `"${k}"`).join(', ')}}`;
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SettingsError(`${file} needs ${shape}`);
	const o = v as Record<string, unknown>;
	const keys = Object.keys(o);
	if (keys.length !== MODEL_KEYS.length || !MODEL_KEYS.every(k => keys.includes(k))) throw new SettingsError(`${file} needs ${shape}`);
	for (const k of ['instanceId', 'model']) if (typeof o[k] !== 'string' || !o[k]) throw new SettingsError(`${file} needs ${field}.${k} as a non-empty string`);
	if (o['effort'] !== null && (typeof o['effort'] !== 'string' || !o['effort'])) throw new SettingsError(`${file} needs ${field}.effort as a non-empty string, or null for a model with no effort levels`);
	return {kind: 'model', instanceId: o['instanceId'] as string, model: o['model'] as string, effort: o['effort'] as string | null};
};

// Older synced files have one defaultModel, or predate model preferences.
// Normalize them on input. Every save writes the ordered list.
const parseModels = (o: Record<string, unknown>, file: string, key: ModelList): DefaultModel[] => {
	if (key === 'defaultModels' && 'defaultModel' in o) {
		if (key in o) throw new SettingsError(`${file} has both defaultModels and defaultModel`);
		return [parseModel(o['defaultModel'], file, 'defaultModel')];
	}
	if (!(key in o)) return UNSET[key];
	const entries = o[key];
	if (!Array.isArray(entries) || !entries.length) throw new SettingsError(`${file} needs ${key} as a non-empty list`);
	return entries.map((entry, i) => {
		const field = `${key}[${i}]`;
		if (key === 'settleModels' && entry === 'last') throw new SettingsError(`${file} needs a specific model for ${field}`);
		return parseModel(entry, file, field);
	});
};

export const parseSettings = (text: string, file: string): Settings => {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		throw new SettingsError(`${file} isn't valid JSON (${(e as Error).message}); fix it or delete it`);
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SettingsError(`${file} should hold a JSON object with ${KEYS.join(' and ')}`);
	const o = raw as Record<string, unknown>;
	const unknown = Object.keys(o).filter(k => !KEYS.includes(k) && k !== 'defaultMode' && k !== 'defaultModel' && k !== 'defaultModels' && k !== 'settleModels');
	if (unknown.length) throw new SettingsError(`${file} has settings t3tui doesn't know: ${unknown.join(', ')}`);
	for (const k of KEYS) if (typeof o[k] !== 'string' || !o[k]) throw new SettingsError(`${file} needs ${k} as a non-empty string`);
	if ('defaultMode' in o && (typeof o['defaultMode'] !== 'string' || !o['defaultMode'])) throw new SettingsError(`${file} needs defaultMode as a non-empty string, or left out for the last used mode`);
	const mode = 'defaultMode' in o ? (o['defaultMode'] as string) : 'last';
	const machine = o['defaultMachine'] as string;
	const project = o['defaultProject'] as string;
	const settings: Settings = {
		defaultMachine: machine === 'last' ? {kind: 'last'} : {kind: 'machine', environmentId: machine},
		defaultProject: project === 'last' ? {kind: 'last'} : project === 'none' ? {kind: 'none'} : {kind: 'project', projectId: project},
		defaultMode: mode === 'last' ? {kind: 'last'} : {kind: 'mode', mode},
		defaultModels: parseModels(o, file, 'defaultModels'),
		settleModels: parseModels(o, file, 'settleModels'),
	};
	if (settings.defaultProject.kind === 'project' && settings.defaultMachine.kind === 'last') throw new SettingsError(`${file} names a project in defaultProject, so defaultMachine has to name its machine instead of "last"`);
	return settings;
};

const savedModel = (m: DefaultModel) => m.kind === 'last' ? 'last' : {instanceId: m.instanceId, model: m.model, effort: m.effort};

export const settingsText = (s: Settings): string =>
	JSON.stringify(
		{
			defaultMachine: s.defaultMachine.kind === 'last' ? 'last' : s.defaultMachine.environmentId,
			defaultProject: s.defaultProject.kind === 'project' ? s.defaultProject.projectId : s.defaultProject.kind,
			...(s.defaultMode.kind === 'last' ? {} : {defaultMode: s.defaultMode.mode}),
			defaultModels: s.defaultModels.map(savedModel),
			settleModels: s.settleModels.map(savedModel),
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
