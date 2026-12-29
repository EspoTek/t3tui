import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {KICKED_FOR_GOOD, windowName, type FoundRepo, type Machine, type ModelChoice, type ModelOffer, type ModellessAgent, type MovePlan, type MoveTarget, type Msg, type Project, type Snapshot, type Usage} from './model.ts';
import type {DefaultMachine, DefaultMode, DefaultModel, DefaultProject, Settings} from '../app/settings.ts';
import {ago, useBackend} from './backend.tsx';
import {backAt, kickChoices, timeIn, type KickChoice} from './kick.ts';
import {clock} from './pageRows.ts';
import {defaultModelOf, localModels} from './defaults.ts';
import {POPUP, isChord, isCtrl, isText, useEverySecond, useKeys, useTick} from './keys.tsx';
import {SPINNER} from './spinners.ts';
import {CELEBRATION_ROWS, type Celebration} from './celebrations/index.ts';
import {CelebrationPlayer} from './celebrations/Player.tsx';
import {bar, shortPath, Choice, Dialog, dialogChrome, fuzzy, matchRank, MODES, modeLook, pad, pctColor, SEARCH_BOX_ROWS, SearchBox, slug, trunc, windowAround, wrapText} from './ui.tsx';

// Every dialog opens at the bottom of the conversation in place of the input,
// as Claude Code's do, and gets at most `height` rows.
type Size = {width: number; height: number};
const DIALOG = POPUP;

// A one-line text field: typing appends, backspace deletes (a whole word with
// ⌥ or ctrl+w), ctrl+u clears.
export const useLine = (initial = '') => {
	const [value, setValue] = useState(initial);
	const handle = (input: string, key: Key) => {
		if ((key.backspace && (key.meta || key.ctrl)) || isCtrl(input, key, 'w')) {
			setValue(v => v.replace(/\S+\s*$/, ''));
			return true;
		}
		if (key.backspace || key.delete) {
			setValue(v => v.slice(0, -1));
			return true;
		}
		if (key.ctrl && input === 'u') {
			setValue('');
			return true;
		}
		if (isText(input, key)) {
			setValue(v => v + input);
			return true;
		}
		return false;
	};
	return {value, setValue, handle};
};

// ↑/↓ and ctrl+p/ctrl+n move through a list, as in Claude Code; so do k/j
// (`letters`) in a list that has no search box to type them into.
export const moveSel = (input: string, key: Key, sel: number, n: number, letters = false) => {
	if (key.upArrow || isCtrl(input, key, 'p') || (letters && input === 'k' && !key.ctrl && !key.meta)) return Math.max(0, sel - 1);
	if (key.downArrow || isCtrl(input, key, 'n') || (letters && input === 'j' && !key.ctrl && !key.meta)) return Math.min(Math.max(0, n - 1), sel + 1);
	return sel;
};

// A list of two-line entries (a label, then a grey line under it) with a blank
// row between them and grey group headings, the way /resume lays out sessions.
export type Entry = {key: string; group: string | null; label: string; detail: ReactNode};
export const EntryList = ({entries, sel, rows}: {entries: Entry[]; sel: number; rows: number}) => {
	// Each entry is three rows (label, detail, gap); a new group adds a heading.
	const per = 3;
	const view = windowAround(entries, sel, Math.max(1, Math.floor(rows / per) - 1));
	const out: ReactNode[] = [];
	let group: string | null | undefined;
	view.items.forEach((e, i) => {
		if (e.group !== group) {
			group = e.group;
			if (e.group) out.push(<Text key={`g-${e.key}`} color={c.muted}>{`  ${e.group}`}</Text>);
		}
		const selected = view.start + i === sel;
		out.push(
			<Box key={e.key} flexDirection="column" flexShrink={0} marginBottom={1}>
				<Choice selected={selected} label={e.label} />
				<Text color={c.muted} wrap="truncate-end">
					{'    '}
					{e.detail}
				</Text>
			</Box>,
		);
	});
	return <>{out}</>;
};

// ---------------------------------------------------------------- new thread

