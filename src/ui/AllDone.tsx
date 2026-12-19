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

	// Closing the lid sleeps the machine t3tui runs on, so it pauses that
	// machine's agents. The thread you sent to counts as working there from the
	// moment you sent, before T3 reports it.
	const here = machines.find(m => m.local);
	if (!here) throw new Error('No machine marked local among T3’s machines');
	const pausing = threads.filter(t => t.machineId === here.id && (t.status === 'working' || (t.id === sentTo.id && !away))).length;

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
	// With nothing else waiting: the box saying so, its border, and a blank row under it.
	const lidBox = waiting.length ? 0 : 2 + (pausing ? 2 : 1) + 1;
	// Above the list: a blank row, Shifty, the heading and what was sent, a
	// blank row and the lid's box. Below it: the notice, a blank row and the keys.
	const rows = Math.max(3, height - 1 - (tapir ? tapirHeight + 1 : 0) - 3 - lidBox - 1 - 2);
	return (
		<Box width={width} height={height} flexDirection="column" alignItems="center" flexShrink={0} overflow="hidden">
			<Box width={W} flexDirection="column" flexGrow={1} overflow="hidden" marginTop={1}>
				{tapir ? (
					<Box flexDirection="row" marginBottom={1} alignSelf="center">
						<Bubble text={copy.done.shifty} />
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
				{waiting.length ? null : (
					<Box flexDirection="column" borderStyle="round" borderColor={c.ok} paddingX={1} marginBottom={1} flexShrink={0}>
						<Text color={c.ok} bold wrap="truncate-end">
							{copy.done.lidFree}
						</Text>
						{pausing ? (
							<Text color={c.warn} wrap="truncate-end">
								{`${copy.done.lidPauses(pausing, here.name)}.`}
							</Text>
						) : null}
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

// Shifty's speech bubble, on his left (he faces left), level with his head,
// with its tail running down towards his snout.
export const Bubble = ({text}: {text: string}) => {
	const inner = ` ${text} `;
	const rule = '─'.repeat(inner.length);
	return (
		<Box flexDirection="column" marginTop={1} flexShrink={0}>
			<Text color={c.text}>{`╭${rule}╮ `}</Text>
			<Text>
				{'│'}
				<Text bold>{inner}</Text>
				{'│ '}
			</Text>
			<Text>{`╰${rule.slice(0, -1)}┬╯ `}</Text>
			<Text>{`${' '.repeat(inner.length)}╰─`}</Text>
		</Box>
	);
};
