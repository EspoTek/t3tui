import type {Settings} from '../app/settings.ts';
import type {Machine, ModelChoice, ModelOffer, ModellessAgent, Project, Snapshot, Thread} from './model.ts';

// Where a new thread starts, from the settings (see settings.ts): on the
// default machine, or the one you used last, in the default project, No
// project, or the project you opened last; and the model and effort it
// starts with, the default ones or those of the thread you were in.

export type Start =
	| {kind: 'project'; project: Project}
	// The machine's No project, which T3 makes the first time it is asked for.
	| {kind: 'scratch'; machine: Machine}
	// The default machine hasn't connected yet. Only when the new-thread screen
	// opens by itself at start-up; `machine` is null until t3tui knows its name.
	| {kind: 'wait'; machine: string | null}
	// T3 has no projects anywhere yet.
	| {kind: 'nothing'};

// Why the default couldn't be used, when the thread starts where you worked last instead.
export type Missed = {kind: 'offline'; machine: string} | {kind: 'unlinked'} | {kind: 'gone'; machine: string};

const latest = (projects: Project[]): Project | undefined => [...projects].sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];

// The project you opened last: the one of the thread you were in (`from`),
// or with none, the project used last; on `machine` only, when one is given.
const lastOpened = (snap: Snapshot, from: Thread | null, machine: string | null): Project | undefined =>
	(from && (machine === null || from.machineId === machine) ? snap.projects.find(p => p.id === from.projectId) : undefined) ?? latest(snap.projects.filter(p => machine === null || p.machineId === machine));

const scratchOn = (snap: Snapshot, machine: Machine): Start => {
	const scratch = snap.projects.find(p => p.machineId === machine.id && p.scratch);
	return scratch ? {kind: 'project', project: scratch} : {kind: 'scratch', machine};
};

// Last machine, last project: the project you opened last, as t3tui always did.
export const whereYouWorked = (snap: Snapshot, from: Thread | null): Start => {
	const project = lastOpened(snap, from, null);
	return project ? {kind: 'project', project} : {kind: 'nothing'};
};

export const newThreadStart = (settings: Settings, snap: Snapshot, from: Thread | null, canWait: boolean): {start: Start; missed: Missed | null} => {
	const {defaultMachine, defaultProject} = settings;
	if (defaultMachine.kind === 'last') {
		if (defaultProject.kind === 'last') return {start: whereYouWorked(snap, from), missed: null};
		// parseSettings refuses a project without its machine.
		if (defaultProject.kind === 'project') throw new Error('a default project needs a default machine');
		const id = from?.machineId ?? latest(snap.projects)?.machineId;
		const machine = snap.machines.find(m => (id === undefined ? m.local : m.id === id));
		if (!machine) throw new Error(`the machine of the thread you were in (${id}) isn't one t3tui knows`);
		return {start: scratchOn(snap, machine), missed: null};
	}
	const machine = snap.machines.find(m => m.environmentId === defaultMachine.environmentId);
	if (!machine?.online || !machine.listed) {
		// At start-up, a machine still connecting, or one t3tui doesn't know yet
		// because T3 hasn't listed the machines, is waited for.
		if (canWait && (machine ? !machine.listed && (machine.connecting || machine.online) : !snap.machinesListed)) return {start: {kind: 'wait', machine: machine?.name ?? null}, missed: null};
		return {start: whereYouWorked(snap, from), missed: machine ? {kind: 'offline', machine: machine.name} : {kind: 'unlinked'}};
	}
	if (defaultProject.kind === 'none') return {start: scratchOn(snap, machine), missed: null};
	if (defaultProject.kind === 'last') {
		const project = lastOpened(snap, from, machine.id);
		return {start: project ? {kind: 'project', project} : scratchOn(snap, machine), missed: null};
	}
	const project = snap.projects.find(p => p.id === defaultProject.projectId && p.machineId === machine.id);
	return project ? {start: {kind: 'project', project}, missed: null} : {start: whereYouWorked(snap, from), missed: {kind: 'gone', machine: machine.name}};
};

// ---- the model ------------------------------------------------------------------

export type ModelPick = {model: ModelChoice; effort: string | null};

// The models T3 on a machine offers, which are the ones a thread there can
// use. Null until that machine's config has arrived, as nothing is known
// about its models before then.
export const modelsOn = (snap: Snapshot, machineId: string): ModelOffer[] | null => snap.models[machineId] ?? null;

// The agents T3 on a machine offers no models for yet. Asked only once its
// models are known, which come from the same config.
export const modellessOn = (snap: Snapshot, machineId: string): ModellessAgent[] => {
	const agents = snap.modelless[machineId];
	if (!agents) throw new Error(`Machine ${machineId} has models listed but not its agents without models`);
	return agents;
};

// The models T3 on this machine offers, which /settings lists for the
// default model.
export const localModels = (snap: Snapshot): ModelOffer[] | null => {
	const local = snap.machines.find(m => m.local);
	if (!local) throw new Error('This machine is missing from the snapshot’s machines');
	return modelsOn(snap, local.id);
};

// The model and effort of the thread you were in, or with none (or a model T3
// no longer offers), T3's first model. Null when T3 offers no models.
export const modelOf = (models: ModelOffer[], from: Thread | null): ModelPick | null => {
	const model = (from && models.find(m => m.name === from.model && m.provider === from.provider)) ?? models[0];
	return model ? {model, effort: from?.effort ?? null} : null;
};

export const newThreadModel = (settings: Settings, models: ModelOffer[], from: Thread | null): {pick: ModelPick | null; missed: {model: string} | null} => {
	const dm = settings.defaultModel;
	if (dm.kind === 'last') return {pick: modelOf(models, from), missed: null};
	const model = models.find(m => m.providerInstanceId === dm.instanceId && m.id === dm.model);
	// A default effort the model no longer has is missed as the model is,
	// rather than swapped for another level without a word.
	if (model && (dm.effort === null || model.efforts.includes(dm.effort))) return {pick: {model, effort: dm.effort}, missed: null};
	return {pick: modelOf(models, from), missed: {model: [model?.name ?? dm.model, dm.effort].filter(Boolean).join(' ')}};
};