// What matches a search, the best match by name first, in the order given otherwise.
const byMatch = <T,>(q: string, items: T[], named: (t: T) => {name: string; path: string}): T[] =>
	items
		.filter(t => fuzzy(q, `${named(t).name} ${named(t).path}`))
		.map((t, i) => ({t, i, r: matchRank(q, named(t).name, named(t).path)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(e => e.t);

type Where = {kind: 'project'; project: Project} | {kind: 'found'; repo: FoundRepo} | {kind: 'none'} | {kind: 'create'} | {kind: 'github'};
// What the filter ranks: a T3 project or a repo found in ~/git.
type Listed = Extract<Where, {kind: 'project' | 'found'}>;
const named = (w: Listed) => (w.kind === 'project' ? w.project : w.repo);

// Which project a new thread is for, among one machine's: No project, making
// or cloning one, its T3 projects, then the repos in its ~/git that T3 hasn't
// got yet. Whether the thread gets a worktree, and its model, are chosen on
// the new-thread screen itself.
export const ProjectDialog = ({
	size,
	snapshot,
	machine,
	onPick,
	onFound,
	onScratch,
	onCreateProject,
	onImport,
	onClose,
}: {
	size: Size;
	snapshot: Snapshot;
	machine: Machine;
	onPick: (project: Project) => void;
	// A repo in ~/git, to be made a T3 project.
	onFound: (repo: FoundRepo) => void;
	// The machine's "No project".
	onScratch: () => void;
	onCreateProject: () => void;
	// Import from GitHub.
	onImport: () => void;
	onClose: () => void;
}) => {
	const backend = useBackend();
	const q = useLine();
	const [sel, setSel] = useState(0);
	// The list looks in ~/git again each time it opens.
	useEffect(() => backend.findRepos(machine.id), [backend, machine.id]);
	const scan = snapshot.repos[machine.id];
	// The T3 projects, most recently used first, then the ~/git repos by name;
	// what you type ranks them together, the best match first.
	const listed: Listed[] = [
		...snapshot.projects
			.filter(p => p.machineId === machine.id && !p.scratch)
			.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
			.map(p => ({kind: 'project' as const, project: p})),
		...(scan?.state === 'done' ? [...scan.repos].sort((a, b) => a.name.localeCompare(b.name)) : []).map(r => ({kind: 'found' as const, repo: r})),
	];
	const choices: Where[] = [
		...(fuzzy(q.value, copy.project.noProject) ? [{kind: 'none' as const}] : []),
		...(!q.value ? [{kind: 'create' as const}, {kind: 'github' as const}] : []),
		...byMatch(q.value, listed, named),
	];
	const s = Math.min(sel, Math.max(0, choices.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && choices[s]) {
			const ch = choices[s];
			if (ch.kind === 'create') return onCreateProject();
			if (ch.kind === 'github') return onImport();
			if (ch.kind === 'none') return onScratch();
			if (ch.kind === 'found') return onFound(ch.repo);
			return onPick(ch.project);
		}
		const next = moveSel(input, key, s, choices.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, DIALOG);
	const entry = (ch: Where): Entry => {
		switch (ch.kind) {
			case 'project':
				return {key: ch.project.id, group: null, label: ch.project.name, detail: <Text color={c.muted}>{`${shortPath(ch.project.path, size.width - 20)} ${g.dot} ${ago(ch.project.lastUsedAt)}`}</Text>};
			case 'found':
				return {key: `found-${ch.repo.root}`, group: null, label: ch.repo.name, detail: <Text color={c.muted}>{copy.project.found(ch.repo.path)}</Text>};
			case 'none':
				return {key: 'none', group: null, label: copy.project.noProject, detail: <Text color={c.muted}>{copy.project.noProjectHint}</Text>};
			case 'create':
				return {key: 'create', group: null, label: copy.project.newProject, detail: <Text color={c.muted}>{copy.project.newProjectHint(machine.name)}</Text>};
			case 'github':
				return {key: 'github', group: null, label: copy.project.github, detail: <Text color={c.muted}>{copy.project.githubHint(machine.name)}</Text>};
		}
	};
	// Under the search box while t3tui hasn't heard back from ~/git, or couldn't read it.
	const status = !scan ? {text: copy.project.looking(machine.name), color: c.muted} : scan.state === 'error' ? {text: copy.project.lookFailed(machine.name, scan.message), color: c.err} : null;
	const inner = size.width - 4;
	const subtitle = copy.project.subtitle(machine.name);
	const rows = size.height - dialogChrome(subtitle, size.width) - SEARCH_BOX_ROWS - 1;
	return (
		<Dialog width={size.width} title={copy.project.title} subtitle={subtitle} footer={copy.project.footer} gap={false}>
			<SearchBox value={q.value} placeholder={copy.project.search} width={inner} />
			<Text color={status?.color} wrap="truncate-end">
				{status ? `  ${status.text}` : ' '}
			</Text>
			<EntryList entries={choices.map(entry)} sel={s} rows={rows} />
		</Dialog>
	);
};

// ---------------------------------------------------------------- machine

// Which machine a new thread is for: any machine t3tui is connected to, this
// one first. Choosing one goes on to that machine's projects.
export const MachineDialog = ({size, snapshot, current, onPick, onClose}: {size: Size; snapshot: Snapshot; current: string; onPick: (machine: Machine) => void; onClose: () => void}) => {
	const machines = snapshot.machines.filter(m => m.online).sort((a, b) => Number(b.local) - Number(a.local));
	const [sel, setSel] = useState(() => Math.max(0, machines.findIndex(m => m.id === current)));
	const s = Math.min(sel, Math.max(0, machines.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && machines[s]) return onPick(machines[s]);
		setSel(moveSel(input, key, s, machines.length, true));
	}, DIALOG);
	const entries: Entry[] = machines.map(m => {
		const projects = snapshot.projects.filter(p => p.machineId === m.id && !p.scratch).length;
		return {key: m.id, group: null, label: m.name, detail: <Text color={c.muted}>{copy.machine.detail(m.local, projects)}</Text>};
	});
	const rows = size.height - dialogChrome(copy.machine.subtitle, size.width);
	return (
		<Dialog width={size.width} title={copy.machine.title} subtitle={copy.machine.subtitle} footer={copy.machine.footer}>
			{machines.length === 0 ? <Text color={c.err}>{copy.machine.none}</Text> : <EntryList entries={entries} sel={s} rows={rows} />}
		</Dialog>
	);
};

// ---------------------------------------------------------------- move

// What /move knows of where the thread can go: still asking T3, T3's answer,
// or why the thread can't be moved at all.
export type MoveList = {state: 'asking'} | {state: 'done'; targets: MoveTarget[]} | {state: 'error'; message: string};

// /move: the machines T3 can move the thread to, as T3 lists them, with the
// project the thread would join on each, or why it can't go there. A machine
// with several such projects goes on to a choice between them.
export const MoveDialog = ({size, machine, list, onMove, onClose}: {size: Size; machine: string; list: MoveList; onMove: (plan: MovePlan, to: string) => void; onClose: () => void}) => {
	const targets = list.state === 'done' ? list.targets : [];
	const [sel, setSel] = useState(0);
	const s = Math.min(sel, Math.max(0, targets.length - 1));
	// The machine whose projects are being chosen between, and the one chosen.
	const [picking, setPicking] = useState<Extract<MoveTarget, {kind: 'pick'}> | null>(null);
	const [pickSel, setPickSel] = useState(0);
	useKeys((input, key) => {
		if (picking) {
			if (key.escape) return setPicking(null);
			const choice = picking.choices[pickSel];
			if (key.return && choice) return onMove({machineId: picking.machineId, projectId: choice.projectId}, picking.name);
			return setPickSel(moveSel(input, key, pickSel, picking.choices.length, true));
		}
		if (key.escape) return onClose();
		const t = targets[s];
		if (key.return && t) {
			if (t.kind === 'into') return onMove({machineId: t.machineId, projectId: t.projectId}, t.name);
			if (t.kind === 'clone') return onMove({machineId: t.machineId, clone: t.repository}, t.name);
			if (t.kind === 'add') return onMove({machineId: t.machineId, add: t.repo, repository: t.repository}, t.name);
			if (t.kind === 'pick') return (setPicking(t), setPickSel(0));
			return;
		}
		setSel(moveSel(input, key, s, targets.length, true));
	}, DIALOG);
	if (picking) {
		const entries: Entry[] = picking.choices.map(p => ({key: p.projectId, group: null, label: p.projectName, detail: ''}));
		const rows = size.height - dialogChrome(copy.move.pickSubtitle, size.width);
		return (
			<Dialog width={size.width} title={copy.move.pickTitle(picking.name)} subtitle={copy.move.pickSubtitle} footer={copy.move.pickFooter}>
				<EntryList entries={entries} sel={pickSel} rows={rows} />
			</Dialog>
		);
	}
	const detail = (t: MoveTarget): ReactNode => {
		switch (t.kind) {
			case 'into':
				return <Text color={c.muted}>{copy.move.into(t.projectName)}</Text>;
			case 'pick':
				return <Text color={c.muted}>{copy.move.pick(t.choices.length)}</Text>;
			case 'clone':
				return <Text color={c.muted}>{copy.move.clone(t.repository)}</Text>;
			case 'add':
				return <Text color={c.muted}>{copy.move.add(t.repo.path)}</Text>;
			case 'blocked':
				return <Text color={c.err}>{t.why}</Text>;
		}
	};
	const subtitle = copy.move.subtitle(machine);
	const rows = size.height - dialogChrome(subtitle, size.width);
	return (
		<Dialog width={size.width} title={copy.move.title} subtitle={subtitle} footer={copy.move.footer}>
			{list.state === 'asking' ? (
				<Text color={c.muted}>{copy.move.asking}</Text>
			) : list.state === 'error' ? (
				<Text color={c.err}>{list.message}</Text>
			) : targets.length === 0 ? (
				<Text color={c.err}>{copy.move.none}</Text>
			) : (
				<EntryList entries={targets.map(t => ({key: t.name, group: null, label: t.name, detail: detail(t)}))} sel={s} rows={rows} />
			)}
		</Dialog>
	);
};

// ---------------------------------------------------------------- settings

// /settings: the machine and project new threads start on and the permission
// mode and model they start with (see settings.ts), each changed with a list
// of its own, which goes back to the panel.

// The default machine among those t3tui knows, when the setting names one.
export const defaultMachineOf = (s: Settings, snapshot: Snapshot): Machine | null => {
	const dm = s.defaultMachine;
	return dm.kind === 'machine' ? (snapshot.machines.find(m => m.environmentId === dm.environmentId) ?? null) : null;
};

// A setting as the panel shows it, with a grey note after it where one helps.
const machineShown = (s: Settings, snapshot: Snapshot): {text: string; note: string | null} => {
	if (s.defaultMachine.kind === 'last') return {text: copy.settings.lastMachine, note: null};
	const m = defaultMachineOf(s, snapshot);
	return m ? {text: m.name, note: m.online ? null : copy.settings.notConnected} : {text: copy.settings.unlinkedMachine, note: null};
};
const projectShown = (s: Settings, snapshot: Snapshot): {text: string; note: string | null} => {
	const dp = s.defaultProject;
	if (dp.kind === 'last') return {text: copy.settings.lastProject, note: null};
	if (dp.kind === 'none') return {text: copy.project.noProject, note: null};
	const project = snapshot.projects.find(p => p.id === dp.projectId);
	if (project) return {text: project.name, note: null};
	const m = defaultMachineOf(s, snapshot);
	return {text: m ? copy.settings.unknownProject(m.name, m.online && m.listed) : copy.settings.unlinkedProject, note: null};
};

const modeShown = (dm: DefaultMode): {text: string; note: string | null} => ({text: dm.kind === 'last' ? copy.settings.lastMode : (copy.settings.modes[dm.mode] ?? dm.mode), note: null});

const modelShown = (dm: DefaultModel, snapshot: Snapshot): {text: string; note: string | null} => {
	if (dm.kind === 'last') return {text: copy.settings.lastModel, note: null};
	const models = localModels(snapshot);
	const m = models && defaultModelOf(dm, models);
	const note = [dm.effort && copy.newThread.effort(dm.effort), dm.instanceId].filter(Boolean).join(' · ');
	return {text: m ? m.name : models ? copy.settings.unknownModel(dm.model) : dm.model, note};
};

// The machine, project and mode come first, then one row per preference and an
// extra row for appending a model. The cursor follows a model when moved.
export const MODEL_ROW = 3;
export const SettingsDialog = ({size, snapshot, settings, file, row, onRow, onEdit, onSave, onClose}: {
	size: Size;
	snapshot: Snapshot;
	settings: Settings;
	file: string;
	row: number;
	onRow: (row: number) => void;
	onEdit: () => void;
	onSave: (settings: Settings, row: number) => void;
	onClose: () => void;
}) => {
	const models = settings.defaultModels;
	const index = row - MODEL_ROW;
	const canMove = models.length > 1 && !!models[index];
	const rows = [
		{label: copy.settings.machine, ...machineShown(settings, snapshot)},
		{label: copy.settings.project, ...projectShown(settings, snapshot)},
		{label: copy.settings.mode, ...modeShown(settings.defaultMode)},
		...models.map((m, i) => ({label: copy.settings.modelRow(i), ...modelShown(m, snapshot)})),
		{label: '', text: copy.settings.addModel, note: null},
	];
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return onEdit();
		if (canMove && (key.leftArrow || key.rightArrow)) {
			const to = index + (key.leftArrow ? -1 : 1);
			if (!models[to]) return;
			const next = [...models];
			[next[index], next[to]] = [models[to]!, models[index]!];
			return onSave({...settings, defaultModels: next}, MODEL_ROW + to);
		}
		if (canMove && (key.delete || key.backspace || input === 'd')) {
			const next = models.toSpliced(index, 1);
			return onSave({...settings, defaultModels: next}, MODEL_ROW + Math.min(index, next.length - 1));
		}
		onRow(moveSel(input, key, row, rows.length, true));
	}, DIALOG);
	const labelWidth = Math.max(...rows.map(r => r.label.length)) + 3;
	const subtitle = copy.settings.subtitle(file);
	const view = windowAround(rows, row, Math.max(1, size.height - dialogChrome(subtitle, size.width)));
	return (
		<Dialog width={size.width} title={copy.settings.title} subtitle={subtitle} footer={canMove ? copy.settings.orderFooter : copy.settings.footer}>
			{view.items.map((r, i) => (
				<Text key={i + view.start} wrap="truncate-end">
					<Text color={c.accent}>{i + view.start === row ? `${g.prompt} ` : '  '}</Text>
					<Text color={c.muted}>{pad(r.label, labelWidth)}</Text>
					<Text color={i + view.start === row ? c.accent : undefined}>{r.text}</Text>
					{r.note ? <Text color={c.muted}>{` ${g.dot} ${r.note}`}</Text> : null}
				</Text>
			))}
		</Dialog>
	);
};

const sameMachine = (a: DefaultMachine, b: DefaultMachine) => (a.kind === 'last' ? b.kind === 'last' : b.kind === 'machine' && a.environmentId === b.environmentId);

// The last used machine, then every machine t3tui knows, connected or not,
// this one first. A machine is named by its T3 id, so one whose server
// hasn't said who it is yet isn't listed.
export const DefaultMachineDialog = ({size, snapshot, current, onPick, onClose}: {size: Size; snapshot: Snapshot; current: DefaultMachine; onPick: (machine: DefaultMachine) => void; onClose: () => void}) => {
	const machines = snapshot.machines.filter(m => m.environmentId !== null).sort((a, b) => Number(b.local) - Number(a.local));
	const choices: DefaultMachine[] = [{kind: 'last'}, ...machines.map(m => ({kind: 'machine' as const, environmentId: m.environmentId!}))];
	const [sel, setSel] = useState(() => Math.max(0, choices.findIndex(ch => sameMachine(ch, current))));
	const s = Math.min(sel, choices.length - 1);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return onPick(choices[s]!);
		setSel(moveSel(input, key, s, choices.length, true));
	}, DIALOG);
	const entries: Entry[] = [
		{key: 'last', group: null, label: copy.settings.lastMachine, detail: <Text color={c.muted}>{copy.settings.lastMachineHint}</Text>},
		...machines.map(m => {
			const projects = snapshot.projects.filter(p => p.machineId === m.id && !p.scratch).length;
			return {key: m.id, group: null, label: m.name, detail: <Text color={c.muted}>{m.online ? copy.machine.detail(m.local, projects) : copy.settings.notConnected}</Text>};
		}),
	];
	const rows = size.height - dialogChrome(copy.settings.machineSubtitle, size.width);
	return (
		<Dialog width={size.width} title={copy.settings.machineTitle} subtitle={copy.settings.machineSubtitle} footer={`↑↓ to choose · ${copy.settings.pickFooter}`}>
			<EntryList entries={entries} sel={s} rows={rows} />
		</Dialog>
	);
};

