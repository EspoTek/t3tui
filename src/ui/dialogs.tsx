import {useEffect, useState, type ReactNode} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {ImportPlan, ImportResult, ModelChoice, Msg, Project, SearchHit, Snapshot, Thread, Usage} from './model.ts';
import {ago, elapsed, useBackend} from './backend.tsx';
import {useKeys, useTick} from './keys.tsx';
import {navOrder} from './Sidebar.tsx';
import {bar, shortPath, Choice, Dialog, dialogChrome, fuzzy, glyphFor, matchRank, pad, pctColor, SEARCH_BOX_ROWS, SearchBox, sectionOf, slug, trunc, windowAround, type Section} from './ui.tsx';

// Every dialog opens at the bottom of the conversation in place of the input,
// as Claude Code's do, and gets at most `height` rows.
type Size = {width: number; height: number};
const DIALOG = 10;

// A one-line text field: typing appends, backspace deletes, ctrl+u clears.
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
		if (input && !key.ctrl && !key.meta && !key.return && !key.escape && !key.tab && !key.upArrow && !key.downArrow && !key.leftArrow && !key.rightArrow) {
			setValue(v => v + input);
			return true;
		}
		return false;
	};
	return {value, setValue, handle};
};

const moveSel = (key: Key, sel: number, n: number) => {
	if (key.upArrow) return Math.max(0, sel - 1);
	if (key.downArrow) return Math.min(Math.max(0, n - 1), sel + 1);
	return sel;
};

