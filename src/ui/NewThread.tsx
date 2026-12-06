import {Box, Text} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {Tapir, tapirHeight} from './Tapir.tsx';
import {modeLook} from './ui.tsx';

// The screen a new thread starts from, which is also what t3tui opens on. The
// tapir and one question sit above the input in the middle of the window, and
// under the input are the project, folder, model and permission mode the
// thread will get, then the keys that change them, in the same order. Nothing
// exists in T3 until the first message is sent.

// Rows the heading takes, with and without the tapir (which is left out when
// the window is too short for it).
export const NEW_HEADING_ROWS = 2;
export const NEW_TAPIR_ROWS = tapirHeight + 1;

export const NewThreadHeading = ({width, tapir}: {width: number; tapir: boolean}) => (
	<Box width={width} flexDirection="column" alignItems="center" flexShrink={0}>
		{tapir ? (
			<Box flexDirection="column" marginBottom={1}>
				<Tapir />
			</Box>
		) : null}
		<Box marginBottom={1}>
			<Text bold>{copy.newThread.heading}</Text>
		</Box>
	</Box>
);

// Parts joined with " · ", moved to a new row where one won't fit, so a narrow
// window shows every part instead of cutting the last ones off. A part may
// have a colour of its own.
type Part = {text: string; color?: string};
const joined = (parts: Part[], width: number): Part[][] => {
	const rows: Part[][] = [];
	let used = 0;
	for (const part of parts) {
		const last = rows.at(-1);
		if (last && used + 3 + part.text.length <= width) {
			last.push(part);
			used += 3 + part.text.length;
		} else {
			rows.push([part]);
			used = part.text.length;
		}
	}
	return rows;
};

const Parts = ({rows, color}: {rows: Part[][]; color?: string}) => (
	<>
		{rows.map((row, i) => (
			<Text key={i} color={color} wrap="truncate-end">
				{'  '}
				{row.map((part, k) => (
					<Text key={k}>
						{k ? ` ${g.dot} ` : ''}
						<Text color={part.color}>{part.text}</Text>
					</Text>
				))}
			</Text>
		))}
	</>
);

export const NewThreadTarget = ({
	width,
	project,
	machine,
	model,
	effort,
	mode,
	worktree,
	scratch,
	canGoBack,
}: {
	width: number;
	project: string;
	machine: string;
	model: string;
	effort: string | null;
	// The permission mode, named and coloured as the mode line names it.
	mode: string;
	// Whether the thread gets a worktree of its own. T3's "No project" folder
	// (`scratch`) is not a git repo, so there is no such choice there; the key
	// is still listed, with the reason, so it doesn't seem to have gone.
	worktree: boolean;
	scratch: boolean;
	// Whether there is a thread for Esc Esc to go back to.
	canGoBack: boolean;
}) => {
	const t = copy.newThread;
	const look = modeLook(mode);
	const target: Part[] = [
		{text: scratch ? t.inScratch(machine) : t.in(project, machine)},
		...(scratch ? [] : [{text: t.where[worktree ? 0 : 1]!}]),
		{text: model},
		...(effort ? [{text: t.effort(effort)}] : []),
		{text: look.text, color: look.color},
	];
	const keys: Part[] = [t.machine, t.project, scratch ? t.worktreeNone : t.worktree[worktree ? 0 : 1]!, t.model, t.mode, ...(canGoBack ? [t.back] : [])].map(text => ({text}));
	return (
		<Box width={width} flexDirection="column" flexShrink={0}>
			<Parts rows={joined(target, width - 2)} />
			<Box flexDirection="column" marginTop={1}>
				<Parts rows={joined(keys, width - 2)} color={c.muted} />
			</Box>
		</Box>
	);
};