// The mode of the thread you were in, then T3's modes in the order Shift+Tab
// goes through them, each as the mode line shows it.
export const DefaultModeDialog = ({size, current, onPick, onClose}: {size: Size; current: DefaultMode; onPick: (mode: DefaultMode) => void; onClose: () => void}) => {
	const choices: DefaultMode[] = [{kind: 'last'}, ...MODES.map(mode => ({kind: 'mode' as const, mode}))];
	const [sel, setSel] = useState(() => Math.max(0, choices.findIndex(ch => (ch.kind === 'mode' ? current.kind === 'mode' && ch.mode === current.mode : current.kind === 'last'))));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return onPick(choices[sel]!);
		setSel(moveSel(input, key, sel, choices.length, true));
	}, DIALOG);
	const entries: Entry[] = choices.map(ch => {
		if (ch.kind === 'last') return {key: 'last', group: null, label: copy.settings.lastMode, detail: <Text color={c.muted}>{copy.settings.lastModeHint}</Text>};
		const look = modeLook(ch.mode);
		return {key: ch.mode, group: null, label: copy.settings.modes[ch.mode]!, detail: <Text color={look.color}>{look.text}</Text>};
	});
	const rows = size.height - dialogChrome(copy.settings.modeSubtitle, size.width);
	return (
		<Dialog width={size.width} title={copy.settings.mode} subtitle={copy.settings.modeSubtitle} footer={`↑↓ to choose · ${copy.settings.pickFooter}`}>
			<EntryList entries={entries} sel={sel} rows={rows} />
		</Dialog>
	);
};

