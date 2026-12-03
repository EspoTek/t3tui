import React from 'react';
import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {machines, projectById, type Thread} from './data.ts';
import {ageMinutes, elapsedFor, glyphFor, pad, padStart, prParts, sectionColor, sectionOf, sectionOrder, type Section} from './ui.tsx';

export type Grouping = 'status' | 'status-project' | 'machine';

type Line = {key: string; node: React.ReactNode; threadId?: string};

const metaFor = (t: Thread) => {
	const s = sectionOf(t);
	if (s === 'working') return elapsedFor(t);
	if (s === 'attention') return `${copy.reasons[t.reason ?? 'finished']} ${t.updated}`;
	return t.updated;
};

// Within a section the most recently updated thread comes first.
const byRecency = (ts: Thread[]) => [...ts].sort((a, b) => ageMinutes(a.updated) - ageMinutes(b.updated));

export const orderedThreads = (threads: Thread[], grouping: Grouping): Thread[] => {
	threads = byRecency(threads);
	if (grouping === 'machine') {
		return machines.flatMap(m =>
			sectionOrder.flatMap(s => threads.filter(t => projectById(t.projectId).machine === m.id && sectionOf(t) === s)),
		);
	}
	return sectionOrder.flatMap(s => {
		const inSection = threads.filter(t => sectionOf(t) === s);
		if (grouping === 'status-project') {
			const order = [...new Set(inSection.map(t => t.projectId))];
			return order.flatMap(pid => inSection.filter(t => t.projectId === pid));
		}
		return inSection;
	});
};

