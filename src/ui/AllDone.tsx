import {useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Machine, Thread} from './model.ts';
import {ago} from './backend.tsx';
import {POPUP, useKeys} from './keys.tsx';
import {navOrder} from './Sidebar.tsx';
import {EntryList, moveSel, type Entry} from './dialogs.tsx';
import {Tapir, tapirHeight, tapirWidth} from './Tapir.tsx';
import {DotBanner, bannerRows, bannerWidth} from './DotBanner.tsx';
import {LID_ROWS, LID_WIDTH, LidClosing} from './LidClosing.tsx';
import {glyphFor, sectionOf} from './ui.tsx';

// The page you land on when the open thread leaves Needs attention (to work,
// kicked or settled), so that you move on instead of watching it. It offers the
// threads in Needs attention, closing the lid and a new thread, and Esc goes
// back to the thread. That thread is listed too once it needs you again.
export const DONE_MAX_WIDTH = 100;
// Shifty sits at the top only when the window has room for him and a few rows of the list.
const TAPIR_MIN_HEIGHT = tapirHeight + 24;
// The word in lights beside him: the gap between them, and how far down it
// starts, which puts it level with his head (he is nine rows tall, it four).
const BANNER_GAP = 4;
const BANNER_TOP = 2;

export const AllDone = ({
	width,
	height,
	threads,
	machines,
	thread,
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
	// The thread that left Needs attention.
	thread: Thread;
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
	const waiting = navOrder(threads).filter(t => sectionOf(t) === 'attention');

	// Closing the lid sleeps the machine t3tui runs on, so it pauses that
	// machine's agents.
	const here = machines.find(m => m.local);
	if (!here) throw new Error('No machine marked local among T3’s machines');
	const pausing = threads.filter(t => t.machineId === here.id && t.status === 'working').length;

	// The next things to do: the threads that need you, closing the lid (while
	// any do; with none, it is the box above the list instead) and a new thread.
	// Choosing the lid does nothing here: it is there to be done.
	type Next = Entry & {run: (() => void) | null};
	// They have a heading of their own only under threads, so as not to look like more of them.
	const rest = waiting.length ? copy.done.otherwise : null;
	const next: Next[] = [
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
				run: () => onPick(t.id),
			};
		}),
		...(waiting.length
			? [
					{
						key: 'lid',
						group: rest,
						label: copy.done.lid,
						detail: pausing ? <Text color={c.warn}>{copy.done.lidPauses(pausing, here.name)}</Text> : <Text color={c.muted}>{copy.done.lidSafe(here.name)}</Text>,
						run: null,
					},
				]
			: []),
		{key: 'new', group: rest, label: copy.done.newThread, detail: <Text color={c.muted}>{copy.done.newThreadKey}</Text>, run: onNew},
	];
	const [sel, setSel] = useState(0);
	const s = Math.min(sel, next.length - 1);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.shift && (key.upArrow || key.downArrow || key.tab)) return onOther(input, key);
		if (key.return) return next[s]!.run?.();
		setSel(moveSel(input, key, s, next.length, true));
	}, POPUP);

	const W = Math.min(width - 4, DONE_MAX_WIDTH);
	const tapir = height >= TAPIR_MIN_HEIGHT;
	// With nothing waiting: the box saying it is time to close the lid, beside a
	// laptop doing so where there is room for it, then a blank row.
	const textBox = 2 + (pausing ? 2 : 1) + 1;
	const laptopBox = 2 + LID_ROWS + 1;
	// With nothing else waiting, Shifty's word in lights: beside him, level
	// with his head, where both fit across, or else on rows of its own.
	const word = copy.done.shifty;
	const lights = !waiting.length && W >= bannerWidth(word);
	const beside = lights && tapir && W >= bannerWidth(word) + BANNER_GAP + tapirWidth;
	const ownRows = lights && !beside ? bannerRows + 1 : 0;
	// Above the list: a blank row, Shifty, the word on its own rows, the heading
	// and what was sent, a blank row and the lid's box. Below it: the notice, a
	// blank row and the keys.
	const fixed = 1 + (tapir ? tapirHeight + 1 : 0) + ownRows + 3 + 1 + 2;
	const laptop = !waiting.length && W >= LID_WIDTH + 40 && height - fixed - laptopBox >= 3;
	const lidBox = waiting.length ? 0 : laptop ? laptopBox : textBox;
	const rows = Math.max(3, height - fixed - lidBox);
	return (
		<Box width={width} height={height} flexDirection="column" alignItems="center" flexShrink={0} overflow="hidden">
			<Box width={W} flexDirection="column" flexGrow={1} overflow="hidden" marginTop={1}>
				{tapir ? (
					<Box flexDirection="row" marginBottom={1} alignSelf="center">
						{beside ? (
							<Box marginTop={BANNER_TOP} marginRight={BANNER_GAP}>
								<DotBanner word={word} />
							</Box>
						) : null}
						<Tapir />
					</Box>
				) : null}
				{lights && !beside ? (
					<Box marginBottom={1} alignSelf="center">
						<DotBanner word={word} />
					</Box>
				) : null}
				<Text color={c.accent} bold>
					{copy.done.heading}
				</Text>
				<Text color={c.muted} wrap="truncate-end">
					{copy.done.now[sectionOf(thread)](thread.title)}
				</Text>
				<Text> </Text>
				{waiting.length ? null : (
					<Box flexDirection="row" borderStyle="round" borderColor={c.ok} paddingX={1} marginBottom={1} flexShrink={0}>
						{laptop ? <LidClosing /> : null}
						<Box flexDirection="column" justifyContent="center" flexGrow={1} marginLeft={laptop ? 2 : 0}>
							<Text color={c.ok} bold wrap="truncate-end">
								{copy.done.lidFree}
							</Text>
							{pausing ? (
								<Text color={c.warn} wrap={laptop ? 'wrap' : 'truncate-end'}>
									{`${copy.done.lidPauses(pausing, here.name)}.`}
								</Text>
							) : null}
						</Box>
					</Box>
				)}
				<Box flexDirection="column" height={rows} overflow="hidden" flexShrink={0}>
					<EntryList entries={next} sel={s} rows={rows} />
				</Box>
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