type ProjectPick = {kind: 'last'} | {kind: 'none'} | {kind: 'project'; project: Project};

// The last opened project, No project, then the default machine's T3
// projects, most recently used first. Its projects can be chosen only while
// it is connected, and only once a machine is the default.
export const DefaultProjectDialog = ({size, snapshot, machine, current, onPick, onClose}: {size: Size; snapshot: Snapshot; machine: Machine | null; current: DefaultProject; onPick: (project: DefaultProject) => void; onClose: () => void}) => {
	const q = useLine();
	const listable = !!machine && machine.online && machine.listed;
	const projects = listable ? snapshot.projects.filter(p => p.machineId === machine.id && !p.scratch).sort((a, b) => b.lastUsedAt - a.lastUsedAt) : [];
	const choices: ProjectPick[] = [
		...(fuzzy(q.value, copy.settings.lastProject) ? [{kind: 'last' as const}] : []),
		...(fuzzy(q.value, copy.project.noProject) ? [{kind: 'none' as const}] : []),
		...byMatch(q.value, projects, p => p).map(project => ({kind: 'project' as const, project})),
	];
	const [sel, setSel] = useState(() => Math.max(0, choices.findIndex(ch => ch.kind === current.kind && (ch.kind !== 'project' || (current.kind === 'project' && ch.project.id === current.projectId)))));
	const s = Math.min(sel, Math.max(0, choices.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && choices[s]) {
			const ch = choices[s];
			return onPick(ch.kind === 'project' ? {kind: 'project', projectId: ch.project.id} : ch);
		}
		const next = moveSel(input, key, s, choices.length);
		if (next !== s) return setSel(next);
		if (listable && q.handle(input, key)) setSel(0);
	}, DIALOG);
	const entry = (ch: ProjectPick): Entry => {
		switch (ch.kind) {
			case 'last':
				return {key: 'last', group: null, label: copy.settings.lastProject, detail: <Text color={c.muted}>{copy.settings.lastProjectHint(machine?.name ?? null)}</Text>};
			case 'none':
				return {key: 'none', group: null, label: copy.project.noProject, detail: <Text color={c.muted}>{copy.project.noProjectHint}</Text>};
			case 'project':
				return {key: ch.project.id, group: null, label: ch.project.name, detail: <Text color={c.muted}>{`${shortPath(ch.project.path, size.width - 20)} ${g.dot} ${ago(ch.project.lastUsedAt)}`}</Text>};
		}
	};
	const status = !machine ? copy.settings.needMachine : !listable ? copy.settings.offline(machine.name) : null;
	const subtitle = copy.settings.projectSubtitle(machine?.name ?? null);
	const rows = size.height - dialogChrome(subtitle, size.width) - (listable ? SEARCH_BOX_ROWS : 0) - 1;
	return (
		<Dialog width={size.width} title={copy.settings.projectTitle} subtitle={subtitle} footer={listable ? `Type to filter · ${copy.settings.pickFooter}` : `↑↓ to choose · ${copy.settings.pickFooter}`} gap={false}>
			{listable ? <SearchBox value={q.value} placeholder={copy.settings.search} width={size.width - 4} /> : null}
			<Text color={c.muted} wrap="truncate-end">
				{status ? `  ${status}` : ' '}
			</Text>
			<EntryList entries={choices.map(entry)} sel={s} rows={rows} />
		</Dialog>
	);
};

