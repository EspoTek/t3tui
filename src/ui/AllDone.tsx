import {useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Machine, Thread} from './model.ts';
import {ago} from './backend.tsx';
import {POPUP, useKeys} from './keys.tsx';
import {navOrder} from './Sidebar.tsx';
import {EntryList, moveSel, type Entry} from './dialogs.tsx';
import {Tapir, tapirHeight} from './Tapir.tsx';
import {glyphFor, sectionOf} from './ui.tsx';

// The page you land on after sending a message to a thread in Needs
// attention, so that you leave it to work instead of watching it. It offers
// the other threads in Needs attention, a new thread, or closing the lid, and
// Esc goes back to the thread you sent to.
//
// The thread you sent to is left out of the list until it has left Needs
// attention (`away`): T3 takes a moment to report it working, and until then
// it still shows as needing you. Once it has been away, its coming back means
// it needs you again, so it is listed like any other.
export const DONE_MAX_WIDTH = 100;
// Shifty sits at the top only when the window has room for him and a few rows of the list.
const TAPIR_MIN_HEIGHT = tapirHeight + 24;

export const AllDone = ({
	width,
	height,
	threads,
	machines,
	sentTo,
	away,
	notice,
	onPick,
	onNew,
	onClose,
	onOther,
}: {
	width: number;
	height: number;
	threads: Thread[];
	machines: Machine[];
	sentTo: Thread;
	away: boolean;
	// What t3tui has to say meanwhile (a thread that needs you, a failure), as
	// the line above the input says it elsewhere.
	notice: {text: string; color?: string} | null;
	onPick: (id: string) => void;
	onNew: () => void;
	onClose: () => void;
	// Keys the page has no use for: stepping through the thread list, the mode.
	onOther: (input: string, key: Key) => void;
}) => {
	const now = Date.now();
	const waiting = navOrder(threads).filter(t => sectionOf(t) === 'attention' && (t.id !== sentTo.id || away));
	const entries: Entry[] = [
		...waiting.map(t => {
			const {glyph, color} = glyphFor(t, 0);
			return {
				key: t.id,
				group: copy.sections.attention,
				label: t.title,
				detail: (
					<>
						<Text color={color}>{glyph}</Text>
						<Text color={c.muted}>{` ${t.projectName} ${g.dot} ${t.machineName} ${g.dot} ${copy.reasons[t.reason ?? 'finished']} ${ago(t.updatedAt, now)}`}</Text>
					</>
				),
			};
		}),
		{key: 'new', group: null, label: copy.done.newThread, detail: <Text color={c.muted}>{copy.done.newThreadKey}</Text>},
	];
	const [sel, setSel] = useState(0);
	const s = Math.min(sel, entries.length - 1);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.shift && (key.upArrow || key.downArrow || key.tab)) return onOther(input, key);
		if (key.return) return s < waiting.length ? onPick(waiting[s]!.id) : onNew();
		setSel(moveSel(input, key, s, entries.length, true));
	}, POPUP);

	// Closing the lid sleeps the machine t3tui runs on, so it pauses that
	// machine's agents. The thread you sent to counts as working there from the
	// moment you sent, before T3 reports it.
	const here = machines.find(m => m.local);
	if (!here) throw new Error('No machine marked local among T3’s machines');
	const pausing = threads.filter(t => t.machineId === here.id && (t.status === 'working' || (t.id === sentTo.id && !away))).length;

	const W = Math.min(width - 4, DONE_MAX_WIDTH);
	const tapir = height >= TAPIR_MIN_HEIGHT;
	// Above the list: a blank row, Shifty, the heading and what was sent, and a
	// blank row. Below it: the lid's lines, the notice, a blank row and the keys.
	const lidRows = pausing ? 2 : 1;
	const rows = Math.max(3, height - 1 - (tapir ? tapirHeight + 1 : 0) - 3 - lidRows - 1 - 2);
	return (
		<Box width={width} height={height} flexDirection="column" alignItems="center" flexShrink={0} overflow="hidden">
			<Box width={W} flexDirection="column" flexGrow={1} overflow="hidden" marginTop={1}>
				{tapir ? (
					<Box flexDirection="column" marginBottom={1} alignSelf="center">
						<Tapir />
					</Box>
				) : null}
				<Text color={c.accent} bold>
					{copy.done.heading}
				</Text>
				<Text color={c.muted} wrap="truncate-end">
					{copy.done.sent(sentTo.title)}
				</Text>
				<Text> </Text>
				<Box flexDirection="column" height={rows} overflow="hidden" flexShrink={0}>
					<EntryList entries={entries} sel={s} rows={rows} />
				</Box>
				<Text wrap="truncate-end">{waiting.length ? copy.done.lidLater : copy.done.lidFree}</Text>
				{pausing ? (
					<Text color={c.warn} wrap="truncate-end">
						{copy.done.lidPauses(pausing, here.name)}
					</Text>
				) : null}
				<Text color={notice?.color} wrap="truncate-end">
					{notice?.text ?? ' '}
				</Text>
			</Box>
			<Box width={W} flexShrink={0} marginTop={1}>
				<Text color={c.muted} italic wrap="truncate-end">
					{copy.done.footer}
				</Text>
			</Box>
		</Box>
	);
};
