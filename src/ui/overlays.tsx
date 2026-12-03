import {useEffect, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {ImportPlan, ImportResult, ModelChoice, Msg, Project, SearchHit, Snapshot, Thread, Usage} from './model.ts';
import {ago, elapsed, useBackend} from './backend.tsx';
import {useKeys, useTick} from './keys.tsx';
import {navOrder} from './Sidebar.tsx';
import {bar, fuzzy, glyphFor, matchRank, pad, padStart, Panel, pctColor, sectionOf, slug, trunc} from './ui.tsx';

type Area = {width: number; height: number};
const POPUP = 10;

// A one-line text field: typing appends, backspace deletes, ^U clears.
const useLine = (initial = '') => {
	const [value, setValue] = useState(initial);
	const handle = (input: string, key: Key) => {
		if (key.backspace || key.delete) {
			setValue(v => v.slice(0, -1));
			return true;
		}
		if (key.ctrl && input === 'u') {
			setValue('');
			return true;
		}
		if (input && !key.ctrl && !key.meta && !key.return && !key.escape && !key.tab && !key.upArrow && !key.downArrow) {
			setValue(v => v + input);
			return true;
		}
		return false;
	};
	return {value, setValue, handle};
};

const Field = ({value, placeholder}: {value: string; placeholder: string}) => (
	<Text>
		<Text color={c.accent}>{g.arrow} </Text>
		<Text>{value}</Text>
		<Text inverse> </Text>
		{value ? null : <Text color={c.faint}> {placeholder}</Text>}
	</Text>
);

const windowAround = <T,>(items: T[], sel: number, rows: number) => {
	const start = Math.max(0, Math.min(sel - Math.floor(rows / 2), items.length - rows));
	return {start, items: items.slice(start, start + rows)};
};

const moveSel = (key: Key, sel: number, n: number) => {
	if (key.upArrow) return Math.max(0, sel - 1);
	if (key.downArrow) return Math.min(Math.max(0, n - 1), sel + 1);
	return sel;
};

const Pointer = ({on}: {on: boolean}) => <Text color={c.accent}>{on ? `${g.arrow} ` : '  '}</Text>;

// ---------------------------------------------------------------- switcher

export const Switcher = ({area, threads, currentId, tick, onPick, onShelve, onClose}: {area: Area; threads: Thread[]; currentId: string | null; tick: number; onPick: (id: string) => void; onShelve: (id: string) => void; onClose: () => void}) => {
	const q = useLine();
	const list = navOrder(threads)
		.filter(t => fuzzy(q.value, `${t.projectName} ${t.title} ${t.machineName}`))
		.map((t, i) => ({t, i, r: Math.min(matchRank(q.value, t.title, `${t.projectName} ${t.machineName}`), matchRank(q.value, t.projectName, t.title))}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.t);
	const [sel, setSel] = useState(() => Math.max(0, list.findIndex(t => t.id === currentId)));
	const s = Math.min(sel, Math.max(0, list.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && list[s]) return onPick(list[s].id);
		if (key.meta && input === 's' && list[s]) return onShelve(list[s].id);
		const next = moveSel(key, s, list.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, POPUP);
	const width = Math.min(96, area.width - 4);
	const height = Math.min(28, area.height - 2);
	const view = windowAround(list, s, height - 6);
	const now = Date.now();
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.switcher.title} footer={copy.switcher.footer}>
			<Field value={q.value} placeholder={copy.switcher.placeholder} />
			<Text> </Text>
			{view.items.map((t, i) => {
				const selected = view.start + i === s;
				const {glyph, color} = glyphFor(t, tick);
				const meta = `${t.projectName} ${g.dot} ${t.machineName}`;
				const age = sectionOf(t) === 'working' ? elapsed(t.startedAt, now) : ago(t.updatedAt, now);
				const titleW = width - 4 - 4 - 30 - 8;
				return (
					<Text key={t.id}>
						<Pointer on={selected} />
						<Text color={color}>{glyph} </Text>
						<Text color={selected ? c.accent : sectionOf(t) === 'shelved' ? c.muted : c.text} bold={selected}>
							{pad(t.title, titleW)}
						</Text>
						<Text color={c.muted}> {pad(meta, 29)}</Text>
						<Text color={c.faint}>{padStart(age, 8)}</Text>
					</Text>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- new thread

type Choice = {kind: 'project'; project: Project} | {kind: 'none'; project: Project} | {kind: 'create'};

export const NewThreadPicker = ({
	area,
	snapshot,
	defaultModel,
	onReady,
	onCreateProject,
	onClose,
}: {
	area: Area;
	snapshot: Snapshot;
	defaultModel: ModelChoice | null;
	onReady: (project: Project, model: ModelChoice, effort: string | null, worktree: boolean) => void;
	onCreateProject: () => void;
	onClose: () => void;
}) => {
	const q = useLine();
	const [sel, setSel] = useState(0);
	const [chosen, setChosen] = useState<Project | null>(null);
	const [field, setField] = useState(0);
	const models = snapshot.models;
	const [modelIdx, setModelIdx] = useState(() => Math.max(0, models.findIndex(m => m.id === defaultModel?.id)));
	const model = models[Math.min(modelIdx, models.length - 1)];
	const [effortIdx, setEffortIdx] = useState(2);
	const effort = model?.efforts.length ? model.efforts[Math.min(effortIdx, model.efforts.length - 1)]! : null;
	const [worktree, setWorktree] = useState(true);

	const localScratch = snapshot.projects.find(p => p.scratch && snapshot.machines.find(m => m.id === p.machineId)?.local);
	const projects = snapshot.projects
		.filter(p => !p.scratch)
		.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
		.filter(p => fuzzy(q.value, `${p.name} ${p.machineName} ${p.path}`))
		.map((p, i) => ({p, i, r: matchRank(q.value, p.name, `${p.machineName} ${p.path}`)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.p);
	const choices: Choice[] = [
		...(localScratch && !q.value ? [{kind: 'none' as const, project: localScratch}] : []),
		...(!q.value ? [{kind: 'create' as const}] : []),
		...projects.map(p => ({kind: 'project' as const, project: p})),
	];
	const s = Math.min(sel, Math.max(0, choices.length - 1));

	useKeys((input, key) => {
		if (!chosen) {
			if (key.escape) return onClose();
			if (key.return && choices[s]) {
				const ch = choices[s];
				if (ch.kind === 'create') return onCreateProject();
				setChosen(ch.project);
				setField(0);
				return;
			}
			const next = moveSel(key, s, choices.length);
			if (next !== s) return setSel(next);
			if (q.handle(input, key)) setSel(0);
			return;
		}
		if (key.escape) return setChosen(null);
		if (key.return && model) return onReady(chosen, model, effort, worktree && !chosen.scratch);
		const fields = chosen.scratch ? 2 : 3;
		if (key.tab || key.downArrow) return setField(f => (f + 1) % fields);
		if (key.upArrow) return setField(f => (f + fields - 1) % fields);
		const d = key.rightArrow ? 1 : key.leftArrow ? -1 : 0;
		if (!d || !model) return;
		if (field === 0) setModelIdx(i => (i + d + models.length) % models.length);
		if (field === 1 && model.efforts.length) setEffortIdx(i => (Math.min(i, model.efforts.length - 1) + d + model.efforts.length) % model.efforts.length);
		if (field === 2) setWorktree(w => !w);
	}, POPUP);

	const width = Math.min(90, area.width - 4);
	if (chosen) {
		const row = (i: number, label: string, value: string, color?: string) => (
			<Text key={label}>
				<Pointer on={field === i} />
				<Text color={c.muted}>{pad(label, 10)}</Text>
				<Text color={c.faint}>{field === i ? '‹ ' : '  '}</Text>
				<Text color={color} bold={field === i}>
					{value}
				</Text>
				<Text color={c.faint}>{field === i ? ' ›' : ''}</Text>
			</Text>
		);
		return (
			<Panel width={width} height={11} areaWidth={area.width} areaHeight={area.height} title={copy.newThread.titleOptions} footer={copy.newThread.footerOptions}>
				<Text>
					<Text color={c.repo} bold>
						{chosen.name}
					</Text>
					<Text color={c.muted}>
						{'  '}
						{chosen.machineName} {g.dot} {chosen.path}
					</Text>
				</Text>
				<Text> </Text>
				{model ? row(0, copy.newThread.fields.model, model.name, c.model) : <Text color={c.err}>No models available</Text>}
				{model ? row(1, copy.newThread.fields.effort, effort ?? 'default', c.model) : null}
				{chosen.scratch ? null : row(2, copy.newThread.fields.where, worktree ? copy.newThread.where[0]! : copy.newThread.where[1]!)}
			</Panel>
		);
	}
	const height = Math.min(26, area.height - 2);
	const view = windowAround(choices, s, height - 6);
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.newThread.titleProject} footer={copy.newThread.footerProject}>
			<Field value={q.value} placeholder={copy.newThread.placeholder} />
			<Text> </Text>
			{view.items.map((ch, i) => {
				const selected = view.start + i === s;
				if (ch.kind !== 'project') {
					const [label, hint] = ch.kind === 'none' ? [copy.newThread.noProject, copy.newThread.noProjectHint] : [copy.newThread.newProject, copy.newThread.newProjectHint];
					return (
						<Text key={ch.kind}>
							<Pointer on={selected} />
							<Text color={selected ? c.accent : c.text} bold={selected}>
								{pad(label, 18)}
							</Text>
							<Text color={c.faint}>{hint}</Text>
						</Text>
					);
				}
				const p = ch.project;
				return (
					<Text key={p.id}>
						<Pointer on={selected} />
						<Text color={selected ? c.accent : c.repo} bold={selected}>
							{pad(p.name, 18)}
						</Text>
						<Text>{pad(p.machineName, 18)}</Text>
						<Text color={c.muted}>{pad(p.path, width - 4 - 2 - 18 - 18 - 10)}</Text>
						<Text color={c.faint}>{padStart(ago(p.lastUsedAt), 9)}</Text>
					</Text>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- rewind

export const Rewind = ({area, messages, worktree, onRewind, onClose}: {area: Area; messages: Msg[]; worktree: boolean; onRewind: (userMessageId: string) => void; onClose: () => void}) => {
	const prompts = messages.filter((m): m is Extract<Msg, {kind: 'user'}> => m.kind === 'user');
	const [sel, setSel] = useState(Math.max(0, prompts.length - 1));
	useKeys((_input, key) => {
		if (key.escape) return onClose();
		if (key.return && prompts[sel]) return onRewind(prompts[sel].id);
		setSel(moveSel(key, sel, prompts.length));
	}, POPUP);
	const width = Math.min(96, area.width - 4);
	const height = Math.min(area.height - 2, 8 + prompts.length);
	const view = windowAround(prompts, sel, height - 7);
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.rewind.title} footer={copy.rewind.footer}>
			<Text color={c.muted} wrap="truncate-end">
				{copy.rewind.subtitle(worktree)}
			</Text>
			<Text> </Text>
			{prompts.length === 0 ? <Text color={c.muted}>{copy.rewind.none}</Text> : null}
			{view.items.map((m, i) => {
				const selected = view.start + i === sel;
				return (
					<Text key={m.id}>
						<Pointer on={selected} />
						<Text color={c.faint}>{padStart(ago(m.at), 4)}  </Text>
						<Text color={selected ? c.accent : c.text} bold={selected}>
							{trunc(m.text.replace(/\s+/g, ' '), width - 14)}
						</Text>
					</Text>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- search

export const Search = ({area, threads, tick, onOpen, onClose}: {area: Area; threads: Thread[]; tick: number; onOpen: (id: string) => void; onClose: () => void}) => {
	const backend = useBackend();
	const q = useLine();
	const [sel, setSel] = useState(0);
	const [hits, setHits] = useState<SearchHit[] | null>([]);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		if (q.value.trim().length < 2) {
			setHits([]);
			return;
		}
		setHits(null);
		let live = true;
		const timer = setTimeout(() => {
			backend.search(q.value.trim()).then(
				h => live && (setHits(h), setError(null)),
				(e: Error) => live && setError(e.message),
			);
		}, 250);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [q.value, backend]);
	const list = (hits ?? []).filter(h => threads.some(t => t.id === h.threadId));
	const s = Math.min(sel, Math.max(0, list.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && list[s]) return onOpen(list[s].threadId);
		const next = moveSel(key, s, list.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, POPUP);
	const width = Math.min(100, area.width - 4);
	const height = Math.min(30, area.height - 2);
	const view = windowAround(list, s, Math.floor((height - 7) / 2));
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.search.title} footer={copy.search.footer}>
			<Field value={q.value} placeholder={copy.search.placeholder} />
			<Text color={error ? c.err : c.faint}>{error ?? (hits === null ? copy.search.searching : q.value.trim().length >= 2 ? (list.length ? copy.search.count(list.length) : copy.search.none) : ' ')}</Text>
			{view.items.map((h, i) => {
				const selected = view.start + i === s;
				const t = threads.find(x => x.id === h.threadId)!;
				const {glyph, color} = glyphFor(t, tick);
				return (
					<Box key={h.threadId} flexDirection="column" flexShrink={0}>
						<Text>
							<Pointer on={selected} />
							<Text color={color}>{glyph} </Text>
							<Text color={c.repo}>{t.projectName}</Text>
							<Text color={c.faint}> {g.arrow} </Text>
							<Text color={selected ? c.accent : c.text} bold={selected}>
								{pad(t.title, width - 4 - 4 - t.projectName.length - 3 - 18)}
							</Text>
							<Text color={c.muted}>{padStart(t.machineName, 18)}</Text>
						</Text>
						<Text wrap="truncate-end">
							<Text color={c.muted}>{'     ' + h.before.replace(/\s+/g, ' ')}</Text>
							<Text color={c.highlight} inverse bold>
								{h.match}
							</Text>
							<Text color={c.muted}>{h.after.replace(/\s+/g, ' ')}</Text>
						</Text>
					</Box>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- help

export const Help = ({area, onClose}: {area: Area; onClose: () => void}) => {
	useKeys((input, key) => {
		if (key.escape || key.return || input === '?') onClose();
	}, POPUP);
	return (
		<Panel width={60} height={copy.help.rows.length + 4} areaWidth={area.width} areaHeight={area.height} title={copy.help.title} footer={copy.help.footer}>
			{copy.help.rows.map(([k, label]) => (
				<Text key={k}>
					<Text color={c.accent}>{pad(k!, 20)}</Text>
					<Text>{label}</Text>
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- usage

export const UsageView = ({area, snapshot, onClose}: {area: Area; snapshot: Snapshot; onClose: () => void}) => {
	useKeys((input, key) => {
		if (key.escape || key.return || (key.meta && input === 'u')) onClose();
	}, POPUP);
	const rows = snapshot.usage.flatMap(u => u.windows.map(w => ({u, w})));
	const fmtReset = (ms: number | null) => (ms ? new Date(ms).toLocaleString('en-AU', {weekday: 'short', hour: 'numeric', minute: '2-digit'}) : '');
	return (
		<Panel width={76} height={Math.max(6, rows.length + snapshot.usage.length + 4)} areaWidth={area.width} areaHeight={area.height} title={copy.usage.title} footer={copy.usage.footer}>
			{rows.length === 0 ? <Text color={c.muted}>{copy.usage.none}</Text> : null}
			{snapshot.usage.map(u => (
				<Box key={u.label} flexDirection="column" flexShrink={0}>
					<Text bold>{u.label}</Text>
					{u.windows.map(w => (
						<Text key={w.label}>
							<Text color={c.muted}>{'  ' + pad(w.label, 16)}</Text>
							<Text color={pctColor(w.usedPct)}>{bar(w.usedPct)}</Text>
							<Text color={pctColor(w.usedPct)}>{padStart(`${w.usedPct}%`, 5)}</Text>
							<Text color={c.faint}>{w.resetsAt ? '  ' + copy.usage.resets(fmtReset(w.resetsAt)) : ''}</Text>
						</Text>
					))}
				</Box>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- model

const providerName: Record<string, string> = {claude: 'Claude', codex: 'Codex', agy: 'Antigravity', other: 'Other'};

// Models grouped by service, each service's heading carrying its usage, so
// you can see how much headroom there is before you pick.
export const ModelPicker = ({
	area,
	models,
	usage,
	current,
	onPick,
	onClose,
}: {
	area: Area;
	models: ModelChoice[];
	usage: Usage;
	current: Thread;
	onPick: (m: ModelChoice, effort: string | null) => void;
	onClose: () => void;
}) => {
	const [sel, setSel] = useState(() => Math.max(0, models.findIndex(m => m.name === current.model)));
	const [effortIdx, setEffortIdx] = useState(() => {
		const m = models[sel];
		return Math.max(0, m?.efforts.indexOf(current.effort ?? '') ?? 0);
	});
	const m = models[sel];
	const effort = m?.efforts.length ? m.efforts[Math.min(effortIdx, m.efforts.length - 1)]! : null;
	useKeys((_input, key) => {
		if (key.escape) return onClose();
		if (key.return && m) return onPick(m, effort);
		if ((key.leftArrow || key.rightArrow) && m?.efforts.length) {
			const d = key.rightArrow ? 1 : -1;
			return setEffortIdx(i => (Math.min(i, m.efforts.length - 1) + d + m.efforts.length) % m.efforts.length);
		}
		setSel(moveSel(key, sel, models.length));
	}, POPUP);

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
	const visible = Math.max(4, Math.min(rows.length, area.height - 8));
	const view = windowAround(rows, selRow, visible);
	return (
		<Panel width={78} height={visible + 4} areaWidth={area.width} areaHeight={area.height} title={copy.model.title} footer={copy.model.footer}>
			{view.items.map(r =>
				r.kind === 'service' ? (
					<Text key={r.key} wrap="truncate-end">
						<Text bold>{pad(r.label, 14)}</Text>
						{r.windows?.length ? (
							r.windows.map(w => (
								<Text key={w.label}>
									<Text color={c.muted}>{`${w.label} `}</Text>
									<Text color={pctColor(w.usedPct)}>{bar(w.usedPct, 8)}</Text>
									<Text color={pctColor(w.usedPct)}>{` ${w.usedPct}%   `}</Text>
								</Text>
							))
						) : (
							<Text color={c.faint}>{copy.model.noUsage}</Text>
						)}
					</Text>
				) : (
					<Text key={r.key}>
						<Pointer on={r.index === sel} />
						<Text color={r.index === sel ? c.accent : c.model} bold={r.index === sel}>
							{pad('  ' + models[r.index]!.name, 30)}
						</Text>
						<Text color={c.faint}>{r.index === sel && effort ? `‹ ${effort} ›` : ''}</Text>
					</Text>
				),
			)}
		</Panel>
	);
};

// /effort: just the effort for the thread's current model.
export const EffortPicker = ({area, model, current, onPick, onClose}: {area: Area; model: ModelChoice; current: string | null; onPick: (effort: string) => void; onClose: () => void}) => {
	const [sel, setSel] = useState(() => Math.max(0, model.efforts.indexOf(current ?? '')));
	useKeys((_input, key) => {
		if (key.escape) return onClose();
		if (key.return && model.efforts[sel]) return onPick(model.efforts[sel]);
		setSel(moveSel(key, sel, model.efforts.length));
	}, POPUP);
	return (
		<Panel width={44} height={model.efforts.length + 5} areaWidth={area.width} areaHeight={area.height} title={copy.effort.title(model.name)} footer={copy.effort.footer}>
			<Text> </Text>
			{model.efforts.map((e, i) => (
				<Text key={e}>
					<Pointer on={i === sel} />
					<Text color={i === sel ? c.accent : c.text} bold={i === sel}>
						{pad(e, 10)}
					</Text>
					<Text color={c.ok}>{e === current ? g.check : ''}</Text>
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- new project

export const NewProjectForm = ({area, machineName, onCreate, onClose}: {area: Area; machineName: string; onCreate: (name: string, privateRepo: boolean) => void; onClose: () => void}) => {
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
	}, POPUP);
	return (
		<Panel width={72} height={14} areaWidth={area.width} areaHeight={area.height} title={`${copy.newProject.title} on ${machineName}`} footer={copy.newProject.footer}>
			<Text> </Text>
			<Text>
				<Pointer on={field === 0} />
				<Text color={c.muted}>{pad(copy.newProject.fields.name, 13)}</Text>
				<Text color={c.repo}>{name.value}</Text>
				{field === 0 ? <Text inverse> </Text> : null}
			</Text>
			<Text>
				<Pointer on={field === 1} />
				<Text color={c.muted}>{pad(copy.newProject.fields.repo, 13)}</Text>
				<Text>{field === 1 ? `‹ ${copy.newProject.repoChoices[repo ? 0 : 1]} ›` : copy.newProject.repoChoices[repo ? 0 : 1]}</Text>
			</Text>
			<Text> </Text>
			<Text color={c.muted}>{copy.newProject.creates}</Text>
			{copy.newProject.steps(`~/git/${s || '…'}`, repo).map(x => (
				<Text key={x}>
					{'  '}
					<Text color={c.ok}>+</Text> {x}
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- ~/git import (dry run)

export const ImportScan = ({area, onClose}: {area: Area; onClose: () => void}) => {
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
	}, POPUP);
	const width = Math.min(110, area.width - 4);
	const footer = stage === 'preview' && work ? copy.importScan.footerApply : stage === 'applying' ? copy.importScan.applying : copy.importScan.footer;
	if (stage === 'done' && result) {
		return (
			<Panel width={width} height={Math.min(area.height - 4, 6 + result.problems.length)} areaWidth={area.width} areaHeight={area.height} title={copy.importScan.titleDone} footer={copy.importScan.footer}>
				<Text color={c.ok}>{copy.importScan.done(result.added, result.attached)}</Text>
				{result.problems.map(p => (
					<Text key={p} color={c.err} wrap="truncate-end">
						{'  ' + p}
					</Text>
				))}
			</Panel>
		);
	}
	return (
		<Panel width={width} height={area.height - 4} areaWidth={area.width} areaHeight={area.height} title={copy.importScan.title} footer={footer}>
			{error ? <Text color={c.err}>{error}</Text> : null}
			{!plan && !error ? <Text color={c.working}>{g.spinner[tick % g.spinner.length]} {copy.importScan.scanning}</Text> : null}
			{(plan ?? []).map(m => (
				<Box key={m.machineId} flexDirection="column" flexShrink={0} marginTop={1}>
					<Text>
						<Text bold>{m.machineName}</Text>
						<Text color={c.muted}>{'  ' + copy.importScan.known(m.known)}</Text>
					</Text>
					{m.add.length ? (
						<Text wrap="wrap">
							<Text color={c.ok}>{'  + '}</Text>
							<Text color={c.muted}>{copy.importScan.add}: </Text>
							<Text color={c.repo}>{m.add.map(a => a.name).join(', ')}</Text>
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
						<Text wrap="wrap" color={c.faint}>
							{'  - ' + copy.importScan.skipped + ': ' + m.skipped.map(x => `${x.name} (${x.why})`).join(', ')}
						</Text>
					) : null}
				</Box>
			))}
		</Panel>
	);
};