// ---------------------------------------------------------------- rewind

export const RewindDialog = ({size, messages, worktree, onRewind, onClose}: {size: Size; messages: Msg[]; worktree: boolean; onRewind: (userMessageId: string) => void; onClose: () => void}) => {
	const prompts = messages.filter((m): m is Extract<Msg, {kind: 'user'}> => m.kind === 'user');
	const [sel, setSel] = useState(Math.max(0, prompts.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && prompts[sel]) return onRewind(prompts[sel].id);
		setSel(moveSel(input, key, sel, prompts.length, true));
	}, DIALOG);
	const subtitle = copy.rewind.subtitle(worktree);
	const rows = size.height - dialogChrome(subtitle, size.width);
	const entries: Entry[] = prompts.map(m => ({key: m.id, group: null, label: trunc(m.text.replace(/\s+/g, ' '), size.width - 8), detail: <Text color={c.muted}>{ago(m.at)}</Text>}));
	return (
		<Dialog width={size.width} title={copy.rewind.title} subtitle={subtitle} footer={copy.rewind.footer}>
			{prompts.length === 0 ? <Text color={c.muted}>{copy.rewind.none}</Text> : <EntryList entries={entries} sel={sel} rows={rows} />}
		</Dialog>
	);
};

// ---------------------------------------------------------------- kick

// When a kicked thread comes back: one of a few times, or one you type, which is shown as
// it was understood before Enter takes it.
export const KickDialog = ({size, thread, onPick, onClose}: {size: Size; thread: string; onPick: (until: number) => void; onClose: () => void}) => {
	const q = useLine();
	const [sel, setSel] = useState(0);
	useTick(30_000, true);
	const now = Date.now();
	const read = q.value.trim() ? timeIn(q.value, now) : null;
	const choices: KickChoice[] = !read ? kickChoices(now) : 'at' in read ? [{key: 'typed', label: copy.kick.typed(backAt(read.at, now)), until: read.at}] : [];
	const s = Math.min(sel, Math.max(0, choices.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return choices[s] && onPick(choices[s].until);
		const next = moveSel(input, key, s, choices.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, DIALOG);
	const day = (until: number) => new Date(until).toLocaleDateString('en-AU', {weekday: 'long', day: 'numeric', month: 'long'});
	const entries: Entry[] = choices.map(x => ({
		key: x.key,
		group: null,
		label: x.label,
		detail: x.until >= KICKED_FOR_GOOD ? copy.kick.forGoodHint : `${day(x.until)}, ${clock(x.until)}`,
	}));
	const rows = size.height - dialogChrome(thread, size.width) - SEARCH_BOX_ROWS - 1;
	return (
		<Dialog width={size.width} title={copy.kick.title} subtitle={thread} footer={copy.kick.footer} gap={false}>
			<SearchBox value={q.value} placeholder={copy.kick.search} width={size.width - 4} />
			<Text color={c.muted}>{read && 'problem' in read ? `  ${copy.kick[read.problem]}` : ' '}</Text>
			<EntryList entries={entries} sel={s} rows={rows} />
		</Dialog>
	);
};

// ---------------------------------------------------------------- settling a thread

// Settling is one modal run (see toggleSettle in Workspace): the question for a thread
// that isn't finished, a panel while T3 settles it, then a celebration once it has. Each
// takes the keyboard until it is done, in place of the input or under the search screen.

const elapsedText = (since: number) => `${Math.max(0, Math.floor((Date.now() - since) / 1000))}s`;
// While T3 settles it, which can't be cancelled.
export const settlingRows = (thread: string, width: number) => dialogChrome(thread, width) + 1;
export const SettlingPanel = ({width, thread, since}: {width: number; thread: string; since: number}) => {
	useEverySecond();
	useKeys(() => {}, DIALOG);
	return (
		<Dialog width={width} title={copy.settleCheck.settlingTitle} subtitle={thread}>
			<Text>
				<Text color={c.claude}>{`  ${SPINNER.star}`}</Text>
				<Text color={c.shimmer}>{` ${copy.settleCheck.settling}`}</Text>
				<Text color={c.muted}>{` (${elapsedText(since)})`}</Text>
			</Text>
		</Dialog>
	);
};

// Asked before settling a thread whose work isn't finished by its page,
// with what is still open, or why t3tui can't tell (`known` false). "No" is chosen to
// begin with, so an Enter alone settles nothing, and "Yes, settle it" ends in a
// celebration. ⌘S again settles it without one.
const WHY_ROWS = 6;
const whyLines = (why: string, width: number): string[] => {
	const lines = wrapText(why, width - 6);
	return lines.length <= WHY_ROWS ? lines : [...lines.slice(0, WHY_ROWS - 1), trunc(lines.slice(WHY_ROWS - 1).join(' '), width - 6)];
};
// The rows the dialog takes: its chrome, the reason, a blank row and the two choices.
export const settleDialogRows = (thread: string, why: string, width: number) => dialogChrome(thread, width) + whyLines(why, width).length + 1 + 2;
export const SettleDialog = ({width, thread, known, why, onSettle, onQuickSettle, onClose}: {width: number; thread: string; known: boolean; why: string; onSettle: () => void; onQuickSettle: () => void; onClose: () => void}) => {
	const [sel, setSel] = useState(0);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return sel === 1 ? onSettle() : onClose();
		if (isChord(key) && input.toLowerCase() === 's') return onQuickSettle();
		setSel(moveSel(input, key, sel, 2, true));
	}, DIALOG);
	return (
		<Dialog width={width} title={known ? copy.settleCheck.title : copy.settleCheck.unknownTitle} subtitle={thread} footer={copy.settleCheck.footer}>
			{whyLines(why, width).map((l, i) => (
				<Text key={i}>{`  ${l}`}</Text>
			))}
			<Text> </Text>
			<Choice selected={sel === 0} label={copy.settleCheck.keep} />
			<Choice selected={sel === 1} label={copy.settleCheck.settle} />
		</Dialog>
	);
};

