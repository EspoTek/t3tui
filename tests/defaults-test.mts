// Where a new thread starts: the settings file /settings writes, read back
// and refused when it is wrong, and newThreadStart's answer for every state
// the default machine can be in (connected, still connecting, not connected,
// not linked here) and every default project (the last opened one, No
// project, a named one, one that has gone), and newThreadModel's model and
// effort for each default model (the thread's own, one T3 offers, one it
// doesn't, an effort the model no longer has).
//   npx tsx tests/defaults-test.mts
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SettingsError, UNSET, parseSettings, readSettings, settingsText, writeSettings, type Settings} from '../src/app/settings.ts';
import {modelBlock} from '../src/t3/backend.ts';
import {newThreadMode, newThreadModel, newThreadStart} from '../src/ui/defaults.ts';
import type {Machine, ModelOffer, Project, Snapshot, Thread} from '../src/ui/model.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name: string, fn: () => unknown, says: string) => {
	try {
		fn();
		check(name, false, 'did not throw');
	} catch (e) {
		check(name, e instanceof SettingsError && (e as Error).message.includes(says), `threw ${(e as Error).message}`);
	}
};

// ---- the file ------------------------------------------------------------------

const F = '/x/settings.json';
same('parse: last and last', parseSettings('{"defaultMachine": "last", "defaultProject": "last"}', F), UNSET);
same('parse: a machine and No project', parseSettings('{"defaultMachine": "env-omarchy", "defaultProject": "none"}', F), {defaultMachine: {kind: 'machine', environmentId: 'env-omarchy'}, defaultProject: {kind: 'none'}, defaultMode: {kind: 'last'}, defaultModels: [{kind: 'last'}], settleModels: UNSET.settleModels});
same('parse: a machine and one of its projects', parseSettings('{"defaultMachine": "env-mini", "defaultProject": "p-t3tui"}', F), {defaultMachine: {kind: 'machine', environmentId: 'env-mini'}, defaultProject: {kind: 'project', projectId: 'p-t3tui'}, defaultMode: {kind: 'last'}, defaultModels: [{kind: 'last'}], settleModels: UNSET.settleModels});
const LL = '"defaultMachine": "last", "defaultProject": "last"';
same('parse: the last used model', parseSettings(`{${LL}, "defaultModel": "last"}`, F), UNSET);
same('parse: a model and its effort', parseSettings(`{${LL}, "defaultModel": {"instanceId": "claudeAgent", "model": "claude-opus-5-5", "effort": "high"}}`, F).defaultModels[0], {kind: 'model', instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'high'});
same('parse: a model with no effort levels', parseSettings(`{${LL}, "defaultModel": {"instanceId": "antigravity", "model": "gemini-4-neon", "effort": null}}`, F).defaultModels[0], {kind: 'model', instanceId: 'antigravity', model: 'gemini-4-neon', effort: null});
throws('parse: a model named by a string', () => parseSettings(`{${LL}, "defaultModel": "opus"}`, F), 'needs defaultModel as "last" or');
throws('parse: a model without its effort', () => parseSettings(`{${LL}, "defaultModel": {"instanceId": "claudeAgent", "model": "claude-opus-5-5"}}`, F), 'needs defaultModel as "last" or');
throws('parse: a model with something more', () => parseSettings(`{${LL}, "defaultModel": {"instanceId": "claudeAgent", "model": "claude-opus-5-5", "effort": "high", "mode": "auto"}}`, F), 'needs defaultModel as "last" or');
throws('parse: a model with an empty slug', () => parseSettings(`{${LL}, "defaultModel": {"instanceId": "claudeAgent", "model": "", "effort": "high"}}`, F), 'defaultModel.model');
throws('parse: an empty effort', () => parseSettings(`{${LL}, "defaultModel": {"instanceId": "claudeAgent", "model": "claude-opus-5-5", "effort": ""}}`, F), 'defaultModel.effort');
throws('parse: not JSON', () => parseSettings('{defaultMachine: last', F), `${F} isn't valid JSON`);
throws('parse: not an object', () => parseSettings('["last"]', F), 'should hold a JSON object');
throws('parse: a setting missing', () => parseSettings('{"defaultMachine": "last"}', F), 'needs defaultProject');
throws('parse: an empty setting', () => parseSettings('{"defaultMachine": "", "defaultProject": "last"}', F), 'needs defaultMachine');
throws('parse: a setting t3tui doesn’t know', () => parseSettings('{"defaultMachine": "last", "defaultProject": "last", "defaultColour": "x"}', F), 'defaultColour');
same('parse: a permission mode', parseSettings(`{${LL}, "defaultMode": "full-access"}`, F).defaultMode, {kind: 'mode', mode: 'full-access'});
same('parse: the last used mode, named', parseSettings(`{${LL}, "defaultMode": "last"}`, F), UNSET);
throws('parse: a mode that is no name', () => parseSettings(`{${LL}, "defaultMode": null}`, F), 'needs defaultMode');
throws('parse: a project without its machine', () => parseSettings('{"defaultMachine": "last", "defaultProject": "p-t3tui"}', F), 'has to name its machine');