// A list of two-line entries (a label, then a grey line under it) with a blank
// row between them and grey group headings, the way /resume lays out sessions.
type Entry = {key: string; group: string | null; label: string; detail: ReactNode};
const EntryList = ({entries, sel, rows}: {entries: Entry[]; sel: number; rows: number}) => {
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

// ---------------------------------------------------------------- resume

// Finding a thread: what you type filters titles, projects and machines at
// once, and from two letters on T3 also searches the messages themselves.
export const ResumeDialog = ({size, threads, currentId, tick, onPick, onShelve, onClose}: {size: Size; threads: Thread[]; currentId: string | null; tick: number; onPick: (id: string) => void; onShelve: (id: string) => void; onClose: () => void}) => {
	const backend = useBackend();
	const q = useLine();
	const [hits, setHits] = useState<SearchHit[] | null>([]);
	const [error, setError] = useState<string | null>(null);
	const query = q.value.trim();
	useEffect(() => {
		if (query.length < 2) {
			setHits([]);
			return;
		}
		setHits(null);
		let live = true;
		const timer = setTimeout(() => {
			backend.search(query).then(
				h => live && (setHits(h), setError(null)),
				(e: Error) => live && setError(e.message),
			);
		}, 250);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [query, backend]);

	const now = Date.now();
	const detailOf = (t: Thread) => {
		const s = sectionOf(t);
		const {glyph, color} = glyphFor(t, tick);
		const when = s === 'working' ? elapsed(t.startedAt, now) : ago(t.updatedAt, now);
		return (
			<>
				<Text color={color}>{glyph}</Text>
				<Text color={c.muted}>{` ${t.projectName} ${g.dot} ${t.machineName} ${g.dot} ${when}`}</Text>
			</>
		);
	};
	const titled = navOrder(threads)
		.filter(t => fuzzy(query, `${t.projectName} ${t.title} ${t.machineName}`))
		.map((t, i) => ({t, i, r: Math.min(matchRank(query, t.title, `${t.projectName} ${t.machineName}`), matchRank(query, t.projectName, t.title))}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.t);
	const byMessage = (hits ?? []).filter(h => !titled.some(t => t.id === h.threadId)).flatMap(h => {
		const t = threads.find(x => x.id === h.threadId);
		return t ? [{t, h}] : [];
	});
	const entries: Entry[] = [
		...titled.map(t => ({key: t.id, group: query ? null : copy.sections[sectionOf(t) as Section], label: t.title, detail: detailOf(t)})),
		...byMessage.map(({t, h}) => ({
			key: `m-${t.id}`,
			group: copy.resume.inMessages,
			label: t.title,
			detail: (
				<>
					<Text color={c.muted}>{`${t.projectName} ${g.dot} …${h.before.replace(/\s+/g, ' ').slice(-30)}`}</Text>
					<Text color={c.highlight} bold>
						{h.match}
					</Text>
					<Text color={c.muted}>{h.after.replace(/\s+/g, ' ')}</Text>
				</>
			),
		})),
	];
	const ids = [...titled.map(t => t.id), ...byMessage.map(x => x.t.id)];
	const [sel, setSel] = useState(() => Math.max(0, ids.indexOf(currentId ?? '')));
	const s = Math.min(sel, Math.max(0, entries.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && ids[s]) return onPick(ids[s]);
		if (key.meta && input === 's' && ids[s]) return onShelve(ids[s]);
		const next = moveSel(key, s, entries.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, DIALOG);
	const inner = size.width - 4;
	const status = error ?? (hits === null ? copy.resume.searching : entries.length ? null : copy.resume.none);
	const rows = size.height - dialogChrome(undefined, size.width) - SEARCH_BOX_ROWS - 1;
	return (
		<Dialog width={size.width} title={copy.resume.title} footer={copy.resume.footer} gap={false}>
			<SearchBox value={q.value} placeholder={copy.resume.search} width={inner} />
			{status ? <Text color={error ? c.err : c.muted}>{`  ${status}`}</Text> : <Text> </Text>}
			<EntryList entries={entries} sel={s} rows={rows} />
		</Dialog>
	);
};

// ---------------------------------------------------------------- new thread

type Where = {kind: 'project'; project: Project} | {kind: 'none'; project: Project} | {kind: 'create'};

// Where a new thread runs. The model comes from the thread you start it from,
// and /model or /effort change it before the first message, as for any thread.
export const NewThreadDialog = ({size, snapshot, onPick, onCreateProject, onClose}: {size: Size; snapshot: Snapshot; onPick: (project: Project, worktree: boolean) => void; onCreateProject: () => void; onClose: () => void}) => {
	const q = useLine();
	const [sel, setSel] = useState(0);
	const [worktree, setWorktree] = useState(true);
	const localScratch = snapshot.projects.find(p => p.scratch && snapshot.machines.find(m => m.id === p.machineId)?.local);
	const projects = snapshot.projects
		.filter(p => !p.scratch)
		.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
		.filter(p => fuzzy(q.value, `${p.name} ${p.machineName} ${p.path}`))
		.map((p, i) => ({p, i, r: matchRank(q.value, p.name, `${p.machineName} ${p.path}`)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.p);
	const choices: Where[] = [
		...(localScratch && !q.value ? [{kind: 'none' as const, project: localScratch}] : []),
		...(!q.value ? [{kind: 'create' as const}] : []),
		...projects.map(p => ({kind: 'project' as const, project: p})),
	];
	const s = Math.min(sel, Math.max(0, choices.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.tab) return setWorktree(w => !w);
		if (key.return && choices[s]) {
			const ch = choices[s];
			if (ch.kind === 'create') return onCreateProject();
			return onPick(ch.project, worktree && ch.kind === 'project');
		}
		const next = moveSel(key, s, choices.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, DIALOG);
	const entries: Entry[] = choices.map(ch =>
		ch.kind === 'project'
			? {key: ch.project.id, group: null, label: ch.project.name, detail: <Text color={c.muted}>{`${ch.project.machineName} ${g.dot} ${shortPath(ch.project.path, size.width - 30)} ${g.dot} ${ago(ch.project.lastUsedAt)}`}</Text>}
			: ch.kind === 'none'
				? {key: 'none', group: null, label: copy.newThread.noProject, detail: <Text color={c.muted}>{copy.newThread.noProjectHint}</Text>}
				: {key: 'create', group: null, label: copy.newThread.newProject, detail: <Text color={c.muted}>{copy.newThread.newProjectHint}</Text>},
	);
	const inner = size.width - 4;
	const rows = size.height - dialogChrome(copy.newThread.subtitle, size.width) - SEARCH_BOX_ROWS - 2;
	return (
		<Dialog width={size.width} title={copy.newThread.title} subtitle={copy.newThread.subtitle} footer={copy.newThread.footer} gap={false}>
			<SearchBox value={q.value} placeholder={copy.newThread.search} width={inner} />
			<Text>
				<Text bold>{`  ${copy.newThread.workIn}  `}</Text>
				<Text color={c.accent}>{worktree ? copy.newThread.where[0] : copy.newThread.where[1]}</Text>
			</Text>
			<Text> </Text>
			<EntryList entries={entries} sel={s} rows={rows} />
		</Dialog>
	);
};

// ---------------------------------------------------------------- rewind

export const RewindDialog = ({size, messages, worktree, onRewind, onClose}: {size: Size; messages: Msg[]; worktree: boolean; onRewind: (userMessageId: string) => void; onClose: () => void}) => {
	const prompts = messages.filter((m): m is Extract<Msg, {kind: 'user'}> => m.kind === 'user');
	const [sel, setSel] = useState(Math.max(0, prompts.length - 1));
	useKeys((_input, key) => {
		if (key.escape) return onClose();
		if (key.return && prompts[sel]) return onRewind(prompts[sel].id);
		setSel(moveSel(key, sel, prompts.length));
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
		if (key.escape || key.return || (key.meta && input === 'u')) onClose();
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
	const [effortIdx, setEffortIdx] = useState(() => Math.max(0, models[sel]?.efforts.indexOf(currentEffort ?? '') ?? 0));
	const m = models[sel];
	const effort = m?.efforts.length ? m.efforts[Math.min(effortIdx, m.efforts.length - 1)]! : null;
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && m) return onPick(m, effort);
		if (/^[1-9]$/.test(input) && models[Number(input) - 1]) return setSel(Number(input) - 1);
		if ((key.leftArrow || key.rightArrow) && m?.efforts.length) {
			const d = key.rightArrow ? 1 : -1;
			return setEffortIdx(i => Math.max(0, Math.min(m.efforts.length - 1, Math.min(i, m.efforts.length - 1) + d)));
		}
		setSel(moveSel(key, sel, models.length));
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

export const NewProjectDialog = ({size, machineName, onCreate, onClose}: {size: Size; machineName: string; onCreate: (name: string, privateRepo: boolean) => void; onClose: () => void}) => {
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
		<Dialog width={size.width} title={copy.newProject.title} subtitle={copy.newProject.subtitle(machineName)} footer={copy.newProject.footer}>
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