// Asked as t3tui starts, while the nightly update (update/nightly.ts) is
// neither installed nor declined. "Yes" is chosen to begin with. Esc decides
// nothing, and the question comes back the next time t3tui starts.
export const NightlyDialog = ({width, onInstall, onDecline, onClose}: {width: number; onInstall: () => void; onDecline: () => void; onClose: () => void}) => {
	const [sel, setSel] = useState(0);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return sel === 0 ? onInstall() : onDecline();
		if (input === '1') return onInstall();
		if (input === '2') return onDecline();
		setSel(moveSel(input, key, sel, 2, true));
	}, DIALOG);
	return (
		<Dialog width={width} title={copy.nightly.title} footer={copy.nightly.footer}>
			{wrapText(copy.nightly.body, width - 6).map((l, i) => (
				<Text key={i}>{`  ${l}`}</Text>
			))}
			<Text> </Text>
			<Choice selected={sel === 0} number={1} label={copy.nightly.install} />
			<Choice selected={sel === 1} number={2} label={copy.nightly.decline} />
		</Dialog>
	);
};

// Celebration over a rule, and what was settled under it, for a couple of
// seconds; any key ends it sooner.
export const settledRows = () => 1 + CELEBRATION_ROWS + 1;
export const SettledPanel = ({width, threadId, thread, celebration, onDone}: {width: number; threadId: string; thread: string; celebration: Celebration; onDone: () => void}) => {
	useKeys(() => onDone(), DIALOG);
	return (
		<Box flexDirection="column" width={width} flexShrink={0}>
			<Text color={c.settled}>{g.edge.repeat(width)}</Text>
			<CelebrationPlayer celebration={celebration} seed={threadId} width={width} onDone={onDone} />
			<Text color={c.settled} bold wrap="truncate-end">{`  ${g.settled} ${copy.toasts.settled(thread)}`}</Text>
		</Box>
	);
};

// ---------------------------------------------------------------- usage on the model picker

// How much of each limit a service has used, on its heading in the model picker.
// A model group with more than one window (Antigravity's Gemini, and Claude
// and GPT) is named once, in front of them: "Gemini 5h ▓░ 7%   7d ▓▓ 99%",
// which keeps both of Antigravity's groups on a heading of usual width.
const UsageWindows = ({windows}: {windows: Usage[number]['windows']}) => (
	<>
		{windows.map((w, i) => {
			const shared = w.model !== null && windows.filter(x => x.model === w.model).length > 1;
			const name = shared ? (windows[i - 1]?.model === w.model ? w.label : `${w.model} ${w.label}`) : windowName(w);
			return (
				<Text key={windowName(w)}>
					<Text color={c.muted}>{`${name} `}</Text>
					<Text color={pctColor(w.usedPct)}>{bar(w.usedPct, 8)}</Text>
					<Text color={pctColor(w.usedPct)}>{` ${w.usedPct}%   `}</Text>
				</Text>
			);
		})}
	</>
);

// ---------------------------------------------------------------- model

const providerName: Record<string, string> = {claude: 'Claude', codex: 'Codex', agy: 'Antigravity', other: 'Other'};

// The effort you have chosen, and where it was in its model's levels. Models
// have different levels (only some Codex models go up to ultra, some Claude
// models skip xhigh), so another model shows the same level if it has it, and
// otherwise the level in the same place in its own list, or its top one.
export type PickedEffort = {level: string | null; index: number};
export const effortFor = (levels: string[], picked: PickedEffort): string | null =>
	!levels.length ? null : picked.level && levels.includes(picked.level) ? picked.level : levels[Math.min(picked.index, levels.length - 1)]!;

// Claude Code's /model list, numbered, with the current model ticked and the
// effort adjusted with ←/→ underneath. Models are grouped by service, and each
// service's heading carries its usage, so you can see the headroom first.
// /settings' default model adds `last` above them (the thread's own model),
// which is at index -1, and has a title and footer of its own.
// An agent with no models yet (Antigravity until agy has been asked for them)
// is listed under the others with what T3 says about it. As it opens, the
// dialog asks T3 to look at its list of models again, as T3's own picker
// does, and `r` has every agent on the machine list its models again.
// An agent's older models (Claude Opus 4.8 once Opus 5.5 is out, which T3
// marks legacy) wait behind one row at the end of its list, as in T3's own
// picker, so they don't push the other services and their usage out of view.
// Enter on that row shows them, and they are shown from the start when the
// current model is one of them.
const modelKey = (m: ModelChoice) => `${m.providerInstanceId}/${m.id}`;
// What the dialog lists under the services: a model, or the row that shows an
// agent's older models.
type Pickable = {kind: 'model'; m: ModelOffer} | {kind: 'older'; providerInstanceId: string; count: number};
const pickableKey = (p: Pickable) => (p.kind === 'model' ? modelKey(p.m) : `older/${p.providerInstanceId}`);
const pickables = (models: ModelOffer[], opened: Set<string>): Pickable[] =>
	models.flatMap((m, i): Pickable[] => {
		if (!m.legacy || opened.has(m.providerInstanceId)) return [{kind: 'model', m}];
		// The first of an agent's folded models stands for all of them.
		if (models[i - 1]?.legacy && models[i - 1]!.providerInstanceId === m.providerInstanceId) return [];
		return [{kind: 'older', providerInstanceId: m.providerInstanceId, count: models.filter(x => x.legacy && x.providerInstanceId === m.providerInstanceId).length}];
	});