const dir = mkdtempSync(join(tmpdir(), 't3tui-settings-'));
const file = join(dir, 'sub', 'settings.json');
same('read: no file is last and last', readSettings(file), UNSET);
const ours: Settings = {...UNSET, defaultMachine: {kind: 'machine', environmentId: 'env-omarchy'}, defaultProject: {kind: 'none'}, defaultModels: [{kind: 'model', instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'high'}]};
await writeSettings(ours, file);
same('write: read back as written', readSettings(file), ours);
same('write: as the file documents it', JSON.parse(readFileSync(file, 'utf8')), {defaultMachine: 'env-omarchy', defaultProject: 'none', defaultModels: [{instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'high'}], settleModels: [{instanceId: 'claudeAgent', model: 'haiku', effort: null}]});
same('write: leaves nothing else in the folder', readdirSync(join(dir, 'sub')), ['settings.json']);
check('write: the last used mode is left out, for a t3tui that doesn’t know the setting', !settingsText(ours).includes('defaultMode"'));
same('write: a mode you chose', JSON.parse(settingsText({...ours, defaultMode: {kind: 'mode', mode: 'auto'}})).defaultMode, 'auto');
for (const s of [UNSET, ours, {...ours, defaultMode: {kind: 'mode', mode: 'full-access'}} as Settings, {...UNSET, defaultMachine: {kind: 'machine', environmentId: 'e'}, defaultProject: {kind: 'project', projectId: 'p'}, defaultModels: [{kind: 'model', instanceId: 'i', model: 'm', effort: null}]} as Settings]) same(`text round trip: ${settingsText(s).replace(/\s+/g, ' ')}`, parseSettings(settingsText(s), F), s);
writeFileSync(file, '{"defaultMachine": "last"}');
throws('read: a broken file is refused, naming it', () => readSettings(file), file);
rmSync(dir, {recursive: true});
check('scratch folder removed', !existsSync(dir));

// ---- where a new thread starts --------------------------------------------------

const machine = (id: string, name: string, state: Partial<Machine> = {}): Machine => ({id, environmentId: `env-${name}`, name, local: false, online: true, connecting: false, listed: true, ...state});
const project = (id: string, machineId: string, lastUsedAt: number, scratch = false): Project => ({id, machineId, machineName: machineId, name: scratch ? 'No project' : id, path: `~/git/${id}`, root: `/git/${id}`, repo: null, lastUsedAt, scratch});
const thread = (id: string, machineId: string, projectId: string, updatedAt: number): Thread =>
	({id, machineId, machineName: machineId, projectId, projectName: projectId, title: id, provider: 'claude', model: 'x', effort: null, mode: 'auto', modeNext: null, providerInstanceId: 'c', runId: null, status: 'attention', reason: null, shelved: false, updatedAt, startedAt: null, branch: null, worktree: null, cwd: '/', pr: null}) as Thread;
const snapshot = (machines: Machine[], projects: Project[], machinesListed = true): Snapshot => ({connection: {state: 'ready', detail: null}, machines, machinesListed, projects, threads: [], details: {}, aside: null, usage: [], models: {}, modelless: {}, logins: {}, outputs: new Map(), repos: {}});

