import React, {useMemo, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {importScan, machines, models, projectById, projects, type Project, type Thread} from './data.ts';
import {useKeys, useTick} from './keys.tsx';
import {orderedThreads} from './Sidebar.tsx';
import {ageMinutes, elapsedFor, fuzzy, glyphFor, matchRank, pad, padStart, Panel, sectionOf, slug, trunc} from './ui.tsx';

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
		if (input && !key.ctrl && !key.meta && !key.return && !key.escape && !key.tab) {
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
		<Text color={c.text}>{value}</Text>
		<Text inverse> </Text>
		{value ? null : <Text color={c.faint}> {placeholder}</Text>}
	</Text>
);

// Keep `sel` visible in a window of `rows`.
const windowAround = <T,>(items: T[], sel: number, rows: number) => {
	const start = Math.max(0, Math.min(sel - Math.floor(rows / 2), items.length - rows));
	return {start, items: items.slice(start, start + rows)};
};

const moveSel = (key: Key, input: string, sel: number, n: number) => {
	if (key.upArrow || (key.ctrl && input === 'p')) return Math.max(0, sel - 1);
	if (key.downArrow || (key.ctrl && input === 'n')) return Math.min(n - 1, sel + 1);
	return sel;
};

// ---------------------------------------------------------------- switcher

export const Switcher = ({
	area,
	threads,
	currentId,
	tick,
	onPick,
	onShelve,
	onClose,
}: {
	area: Area;
	threads: Thread[];
	currentId: string;
	tick: number;
	onPick: (id: string) => void;
	onShelve: (id: string) => void;
	onClose: () => void;
}) => {
	const q = useLine();
	const rankOf = (t: Thread) => {
		const p = projectById(t.projectId);
		return Math.min(matchRank(q.value, t.title, `${p.name} ${p.machine}`), matchRank(q.value, p.name, `${t.title} ${p.machine}`));
	};
	const list = orderedThreads(threads, 'status')
		.filter(t => {
			const p = projectById(t.projectId);
			return fuzzy(q.value, `${p.name} ${t.title} ${p.machine}`);
		})
		.map((t, i) => ({t, i, r: rankOf(t)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.t);
	const [sel, setSel] = useState(() => Math.max(0, list.findIndex(t => t.id === currentId)));
	const s = Math.min(sel, Math.max(0, list.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && list[s]) return onPick(list[s].id);
		if (key.ctrl && input === 's' && list[s]) return onShelve(list[s].id);
		const next = moveSel(key, input, s, list.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, POPUP);
	const width = Math.min(84, area.width - 4);
	const height = Math.min(26, area.height - 2);
	const rows = height - 6;
	const view = windowAround(list, s, rows);
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.switcher.title} footer={copy.switcher.footer}>
			<Field value={q.value} placeholder={copy.switcher.placeholder} />
			<Text> </Text>
			{view.items.map((t, i) => {
				const idx = view.start + i;
				const p = projectById(t.projectId);
				const {glyph, color} = glyphFor(t, tick);
				const selected = idx === s;
				const meta = `${p.name} ${g.dot} ${p.machine}`;
				const inner = width - 4;
				const titleW = inner - 4 - 24 - 8;
				return (
					<Text key={t.id}>
						<Text color={c.accent}>{selected ? g.block : ' '}</Text>
						<Text color={color}>{glyph} </Text>
						<Text color={selected ? c.accent : sectionOf(t) === 'shelved' ? c.muted : c.text}>{pad(t.title, titleW)}</Text>
						<Text color={c.muted}> {pad(meta, 23)}</Text>
						<Text color={c.faint}>{padStart(sectionOf(t) === 'working' ? elapsedFor(t) : t.updated, 8)}</Text>
					</Text>
				);
			})}
			{list.length === 0 ? <Text color={c.faint}>  no threads match</Text> : null}
		</Panel>
	);
};

// ---------------------------------------------------------------- new thread

export type NewThreadOpts = {project: Project; model: string; effort: string; where: string; branch: string};

export const NewThreadPicker = ({area, onCreate, onClose}: {area: Area; onCreate: (o: NewThreadOpts) => void; onClose: () => void}) => {
	const q = useLine();
	const [sel, setSel] = useState(0);
	const [step, setStep] = useState<'project' | 'options'>('project');
	const [field, setField] = useState(0);
	const [modelIdx, setModelIdx] = useState(1);
	const [effortIdx, setEffortIdx] = useState(3);
	const [whereIdx, setWhereIdx] = useState(0);
	const list = [...projects]
		.sort((a, b) => ageMinutes(a.lastUsed) - ageMinutes(b.lastUsed))
		.filter(p => fuzzy(q.value, `${p.name} ${p.machine} ${p.repo ?? ''}`))
		.map((p, i) => ({p, i, r: matchRank(q.value, p.name, `${p.machine} ${p.repo ?? ''}`)}))
		.sort((a, b) => a.r - b.r || a.i - b.i)
		.map(x => x.p);
	const s = Math.min(sel, Math.max(0, list.length - 1));
	const project = list[s];
	const model = models[modelIdx]!;
	const effort = model.efforts[Math.min(effortIdx, model.efforts.length - 1)]!;
	const where = copy.newThread.where[whereIdx]!;
	const branch = whereIdx === 0 ? 't3/new-thread' : (project?.defaultBranch ?? 'master');

	useKeys((input, key) => {
		if (step === 'project') {
			if (key.escape) return onClose();
			if (key.return && project) return setStep('options');
			const next = moveSel(key, input, s, list.length);
			if (next !== s) return setSel(next);
			if (q.handle(input, key)) setSel(0);
			return;
		}
		if (key.escape) return setStep('project');
		if (key.return && project) return onCreate({project, model: model.name, effort, where, branch});
		if (key.tab || key.downArrow) return setField(f => (f + 1) % 3);
		if (key.upArrow) return setField(f => (f + 2) % 3);
		const d = key.rightArrow ? 1 : key.leftArrow ? -1 : 0;
		if (!d) return;
		if (field === 0) setModelIdx(i => (i + d + models.length) % models.length);
		if (field === 1) setEffortIdx(i => (i + d + model.efforts.length) % model.efforts.length);
		if (field === 2) setWhereIdx(i => (i + d + 2) % 2);
	}, POPUP);

	const width = Math.min(84, area.width - 4);
	const height = Math.min(24, area.height - 2);
	if (step === 'options' && project) {
		const row = (i: number, label: string, value: string, color?: string) => (
			<Text key={label}>
				<Text color={c.accent}>{field === i ? g.block : ' '}</Text>
				<Text color={c.muted}>{pad(label, 10)}</Text>
				<Text color={c.faint}>{field === i ? '‹ ' : '  '}</Text>
				<Text color={color} bold={field === i}>
					{value}
				</Text>
				<Text color={c.faint}>{field === i ? ' ›' : ''}</Text>
			</Text>
		);
		return (
			<Panel width={width} height={14} areaWidth={area.width} areaHeight={area.height} title={copy.newThread.titleOptions} footer={copy.newThread.footerOptions}>
				<Text>
					<Text color={c.repo} bold>
						{project.name}
					</Text>
					<Text color={c.muted}>
						{' '}
						on {project.machine} {g.dot} {project.path}
					</Text>
				</Text>
				<Text> </Text>
				{row(0, copy.newThread.fields.model, model.name, c.model)}
				{row(1, copy.newThread.fields.effort, effort, c.model)}
				{row(2, copy.newThread.fields.where, where, c.text)}
				<Text>
					<Text color={c.muted}>{' ' + pad(copy.newThread.fields.branch, 10)}</Text>
					<Text color={c.branch}>{'  ' + branch}</Text>
					<Text color={c.faint}>{whereIdx === 0 ? '  (named after your first message)' : ''}</Text>
				</Text>
			</Panel>
		);
	}
	const rows = height - 6;
	const view = windowAround(list, s, rows);
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.newThread.titleProject} footer={copy.newThread.footerProject}>
			<Field value={q.value} placeholder={copy.newThread.placeholder} />
			<Text> </Text>
			{view.items.map((p, i) => {
				const selected = view.start + i === s;
				return (
					<Text key={p.id}>
						<Text color={c.accent}>{selected ? g.block : ' '}</Text>
						<Text color={c.repo} bold={selected}>
							{pad(p.name, 16)}
						</Text>
						<Text color={c.text}>{pad(p.machine, 9)}</Text>
						<Text color={c.muted}>{pad(p.repo ?? 'no remote', width - 4 - 1 - 16 - 9 - 10)}</Text>
						<Text color={c.faint}>{padStart(p.lastUsed + ' ago', 10)}</Text>
					</Text>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- rewind

export const Rewind = ({
	area,
	thread,
	onRewind,
	onClose,
}: {
	area: Area;
	thread: Thread;
	onRewind: (messageIndex: number) => void;
	onClose: () => void;
}) => {
	const prompts = thread.messages.map((m, i) => ({m, i})).filter(x => x.m.kind === 'user');
	const [sel, setSel] = useState(prompts.length - 1);
	const [mode, setMode] = useState(0);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.tab) return setMode(m => (m + 1) % copy.rewind.modes.length);
		if (key.return && prompts[sel]) return onRewind(prompts[sel].i);
		setSel(moveSel(key, input, sel, prompts.length));
	}, POPUP);
	const changedAfter = (i: number) =>
		new Set(thread.messages.slice(i).flatMap(m => (m.kind === 'diff' ? [m.file] : m.kind === 'tool' && ['Update', 'Write'].includes(m.name) ? [m.arg] : []))).size;
	const width = Math.min(90, area.width - 4);
	return (
		<Panel width={width} height={Math.min(10 + prompts.length * 2, area.height - 2)} areaWidth={area.width} areaHeight={area.height} title={copy.rewind.title} footer={copy.rewind.footer}>
			<Text color={c.muted}>{copy.rewind.subtitle}</Text>
			<Text> </Text>
			{prompts.map(({m, i}, k) => {
				const selected = k === sel;
				if (m.kind !== 'user') return null;
				return (
					<Box key={i} flexDirection="column" flexShrink={0}>
						<Text>
							<Text color={c.accent}>{selected ? g.block : ' '}</Text>
							<Text color={c.faint}>{m.at}  </Text>
							<Text color={selected ? c.accent : c.text}>{pad(m.text, width - 14)}</Text>
						</Text>
						<Text color={c.faint}>{'        ' + copy.rewind.filesChanged(changedAfter(i))}</Text>
					</Box>
				);
			})}
			<Text> </Text>
			<Text>
				{copy.rewind.modes.map((label, i) => (
					<Text key={label} color={i === mode ? c.accent : c.faint} bold={i === mode}>
						{i === mode ? `[${label}]` : ` ${label} `}
						{'  '}
					</Text>
				))}
			</Text>
		</Panel>
	);
};

// ---------------------------------------------------------------- search

type Hit = {thread: Thread; before: string; match: string; after: string; more: number};

const findHits = (threads: Thread[], query: string): Hit[] => {
	if (query.length < 2) return [];
	const q = query.toLowerCase();
	const hits: Hit[] = [];
	for (const t of threads) {
		const texts = [
			t.title,
			...t.messages.flatMap(m =>
				m.kind === 'user' || m.kind === 'assistant' || m.kind === 'error'
					? [m.text]
					: m.kind === 'tool'
						? [m.arg, ...(m.out ?? [])]
						: m.kind === 'diff'
							? m.lines.map(l => l.t)
							: [],
			),
		];
		const matching = texts.filter(text => text.toLowerCase().includes(q));
		const first = matching.find(text => text !== t.title) ?? matching[0];
		if (first === undefined) continue;
		const at = first.toLowerCase().indexOf(q);
		const start = Math.max(0, at - 30);
		hits.push({
			thread: t,
			before: (start > 0 ? '…' : '') + first.slice(start, at),
			match: first.slice(at, at + query.length),
			after: first.slice(at + query.length, at + query.length + 70),
			more: matching.length - 1,
		});
	}
	return hits;
};

export const Search = ({
	area,
	threads,
	initialQuery,
	tick,
	onOpen,
	onClose,
}: {
	area: Area;
	threads: Thread[];
	initialQuery: string;
	tick: number;
	onOpen: (id: string) => void;
	onClose: () => void;
}) => {
	const q = useLine(initialQuery);
	const [sel, setSel] = useState(0);
	const hits = useMemo(() => findHits(threads, q.value), [threads, q.value]);
	const s = Math.min(sel, Math.max(0, hits.length - 1));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && hits[s]) return onOpen(hits[s].thread.id);
		const next = moveSel(key, input, s, hits.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, POPUP);
	const width = Math.min(100, area.width - 4);
	const height = Math.min(30, area.height - 2);
	const rows = Math.floor((height - 7) / 2);
	const view = windowAround(hits, s, rows);
	const matchCount = hits.reduce((n, h) => n + 1 + h.more, 0);
	return (
		<Panel width={width} height={height} areaWidth={area.width} areaHeight={area.height} title={copy.search.title} footer={copy.search.footer}>
			<Field value={q.value} placeholder={copy.search.placeholder} />
			<Text color={c.faint}>{hits.length ? copy.search.count(matchCount, hits.length) : q.value.length >= 2 ? copy.search.none : ' '}</Text>
			{view.items.map((h, i) => {
				const selected = view.start + i === s;
				const p = projectById(h.thread.projectId);
				const {glyph, color} = glyphFor(h.thread, tick);
				return (
					<Box key={view.start + i} flexDirection="column" flexShrink={0}>
						<Text>
							<Text color={c.accent}>{selected ? g.block : ' '}</Text>
							<Text color={color}>{glyph} </Text>
							<Text color={c.repo}>{p.name}</Text>
							<Text color={c.faint}> {g.arrow} </Text>
							<Text color={selected ? c.accent : c.text}>{pad(h.thread.title, width - 4 - 3 - p.name.length - 3 - 10)}</Text>
							<Text color={c.muted}>{padStart(p.machine, 10)}</Text>
						</Text>
						<Text wrap="truncate-end">
							<Text color={c.muted}>{'    ' + h.before}</Text>
							<Text color={c.highlight} inverse bold>
								{h.match}
							</Text>
							<Text color={c.muted}>{h.after}</Text>
							{h.more ? <Text color={c.faint}>{`  +${h.more} more`}</Text> : null}
						</Text>
					</Box>
				);
			})}
		</Panel>
	);
};

// ---------------------------------------------------------------- help

export const Help = ({area, onClose}: {area: Area; onClose: () => void}) => {
	useKeys((_input, key) => {
		if (key.escape || key.return || _input === '?') onClose();
	}, POPUP);
	return (
		<Panel width={56} height={copy.help.rows.length + 4} areaWidth={area.width} areaHeight={area.height} title={copy.help.title} footer="esc close">
			{copy.help.rows.map(([k, label]) => (
				<Text key={k}>
					<Text color={c.accent}>{pad(k!, 20)}</Text>
					<Text color={c.text}>{label}</Text>
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- model

export const ModelPicker = ({area, current, onPick, onClose}: {area: Area; current: string; onPick: (name: string) => void; onClose: () => void}) => {
	const [sel, setSel] = useState(Math.max(0, models.findIndex(m => m.name === current)));
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return onPick(models[sel]!.name);
		setSel(moveSel(key, input, sel, models.length));
	}, POPUP);
	return (
		<Panel width={50} height={models.length + 5} areaWidth={area.width} areaHeight={area.height} title="Model" footer="↑↓ select  enter switch  esc close">
			<Text> </Text>
			{models.map((m, i) => (
				<Text key={m.name}>
					<Text color={c.accent}>{i === sel ? g.block : ' '}</Text>
					<Text color={c.model}>{pad(m.name, 18)}</Text>
					<Text color={c.muted}>{pad(m.provider, 8)}</Text>
					<Text color={c.ok}>{m.name === current ? g.check : ''}</Text>
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- new project

export const NewProject = ({area, onCreate, onClose}: {area: Area; onCreate: (name: string, machine: string, repo: boolean) => void; onClose: () => void}) => {
	const [field, setField] = useState(1);
	const [machineIdx, setMachineIdx] = useState(0);
	const [repoIdx, setRepoIdx] = useState(0);
	const name = useLine('tide-tables');
	const machine = machines[machineIdx]!;
	const s = slug(name.value);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return && s) return onCreate(s, machine.id, repoIdx === 0);
		if (key.tab || key.downArrow) return setField(f => (f + 1) % 3);
		if (key.upArrow) return setField(f => (f + 2) % 3);
		const d = key.rightArrow ? 1 : key.leftArrow ? -1 : 0;
		if (field === 0 && d) return setMachineIdx(i => (i + d + machines.length) % machines.length);
		if (field === 2 && d) return setRepoIdx(i => (i + d + 2) % 2);
		if (field === 1) name.handle(input, key);
	}, POPUP);
	const row = (i: number, label: string, value: React.ReactNode) => (
		<Text key={label}>
			<Text color={c.accent}>{field === i ? g.block : ' '}</Text>
			<Text color={c.muted}>{pad(label, 13)}</Text>
			{value}
		</Text>
	);
	const steps = [...copy.newProject.steps(`~/git/${s || '…'} on ${machine.name}`), ...(repoIdx === 0 ? [`acme/${s || '…'} (private)`] : [])];
	return (
		<Panel width={70} height={15} areaWidth={area.width} areaHeight={area.height} title={copy.newProject.title} footer={copy.newProject.footer}>
			<Text> </Text>
			{row(0, copy.newProject.fields.machine, <Text color={c.text}>{field === 0 ? `‹ ${machine.name} ›` : `  ${machine.name}`}</Text>)}
			{row(
				1,
				copy.newProject.fields.name,
				<Text>
					<Text color={c.repo}>{'  ' + name.value}</Text>
					{field === 1 ? <Text inverse> </Text> : null}
				</Text>,
			)}
			{row(2, copy.newProject.fields.repo, <Text color={c.text}>{field === 2 ? `‹ ${copy.newProject.repoChoices[repoIdx]} ›` : `  ${copy.newProject.repoChoices[repoIdx]}`}</Text>)}
			<Text> </Text>
			<Text color={c.muted}>{copy.newProject.creates}</Text>
			{steps.map(x => (
				<Text key={x} color={c.text}>
					{'  '}
					<Text color={c.ok}>+</Text> {x}
				</Text>
			))}
		</Panel>
	);
};

// ---------------------------------------------------------------- ~/git import

export const ImportScan = ({area, onClose}: {area: Area; onClose: () => void}) => {
	const tick = useTick(100);
	useKeys((_input, key) => {
		if (key.escape || key.return) onClose();
	}, POPUP);
	const width = Math.min(96, area.width - 4);
	const doneAt = (i: number) => 8 + i * 7;
	const all = importScan.every((_, i) => tick >= doneAt(i));
	const totals = importScan.reduce((a, m) => ({imported: a.imported + m.imported.length, attached: a.attached + m.attached.length}), {imported: 0, attached: 0});
	return (
		<Panel width={width} height={Math.min(30, area.height - 2)} areaWidth={area.width} areaHeight={area.height} title={copy.importScan.title} footer={copy.importScan.footer}>
			<Text> </Text>
			{importScan.map((m, i) => {
				const done = tick >= doneAt(i);
				return (
					<Box key={m.machine} flexDirection="column" flexShrink={0} marginBottom={1}>
						<Text>
							<Text color={done ? c.ok : c.working}>{done ? g.check : g.spinner[tick % g.spinner.length]} </Text>
							<Text color={c.text} bold>
								{pad(m.machine, 9)}
							</Text>
							<Text color={c.muted}>{done ? copy.importScan.known(m.known) : copy.importScan.scanning(m.machine)}</Text>
						</Text>
						{done && m.imported.length ? (
							<Text wrap="truncate-end">
								<Text color={c.ok}>{'    + '}</Text>
								<Text color={c.muted}>{copy.importScan.imported}: </Text>
								<Text color={c.repo}>{m.imported.join(', ')}</Text>
							</Text>
						) : null}
						{done && m.attached.length ? (
							<Text wrap="truncate-end">
								<Text color={c.accent}>{'    ⌂ '}</Text>
								<Text color={c.muted}>{copy.importScan.attached}: </Text>
								<Text color={c.text}>{m.attached.map(([wt, parent]) => `${wt} → ${parent}`).join(', ')}</Text>
							</Text>
						) : null}
						{done && m.skipped.length ? (
							<Text wrap="truncate-end">
								<Text color={c.faint}>{'    - '}</Text>
								<Text color={c.faint}>
									{copy.importScan.skipped}: {m.skipped.join(', ')}
								</Text>
							</Text>
						) : null}
					</Box>
				);
			})}
			{all ? (
				<Text color={c.text}>
					{trunc(`${totals.imported} new projects, ${totals.attached} worktrees attached to their repos`, width - 4)}
				</Text>
			) : null}
		</Panel>
	);
};