type Refresh = {state: 'idle'} | {state: 'running'; since: number} | {state: 'done'} | {state: 'failed'; message: string};
export const ModelDialog = ({
	size,
	machineId,
	models,
	modelless,
	usage,
	currentModel,
	currentEffort,
	onPick,
	onClose,
	last = null,
	title = copy.model.title,
	subtitle = copy.model.subtitle,
	footer = copy.model.footer,
}: {
	size: Size;
	// The machine whose models these are.
	machineId: string;
	models: ModelOffer[];
	modelless: ModellessAgent[];
	usage: Usage;
	currentModel: ModelChoice | null;
	currentEffort: string | null;
	onPick: (m: ModelChoice, effort: string | null) => void;
	onClose: () => void;
	last?: {current: boolean; label: string; hint: string; onPick: () => void} | null;
	title?: string;
	subtitle?: string;
	footer?: string;
}) => {
	const first = last ? -1 : 0;
	const isCurrent = (m: ModelChoice) => currentModel !== null && modelKey(m) === modelKey(currentModel);
	// The agents whose older models are shown.
	const [opened, setOpened] = useState(() => new Set(models.filter(x => x.legacy && isCurrent(x)).map(x => x.providerInstanceId)));
	const items = pickables(models, opened);
	const [sel, setSel] = useState(() => {
		const i = items.findIndex(p => p.kind === 'model' && isCurrent(p.m));
		return i < 0 ? first : i;
	});
	const at = items[sel];
	const m = at?.kind === 'model' ? at.m : undefined;
	const [picked, setPicked] = useState((): PickedEffort => {
		const index = m?.efforts.indexOf(currentEffort ?? '') ?? -1;
		return index < 0 ? {level: null, index: 0} : {level: currentEffort, index};
	});
	// The numbers 1–9 go to the models in the order they are listed.
	const numbered = items.flatMap((p, i) => (p.kind === 'model' ? [i] : []));
	const effort = m ? effortFor(m.efforts, picked) : null;
	const backend = useBackend();
	const [refresh, setRefresh] = useState<Refresh>({state: 'idle'});
	const failed = (e: Error) => setRefresh({state: 'failed', message: e.message});
	// The spinner the settle check and a working agent show, while a refresh runs.
	useEverySecond(refresh.state === 'running');
	useEffect(() => void backend.refreshModelCatalog(machineId).catch(failed), [backend, machineId]);
	// A refresh can add models above the chosen one, so the choice follows the
	// model rather than its place in the list: it is noted when the choice
	// moves, and not when the list under it changes.
	// Showing an agent's older models puts the first of them where the row
	// that showed them was, which is then the choice.
	const chosen = useRef(at ? pickableKey(at) : null);
	useEffect(() => {
		if (at) chosen.current = pickableKey(at);
	}, [sel, opened]);
	useEffect(() => {
		const i = items.findIndex(x => pickableKey(x) === chosen.current);
		if (i >= 0 && i !== sel) setSel(i);
	}, [models]);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (input === 'r' && !key.ctrl && !key.meta && refresh.state !== 'running') {
			setRefresh({state: 'running', since: Date.now()});
			return void backend.refreshModels(machineId).then(() => setRefresh({state: 'done'}), failed);
		}
		if (key.return && sel === -1 && last) return last.onPick();
		if (key.return && at?.kind === 'older') return setOpened(new Set([...opened, at.providerInstanceId]));
		if (key.return && m) return onPick(m, effort);
		if (/^[1-9]$/.test(input) && numbered[Number(input) - 1] !== undefined) return setSel(numbered[Number(input) - 1]!);
		if ((key.leftArrow || key.rightArrow) && m?.efforts.length) {
			const index = Math.max(0, Math.min(m.efforts.length - 1, m.efforts.indexOf(effort!) + (key.rightArrow ? 1 : -1)));
			return setPicked({level: m.efforts[index]!, index});
		}
		setSel(moveSel(input, key, sel - first, items.length - first, true) + first);
	}, DIALOG);

	// A pickable row's `index` is its place in `items`.
	type Row = {kind: 'last'; key: string} | {kind: 'service'; key: string; label: string; windows: Usage[number]['windows'] | null} | {kind: 'pickable'; key: string; index: number} | {kind: 'note'; key: string; text: string};
	const rows: Row[] = last ? [{kind: 'last', key: 'last'}] : [];
	const service = (x: {provider: ModelChoice['provider']; providerInstanceId: string}): Row => {
		const u = usage.find(u => u.provider === x.provider);
		return {kind: 'service', key: `svc-${x.providerInstanceId}`, label: u?.label ?? providerName[x.provider] ?? x.provider, windows: u?.windows ?? null};
	};
	const instanceOf = (p: Pickable) => (p.kind === 'model' ? p.m.providerInstanceId : p.providerInstanceId);
	items.forEach((x, i) => {
		if (i === 0 || instanceOf(items[i - 1]!) !== instanceOf(x)) rows.push(service(x.kind === 'model' ? x.m : models.find(m => m.providerInstanceId === x.providerInstanceId)!));
		rows.push({kind: 'pickable', key: pickableKey(x), index: i});
	});
	for (const a of modelless) rows.push(service(a), ...wrapText(copy.model.modelless(a.message), size.width - 8).map((text, i): Row => ({kind: 'note', key: `note-${a.providerInstanceId}-${i}`, text})));
	const selRow = sel === -1 ? 0 : rows.findIndex(r => r.kind === 'pickable' && r.index === sel);
	const status = refresh.state === 'idle' ? [] : refresh.state === 'running' ? [copy.model.refreshing] : wrapText(refresh.state === 'done' ? copy.model.refreshed : refresh.message, size.width - 6);
	const visible = Math.max(4, Math.min(rows.length, size.height - dialogChrome(subtitle, size.width) - 2 - (status.length ? status.length + 1 : 0)));
	const view = windowAround(rows, selRow, visible);
	const labelWidth = Math.min(32, Math.max(0, ...models.map(x => x.name.length)) + 4);
	// The older-models row lines up with the model names above it.
	const pickableRow = (key: string, index: number) => {
		const p = items[index]!;
		const selected = index === sel;
		if (p.kind === 'model') return <Choice key={key} selected={selected} number={numbered.indexOf(index) + 1} label={p.m.name} current={isCurrent(p.m)} />;
		return (
			<Text key={key} wrap="truncate-end">
				<Text color={c.accent}>{selected ? `${g.prompt} ` : '  '}</Text>
				<Text color={selected ? c.accent : c.muted}>{`    ${copy.model.older(p.count)}`}</Text>
			</Text>
		);
	};
	return (
		<Dialog width={size.width} title={title} subtitle={subtitle} footer={footer}>
			{view.items.map(r =>
				r.kind === 'last' ? (
					<Choice key={r.key} selected={sel === -1} label={last!.label} current={last!.current} detail={last!.hint} />
				) : r.kind === 'service' ? (
					<Box key={r.key} marginTop={r.key === view.items[0]?.key ? 0 : 1}>
					<Text wrap="truncate-end">
						<Text color={c.muted}>{'  ' + pad(r.label, labelWidth + 4)}</Text>
						{r.windows?.length ? <UsageWindows windows={r.windows} /> : <Text color={c.muted}>{copy.model.noUsage}</Text>}
					</Text>
					</Box>
				) : r.kind === 'note' ? (
					<Text key={r.key} color={c.muted}>{`    ${r.text}`}</Text>
				) : (
					pickableRow(r.key, r.index)
				),
			)}
			{refresh.state === 'running' ? (
				<Box marginTop={1}>
					<Text wrap="truncate-end">
						<Text color={c.claude}>{`  ${SPINNER.star}`}</Text>
						<Text color={c.shimmer}>{` ${copy.model.refreshing}`}</Text>
						<Text color={c.muted}>{` (${elapsedText(refresh.since)})`}</Text>
					</Text>
				</Box>
			) : status.length ? (
				<Box marginTop={1} flexDirection="column">
					{status.map((l, i) => (
						<Text key={i} color={refresh.state === 'failed' ? c.err : c.muted}>{`  ${l}`}</Text>
					))}
				</Box>
			) : null}
			{effort ? (
				<Box marginTop={1}>
					<Text>
						<Text color={c.claude}>{g.attention}</Text>
						<Text color={c.muted}>{` ${copy.model.effort(effort)}`}</Text>
					</Text>
				</Box>
			) : null}
		</Dialog>
	);
};