// This machine is the Mac mini; omarchy is linked to it.
const mini = machine('local', 'mini', {local: true});
const omarchy = machine('env-omarchy', 'omarchy');
const projects = [project('t3tui', 'local', 300), project('shop', 'local', 100), project('notes', 'env-omarchy', 200), project('scratch-o', 'env-omarchy', 50, true)];
const inT3tui = thread('a', 'local', 't3tui', 1000);
const onOmarchy: Settings = {defaultMachine: {kind: 'machine', environmentId: 'env-omarchy'}, defaultProject: {kind: 'none'}, defaultMode: {kind: 'last'}, defaultModels: [{kind: 'last'}], settleModels: UNSET.settleModels};
const at = (s: Settings, snap: Snapshot, from: Thread | null) => {
	const {start, missed} = newThreadStart(s, snap, from);
	return {start: start.kind === 'project' ? `project ${start.project.id}` : start.kind === 'scratch' ? `make No project on ${start.machine.name}` : start.kind === 'wait' ? `wait for ${start.machine}` : 'nothing', missed};
};
const snap = snapshot([mini, omarchy], projects);

same('last/last: the project of the thread you were in, as before', at(UNSET, snap, inT3tui), {start: 'project t3tui', missed: null});
same('last/last: with no thread, the project used last', at(UNSET, snap, null), {start: 'project t3tui', missed: null});
same('last/last: nothing when T3 has no projects', at(UNSET, snapshot([mini], []), null), {start: 'nothing', missed: null});
same('last/none: No project on the machine of the thread you were in', at({...UNSET, defaultProject: {kind: 'none'}}, snap, thread('b', 'env-omarchy', 'notes', 1)), {start: 'project scratch-o', missed: null});
same('last/none: made on this machine when it has none yet', at({...UNSET, defaultProject: {kind: 'none'}}, snap, inT3tui), {start: 'make No project on mini', missed: null});

same('omarchy/none: its No project, whatever thread you were in', at(onOmarchy, snap, inT3tui), {start: 'project scratch-o', missed: null});
same('omarchy/none: made there when it has none yet', at(onOmarchy, snapshot([mini, omarchy], projects.filter(p => !p.scratch)), inT3tui), {start: 'make No project on omarchy', missed: null});
same('omarchy/last: the thread you were in, when it is on omarchy', at({...onOmarchy, defaultProject: {kind: 'last'}}, snap, thread('b', 'env-omarchy', 'notes', 1)), {start: 'project notes', missed: null});
same('omarchy/last: otherwise the project used last on omarchy', at({...onOmarchy, defaultProject: {kind: 'last'}}, snap, inT3tui), {start: 'project notes', missed: null});
same('omarchy/last: No project on a machine with no projects', at({...onOmarchy, defaultProject: {kind: 'last'}}, snapshot([mini, omarchy], projects.filter(p => p.machineId === 'local')), inT3tui), {start: 'make No project on omarchy', missed: null});
same('omarchy/notes: the project named', at({...onOmarchy, defaultProject: {kind: 'project', projectId: 'notes'}}, snap, inT3tui), {start: 'project notes', missed: null});
same('omarchy/a project that has gone: where you worked, saying why', at({...onOmarchy, defaultProject: {kind: 'project', projectId: 'gone'}}, snap, inT3tui), {start: 'project t3tui', missed: {kind: 'gone', machine: 'omarchy'}});
same('a project of another machine with the same id is not taken', at({...onOmarchy, defaultProject: {kind: 'project', projectId: 't3tui'}}, snap, inT3tui), {start: 'project t3tui', missed: {kind: 'gone', machine: 'omarchy'}});

const asleep = snapshot([mini, machine('env-omarchy', 'omarchy', {online: false, listed: false})], projects.filter(p => p.machineId === 'local'));
same('not connected: waited for, not started where you worked', at(onOmarchy, asleep, inT3tui), {start: 'wait for omarchy', missed: null});
const dropped = snapshot([mini, machine('env-omarchy', 'omarchy', {online: false, connecting: true})], projects);
same('reconnecting after it dropped: waited for', at(onOmarchy, dropped, inT3tui), {start: 'wait for omarchy', missed: null});
const connecting = snapshot([mini, machine('env-omarchy', 'omarchy', {online: false, connecting: true, listed: false})], projects.filter(p => p.machineId === 'local'));
same('connecting: waited for, with no thread open', at(onOmarchy, connecting, null), {start: 'wait for omarchy', missed: null});
same('connecting: and from a thread', at(onOmarchy, connecting, inT3tui), {start: 'wait for omarchy', missed: null});
const arriving = snapshot([mini, machine('env-omarchy', 'omarchy', {listed: false})], projects.filter(p => p.machineId === 'local'));
same('connected, its projects on the way: waited for', at(onOmarchy, arriving, null), {start: 'wait for omarchy', missed: null});
same('before T3 has listed the machines: waited for', at(onOmarchy, snapshot([mini], projects, false), null), {start: 'wait for null', missed: null});
same('not linked to this machine: where you worked, saying so', at(onOmarchy, snapshot([mini], projects), inT3tui), {start: 'project t3tui', missed: {kind: 'unlinked'}});
same('the default is this machine itself', at({...UNSET, defaultMachine: {kind: 'machine', environmentId: 'env-mini'}, defaultProject: {kind: 'project', projectId: 'shop'}}, snap, thread('b', 'env-omarchy', 'notes', 1)), {start: 'project shop', missed: null});