export const Sidebar = ({
	threads,
	width,
	height,
	currentId,
	cursorId,
	navFocused,
	grouping,
	tick,
	flashId,
}: {
	threads: Thread[];
	width: number;
	height: number;
	currentId: string;
	cursorId: string;
	navFocused: boolean;
	grouping: Grouping;
	tick: number;
	flashId?: string | null;
}) => {
	const W = width;
	const lines: Line[] = [];

	const row = (t: Thread, opts: {twoLine: boolean; showProject: boolean; showMachine: boolean}) => {
		const {glyph, color} = glyphFor(t, tick);
		const isCursor = t.id === cursorId;
		const isCurrent = t.id === currentId;
		const flashing = t.id === flashId;
		// The nav cursor and the arrival flash are the two things that must stand
		// out, so they draw the whole row in reverse video in one colour.
		const loud = flashing || (isCursor && navFocused);
		const tone = (x: string | undefined) => (loud ? (flashing ? c.attention : c.accent) : x);
		const marker = isCurrent ? g.block : ' ';
		const project = projectById(t.projectId);
		const pr = t.pr ? prParts(t.pr) : [];
		const prWidth = pr.reduce((n, p) => n + p.text.length, 0) + (pr.length ? 1 : 0);
		if (opts.twoLine) {
			// Line 1: title, with the PR badge at the right. Line 2: where it
			// lives, with why it's here and how long ago at the right.
			lines.push({
				key: `${t.id}-a`,
				threadId: t.id,
				node: (
					<Text inverse={loud}>
						<Text color={tone(c.accent)}>{marker}</Text>
						<Text color={tone(color)}>{glyph} </Text>
						<Text color={tone(isCurrent ? c.accent : c.text)} bold={isCurrent}>
							{pad(t.title, W - 3 - prWidth)}
						</Text>
						{pr.map((p, i) => (
							<Text key={i} color={tone(p.color)}>
								{i === 0 ? ' ' : ''}
								{p.text}
							</Text>
						))}
					</Text>
				),
			});
			const where = [opts.showProject ? project.name : null, opts.showMachine ? project.machine : null].filter(Boolean).join(` ${g.dot} `);
			const why = metaFor(t);
			lines.push({
				key: `${t.id}-b`,
				threadId: t.id,
				node: (
					<Text inverse={loud}>
						<Text color={tone(c.muted)}>{pad('   ' + where, W - why.length - 1)}</Text>
						<Text color={tone(sectionOf(t) === 'attention' ? color : c.faint)}>{padStart(why, why.length + 1)}</Text>
					</Text>
				),
			});
		} else {
			const right = metaFor(t);
			lines.push({
				key: t.id,
				threadId: t.id,
				node: (
					<Text inverse={loud}>
						<Text color={tone(c.accent)}>{marker}</Text>
						<Text color={tone(color)}>{glyph} </Text>
						<Text color={tone(isCurrent ? c.accent : sectionOf(t) === 'shelved' ? c.muted : c.text)} bold={isCurrent}>
							{pad(t.title, W - 4 - right.length - 1)}
						</Text>
						<Text color={tone(c.faint)}>{padStart(right, right.length + 1)}</Text>
					</Text>
				),
			});
		}
	};

	const header = (label: string, color: string | undefined, count: number, key: string) => {
		lines.push({key: `${key}-gap`, node: <Text> </Text>});
		lines.push({
			key,
			node: (
				<Text>
					<Text color={color} bold>
						{' '}
						{label.toUpperCase()}
					</Text>
					<Text color={c.faint}> {count}</Text>
				</Text>
			),
		});
	};

	if (grouping === 'machine') {
		for (const m of machines) {
			const mine = orderedThreads(threads, 'status').filter(t => projectById(t.projectId).machine === m.id);
			const need = mine.filter(t => sectionOf(t) === 'attention').length;
			const work = mine.filter(t => sectionOf(t) === 'working').length;
			lines.push({key: `${m.id}-gap`, node: <Text> </Text>});
			lines.push({
				key: m.id,
				node: (
					<Text>
						<Text color={c.repo} bold>
							{' '}
							{m.name.toUpperCase()}
						</Text>
						<Text color={c.faint}> {m.os}</Text>
						{need ? <Text color={c.attention}>{`  ${g.attention} ${need}`}</Text> : null}
						{work ? <Text color={c.working}>{`  ${g.working} ${work}`}</Text> : null}
					</Text>
				),
			});
			for (const t of mine) row(t, {twoLine: false, showProject: true, showMachine: false});
		}
	} else {
		for (const s of sectionOrder) {
			const inSection = orderedThreads(threads, grouping).filter(t => sectionOf(t) === s);
			if (!inSection.length) continue;
			header(copy.sections[s as Section], sectionColor[s], inSection.length, s);
			const twoLine = grouping === 'status' && (s === 'attention' || s === 'working');
			let lastProject = '';
			const shown = s === 'settled' ? inSection.slice(0, 4) : inSection;
			for (const t of shown) {
				if (grouping === 'status-project' && t.projectId !== lastProject) {
					const pr = projectById(t.projectId);
					lines.push({
						key: `${s}-${t.projectId}`,
						node: (
							<Text>
								<Text color={c.repo}>{'   ' + pr.name}</Text>
								<Text color={c.faint}> {pr.machine}</Text>
							</Text>
						),
					});
					lastProject = t.projectId;
				}
				row(t, {twoLine, showProject: grouping === 'status', showMachine: grouping === 'status'});
			}
			if (shown.length < inSection.length) {
				lines.push({key: `${s}-more`, node: <Text color={c.faint}>{`   … ${inSection.length - shown.length} more`}</Text>});
			}
		}
	}

	// Scroll so the cursor row stays on screen, with the top header in view when it fits.
	const bodyHeight = height - 1;
	const cursorLine = lines.findIndex(l => l.threadId === cursorId);
	let offset = 0;
	if (cursorLine > bodyHeight - 3) offset = Math.min(cursorLine - bodyHeight + 3, lines.length - bodyHeight);
	const visible = lines.slice(offset, offset + bodyHeight);
	const online = machines.filter(m => m.online).length;

	return (
		<Box width={W} height={height} flexDirection="column" overflow="hidden">
			<Text>
				<Text color={c.accent} bold>
					{' t3tui'}
				</Text>
				<Text color={c.faint}>{padStart(`${online} machines`, W - 6)}</Text>
			</Text>
			{visible.map(l => (
				<Box key={l.key} flexShrink={0} width={W}>
					{l.node}
				</Box>
			))}
		</Box>
	);
};

