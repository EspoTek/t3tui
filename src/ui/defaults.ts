import type {DefaultModel, Settings} from '../app/settings.ts';
import type {Machine, ModelChoice, ModelOffer, ModellessAgent, Project, Snapshot, Thread} from './model.ts';

// Where a new thread starts, from the settings (see settings.ts): on the
// default machine, or the one you used last, in the default project, No
// project, or the project you opened last; and the permission mode, model and
// effort it starts with, the default ones or those of the thread you were in.

export type Start =
	| {kind: 'project'; project: Project}
	// The machine's No project, which T3 makes the first time it is asked for.
	| {kind: 'scratch'; machine: Machine}
	// The default machine isn't connected, or hasn't said what it has yet: the
	// thread starts there once it has. `machine` is null until T3 has listed
	// the machines, and with them its name.
	| {kind: 'wait'; machine: string | null}
	// T3 has no projects anywhere yet.
	| {kind: 'nothing'};

// Why the default couldn't be used, when the thread starts where you worked last instead.
export type Missed = {kind: 'unlinked'} | {kind: 'gone'; machine: string};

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

export const newThreadStart = (settings: Settings, snap: Snapshot, from: Thread | null): {start: Start; missed: Missed | null} => {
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
	// A machine that will never come is the one case that isn't waited for.
	if (!machine && snap.machinesListed) return {start: whereYouWorked(snap, from), missed: {kind: 'unlinked'}};
	if (!machine?.online || !machine.listed) return {start: {kind: 'wait', machine: machine?.name ?? null}, missed: null};
	if (defaultProject.kind === 'none') return {start: scratchOn(snap, machine), missed: null};
	if (defaultProject.kind === 'last') {
		const project = lastOpened(snap, from, machine.id);
		return {start: project ? {kind: 'project', project} : scratchOn(snap, machine), missed: null};
	}
	const project = snap.projects.find(p => p.id === defaultProject.projectId && p.machineId === machine.id);
	return project ? {start: {kind: 'project', project}, missed: null} : {start: whereYouWorked(snap, from), missed: {kind: 'gone', machine: machine.name}};
};

// The permission mode a new thread starts in: the default one, or the one you
// last chose for the thread you were in, which that thread may still wait for.
export const newThreadMode = (settings: Settings, from: Thread | null): string => (settings.defaultMode.kind === 'mode' ? settings.defaultMode.mode : (from?.modeNext ?? from?.mode ?? 'auto'));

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

export const samePreference = (a: DefaultModel, b: DefaultModel) =>
	a.kind === 'last' ? b.kind === 'last' : b.kind === 'model' && a.instanceId === b.instanceId && a.model === b.model && a.effort === b.effort;

// A local CLI uses its own sign-in, never a custom T3 provider instance.
export const canClassify = (m: ModelOffer) => ['claudeAgent', 'codex', 'antigravity'].includes(m.providerInstanceId);

export const defaultModelOf = (dm: DefaultModel, models: ModelOffer[]) =>
	dm.kind === 'model' ? models.find(m => m.providerInstanceId === dm.instanceId && (m.id === dm.model || m.aliases.includes(dm.model))) : undefined;

const previousModel = (models: ModelOffer[], from: Thread | null) =>
	from && models.find(m => m.name === from.model && m.providerInstanceId === from.providerInstanceId);

const modelOf = (models: ModelOffer[], from: Thread | null): ModelPick | null => {
	const model = previousModel(models, from);
	if (model) return {model, effort: from!.effort};
	return models[0] ? {model: models[0], effort: null} : null;
};

type ModelMiss = {model: string; reason: NonNullable<ModelOffer['blocked']> | 'missing'};
export const unavailable = (model: ModelOffer | null | undefined, effort: string | null, project?: Project): ModelMiss['reason'] | undefined => {
	if (!model || (effort !== null && !model.efforts.includes(effort))) return 'missing';
	if (project?.disabledProviders?.includes(model.providerInstanceId)) return 'unavailable';
	return model.blocked;
};

// Try every preference before falling back to the previous thread or T3's
// first usable model. A missing "last" mustn't preempt an explicit backup.
export const newThreadModel = (settings: Settings, models: ModelOffer[], from: Thread | null, project: Project): {pick: ModelPick | null; missed: ModelMiss | null} => {
	const previous = previousModel(models, from);
	let missed: ModelMiss | null = null;
	for (const dm of settings.defaultModels) {
		if (dm.kind === 'last' && !from) continue;
		const model = dm.kind === 'last' ? previous : defaultModelOf(dm, models);
		const effort = dm.kind === 'last' ? from!.effort : dm.effort;
		const reason = unavailable(model, effort, project);
		if (model && !reason) return {pick: {model, effort}, missed};
		const name = model?.name ?? (dm.kind === 'last' ? from!.model : dm.model);
		missed ??= {model: [name, effort].filter(Boolean).join(' '), reason: reason ?? 'missing'};
	}
	const usable = models.filter(m => !unavailable(m, null, project));
	const pick = modelOf(usable, from);
	if (pick?.effort && !pick.model.efforts.includes(pick.effort)) pick.effort = null;
	return {pick, missed};
};
