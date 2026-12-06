import {useEffect, useState, type ReactNode} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {ImportPlan, ImportResult, Machine, ModelChoice, Msg, Project, Snapshot, Usage} from './model.ts';
import {ago, useBackend} from './backend.tsx';
import {POPUP, isChord, isCtrl, isText, useKeys, useTick} from './keys.tsx';
import {bar, shortPath, Choice, Dialog, dialogChrome, fuzzy, matchRank, pad, pctColor, SEARCH_BOX_ROWS, SearchBox, slug, trunc, windowAround} from './ui.tsx';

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

type Where = {kind: 'project'; project: Project} | {kind: 'none'; machine: Machine} | {kind: 'create'};

// Which project a new thread is for. Whether it gets a worktree, and its
// model, are chosen on the new-thread screen itself.
export const ProjectDialog = ({
	size,
	snapshot,
	onPick,
	onScratch,
	onCreateProject,
	onClose,
}: {
	size: Size;
	snapshot: Snapshot;
	onPick: (project: Project) => void;
	// "No project" on this machine.
	onScratch: (machineId: string) => void;
	onCreateProject: () => void;
	onClose: () => void;
}) => {
	const q = useLine();
	const [sel, setSel] = useState(0);
	// "No project" on each machine t3tui is connected to, this one first.
	const scratch = snapshot.machines
		.filter(m => m.online && fuzzy(q.value, `${copy.project.noProject} ${m.name}`))
		.sort((a, b) => Number(b.local) - Number(a.local));
	const projects = snapshot.projects
		.filter(p => !p.scratch)
		.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
		.filter(p => fuzzy(q.value, `${p.name} ${p.machineName} ${p.path}`))
		.map((p, i) => ({p, i, r: matchRank(q.value, p.name, `${p.machineName} ${p.path}`)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.p);
	const choices: Where[] = [
		...scratch.map(m => ({kind: 'none' as const, machine: m})),
		...(!q.value ? [{kind: 'create' as const}] : []),
		...projects.map(p => ({kind: 'project' as const, project: p})),
	];
	const s = Math.min(sel, Math.max(0, choices.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && choices[s]) {
			const ch = choices[s];
			if (ch.kind === 'create') return onCreateProject();
			if (ch.kind === 'none') return onScratch(ch.machine.id);
			return onPick(ch.project);
		}
		const next = moveSel(input, key, s, choices.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, DIALOG);
	const entries: Entry[] = choices.map(ch =>
		ch.kind === 'project'
			? {key: ch.project.id, group: null, label: ch.project.name, detail: <Text color={c.muted}>{`${ch.project.machineName} ${g.dot} ${shortPath(ch.project.path, size.width - 30)} ${g.dot} ${ago(ch.project.lastUsedAt)}`}</Text>}
			: ch.kind === 'none'
				? {key: `none-${ch.machine.id}`, group: null, label: copy.project.noProject, detail: <Text color={c.muted}>{`${ch.machine.name} ${g.dot} ${copy.project.noProjectHint}`}</Text>}
				: {key: 'create', group: null, label: copy.project.newProject, detail: <Text color={c.muted}>{copy.project.newProjectHint}</Text>},
	);
	const inner = size.width - 4;
	const rows = size.height - dialogChrome(copy.project.subtitle, size.width) - SEARCH_BOX_ROWS - 1;
	return (
		<Dialog width={size.width} title={copy.project.title} subtitle={copy.project.subtitle} footer={copy.project.footer} gap={false}>
			<SearchBox value={q.value} placeholder={copy.project.search} width={inner} />
			<Text> </Text>
			<EntryList entries={entries} sel={s} rows={rows} />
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

// ---------------------------------------------------------------- usage

const fmtReset = (ms: number | null) => (ms ? new Date(ms).toLocaleString('en-AU', {weekday: 'short', hour: 'numeric', minute: '2-digit'}) : '');

const UsageWindows = ({windows}: {windows: Usage[number]['windows']}) => (
	<>
		{windows.map(w => (
			<Text key={w.label}>
				<Text color={c.muted}>{`${w.label} `}</Text>
				<Text color={pctColor(w.usedPct)}>{bar(w.usedPct, 8)}</Text>
				<Text color={pctColor(w.usedPct)}>{` ${w.usedPct}%   `}</Text>
			</Text>
		))}
	</>
);

export const UsageDialog = ({size, snapshot, onClose}: {size: Size; snapshot: Snapshot; onClose: () => void}) => {
	useKeys((input, key) => {
		if (key.escape || key.return || (isChord(key) && input === 'u')) onClose();
	}, DIALOG);
	return (
		<Dialog width={size.width} title={copy.usage.title} footer={copy.usage.footer}>
			{snapshot.usage.length === 0 ? <Text color={c.muted}>{copy.usage.none}</Text> : null}
			{snapshot.usage.map(u => (
				<Box key={u.label} flexDirection="column" flexShrink={0}>
					<Text bold>{u.label}</Text>
					{u.windows.map(w => (
						<Text key={w.label}>
							<Text color={c.muted}>{'  ' + pad(w.label, 16)}</Text>
							<Text color={pctColor(w.usedPct)}>{bar(w.usedPct)}</Text>
							<Text color={pctColor(w.usedPct)}>{` ${w.usedPct}%`.padStart(5)}</Text>
							<Text color={c.muted}>{w.resetsAt ? '  ' + copy.usage.resets(fmtReset(w.resetsAt)) : ''}</Text>
						</Text>
					))}
				</Box>
			))}
		</Dialog>
	);
};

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
export const ModelDialog = ({
	size,
	models,
	usage,
	currentModel,
	currentEffort,
	onPick,
	onClose,
}: {
	size: Size;
	models: ModelChoice[];
	usage: Usage;
	currentModel: string;
	currentEffort: string | null;
	onPick: (m: ModelChoice, effort: string | null) => void;
	onClose: () => void;
}) => {
	const [sel, setSel] = useState(() => Math.max(0, models.findIndex(m => m.name === currentModel)));
	const [picked, setPicked] = useState((): PickedEffort => {
		const index = models[sel]?.efforts.indexOf(currentEffort ?? '') ?? -1;
		return index < 0 ? {level: null, index: 0} : {level: currentEffort, index};
	});
	const m = models[sel];
	const effort = m ? effortFor(m.efforts, picked) : null;
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && m) return onPick(m, effort);
		if (/^[1-9]$/.test(input) && models[Number(input) - 1]) return setSel(Number(input) - 1);
		if ((key.leftArrow || key.rightArrow) && m?.efforts.length) {
			const index = Math.max(0, Math.min(m.efforts.length - 1, m.efforts.indexOf(effort!) + (key.rightArrow ? 1 : -1)));
			return setPicked({level: m.efforts[index]!, index});
		}
		setSel(moveSel(input, key, sel, models.length, true));
	}, DIALOG);

	type Row = {kind: 'service'; key: string; label: string; windows: Usage[number]['windows'] | null} | {kind: 'model'; key: string; index: number};
	const rows: Row[] = [];
	models.forEach((x, i) => {
		if (i === 0 || models[i - 1]!.providerInstanceId !== x.providerInstanceId) {
			const u = usage.find(u => u.provider === x.provider);
			rows.push({kind: 'service', key: `svc-${x.providerInstanceId}`, label: u?.label ?? providerName[x.provider] ?? x.provider, windows: u?.windows ?? null});
		}
		rows.push({kind: 'model', key: `${x.providerInstanceId}/${x.id}`, index: i});
	});
	const selRow = rows.findIndex(r => r.kind === 'model' && r.index === sel);
	const visible = Math.max(4, Math.min(rows.length, size.height - dialogChrome(copy.model.subtitle, size.width) - 2));
	const view = windowAround(rows, selRow, visible);
	const labelWidth = Math.min(32, Math.max(...models.map(x => x.name.length)) + 4);
	return (
		<Dialog width={size.width} title={copy.model.title} subtitle={copy.model.subtitle} footer={copy.model.footer}>
			{view.items.map(r =>
				r.kind === 'service' ? (
					<Box key={r.key} marginTop={r.key === view.items[0]?.key ? 0 : 1}>
					<Text wrap="truncate-end">
						<Text color={c.muted}>{'  ' + pad(r.label, labelWidth + 4)}</Text>
						{r.windows?.length ? <UsageWindows windows={r.windows} /> : <Text color={c.muted}>{copy.model.noUsage}</Text>}
					</Text>
					</Box>
				) : (
					<Choice key={r.key} selected={r.index === sel} number={r.index + 1} label={models[r.index]!.name} current={models[r.index]!.name === currentModel} />
				),
			)}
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

// The project goes in ~/git on the machine chosen here: any machine t3tui is
// connected to, this one first.
export const NewProjectDialog = ({size, machines, onCreate, onClose}: {size: Size; machines: Machine[]; onCreate: (machineId: string, name: string, privateRepo: boolean) => void; onClose: () => void}) => {
	const [field, setField] = useState(0);
	const [machineId, setMachineId] = useState(machines[0]?.id);
	const [repo, setRepo] = useState(true);
	const name = useLine('');
	const s = slug(name.value);
	// Followed by id, so a machine coming or going doesn't move the choice.
	const machine = machines.find(m => m.id === machineId) ?? machines[0];
	const step = (by: number) => {
		if (!machine) return;
		const i = machines.indexOf(machine);
		setMachineId(machines[(i + by + machines.length) % machines.length]!.id);
	};
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && s && machine) return onCreate(machine.id, s, repo);
		if (key.tab || key.downArrow) return setField(f => (f + 1) % 3);
		if (key.upArrow) return setField(f => (f + 2) % 3);
		if (field === 1 && (key.leftArrow || key.rightArrow)) return step(key.leftArrow ? -1 : 1);
		if (field === 2 && (key.leftArrow || key.rightArrow)) return setRepo(r => !r);
		if (field === 0) name.handle(input, key);
	}, DIALOG);
	return (
		<Dialog width={size.width} title={copy.newProject.title} subtitle={machine ? copy.newProject.subtitle(machine.name) : copy.newProject.noMachine} footer={copy.newProject.footer}>
			<Text>
				<Text color={c.accent}>{field === 0 ? `${g.prompt} ` : '  '}</Text>
				<Text color={c.muted}>{pad(copy.newProject.fields.name, 9)}</Text>
				<Text>{name.value}</Text>
				{field === 0 ? <Text inverse> </Text> : null}
			</Text>
			<Text>
				<Text color={c.accent}>{field === 1 ? `${g.prompt} ` : '  '}</Text>
				<Text color={c.muted}>{pad(copy.newProject.fields.machine, 9)}</Text>
				{machine ? <Text color={field === 1 ? c.accent : undefined}>{machine.name}</Text> : <Text color={c.err}>{copy.newProject.noMachineField}</Text>}
				{field === 1 && machines.length > 1 ? <Text color={c.muted}>{'  ←/→ to change'}</Text> : null}
			</Text>
			<Text>
				<Text color={c.accent}>{field === 2 ? `${g.prompt} ` : '  '}</Text>
				<Text color={c.muted}>{pad(copy.newProject.fields.repo, 9)}</Text>
				<Text color={field === 2 ? c.accent : undefined}>{copy.newProject.repoChoices[repo ? 0 : 1]}</Text>
				{field === 2 ? <Text color={c.muted}>{'  ←/→ to change'}</Text> : null}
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

// ---------------------------------------------------------------- ~/git import (preview first)

export const ImportDialog = ({size, onClose}: {size: Size; onClose: () => void}) => {
	const backend = useBackend();
	const tick = useTick(120);
	const [plan, setPlan] = useState<ImportPlan | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [stage, setStage] = useState<'preview' | 'applying' | 'done'>('preview');
	const [result, setResult] = useState<ImportResult | null>(null);
	useEffect(() => {
		backend.planImport().then(setPlan, (e: Error) => setError(e.message));
	}, [backend]);
	// Nothing is imported until you press Enter on the preview.
	const work = (plan ?? []).some(m => m.add.length || m.attach.length);
	useKeys((_input, key) => {
		if (stage === 'applying') return;
		if (key.escape || (key.return && (stage === 'done' || !work || !plan))) return onClose();
		if (key.return && plan) {
			setStage('applying');
			backend.applyImport(plan).then(
				r => {
					setResult(r);
					setStage('done');
				},
				(e: Error) => {
					setError(e.message);
					setStage('done');
				},
			);
		}
	}, DIALOG);
	const footer = stage === 'preview' && work ? copy.importScan.footerApply : stage === 'applying' ? copy.importScan.applying : copy.importScan.footer;
	if (stage === 'done' && result) {
		return (
			<Dialog width={size.width} title={copy.importScan.titleDone} footer={copy.importScan.footer}>
				<Text color={c.ok}>{copy.importScan.done(result.added, result.attached)}</Text>
				{result.problems.map(p => (
					<Text key={p} color={c.err} wrap="truncate-end">
						{'  ' + p}
					</Text>
				))}
			</Dialog>
		);
	}
	return (
		<Dialog width={size.width} title={copy.importScan.title} footer={footer}>
			<Box flexDirection="column" height={Math.max(3, size.height - dialogChrome(undefined, size.width))} overflow="hidden">
				{error ? <Text color={c.err}>{error}</Text> : null}
				{!plan && !error ? (
					<Text>
						<Text color={c.claude}>{g.star[tick % g.star.length]}</Text>
						<Text color={c.muted}> {copy.importScan.scanning}</Text>
					</Text>
				) : null}
				{(plan ?? []).map(m => (
					<Box key={m.machineId} flexDirection="column" flexShrink={0} marginBottom={1}>
						<Text>
							<Text bold>{m.machineName}</Text>
							<Text color={c.muted}>{'  ' + copy.importScan.known(m.known)}</Text>
						</Text>
						{m.add.length ? (
							<Text wrap="wrap">
								<Text color={c.ok}>{'  + '}</Text>
								<Text color={c.muted}>{copy.importScan.add}: </Text>
								<Text>{m.add.map(a => a.name).join(', ')}</Text>
							</Text>
						) : null}
						{m.attach.length ? (
							<Text wrap="wrap">
								<Text color={c.accent}>{`  ${g.worktree} `}</Text>
								<Text color={c.muted}>{copy.importScan.attach}: </Text>
								<Text>{m.attach.map(a => `${a.path.replace(/^~\/git\//, '')} → ${a.parent.replace(/^~\/git\//, '')}`).join(', ')}</Text>
							</Text>
						) : null}
						{m.skipped.length ? (
							<Text wrap="wrap" color={c.muted}>
								{'  - ' + copy.importScan.skipped + ': ' + m.skipped.map(x => `${x.name} (${x.why})`).join(', ')}
							</Text>
						) : null}
					</Box>
				))}
			</Box>
		</Dialog>
	);
};