// ---- the permission mode it starts in ----------------------------------------------

const bypassing = {...inT3tui, mode: 'full-access'} as Thread;
same('last: the mode of the thread you were in', newThreadMode(UNSET, bypassing), 'full-access');
same('last: the mode you chose there, while that thread still waits for it', newThreadMode(UNSET, {...inT3tui, modeNext: 'full-access'} as Thread), 'full-access');
same('last: auto with no thread', newThreadMode(UNSET, null), 'auto');
same('auto: whatever thread you were in', newThreadMode({...UNSET, defaultMode: {kind: 'mode', mode: 'auto'}}, bypassing), 'auto');

// ---- the model it starts with -----------------------------------------------------

const offer = (providerInstanceId: string, id: string, name: string, efforts: string[]): ModelOffer => ({provider: providerInstanceId === 'codex' ? 'codex' : 'claude', providerInstanceId, id, name, efforts, effortOption: efforts.length ? 'effort' : null, aliases: [], legacy: false});
const MODELS = [offer('claudeAgent', 'claude-fable-5-2', 'Fable 5.2', ['low', 'medium', 'high', 'max']), offer('claudeAgent', 'claude-opus-5-5', 'Opus 5.5', ['low', 'medium', 'high', 'xhigh', 'max']), offer('codex', 'gpt-6.1-sol', 'Sol 6.1', ['low', 'high', 'ultra'])];
const inSol = {...thread('s', 'local', 't3tui', 1), provider: 'codex', providerInstanceId: 'codex', model: 'Sol 6.1', effort: 'ultra'} as Thread;
const opusHigh: Settings = {...UNSET, defaultModels: [{kind: 'model', instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'high'}]};
const picked = (s: Settings, from: Thread | null, models = MODELS) => {
	const {pick, missed} = newThreadModel(s, models, from, projects[0]!);
	return {pick: pick && `${pick.model.name} ${pick.effort}`, missed};
};
same('last: the model and effort of the thread you were in, as before', picked(UNSET, inSol), {pick: 'Sol 6.1 ultra', missed: null});
same('last: with no thread, T3’s first model', picked(UNSET, null), {pick: 'Fable 5.2 null', missed: null});
same('last: none when T3 offers no models', picked(UNSET, null, []), {pick: null, missed: null});
same('opus high: whatever thread you were in', picked(opusHigh, inSol), {pick: 'Opus 5.5 high', missed: null});
same('opus high: with no thread', picked(opusHigh, null), {pick: 'Opus 5.5 high', missed: null});
same('a model T3 here doesn’t offer: the thread’s, saying why', picked(opusHigh, inSol, MODELS.filter(m => m.id !== 'claude-opus-5-5')), {pick: 'Sol 6.1 ultra', missed: {model: 'claude-opus-5-5 high', reason: 'missing'}});
same('the same slug from another agent is not taken', picked({...UNSET, defaultModels: [{kind: 'model', instanceId: 'antigravity', model: 'claude-opus-5-5', effort: 'high'}]}, inSol), {pick: 'Sol 6.1 ultra', missed: {model: 'claude-opus-5-5 high', reason: 'missing'}});
same('an effort the model no longer has: the thread’s, saying why', picked({...UNSET, defaultModels: [{kind: 'model', instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: 'ultra'}]}, inSol), {pick: 'Sol 6.1 ultra', missed: {model: 'Opus 5.5 ultra', reason: 'missing'}});
same('no effort: the model, with the agent’s own effort', picked({...UNSET, defaultModels: [{kind: 'model', instanceId: 'claudeAgent', model: 'claude-opus-5-5', effort: null}]}, inSol), {pick: 'Opus 5.5 null', missed: null});


