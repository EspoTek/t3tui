import {useEffect, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {SearchHit, Thread} from './model.ts';
import {ago, elapsed, useBackend} from './backend.tsx';
import {POPUP, isChord, useEverySecond, useKeys} from './keys.tsx';
import {navSections} from './Sidebar.tsx';
import {EntryList, moveSel, useLine, type Entry} from './dialogs.tsx';
import {SEARCH_BOX_ROWS, SearchBox, fuzzy, glyphFor, matchRank, sectionOf, type Section} from './ui.tsx';

// Search, the one way to find a thread: a screen the size of the new-thread
// screen, opened from the top of the thread list, with ⌘F or with /resume.
// What you type filters titles, projects and machines at once, and from two
// letters on T3 on every connected machine also searches the messages
// themselves. With nothing typed it lists every thread, so it is a way to
// browse them too. The threads you wrote in most recently come first.
export const SEARCH_MAX_WIDTH = 100;

// The thread you wrote in last first; one you never wrote in goes after the rest.
const newestFirst = (a: Thread, b: Thread) => (b.lastWroteAt ?? 0) - (a.lastWroteAt ?? 0) || (a.id < b.id ? -1 : 1);

export const SearchScreen = ({
	width,
	height,
	threads,
	currentId,
	onPick,
	onKick,
	onKickUntil,
	onSettle,
	onClose,
	onOther,
}: {
	width: number;
	height: number;
	threads: Thread[];
	currentId: string | null;
	onPick: (id: string) => void;
	onKick: (id: string) => void;
	// With Shift: choosing when it comes back.
	onKickUntil: (id: string) => void;
	onSettle: (id: string) => void;
	onClose: () => void;
	// Keys the screen has no use for: stepping through the thread list, the mode.
	onOther: (input: string, key: Key) => void;
}) => {
	const backend = useBackend();
	useEverySecond(threads.some(t => t.status === 'working'));
	const q = useLine();
	const [hits, setHits] = useState<SearchHit[] | null>([]);
	const [error, setError] = useState<string | null>(null);
	const query = q.value.trim();
	useEffect(() => {
		if (query.length < 2) {
			setHits([]);
			setError(null);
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
	// The project, the machine, and how long the thread has been working or how
	// long ago you last wrote in it, left out if you never have.
	const whereAndWhen = (t: Thread) => {
		const when = sectionOf(t) === 'working' ? elapsed(t.startedAt, now) : t.lastWroteAt === null ? null : ago(t.lastWroteAt, now);
		return [t.projectName, t.machineName, ...(when === null ? [] : [when])].join(` ${g.dot} `);
	};
	const detailOf = (t: Thread) => {
		const {glyph, color} = glyphFor(t);
		return (
			<>
				<Text color={color}>{glyph}</Text>
				<Text color={c.muted}>{` ${whereAndWhen(t)}`}</Text>
			</>
		);
	};
	// With nothing typed the sections keep their order. A search puts threads
	// that hold what you typed before those that only have its letters somewhere
	// in that order, which for a short word is most of them.
	const place = (t: Thread) =>
		query ? Number(Math.min(matchRank(query, t.title, `${t.projectName} ${t.machineName}`), matchRank(query, t.projectName, t.title)) > 2) : navSections.indexOf(sectionOf(t));
	const titled = threads
		.filter(t => fuzzy(query, `${t.projectName} ${t.title} ${t.machineName}`))
		.map(t => ({t, p: place(t)}))
		.sort((a, b) => a.p - b.p || newestFirst(a.t, b.t))
		.map(x => x.t);
	const byMessage = (hits ?? [])
		.filter(h => !titled.some(t => t.id === h.threadId))
		.flatMap(h => {
			const t = threads.find(x => x.id === h.threadId);
			return t ? [{t, h}] : [];
		})
		.sort((a, b) => newestFirst(a.t, b.t));
	const entries: Entry[] = [
		...titled.map(t => ({key: t.id, group: query ? null : copy.sections[sectionOf(t) as Section], label: t.title, detail: detailOf(t)})),
		...byMessage.map(({t, h}) => ({
			key: `m-${t.id}`,
			group: copy.search.inMessages,
			label: t.title,
			detail: (
				<>
					<Text color={c.muted}>{`${whereAndWhen(t)} ${g.dot} …${h.before.replace(/^…/, '').replace(/\s+/g, ' ').slice(-30)}`}</Text>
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
		// Shift+↑/↓ step through the thread list from here as from anywhere else.
		if (key.shift && (key.upArrow || key.downArrow || key.tab)) return onOther(input, key);
		if (key.return && ids[s]) return onPick(ids[s]);
		if (isChord(key) && input.toLowerCase() === 'k' && ids[s]) return key.shift ? onKickUntil(ids[s]) : onKick(ids[s]);
		if (isChord(key) && input === 's' && ids[s]) return onSettle(ids[s]);
		const next = moveSel(input, key, s, entries.length);
		if (next !== s) return setSel(next);
		if (q.handle(input, key)) setSel(0);
	}, POPUP);

	const W = Math.min(width - 4, SEARCH_MAX_WIDTH);
	const status = error ?? (hits === null ? copy.search.searching : entries.length ? null : copy.search.none);
	// Above the list: a blank row, the title, the box and the status row. Below it: the keys.
	const rows = height - 2 - SEARCH_BOX_ROWS - 1 - 2;
	return (
		<Box width={width} height={height} flexDirection="column" alignItems="center" flexShrink={0} overflow="hidden">
			<Box width={W} flexDirection="column" flexGrow={1} overflow="hidden" marginTop={1}>
				<Text color={c.accent} bold>
					{copy.search.title}
				</Text>
				<SearchBox value={q.value} placeholder={copy.search.placeholder} width={W} />
				{status ? <Text color={error ? c.err : c.muted}>{`  ${status}`}</Text> : <Text> </Text>}
				<Box flexDirection="column" height={rows} overflow="hidden" flexShrink={0}>
					<EntryList entries={entries} sel={s} rows={rows} />
				</Box>
			</Box>
			<Box width={W} flexShrink={0}>
				<Text color={c.muted} italic wrap="truncate-end">
					{copy.search.footer}
				</Text>
			</Box>
		</Box>
	);
};
