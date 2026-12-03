import React, {useState} from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {machines, projectById} from './data.ts';
import {useKeys, useTick} from './keys.tsx';
import {orderedThreads} from './Sidebar.tsx';
import {Workspace, useThreadStore, type Overlay} from './Workspace.tsx';
import {elapsedFor, glyphFor, pad, padStart, sectionColor, sectionOf, sectionOrder} from './ui.tsx';

export const Dashboard = ({width: W, height: H}: {width: number; height: number}) => {
	const store = useThreadStore();
	const [threads, setThreads] = store;
	const [col, setCol] = useState(0);
	const [row, setRow] = useState(0);
	const [open, setOpen] = useState<{id: string; overlay: Overlay} | null>(null);
	const [toast, setToast] = useState<string | null>(null);
	const tick = useTick(150);

	const columns = machines.map(m => orderedThreads(threads, 'status').filter(t => projectById(t.projectId).machine === m.id));
	const colThreads = columns[col] ?? [];
	const r = Math.min(row, Math.max(0, colThreads.length - 1));
	const selected = colThreads[r];

	useKeys(
		(input, key) => {
			if (key.leftArrow || input === 'h') return setCol(x => (x + machines.length - 1) % machines.length);
			if (key.rightArrow || input === 'l') return setCol(x => (x + 1) % machines.length);
			if (key.upArrow || input === 'k') return setRow(Math.max(0, r - 1));
			if (key.downArrow || input === 'j') return setRow(Math.min(colThreads.length - 1, r + 1));
			if (key.return && selected) return setOpen({id: selected.id, overlay: null});
			if ((input === 'n' || (key.ctrl && input === 'n')) && selected) return setOpen({id: selected.id, overlay: 'newThread'});
			if ((input === 's' || (key.ctrl && input === 's')) && selected) {
				setThreads(ts => ts.map(t => (t.id === selected.id ? {...t, shelved: !t.shelved} : t)));
				setToast(selected.shelved ? copy.toasts.unshelvedByKey(selected.title) : copy.toasts.shelved(selected.title));
				setTimeout(() => setToast(null), 3500);
			}
		},
		0,
		!open,
	);

	if (open) {
		return (
			<Workspace
				width={W}
				height={H}
				layout="full"
				focusModel="composer"
				initialThread={open.id}
				initialOverlay={open.overlay}
				store={store}
				onBack={() => setOpen(null)}
			/>
		);
	}

	const n = machines.length;
	const colW = Math.floor((W - (n - 1)) / n);
	const bodyH = H - 4;
	const count = (s: string) => threads.filter(t => sectionOf(t) === s).length;

	return (
		<Box width={W} height={H} flexDirection="column">
			<Text wrap="truncate-end">
				<Text color={c.accent} bold>
					{' t3tui'}
				</Text>
				<Text color={c.attention}>{`   ${g.attention} ${copy.dashboard.summary.attention(count('attention'))}`}</Text>
				<Text color={c.working}>{`   ${g.working} ${copy.dashboard.summary.working(count('working'))}`}</Text>
				<Text color={c.shelved}>{`   ${g.shelved} ${copy.dashboard.summary.shelved(count('shelved'))}`}</Text>
			</Text>
			<Text> </Text>
			<Box flexDirection="row" height={bodyH} flexShrink={0}>
				{machines.map((m, mi) => {
					const list = columns[mi]!;
					const active = mi === col;
					const lines: React.ReactNode[] = [];
					for (const s of sectionOrder) {
						const inSection = list.filter(t => sectionOf(t) === s);
						if (!inSection.length) continue;
						lines.push(
							<Text key={s} color={sectionColor[s]} bold>
								{' ' + copy.sections[s].toUpperCase()}
								<Text color={c.faint}> {inSection.length}</Text>
							</Text>,
						);
						for (const t of inSection) {
							const idx = list.indexOf(t);
							const isSel = active && idx === r;
							const {glyph, color} = glyphFor(t, tick);
							const p = projectById(t.projectId);
							lines.push(
								<Box key={t.id} flexDirection="column" flexShrink={0}>
									<Text>
										<Text color={c.accent}>{isSel ? g.block : ' '}</Text>
										<Text color={color}>{glyph} </Text>
										<Text color={isSel ? c.accent : s === 'shelved' ? c.muted : c.text}>{pad(t.title, colW - 3)}</Text>
									</Text>
									<Text>
										<Text color={c.faint}>{pad(`   ${p.name}`, colW - 9)}</Text>
										<Text color={c.faint}>{padStart(s === 'working' ? elapsedFor(t) : t.updated, 8)}</Text>
										<Text>{' '}</Text>
									</Text>
								</Box>,
							);
						}
						lines.push(<Text key={`${s}-gap`}> </Text>);
					}
					if (!list.length) lines.push(<Text key="empty" color={c.faint}>{'  ' + copy.dashboard.empty}</Text>);
					return (
						<Box key={m.id} flexDirection="row" flexShrink={0}>
							<Box width={colW} height={bodyH} flexDirection="column" overflow="hidden">
								<Text>
									<Text color={active ? c.accent : c.repo} bold>
										{' ' + m.name.toUpperCase()}
									</Text>
									<Text color={c.faint}>{pad(`  ${m.os}`, colW - m.name.length - 3)}</Text>
									<Text color={m.online ? c.ok : c.err}>●</Text>
									<Text> </Text>
								</Text>
								<Text color={active ? c.accent : c.rule}>{'─'.repeat(colW)}</Text>
								{lines}
							</Box>
							{mi < n - 1 ? (
								<Box width={1} flexDirection="column">
									{Array.from({length: bodyH}, (_, i) => (
										<Text key={i} color={c.rule}>
											│
										</Text>
									))}
								</Box>
							) : null}
						</Box>
					);
				})}
			</Box>
			<Text color={toast ? c.accent : c.faint} wrap="truncate-end">
				{'  ' + (toast ?? copy.dashboard.footer)}
			</Text>
			<Text> </Text>
		</Box>
	);
};