const priority: Settings = {...UNSET, defaultModels: [...opusHigh.defaultModels, {kind: 'model', instanceId: 'codex', model: 'gpt-6.1-sol', effort: 'high'}, {kind: 'last'}]};
same('priority round trip with efforts and last', parseSettings(settingsText(priority), F), priority);
throws('no last for classifiers', () => parseSettings(`{${LL}, "settleModels": ["last"]}`, F), 'settleModels[0]');
throws('empty classifier list', () => parseSettings(`{${LL}, "settleModels": []}`, F), 'non-empty list');
throws('empty list', () => parseSettings(`{${LL}, "defaultModels": []}`, F), 'non-empty list');
throws('both formats', () => parseSettings(`{${LL}, "defaultModel": "last", "defaultModels": ["last"]}`, F), 'both');
throws('invalid second entry', () => parseSettings(`{${LL}, "defaultModels": ["last", {}]}`, F), 'defaultModels[1]');
same('first usable model wins', picked(priority, inSol).pick, 'Opus 5.5 high');
same('missing primary uses saved backup effort ahead of last and first', picked(priority, inSol, MODELS.filter(m => m.id !== 'claude-opus-5-5')).pick, 'Sol 6.1 high');
same('unavailable effort skips to the backup', picked(priority, inSol, MODELS.map(m => m.provider === 'claude' ? {...m, efforts: ['low']} : m)).pick, 'Sol 6.1 high');
same('no previous thread skips last in the list', picked({...UNSET, defaultModels: [...UNSET.defaultModels, ...priority.defaultModels]}, null).pick, 'Opus 5.5 high');
same('disabled in this project', newThreadModel(priority, MODELS, inSol, {...projects[0]!, disabledProviders: ['claudeAgent']}).pick?.model.id, 'gpt-6.1-sol');
const blocked = MODELS.map(m => ({...m, blocked: 'quota' as const}));
same('all exhausted, including last and first', picked(priority, inSol, blocked).pick, null);
same('third choice after two blocks', picked(priority, {...inSol, providerInstanceId: 'claudeAgent', model: 'Fable 5.2', effort: 'max'}, [MODELS[0]!, ...blocked.slice(1)]).pick, 'Fable 5.2 max');

// server.getConfig on 17 Dec 2026, varying percentages and time at the boundary.
const now = Date.parse('2026-12-17T08:00:00Z');
const weekly = {id: 'seven_day', kind: 'weekly', label: 'Weekly', usedPercent: 100, resetsAt: '2026-12-18T22:00:00.000Z'};
const fable = {...weekly, id: 'seven_day_fable', label: 'Weekly · Fable'};
const agent = {driver: 'claudeAgent', status: 'ready', auth: {status: 'authenticated'}} as const;
const opus = 'claude-opus-5-5';
const full = {...agent, usageLimits: {windows: [weekly]}};
same('full weekly limit', modelBlock(full, opus, now), 'quota');
same('weekly reset restores the primary', modelBlock(full, opus, Date.parse(weekly.resetsAt)), undefined);
same('99.9% is not exhausted', modelBlock({...agent, usageLimits: {windows: [{...weekly, usedPercent: 99.9}]}}, opus, now), undefined);
same('weekly Fable limit only affects Fable', [opus, 'claude-fable-5-2'].map(slug => modelBlock({...agent, usageLimits: {windows: [fable]}}, slug, now)), [undefined, 'quota']);
same('Antigravity buckets are separate', [opus, 'gemini-4-neon'].map(slug => modelBlock({...agent, driver: 'antigravity', usageLimits: {windows: [{...weekly, id: 'gemini-weekly'}]}}, slug, now)), [undefined, 'quota']);
same('a signed out agent still listing models', modelBlock({...agent, auth: {status: 'unauthenticated'}}, opus, now), 'signedOut');
same('agent error', modelBlock({...agent, status: 'error'}, opus, now), 'unavailable');
same('unknown auth with no quota report', modelBlock({...agent, auth: {status: 'unknown'}}, opus, now), undefined);

process.exit(failures ? 1 : 0);