// ---------------------------------------------------------------- effort

// Claude Code's /effort: a slider from Faster to Smarter with a ▲ under the
// level, the levels spread evenly beneath it.
const SLIDER = 42;
const sliderLayout = (levels: string[]) => {
	const n = levels.length;
	const starts = levels.map((l, i) => {
		const centre = n === 1 ? Math.floor(SLIDER / 2) : Math.round((i * (SLIDER - 1)) / (n - 1));
		return Math.max(0, Math.min(SLIDER - l.length, centre - Math.floor(l.length / 2)));
	});
	return {starts, centres: starts.map((s, i) => s + Math.floor(levels[i]!.length / 2))};
};

export const EffortDialog = ({size, levels, current, onPick, onClose}: {size: Size; levels: string[]; current: string | null; onPick: (effort: string) => void; onClose: () => void}) => {
	const [sel, setSel] = useState(() => Math.max(0, levels.indexOf(current ?? '')));
	useKeys((_input, key) => {
		if (key.escape) return onClose();
		if (key.return && levels[sel]) return onPick(levels[sel]);
		if (key.leftArrow) return setSel(s => Math.max(0, s - 1));
		if (key.rightArrow) return setSel(s => Math.min(levels.length - 1, s + 1));
	}, DIALOG);
	const {starts, centres} = sliderLayout(levels);
	const indent = ' '.repeat(Math.max(0, Math.floor((size.width - 4 - SLIDER) / 2)));
	const caret = centres[sel] ?? 0;
	const labels: ReactNode[] = [];
	let at = 0;
	levels.forEach((l, i) => {
		labels.push(<Text key={`s${i}`}>{' '.repeat(Math.max(0, starts[i]! - at))}</Text>);
		labels.push(
			<Text key={l} color={i === sel ? c.accent : c.muted} bold={i === sel}>
				{l}
			</Text>,
		);
		at = Math.max(at, starts[i]!) + l.length;
	});
	return (
		<Dialog width={size.width} title={copy.effort.title} footer={copy.effort.footer}>
			<Text>
				{indent}
				{pad(copy.effort.faster, SLIDER - copy.effort.smarter.length)}
				{copy.effort.smarter}
			</Text>
			<Text>
				{indent}
				<Text color={c.muted}>{'─'.repeat(caret)}</Text>
				<Text bold>{g.caret}</Text>
				<Text color={c.muted}>{'─'.repeat(SLIDER - caret - 1)}</Text>
			</Text>
			<Text>
				{indent}
				{labels}
			</Text>
		</Dialog>
	);
};

// ---------------------------------------------------------------- new project

// The project goes in ~/git on the machine the project list was for.
export const NewProjectDialog = ({size, machine, onCreate, onClose}: {size: Size; machine: Machine; onCreate: (name: string, privateRepo: boolean) => void; onClose: () => void}) => {
	const [field, setField] = useState(0);
	const [repo, setRepo] = useState(true);
	const name = useLine('');
	const s = slug(name.value);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && s) return onCreate(s, repo);
		if (key.tab || key.downArrow || key.upArrow) return setField(f => (f + 1) % 2);
		if (field === 1 && (key.leftArrow || key.rightArrow)) return setRepo(r => !r);
		if (field === 0) name.handle(input, key);
	}, DIALOG);
	return (
		<Dialog width={size.width} title={copy.newProject.title} subtitle={copy.newProject.subtitle(machine.name)} footer={copy.newProject.footer}>
			<Text>
				<Text color={c.accent}>{field === 0 ? `${g.prompt} ` : '  '}</Text>
				<Text color={c.muted}>{pad(copy.newProject.fields.name, 9)}</Text>
				<Text>{name.value}</Text>
				{field === 0 ? <Text inverse> </Text> : null}
			</Text>
			<Text>
				<Text color={c.accent}>{field === 1 ? `${g.prompt} ` : '  '}</Text>
				<Text color={c.muted}>{pad(copy.newProject.fields.repo, 9)}</Text>
				<Text color={field === 1 ? c.accent : undefined}>{copy.newProject.repoChoices[repo ? 0 : 1]}</Text>
				{field === 1 ? <Text color={c.muted}>{'  ←/→ to change'}</Text> : null}
			</Text>
			<Text> </Text>
			<Text color={c.muted}>{copy.newProject.creates}</Text>
			{copy.newProject.steps(`~/git/${s || '…'}`, repo).map(x => (
				<Text key={x}>
					{'  '}
					<Text color={c.ok}>+</Text> {x}
				</Text>
			))}
		</Dialog>
	);
};

// ---------------------------------------------------------------- import from GitHub

// The repo to clone into ~/git on the machine the project list was for, typed
// as T3 takes it: owner/name, the name of one of your own, or its address.
export const GitHubDialog = ({size, machine, onClone, onClose}: {size: Size; machine: Machine; onClone: (repository: string) => void; onClose: () => void}) => {
	const repo = useLine('');
	const typed = repo.value.trim();
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && typed) return onClone(typed);
		repo.handle(input, key);
	}, DIALOG);
	return (
		<Dialog width={size.width} title={copy.github.title} subtitle={copy.github.subtitle(machine.name)} footer={copy.github.footer}>
			<Text>
				<Text color={c.accent}>{`${g.prompt} `}</Text>
				<Text color={c.muted}>{pad(copy.github.field, 9)}</Text>
				<Text>{repo.value}</Text>
				<Text inverse> </Text>
				{repo.value ? null : <Text color={c.muted}>{' ' + copy.github.placeholder}</Text>}
			</Text>
		</Dialog>
	);
};
