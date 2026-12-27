import {memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import pkg from '../../package.json' with {type: 'json'};
import {Box, Text, measureElement, type DOMElement} from 'ink';
import stringWidth from 'string-width';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {outputKey, type Msg, type OutputRef, type Thread, type ToolOutput} from './model.ts';
import {assetLink} from './links.ts';
import {useEverySecond} from './keys.tsx';
import {SPINNER} from './spinners.ts';
import {TAPIR_PALETTE, TAPIR_PIXELS} from './tapir-pixels.ts';
import {markdownRows, wrapMarked, wrapping} from './markdown.tsx';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import {keywordColours} from './keywords.ts';
import {expandRowTabs, expandTabs, type Row, type Span} from './rows.ts';
import {findIn, nearest, painted, type Paint} from './find.ts';
import {shortPath, trunc} from './ui.tsx';

// The conversation, drawn the way Claude Code 2.1 draws it. The whole thread
// is laid out as a flat list of one-line rows (see rows.ts), and only the rows
// inside the view are mounted, so a long thread costs no more to draw than a
// short one.

type Tool = Extract<Msg, {kind: 'tool'}>;
type Diff = Extract<Msg, {kind: 'diff'}>;

// Tapir verbs for the spinner and the line that ends a run, picked from the
// run's id so a run keeps its verb.
export const verbFor = (seed: string): [string, string] => {
	let h = 0;
	for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return copy.verbs[h % copy.verbs.length]!;
};

export const duration = (seconds: number) => {
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
	return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

// "11:31 PM" today, "Saturday, Sep 19 at 4:16 PM" before that, as Claude Code writes it.
const doneAt = (at: number) => {
	const d = new Date(at);
	const time = d.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'});
	if (d.toDateString() === new Date().toDateString()) return time;
	return `${d.toLocaleDateString('en-US', {weekday: 'long', month: 'short', day: 'numeric'})} at ${time}`;
};

// Bold numbers inside grey text, as in "Searched for 1 pattern, read 2 files".
const counted = (text: string, color?: string): Span[] =>
	text
		.split(/(\d+)/)
		.map((part, i) => ({text: part, color, bold: i % 2 === 1}))
		.filter(s => s.text);

// The ⏺ in a two-column gutter before the first row, and the gutter alone
// before the rest. A block with no rows still shows its bullet.
const bulleted = (color: string | undefined, rows: Row[]): Row[] =>
	rows.length
		? rows.map((r, i) => [...(i === 0 ? [{text: g.bullet, color, chrome: true}, {text: ' ', chrome: true}] : [{text: '  ', chrome: true}]), ...expandRowTabs(r)])
		: [[{text: g.bullet, color, chrome: true}]];

// "  ⎿  first line", then the rest indented under it.
const result = (lines: Row[]): Row[] => lines.map((l, i) => [{text: i === 0 ? `  ${g.result}  ` : '     ', color: c.muted, chrome: true}, ...l]);

// Plain text wrapped to a width in one look, each row marked with how it was
// broken, so a selection copies the rows as the one line they were and a
// triple-click takes all of them (see selection.ts). The prompts lay their
// text out with it too (prompts.tsx).
export const plainRows = (text: string, width: number, style: Omit<Span, 'text'> = {}): Row[] => wrapMarked(text, [], width).map(l => wrapping([{...style, text: l.text}], l.wrap));

// ---------------------------------------------------------------- tools

const CATEGORY: [RegExp, keyof typeof copy.tools][] = [
	[/^(read|read_file|view|notebookread)$/i, 'read'],
	[/^(grep|glob|search|file_search|find|codebase_search)$/i, 'searched'],
	[/^(ls|list_dir|list_directory)$/i, 'listed'],
	[/^(bash|shell|command|exec)$/i, 'ran'],
	[/^(webfetch|fetch|web_fetch)$/i, 'fetched'],
	[/^(websearch|web_search)$/i, 'web'],
	[/^(agent|task|subagent)$/i, 'agents'],
];
const categoryOf = (name: string) => CATEGORY.find(([re]) => re.test(name))?.[1] ?? 'other';

// A run of tool calls that finished, in one grey line.
const summarise = (tools: Tool[]) => {
	const counts = new Map<keyof typeof copy.tools, number>();
	for (const t of tools) counts.set(categoryOf(t.name), (counts.get(categoryOf(t.name)) ?? 0) + 1);
	const text = [...counts].map(([k, n]) => (copy.tools[k] as (n: number) => string)(n)).join(', ');
	return text[0]!.toUpperCase() + text.slice(1);
};

const toolsRows = (tools: Tool[]): Row[] => [[], [{text: '  '}, ...counted(summarise(tools), c.muted)]];

const FOLDED_LINES = 3;
const toolColour = (status: Tool['status']) => (status === 'ok' ? c.ok : status === 'err' ? c.err : c.muted);

// A tool's whole output, in the expanded view, when T3 trimmed the one it
// sent: being read, read (with a line a click opens for each image the tool
// returned), or why it couldn't be, followed by the trimmed output.
const EXTENSIONS: Record<string, string> = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp'};
const fullRows = (m: Tool, full: OutputRef, output: ToolOutput | undefined, color: string | undefined): Row[] => {
	if (!output || output.state === 'loading') return [[{text: copy.items.outputLoading, color: c.muted}]];
	if (output.state === 'error') return [[{text: copy.items.outputFailed(output.message), color: c.err}], ...m.out.map(l => [{text: l, color}])];
	const tool = m.name.replace(/^mcp__/, '').replace(/__/g, '-');
	return [
		...output.lines.map(l => [{text: l, color}]),
		...output.images.map((image, index): Row => [
			{
				text: copy.items.outputImage(index + 1),
				color: c.accent,
				underline: true,
				link: assetLink({kind: 'tool-image', threadId: full.threadId, itemId: full.itemId, index, name: `${tool}-image-${index + 1}.${EXTENSIONS[image.mimeType]!}`}),
			},
			{text: ` ${g.dot} ${copy.items.openHint}`, color: c.muted},
		]),
	];
};

const toolRows = (m: Tool, width: number, expanded: boolean, output: ToolOutput | undefined): Row[] => {
	// A running call shows only its grey bullet, as in Claude Code (it may be
	// waiting for your approval rather than running).
	const out = m.status === 'run' ? [] : m.out;
	const shown = expanded ? out : out.slice(0, FOLDED_LINES);
	const more = out.length - shown.length;
	const color = m.status === 'err' ? c.err : undefined;
	return [
		[],
		...bulleted(toolColour(m.status), [[{text: m.name, bold: true}, {text: `(${trunc(m.arg, Math.max(12, width - m.name.length - 6))})`}]]),
		...result(
			expanded && m.full && m.status !== 'run'
				? fullRows(m, m.full, output, color)
				: [...shown.map(l => [{text: l, color}]), ...(more > 0 ? [[{text: copy.tools.more(more), color: c.muted}]] : [])],
		),
	];
};

const FOLDED_DIFF = 20;
const diffRows = (m: Diff, width: number, expanded: boolean): Row[] => {
	const summary =
		m.added !== null && m.removed !== null
			? `${copy.tools.added(m.added)}, ${copy.tools.removed(m.removed)}`
			: m.created
				? copy.tools.wrote
				: copy.tools.updated;
	const shown = expanded ? m.lines : m.lines.slice(0, FOLDED_DIFF);
	const more = m.lines.length - shown.length;
	const lineWidth = width - 5;
	const lines = shown.map((l): Row => {
		const num = l.n ? String(l.n).padStart(4) : '    ';
		const body = trunc(l.t.replace(/\t/g, '    '), lineWidth - 6);
		if (l.s === ' ') return [{text: '     '}, {text: `${num} `, dimColor: true}, {text: ` ${body}`}];
		const [fg, bg] = l.s === '+' ? [c.diffAdd, c.diffAddBg] : [c.diffDel, c.diffDelBg];
		return [{text: '     '}, {text: `${num} ${l.s}`, color: fg, backgroundColor: bg}, {text: body.padEnd(lineWidth - 6), color: c.diffText, backgroundColor: bg}];
	});
	return [
		[],
		...bulleted(c.ok, [[{text: m.created ? 'Write' : 'Update', bold: true}, {text: `(${m.file})`}]]),
		...result([counted(summary)]),
		...lines,
		...(more > 0 ? [[{text: `     ${copy.tools.more(more)}`, color: c.muted}]] : []),
	];
};

// ---------------------------------------------------------------- messages

// A message of yours on a grey band across the whole width. Tabs become
// spaces first, so the band is padded to the width they really take. In a
// Claude thread (`keywords`) the words that change how a turn runs keep the
// colours they had in the input (see keywords.ts).
const bandRows = (text: string, width: number, color: string, keywords: boolean): Row[] => {
	const shown = expandTabs(text);
	const colours = keywords ? keywordColours(shown) : new Array<string | undefined>(shown.length).fill(undefined);
	return wrapMarked(shown, colours, width - 2).map((l, i): Row => {
		const row: Row = [{text: i === 0 ? `${g.prompt} ` : '  ', color: c.muted, backgroundColor: c.userBg, chrome: true}];
		const padded = l.text.padEnd(width - 2);
		for (let at = 0; at < padded.length; ) {
			let end = at + 1;
			while (end < padded.length && l.mark[end] === l.mark[at]) end++;
			row.push({text: padded.slice(at, end), color: l.mark[at] ?? color, backgroundColor: c.userBg});
			at = end;
		}
		if (l.wrap !== undefined) row[row.length - 1] = {...row.at(-1)!, wrap: l.wrap};
		return row;
	});
};

const TONE: Record<Extract<Msg, {kind: 'event'}>['tone'], string> = {muted: c.muted, ok: c.ok, warn: c.warn, err: c.err};

// A box of rows in one colour, as Claude Code draws a plan: the rows are
// padded to the box's inner width, and the borders are chrome.
const boxed = (rows: Row[], width: number, color: string): Row[] => {
	const inner = Math.max(4, width - 6);
	const edge = (left: string, right: string): Row => [{text: `  ${left}${'─'.repeat(inner + 2)}${right}`, color, chrome: true}];
	return [
		edge('╭', '╮'),
		...rows.map((r): Row => {
			const used = r.reduce((n, span) => n + stringWidth(span.text), 0);
			const wrap = r.at(-1)?.wrap;
			return [{text: '  │ ', color, chrome: true}, ...r.map(({wrap: _wrap, ...span}) => span), {text: `${' '.repeat(Math.max(0, inner - used))} │`, color, chrome: true, ...(wrap === undefined ? {} : {wrap})}];
		}),
		edge('╰', '╯'),
	];
};

// The marks what an agent told you has, here and in the news (deskRows.ts).
export const SAID: Record<Extract<Msg, {kind: 'said'}>['what'], {glyph: string; color: string}> = {
	found: {glyph: '◆', color: '#82aec0'},
	did: {glyph: g.check, color: c.ok},
	decided: {glyph: '⑂', color: c.accent},
	problem: {glyph: '!', color: c.err},
	result: {glyph: '▤', color: '#82aec0'},
	question: {glyph: '?', color: c.attention},
	action: {glyph: '☐', color: c.attention},
	lists: {glyph: '☐', color: c.muted},
};
const TODO_GLYPH = {completed: '☒', running: '◼', pending: '☐'} as const;

// Every block but an interruption starts with a blank row.
const messageRows = (m: Msg, width: number, expanded: boolean, keywords: boolean, output: ToolOutput | undefined): Row[] => {
	switch (m.kind) {
		case 'user':
			return [[], ...bandRows(m.text, width, c.userText, keywords)];
		case 'queued':
			// Waiting for the running turn to end, as Claude Code draws it: the
			// band of your other messages with the text in grey, and a line
			// under it that says so.
			return [[], ...bandRows(m.text, width, c.muted, keywords), ...result([[{text: copy.queued, color: c.muted}]])];
		case 'assistant':
			return [[], ...bulleted(c.bullet, markdownRows(m.text, width - 2))];
		case 'said': {
			// What it told you, under the mark it has in the news, with the rest of
			// it where tool output is shown in full.
			const {glyph, color} = SAID[m.what];
			const text = plainRows(m.text, width - 2, {bold: m.what !== 'lists', color: m.what === 'lists' ? c.muted : undefined});
			return [
				[],
				...text.map((r, i): Row => [{text: i ? '  ' : `${glyph} `, color, bold: true, chrome: true}, ...r]),
				...(m.detail && expanded ? markdownRows(m.detail, width - 4).map((r): Row => [{text: '    ', chrome: true}, ...r]) : []),
			];
		}
		case 'tool':
			return toolRows(m, width, expanded, output);
		case 'diff':
			return diffRows(m, width, expanded);
		case 'error':
			return [[], ...bulleted(c.err, plainRows(m.text, width - 2, {color: c.err}))];
		case 'interrupted':
			// Straight under the call it stopped.
			return result([[{text: copy.interrupted, color: c.err}]]);
		case 'turn':
			return [[], ...plainRows(`${g.done} ${copy.turn(verbFor(m.id.replace(/^turn-/, ''))[1], duration(m.seconds), doneAt(m.at))}`, width, {color: c.muted})];
		case 'event':
			return [
				[],
				...bulleted(
					TONE[m.tone],
					plainRows(m.title, width - 2, {color: m.tone === 'muted' ? c.muted : undefined}),
				),
				...result(m.lines.flatMap(l => plainRows(l, width - 5, {color: c.muted}))),
			];
		case 'thinking':
			// Only drawn with tool output expanded (see transcriptRows).
			return [[], [{text: `∴ ${copy.items.thinking}`, color: c.muted, italic: true}], ...plainRows(m.text, width - 2, {color: c.muted, italic: true}).map((r): Row => [{text: '  ', chrome: true}, ...r])];
		case 'plan':
			return [[], ...bulleted(c.plan, [[{text: copy.items.plan, bold: true}]]), ...boxed(markdownRows(m.markdown, Math.max(4, width - 6)), width, c.plan)];
		case 'todo': {
			const done = m.steps.filter(s => s.status === 'completed').length;
			return [
				[],
				...bulleted(c.bullet, [[{text: copy.items.tasks(done, m.steps.length), bold: true}]]),
				...result([
					...m.steps.flatMap(s =>
						plainRows(s.text, width - 7, {color: s.status === 'completed' ? c.muted : undefined, bold: s.status === 'running'}).map((r, i): Row => [
							{text: i === 0 ? `${TODO_GLYPH[s.status]} ` : '  ', color: s.status === 'completed' ? c.ok : s.status === 'running' ? c.accent : c.muted, chrome: true},
							...r,
						]),
					),
					...(m.explanation.trim() ? plainRows(m.explanation, width - 5, {color: c.muted}) : []),
				]),
			];
		}
		case 'open':
			// A line of its own that a click opens (see links.ts and Workspace).
			return [
				[],
				...bulleted(c.accent, [
					[
						{text: trunc(m.title, Math.max(8, width - 40)), color: c.accent, underline: true, link: m.target},
						{text: ` ${g.dot} ${copy.items.open[m.what]} ${g.dot} ${copy.items.openHint}`, color: c.muted},
					],
				]),
			];
	}
};

// Rows are kept per message for the width, fold state and day they were built
// for (the day because a turn's finishing time is written differently once it
// is no longer today). A message object keeps its identity while its content
// is unchanged, so a thread that grows by one message builds rows for that
// message only. A folded run of tools is kept under its first call, together
// with the calls it was built from.
type Key = {width: number; expanded: boolean; day: string; keywords: boolean};
const sameKey = (a: Key, b: Key) => a.width === b.width && a.expanded === b.expanded && a.day === b.day && a.keywords === b.keywords;
const messageCache = new WeakMap<Msg, Key & {output: ToolOutput | undefined; rows: Row[]}>();
const runCache = new WeakMap<Tool, Key & {tools: Tool[]; rows: Row[]}>();

// A tool's rows also depend on its whole output, once that has been read.
const cachedMessage = (m: Msg, key: Key, output: ToolOutput | undefined): Row[] => {
	const hit = messageCache.get(m);
	if (hit && sameKey(hit, key) && hit.output === output) return hit.rows;
	const rows = messageRows(m, key.width, key.expanded, key.keywords, output);
	messageCache.set(m, {...key, output, rows});
	return rows;
};

const cachedRun = (tools: Tool[], key: Key): Row[] => {
	const hit = runCache.get(tools[0]!);
	if (hit && sameKey(hit, key) && hit.tools.length === tools.length && hit.tools.every((t, i) => t === tools[i])) return hit.rows;
	const rows = toolsRows(tools);
	runCache.set(tools[0]!, {...key, tools, rows});
	return rows;
};

// ---------------------------------------------------------------- header

// The top of every thread, laid out like Claude Code's: the tapir beside
// three grey lines (name and version, model and effort with the machine, the
// working folder). It scrolls away with the conversation.
const VERSION = pkg.version;

// The tapir as Tapir.tsx draws it: each cell shows two pixels stacked, the
// upper one as the colour of a ▀ and the lower one as the cell's background,
// so the 17-pixel-tall tapir takes nine rows. Transparent pixels paint
// nothing. Neighbouring cells of one colour share a span.
const pixel = (p: string | undefined) => (p && p !== '.' ? TAPIR_PALETTE[p] : undefined);
const TAPIR_WIDTH = TAPIR_PIXELS[0]!.length;
const TAPIR: Row[] = [];
for (let y = 0; y < TAPIR_PIXELS.length; y += 2) {
	const top = TAPIR_PIXELS[y]!;
	const bottom = TAPIR_PIXELS[y + 1] ?? '';
	const row: Row = [];
	for (let x = 0; x < top.length; x++) {
		const up = pixel(top[x]);
		const down = pixel(bottom[x]);
		const cell: Span = up && down ? (up === down ? {text: '█', color: up} : {text: '▀', color: up, backgroundColor: down}) : up ? {text: '▀', color: up} : down ? {text: '▄', color: down} : {text: ' '};
		const last = row.at(-1);
		if (last && last.color === cell.color && last.backgroundColor === cell.backgroundColor) last.text += cell.text;
		else row.push(cell);
	}
	TAPIR.push(row);
}

type HeaderFields = Pick<Thread, 'model' | 'effort' | 'machineName' | 'cwd'>;
// The header's fields, and the agent the thread talks to: only Claude reads
// the keywords that are coloured in your messages.
type ThreadFields = HeaderFields & Pick<Thread, 'provider'>;

const headerRows = (h: HeaderFields, width: number): Row[] => {
	const textW = Math.max(10, width - TAPIR_WIDTH - 2);
	const model = h.model + (h.effort ? ` with ${h.effort} effort` : '');
	const lines: Row[] = [
		[{text: 't3tui', bold: true}, {text: ` v${VERSION}`, color: c.muted}],
		[{text: trunc(`${model} ${g.dot} ${h.machineName}`, textW), color: c.muted}],
		[{text: shortPath(h.cwd, textW), color: c.muted}],
	];
	// The lines sit level with the middle of the tapir, two columns to its right.
	const first = Math.floor((TAPIR.length - lines.length) / 2);
	return TAPIR.map((r, y) => {
		const line = lines[y - first];
		return line ? [...r, {text: '  '}, ...line] : r;
	});
};

// ---------------------------------------------------------------- the whole thread

// The header, then every message. Finished tool calls next to each other fold
// into one summary line unless tool output is expanded (⌘O); a failed or
// running call is always shown. `owners` gives the message each row was
// drawn for, so the view knows which tools are on screen.
// `head` is the rows above the messages (the header, for a thread), and
// `keywords` whether your messages' keywords are coloured (for Claude only).
const layout = (head: Row[], keywords: boolean, messages: Msg[] | null, width: number, expanded: boolean, day: string, outputs: ReadonlyMap<string, ToolOutput>): {rows: Row[]; owners: (Msg | null)[]} => {
	const out = [...head];
	const owners: (Msg | null)[] = out.map(() => null);
	const add = (rows: Row[], owner: Msg | null) => {
		for (const r of rows) {
			out.push(r);
			owners.push(owner);
		}
	};
	// Not arrived yet: the header alone, and the view adds its LoadingLine.
	if (messages === null) return {rows: out, owners};
	const key = {width, expanded, day, keywords};
	let run: Tool[] = [];
	const endRun = () => {
		if (run.length) add(cachedRun(run, key), null);
		run = [];
	};
	for (const m of messages) {
		// The agent's reasoning shows only in the expanded view, as Claude Code
		// shows it only in its transcript.
		if (!expanded && m.kind === 'thinking') continue;
		if (!expanded && m.kind === 'tool' && m.status === 'ok') {
			run.push(m);
			continue;
		}
		endRun();
		add(cachedMessage(m, key, m.kind === 'tool' && m.full ? outputs.get(outputKey(m.full)) : undefined), m);
	}
	endRun();
	return {rows: out, owners};
};
export const transcriptRows = (thread: ThreadFields, messages: Msg[] | null, width: number, expanded: boolean, day: string, outputs: ReadonlyMap<string, ToolOutput>): Row[] =>
	layout(headerRows(thread, width), thread.provider === 'claude', messages, width, expanded, day, outputs).rows;
// Messages drawn as the conversation draws them, without a header: the
// answer in the side chat's box (Aside.tsx).
export const messagesRows = (messages: Msg[], keywords: boolean, width: number, expanded: boolean, day: string, outputs: ReadonlyMap<string, ToolOutput>): Row[] =>
	layout([], keywords, messages, width, expanded, day, outputs).rows;

// A row with a bar in its first column, in place of the blank or the mark there.
const barred = ([first, ...rest]: Row): Row => [{text: '▎', color: c.accent, chrome: true}, {...first!, text: first!.text.slice(1)}, ...rest];

// ---------------------------------------------------------------- the views

// One terminal row. Rows are built once and kept, so a row that is still on
// screen after a re-render is skipped by React altogether.
export const RowView = memo(({row}: {row: Row}) => (
	<Text wrap="truncate-end">
		{row.length
			? row.map(({text, link: _link, chrome: _chrome, wrap: _wrap, code: _code, ...style}, i) => (
					<Text key={i} {...style}>
						{text}
					</Text>
				))
			: ' '}
	</Text>
));

// While the agent works: Claude Code's growing star, a verb, and the time so
// far. It keeps its own clock, so the conversation around it isn't worked out
// again every second.
export const WorkingLine = ({seed, startedAt}: {seed: string; startedAt: number}) => {
	useEverySecond();
	const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
	return (
		<Box flexShrink={0} marginTop={1}>
			<Text>
				<Text color={c.claude}>{SPINNER.star}</Text>
				<Text color={c.shimmer}>{` ${copy.working(verbFor(seed)[0])}`}</Text>
				<Text color={c.muted}>{` (${duration(seconds)})`}</Text>
			</Text>
		</Box>
	);
};

// While a thread's conversation is on its way (from another machine, often
// over a slow link): the thread list's spinner and what is being waited on,
// under the header where the conversation will start.
export const LoadingLine = ({text}: {text: string}) => (
	<Box flexShrink={0} marginTop={1}>
		<Text>
			<Text color={c.working}>{`  ${SPINNER.loading}`}</Text>
			<Text color={c.muted}>{` ${text}`}</Text>
		</Text>
	</Box>
);

// A plan in its box, as the conversation draws it, for the prompt that asks
// about it: at most `maxRows` of it, and a line saying how much more there is.
export const planBoxRows = (markdown: string, width: number, maxRows: number): Row[] => {
	const body = markdownRows(markdown, Math.max(4, width - 6));
	const shown = body.slice(0, maxRows);
	return [...boxed(shown, width, c.plan), ...(body.length > shown.length ? [[{text: '  ', chrome: true}, {text: copy.plan.more(body.length - shown.length), color: c.muted}]] : [])];
};

// The header on its own, for a screen that has no conversation yet (a new
// thread). In a conversation it is the first rows of the list.
export const Header = ({thread, width}: {thread: Thread; width: number}) => (
	<Box flexDirection="column" flexShrink={0} width={width}>
		{headerRows(thread, width).map((row, i) => (
			<RowView key={i} row={row} />
		))}
	</Box>
);

// A short conversation sits at the top, under the header, like Claude Code;
// once it outgrows the view the newest rows stay at the bottom and older ones
// are cut off the top. The view takes whatever height the input and dialogs
// below it leave, and measures it. Scrolled back, `scroll` is the row of the
// conversation at the top of the view, counted from its first row, so new
// rows arriving at the bottom don't move what you're reading; null follows the
// newest rows. `onOverflow` reports how many rows don't fit. `children` (the
// working line) are pinned under the rows, outside the scrolled part, where
// Claude Code puts its spinner; while the conversation is short, blank rows
// fill the gap between the two.
export const Transcript = ({
	thread,
	messages,
	width,
	scroll,
	onOverflow,
	expanded,
	outputs,
	onReadOutputs,
	pane,
	selected,
	scrollBy,
	scrollTo,
	loading,
	find,
	onFound,
	jump,
	children,
}: {
	thread: Thread;
	// null until the conversation has arrived; `loading` says what it waits on.
	messages: Msg[] | null;
	loading: string;
	width: number;
	scroll: number | null;
	onOverflow: (rows: number) => void;
	expanded: boolean;
	// Tools' whole outputs read so far, and how to ask for the ones on screen.
	outputs: ReadonlyMap<string, ToolOutput>;
	onReadOutputs: (refs: OutputRef[]) => void;
	// For selecting text with the mouse and clicking links (see selection.ts):
	// the view fills in `pane`, and draws `selected`, which counts rows from the
	// conversation's first. `scrollBy` moves the conversation, for a drag held
	// past its edge.
	pane: {current: PaneHandle | null};
	selected: Range | null;
	scrollBy: (rows: number) => void;
	// Moves it to a row, or to its newest rows for null.
	scrollTo: (row: number | null) => void;
	// Text being found in the conversation (⌘⇧F, see find.ts): what is typed,
	// and the match you are on, or null to start on the one nearest the view.
	// `onFound` hears how many matches there are and which one is shown.
	find: {query: string; at: number | null} | null;
	onFound: (found: {count: number; at: number | null}) => void;
	// The message you are on in the news (Desk.tsx), by its id: it is scrolled
	// to and has a bar beside it.
	jump: string | null;
	children?: ReactNode;
}) => {
	const day = new Date().toDateString();
	const {model, effort, machineName, cwd, provider} = thread;
	const {rows, owners} = useMemo(() => layout(headerRows({model, effort, machineName, cwd}, width), provider === 'claude', messages, width, expanded, day, outputs), [model, effort, machineName, cwd, provider, messages, width, expanded, day, outputs]);
	const query = find?.query ?? '';
	const matches = useMemo(() => findIn(rows, query), [rows, query]);

	const view = useRef<DOMElement>(null);
	const [height, setHeight] = useState<number | null>(null);
	// Measured after every render (it only reads the layout), so a resized
	// terminal or a working line that appears is picked up straight away.
	useLayoutEffect(() => {
		if (!view.current) return;
		const h = measureElement(view.current).height;
		if (h !== height) setHeight(h);
	});
	const overflow = height === null ? null : Math.max(0, rows.length - height);
	// The parent passes a new function every render, so the latest one is
	// kept aside and called only when the number changes.
	const report = useRef(onOverflow);
	report.current = onOverflow;
	useEffect(() => {
		if (overflow !== null) report.current(overflow);
	}, [overflow]);

	const top = overflow === null ? 0 : scroll === null ? overflow : Math.max(0, Math.min(scroll, overflow));
	const shown = height === null ? [] : rows.slice(top, top + height);
	// Puts a row at the top of the view. By its number, and not as so many rows
	// from here: the view may have only just been put on screen, and the
	// workspace not know yet how much of the conversation doesn't fit.
	const to = (row: number) => scrollTo(row >= overflow! ? null : Math.max(0, row));

	// The match you are on. Until the view has been measured there is no
	// telling which one is nearest it.
	const bottom = top + (height ?? 0);
	const here = height === null || !matches.length || !find ? null : find.at === null ? nearest(matches, bottom) : Math.min(find.at, matches.length - 1);
	const found = useRef(onFound);
	found.current = onFound;
	// Told again whenever what is typed changes, since typing hands the choice
	// of match back here even when it lands on the same number.
	useEffect(() => {
		if (find) found.current({count: matches.length, at: here});
	}, [find?.query, find?.at, matches.length, here]);
	// A match you move to, or that typing lands on, is scrolled into view, a
	// third of the way down so what leads up to it shows too. One already in
	// view stays where it is.
	useEffect(() => {
		if (here === null || height === null) return;
		const match = matches[here]!;
		const first = match[0]!.row;
		if (first >= top && match.at(-1)!.row < bottom) return;
		to(first - Math.floor(height / 3));
	}, [here === null ? null : `${query}\n${here}`]);
	const jumpTo = jump === null ? -1 : owners.findIndex(m => m?.id === jump);
	useEffect(() => {
		if (jumpTo !== -1 && height !== null) to(jumpTo - Math.floor(height / 5));
	}, [jump, jumpTo === -1, height === null]);
	const paints = new Map<number, Paint[]>();
	matches.forEach((m, i) => {
		for (const p of m) {
			if (p.row < top || p.row >= bottom) continue;
			const paint: Paint = i === here ? {first: p.first, end: p.end, backgroundColor: c.foundHere, color: c.foundHereText} : {first: p.first, end: p.end, backgroundColor: c.found};
			paints.set(p.row, [...(paints.get(p.row) ?? []), paint]);
		}
	});
	// In the expanded view, the finished tools on screen whose whole output T3
	// left out and that hasn't been asked for yet: those are read now.
	const wanted = new Map<string, OutputRef>();
	if (expanded && height !== null)
		for (const m of owners.slice(top, top + height)) if (m?.kind === 'tool' && m.full && m.status !== 'run' && !outputs.has(outputKey(m.full))) wanted.set(outputKey(m.full), m.full);
	const wantedKey = [...wanted.keys()].join('\n');
	const read = useRef(onReadOutputs);
	read.current = onReadOutputs;
	useEffect(() => {
		if (wanted.size) read.current([...wanted.values()]);
	}, [wantedKey]);
	usePane(pane, {
		rect: () => screenRect(view.current!),
		top: () => top,
		line: r => rowLine(rows[r]),
		scroll: scrollBy,
		link: cell => linkIn(rows[cell.row], cell.col),
		code: cell => codeIn(rows[cell.row]),
	});
	return (
		<Box flexGrow={1} flexShrink={1} flexBasis={0} width={width} flexDirection="column">
			<Box ref={view} flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" overflow="hidden">
				{shown.map((drawn, i) => {
					const marks = paints.get(top + i);
					const found = marks ? painted(drawn, marks) : drawn;
					const row = jumpTo !== -1 && owners[top + i]?.id === jump && drawn.length ? barred(found) : found;
					const columns = columnsOf(selected, top + i);
					return <RowView key={top + i} row={columns ? highlighted(row, columns, width) : row} />;
				})}
				{messages === null ? <LoadingLine text={loading} /> : null}
			</Box>
			{children ? (
				<Box flexShrink={0} flexDirection="column">
					{children}
				</Box>
			) : null}
		</Box>
	);
};
