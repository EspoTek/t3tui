import {useEffect, useReducer, useRef, useState} from 'react';
import {Box, Text, type DOMElement, type Key} from 'ink';
import stringWidth from 'string-width';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {AgentCommand, Approval, ApprovalDecision, FeedbackRequest, GuestMessage, LinkAnswer, LinkCandidate, LinkRequest, PlanReady, Question, QuestionItem, SecretRequest} from './model.ts';
import {RowView, plainRows, planBoxRows} from './Transcript.tsx';
import {isCtrl, isText, useKeys, type Handler, type PasteHandler} from './keys.tsx';
import {markdownOpens} from './links.ts';
import {codeIn, columnsOf, highlighted, linkIn, rowLine, screenRect, usePane, type PaneHandle, type Range} from './selection.ts';
import {markdownRows} from './markdown.tsx';
import type {Row, Span} from './rows.ts';
import {trunc, wrapText} from './ui.tsx';
import * as ed from './editor.ts';

const INLINE = 5;

// State that a prompt's keys act on. One read of the terminal can carry
// several keys, and each is handled before React draws again, so a key must
// see what the keys before it did: the value is held where a change shows at
// once (get), and each change also asks for a redraw.
type Live<T> = {get: () => T; set: (next: T | ((now: T) => T)) => void};
const useLive = <T,>(initial: () => T): Live<T> => {
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	const box = useRef<Live<T> | null>(null);
	if (!box.current) {
		let value = initial();
		box.current = {
			get: () => value,
			set: next => {
				value = typeof next === 'function' ? (next as (now: T) => T)(value) : next;
				redraw();
			},
		};
	}
	return box.current;
};

// A prompt takes the keyboard the moment it arrives, or the moment you open
// a thread that is waiting on one, so keys meant for the input can land on
// it: a digit or Enter typed mid-sentence would answer it. It answers to
// nothing but t3tui's own shortcuts until no key has come for ARM_MS since it
// took the keyboard, and every key or paste it drops in that time starts the
// wait again.
export const ARM_MS = 1000;
// Whether a key may act yet: false until no key has come for ARM_MS since
// `active` became true, and each call that answers false starts the wait
// again. Call it before useKeys, so the wait starts before keys arrive.
const useArmed = (active: boolean, wait: boolean) => {
	const armsAt = useRef(0);
	useEffect(() => {
		if (active && wait) armsAt.current = Date.now() + ARM_MS;
	}, [active]);
	return () => {
		const now = Date.now();
		if (now >= armsAt.current) return true;
		armsAt.current = now + ARM_MS;
		return false;
	};
};
// `wait` is false for a prompt you went to yourself, which has your attention.
const usePromptKeys = (handler: Handler, active: boolean, onOther: (input: string, key: Key) => boolean, onPaste?: PasteHandler, wait = true) => {
	const armed = useArmed(active, wait);
	useKeys(
		(input, key) => {
			if (onOther(input, key)) return;
			if (armed()) handler(input, key);
		},
		INLINE,
		active,
		false,
		onPaste &&
			(text => {
				if (armed()) onPaste(text);
			}),
	);
};

// What T3 waits on you for takes the place of the input, laid out like Claude
// Code's permission prompts: a rule in the accent colour, a bold title, what
// is being asked, numbered options. Keys a prompt doesn't use (⌘K, ⌘S,
// shift+arrows…) go back to the workspace through onOther, so a waiting
// thread never traps you.
//
// Every prompt is laid out as rows of spans (rows.ts), as the conversation
// is, and drawn by PromptRows as a pane of its own (selection.ts). So the
// mouse does in a prompt what it does in the conversation, by the same code:
// a drag selects its text for ⌘C, and a click opens a link. A span marked
// `chrome` is drawn but isn't text: the margin, a rule, the ❯ beside the row
// the keys are on, a placeholder.

// How a prompt is selected in and clicked on: the workspace's handle for the
// prompt on screen, the range selected in it, and what to call when what the
// prompt says has changed, so a selection of text that changed is dropped.
export type PromptMouse = {pane: {current: PaneHandle | null}; selected: Range | null; onChanged: () => void};

// What every prompt is given: how many more requests wait behind it, its
// width, whether it has the keyboard, where the keys it doesn't use go, and
// the mouse.
type Common = {more: number; width: number; active: boolean; onOther: (input: string, key: Key) => boolean; mouse: PromptMouse};

// Exported for the one dialog that draws a link (Logins' sign-in page), so a
// click opens the whole address however many rows it wraps onto.
export const PromptRows = ({rows, width, mouse}: {rows: Row[]; width: number; mouse: PromptMouse}) => {
	const box = useRef<DOMElement>(null);
	usePane(mouse.pane, {
		rect: () => screenRect(box.current!),
		top: () => 0,
		line: r => rowLine(rows[r]),
		// A prompt is drawn whole, so there is nothing to scroll.
		scroll: null,
		link: cell => linkIn(rows[cell.row], cell.col),
		code: cell => codeIn(rows[cell.row]),
	});
	const said = rows.map(row => row.map(s => s.text).join('')).join('\n');
	const changed = useRef(mouse.onChanged);
	changed.current = mouse.onChanged;
	useEffect(() => changed.current(), [said]);
	return (
		<Box ref={box} width={width} flexShrink={0} flexDirection="column">
			{rows.map((row, i) => {
				const columns = columnsOf(mouse.selected, i);
				return <RowView key={i} row={columns ? highlighted(row, columns, width) : row} />;
			})}
		</Box>
	);
};

const gap = (n: number): Span => ({text: ' '.repeat(n), chrome: true});
// A blank row between two parts of a prompt.
const BLANK: Row = [];
// Rows set in from the prompt's left edge.
const inset = (rows: Row[], by = 1): Row[] => rows.map(row => [gap(by), ...row]);
// Text wrapped to the prompt's width inside its one-column margin. No row is
// cut: a long address goes on to the next row, and is copied as the one line
// it is.
const textRows = (text: string, width: number, style: Omit<Span, 'text'> = {}): Row[] => inset(plainRows(text, width - 2, style));
const dashRule = (width: number): Row => [{text: g.dash.repeat(width), color: c.subtle, chrome: true}];

// A box to tick, or with `round` the mark of the one option chosen.
const optionRow = ({selected, n, label, width, check, round}: {selected: boolean; n: number; label: string; width: number; check?: boolean; round?: boolean}): Row => [
	{text: selected ? ` ${g.prompt} ` : '   ', color: c.accent, chrome: true},
	{text: `${n}. `, color: c.muted},
	...(check === undefined ? [] : [{text: round ? (check ? '(•) ' : '( ) ') : check ? '[✓] ' : '[ ] ', color: check ? c.ok : c.muted}]),
	{text: trunc(label, width - 7 - (check === undefined ? 0 : 4)), color: selected ? c.accent : undefined},
];

// The top of every prompt: the rule, the title, and on the right where it
// came from, when that isn't the thread itself (a subagent of it, or the side
// chat /btw asked), and how many more requests wait behind it.
const headRows = (title: string, from: string | null, more: number, width: number): Row[] => {
	const right = [from ?? '', more ? copy.moreWaiting(more) : ''].filter(Boolean).join(` ${g.dot} `);
	// The title keeps its room; what is said on the right is cut instead.
	const shown = trunc(title, width - 2);
	return [
		[{text: '─'.repeat(width), color: c.accent, chrome: true}],
		[gap(1), {text: shown, color: c.accent, bold: true}, ...(right ? [gap(2), {text: trunc(right, Math.max(0, width - shown.length - 4)), color: c.muted}] : [])],
	];
};

const footerRows = (text: string): Row[] => [BLANK, [gap(1), {text, color: c.muted}]];

// Two columns of rows side by side: the left one `width` columns wide, a
// column between them, then the right one.
const beside = (left: Row[], width: number, right: Row[]): Row[] =>
	Array.from({length: Math.max(left.length, right.length)}, (_, i): Row => {
		const row = left[i] ?? [];
		const used = row.reduce((n, span) => n + stringWidth(span.text), 0);
		return [...row, gap(Math.max(0, width - used) + 1), ...(right[i] ?? [])];
	});

// A line of text typed inside a prompt: it goes in at the end, Backspace takes
// a character back, ⌥⌫ or Ctrl+W a word, Ctrl+U the lot, and a paste goes in
// on one line. Returns the new text, or null for a key that isn't editing.
export const editLine = (value: string, input: string, key: Key): string | null => {
	if (isCtrl(input, key, 'u') || (key.backspace && key.super)) return '';
	if ((key.backspace && (key.meta || key.ctrl)) || isCtrl(input, key, 'w')) return value.replace(/\S*\s*$/, '');
	if (key.backspace || key.delete) return value.slice(0, -1);
	if (isText(input, key)) return value + input.replace(/[\r\n]+/g, ' ');
	return null;
};
const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');

// A line of text edited by the input's own rules (editor.ts), so the cursor
// moves through it and every editing key does what it does in the input: ←/→,
// ⌥←/⌥→ by a word, Ctrl+A/E, Ctrl+K/U/W/Y, forward delete, Ctrl+Z. It stays
// one line: Enter and ↑/↓ belong to the prompt, and a line break in what is
// typed or pasted becomes a space. A long paste shows as its placeholder, as
// in the input; lineText is what the line says with it written out.
export type Line = ed.EditorState;
export const newLine = (value = ''): Line => ed.createEditor(oneLine(value));
export const lineText = (line: Line) => ed.text(line);
export const pasteLine = (line: Line, text: string): Line => ed.paste(line, oneLine(text));
// The line after a key, or null for a key that isn't editing.
export const editField = (line: Line, input: string, key: Key): Line | null => {
	if (key.return || key.upArrow || key.downArrow) return null;
	const {state, result} = ed.handleKey(line, oneLine(input), key, Infinity, Date.now());
	return result.type === 'handled' ? state : null;
};

// The text of a field as drawn, or its placeholder. With a `cursor` (an
// offset into the value) the cursor is drawn there and kept in view; without
// one the field's end is in view with the cursor after it. A field that hides
// its text is drawn, and so copied, as dots.
const fieldSpans = ({value, cursor, placeholder, focused, width, mask}: {value: string; cursor?: number; placeholder: string; focused: boolean; width: number; mask?: boolean}): Span[] => {
	const room = Math.max(4, width);
	const shown = mask ? '•'.repeat(value.length) : value;
	const at = cursor ?? value.length;
	const start = Math.max(0, at >= value.length ? value.length - (room - 1) : at - (room - 2));
	const next = ed.nextGrapheme(value, at);
	// The cursor after the last character sits on a cell of its own.
	const under: Span = at < value.length ? {text: shown.slice(at, next), inverse: focused} : {text: focused ? ' ' : '', inverse: focused, chrome: true};
	const spans: Span[] = value
		? [{text: shown.slice(start, at)}, under, {text: shown.slice(next, start + room - 1)}]
		: [{text: placeholder.slice(0, 1), inverse: focused, dimColor: true, chrome: true}, {text: trunc(placeholder.slice(1), room - 1), dimColor: true, chrome: true}];
	return spans.filter(s => s.text);
};

// ---------------------------------------------------------------- approvals

// Claude Code's choices, mapped onto T3's decisions: Yes, Yes for the rest of
// the session, No and say what to do differently. Esc stops the agent, which
// is T3's "cancel" (it declines and ends the turn), as Esc does in Claude
// Code. What you type under "No" goes with the decline when T3 takes it as
// feedback; otherwise the request is declined and the text is sent as your
// next message, which is what T3's own client does.
const DECISION_ORDER: ApprovalDecision[] = ['accept', 'acceptForSession', 'acceptAlways', 'decline', 'cancel'];
export const ApprovalPrompt = ({
	request,
	more,
	width,
	active,
	mouse,
	onAnswer,
	onRedirect,
	onOther,
}: Common & {
	request: Approval;
	onAnswer: (decision: ApprovalDecision, feedback: string | null) => void;
	// Decline, then send `text` as a message: for a request that takes no feedback.
	onRedirect: (text: string) => void;
}) => {
	// The agent's own choices in its order; T3's own in Claude Code's order.
	const choices = request.options.some(o => o.label !== null) ? request.options : [...request.options].sort((a, b) => DECISION_ORDER.indexOf(a.decision) - DECISION_ORDER.indexOf(b.decision));
	const sel = useLive(() => 0);
	const text = useLive(() => '');
	const declineAt = choices.findIndex(o => o.decision === 'decline');
	const typing = () => sel.get() === declineAt;
	const escape: ApprovalDecision = choices.some(o => o.decision === 'cancel') ? 'cancel' : 'decline';
	const choose = (i: number) => {
		const o = choices[i]!;
		if (o.decision !== 'decline') return onAnswer(o.decision, null);
		const said = text.get().trim();
		if (!said) return onAnswer('decline', null);
		if (request.feedback) return onAnswer('decline', said);
		onRedirect(said);
	};
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onAnswer(escape, null);
			if (key.upArrow) return sel.set(s => Math.max(0, s - 1));
			if (key.downArrow) return sel.set(s => Math.min(choices.length - 1, s + 1));
			if (key.return) return choose(sel.get());
			if (typing() && (text.get() || !/^[1-9]$/.test(input))) {
				if (editLine('', input, key) !== null) text.set(t => editLine(t, input, key)!);
				return;
			}
			if (/^[1-9]$/.test(input) && Number(input) <= choices.length) return choose(Number(input) - 1);
		},
		active,
		onOther,
		pasted => typing() && text.set(t => t + oneLine(pasted)),
	);
	const title = copy.approval.titles[request.requestKind] ?? copy.approval.titleOther;
	const rows: Row[] = [
		...headRows(title, request.from, more, width),
		...(request.reason ? [[gap(1), {text: trunc(request.reason, width - 2), color: c.muted}]] : []),
		// What is asked for, between dashed rules, as Claude Code shows the command.
		dashRule(width),
		...textRows(request.prompt, width).slice(0, 6),
		dashRule(width),
		...(request.whyAsked ? textRows(request.whyAsked, width, {color: c.muted}) : []),
		[gap(1), {text: copy.approval.question}],
		...choices.flatMap((o, i): Row[] => [
			optionRow({selected: i === sel.get(), n: i + 1, label: o.label ?? copy.approval.choices[o.decision]!, width}),
			...(o.warning ? [[gap(6), {text: trunc(o.warning, width - 7), color: c.warn}]] : []),
			...(o.decision === 'decline' && i === sel.get()
				? [[gap(6), ...fieldSpans({value: text.get(), placeholder: request.feedback ? copy.approval.feedbackPlaceholder : copy.approval.redirectPlaceholder, focused: active, width: width - 8})]]
				: []),
		]),
		...footerRows(typing() ? copy.approval.footerTyping : copy.approval.footer),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- questions

// A question's answer so far: the options chosen (by value) and what you typed.
export type Draft = {selected: string[]; custom: string};
// The answer a question would be sent with, or null while it has none.
// Options chosen with text typed as well go as one line of text, the options
// joined by ", " as T3 joins them for the agent, then the text after " — ":
// T3 takes one answer per question, and gives it to the agent as text either
// way. Otherwise it is T3's own rule: typed text alone is the answer, a
// multi-select question can be sent with none chosen unless it says it needs
// one, and an optional question with no options can be left blank.
export const resolveAnswer = (q: QuestionItem, d: Draft): string | string[] | null => {
	const note = q.allowCustom ? d.custom.trim() : '';
	if (d.selected.length) return note ? `${d.selected.join(', ')} — ${note}` : q.multiSelect ? d.selected : d.selected[0]!;
	const typed = !q.allowCustom ? null : q.initialAnswer === null ? note || null : d.custom;
	if (typed !== null && typed.length > 0) return typed;
	if (q.required === false && q.options.length === 0) return '';
	return q.multiSelect ? (typed ?? (q.required ? null : [])) : typed;
};
const shownAnswer = (a: string | string[] | null) => (a === null ? null : Array.isArray(a) ? a.join(', ') : a || copy.question.blank);

// Several questions are asked one per tab, as Claude Code asks them, and are
// sent together from a last tab that reads them back. A single question you
// pick one option for is sent as soon as you pick it. A highlighted option's
// preview is shown beside the options (under them in a narrow window). Esc
// interrupts the agent, or dismisses a question it asked and kept working past.
export const QuestionPrompt = ({
	request,
	more,
	width,
	active,
	mouse,
	onSubmit,
	onCancel,
	onOther,
	start = 0,
	onTab,
	drafts: before = {},
	onDrafts,
	wait = true,
}: Common & {
	request: Question;
	onSubmit: (answers: Record<string, string | string[]>) => void;
	onCancel: () => void;
	// The question to be on, by its number: the prompt goes there when it changes.
	start?: number;
	// Hears which one you are on, by its number.
	onTab?: (n: number) => void;
	// For one that can be left and come back to: the answers as you left them, by
	// question, and what hears each change to them.
	drafts?: Record<string, Draft>;
	onDrafts?: (drafts: Record<string, Draft>) => void;
	// Whether it ignores keys until you have stopped typing (see ARM_MS).
	wait?: boolean;
}) => {
	const items = request.items;
	// A review tab when there is more than one question, or choices to tick.
	const review = items.length > 1 || items.some(q => q.multiSelect);
	const tabs = items.length + (review ? 1 : 0);
	const tab = useLive(() => start);
	useEffect(() => tab.set(start), [start]);
	const tabbed = tab.get();
	useEffect(() => {
		if (tabbed !== start && tabbed < items.length) onTab?.(tabbed);
	}, [tabbed]);
	const draftOf = (q: QuestionItem): Draft => before[q.id] ?? {selected: [], custom: q.initialAnswer ?? ''};
	const drafts = useLive<Record<string, Draft>>(() => Object.fromEntries(items.map(q => [q.id, draftOf(q)])));
	const setDraft = (q: QuestionItem, d: Partial<Draft>) => {
		drafts.set(ds => ({...ds, [q.id]: {...ds[q.id]!, ...d}}));
		onDrafts?.(drafts.get());
	};
	// The typed answer of each question as it is edited; drafts hold its text.
	const lines = useLive<Record<string, Line>>(() => Object.fromEntries(items.map(q => [q.id, newLine(draftOf(q).custom)])));
	const rows = useLive<number[]>(() => items.map(q => (before[q.id]?.custom || (q.typeFirst && !before[q.id]?.selected.length) ? q.options.length : 0)));
	const questionAt = (t: number) => (t < items.length ? items[t]! : null);
	const answersNow = () => Object.fromEntries(items.map(x => [x.id, resolveAnswer(x, drafts.get()[x.id]!)]));
	const setRow = (r: number) => rows.set(rs => rs.map((x, i) => (i === tab.get() ? r : x)));
	// Typed text leaves what was chosen alone; the two go together (resolveAnswer).
	const typeInto = (q: QuestionItem, line: Line) => {
		lines.set(ls => ({...ls, [q.id]: line}));
		const custom = lineText(line);
		if (custom !== drafts.get()[q.id]!.custom) setDraft(q, {custom});
	};
	const submit = () => {
		const answers = answersNow();
		const missing = items.findIndex(x => answers[x.id] === null);
		const given = Object.entries(answers).filter((a): a is [string, string | string[]] => a[1] !== null);
		// The ones on your desk don't have to be answered together.
		if (missing !== -1 && (!request.ask || !given.length)) return tab.set(missing);
		onSubmit(Object.fromEntries(given));
	};
	// After a question is answered: the next one, or the review, or (for a
	// single question) straight to sending it.
	const advance = (q: QuestionItem) => {
		const answer = resolveAnswer(q, drafts.get()[q.id]!);
		if (answer === null) return;
		if (!review) return onSubmit({[q.id]: answer});
		tab.set(t => Math.min(tabs - 1, t + 1));
	};
	// Choosing keeps what was typed, to go with the choice. Choosing a
	// single-choice question's option again takes it back, so its typed text
	// can be the answer on its own.
	const pick = (q: QuestionItem, i: number) => {
		const run = q.options[i]!.run;
		if (run) return run();
		const value = q.options[i]!.value;
		const now = drafts.get()[q.id]!.selected;
		const selected = now.includes(value) ? now.filter(v => v !== value) : q.multiSelect ? [...now, value] : [value];
		setDraft(q, {selected});
		if (!q.multiSelect && selected.length) advance(q);
	};
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onCancel();
			// Where the keys before this one left things.
			const q = questionAt(tab.get());
			const row = rows.get()[tab.get()] ?? 0;
			const customRow = q && q.allowCustom ? q.options.length : -1;
			const line = q ? lines.get()[q.id]! : null;
			// ← and → move through a typed answer while there is one under the
			// cursor's row; anywhere else they switch questions, as Tab always does.
			const inText = row === customRow && !!line?.value;
			if (tabs > 1 && (key.tab || (key.rightArrow && !inText))) return tab.set(t => (t + 1) % tabs);
			if (tabs > 1 && key.leftArrow && !inText) return tab.set(t => (t + tabs - 1) % tabs);
			if (!q || !line) {
				if (key.return) submit();
				return;
			}
			const last = Math.max(0, q.options.length - (q.allowCustom ? 0 : 1) + (q.leave ? 1 : 0));
			const leaveRow = q.leave ? last : -1;
			if (key.upArrow) return setRow(Math.max(0, row - 1));
			if (key.downArrow) return setRow(Math.min(last, row + 1));
			if (row === leaveRow && key.return) return q.leave!.run();
			if (row === customRow) {
				if (key.return) return advance(q);
				const edited = editField(line, input, key);
				if (edited) typeInto(q, edited);
				return;
			}
			// A question with nothing to choose and nothing to type has no answer to give.
			if (key.return || (input === ' ' && q.multiSelect)) return row < q.options.length ? pick(q, row) : undefined;
			if (/^[1-9]$/.test(input) && Number(input) <= q.options.length) {
				setRow(Number(input) - 1);
				return pick(q, Number(input) - 1);
			}
			if (q.leave && input === String(last + 1)) return setRow(leaveRow), q.leave.run();
			// Anything else typed goes to the typed answer.
			if (q.allowCustom && (isText(input, key) || key.backspace)) {
				setRow(customRow);
				typeInto(q, editField(line, input, key)!);
			}
		},
		active,
		onOther,
		pasted => {
			const q = questionAt(tab.get());
			if (!q || !q.allowCustom) return;
			setRow(q.options.length);
			typeInto(q, pasteLine(lines.get()[q.id]!, pasted));
		},
		wait,
	);

	// What is drawn: things as the keys so far left them.
	const tabNow = tab.get();
	const q = questionAt(tabNow);
	const draft = q ? drafts.get()[q.id]! : null;
	const row = q ? rows.get()[tabNow]! : 0;
	const customRow = q && q.allowCustom ? q.options.length : -1;
	const onCustom = q !== null && row === customRow;
	const answers = answersNow();
	// Whether a question shows as answered: something chosen or typed.
	const answered = (x: QuestionItem) => {
		const a = answers[x.id];
		return a !== null && !(Array.isArray(a) && !a.length);
	};

	const tabBar: Row[] =
		tabs > 1
			? [
					[
						{text: ' ← ', color: c.muted, chrome: true},
						...items.map((x, i): Span => ({text: ` ${answered(x) ? '☒' : '☐'} ${trunc(request.ask?.[i]!.text ?? (x.header || x.question), 28)} `, inverse: i === tabNow, color: i === tabNow ? undefined : answered(x) ? c.ok : c.muted})),
						...(review ? [{text: ` ✔ ${copy.question.submitTab} `, inverse: tabNow === items.length, color: tabNow === items.length ? undefined : c.muted}] : []),
						{text: ' →', color: c.muted, chrome: true},
					],
				]
			: [];

	if (!q || !draft) {
		// The review: every answer, then the one choice of sending them.
		const reviewRows: Row[] = [
			...headRows(copy.question.review, request.from, more, width),
			...tabBar,
			BLANK,
			...items.flatMap((x): Row[] => {
				const color = answers[x.id] !== null ? c.accent : request.ask ? c.muted : c.warn;
				return [
					[{text: ` ${g.attention} `, chrome: true}, {text: trunc(x.question.split('\n')[0]!, width - 4)}],
					[{text: '   → ', color, chrome: true}, {text: trunc(shownAnswer(answers[x.id]!) ?? (request.ask ? copy.question.forLater : copy.question.notAnswered), width - 6), color}],
				];
			}),
			BLANK,
			optionRow({selected: true, n: 1, label: copy.question.submit, width}),
			...footerRows([copy.question.footer.send, copy.question.footer.tabs, request.ask ? copy.question.footer.later : request.dismissible ? copy.question.footer.dismiss : copy.question.footer.cancel].join(' · ')),
		];
		return <PromptRows rows={reviewRows} width={width} mouse={mouse} />;
	}

	const highlighted = row < q.options.length ? q.options[row]! : null;
	const preview = q.options.some(o => o.preview) ? (highlighted?.preview ?? null) : null;
	// Beside the options when there is room, otherwise under them.
	const side = preview !== null && width >= 100;
	const listW = side ? Math.floor(width * 0.45) : width;
	const previewW = side ? width - listW - 1 : width - 2;
	const typed = lines.get()[q.id]!;
	const list: Row[] = [
		...q.options.flatMap((o, i): Row[] => [
			optionRow({
				selected: i === row,
				n: i + 1,
				label: o.label,
				width: listW,
				// A single choice is marked only once there is one, which is when
				// you have come back to it from a later tab.
				check: q.multiSelect || draft.selected.length ? draft.selected.includes(o.value) : undefined,
				round: !q.multiSelect,
			}),
			...(o.description ? plainRows(o.description, listW - 7, {color: c.muted}).map((row): Row => [gap(6), ...row]) : []),
		]),
		...(q.allowCustom
			? [
					[
						{text: onCustom ? ` ${g.prompt} ` : '   ', color: c.accent, chrome: true},
						{text: `${q.options.length + 1}. `, color: c.muted},
						...(onCustom || draft.custom
							? fieldSpans({value: typed.value, cursor: typed.cursor, placeholder: copy.question.otherPlaceholder, focused: onCustom && active, width: listW - 8})
							: [{text: copy.question.other}]),
					],
				]
			: []),
		...(q.leave ? [optionRow({selected: row === q.options.length + (q.allowCustom ? 1 : 0), n: q.options.length + (q.allowCustom ? 2 : 1), label: q.leave.label, width: listW}), [gap(6), {text: q.leave.description, color: c.muted}] as Row] : []),
	];
	const border = (text: string): Row => [{text, color: c.muted, chrome: true}];
	const previewBox: Row[] =
		preview !== null
			? [
					border(`╭─ ${copy.question.preview} ${'─'.repeat(Math.max(0, previewW - copy.question.preview.length - 5))}╮`),
					...preview
						.split('\n')
						.slice(0, 14)
						.map((l): Row => [{text: '│ ', color: c.muted, chrome: true}, {text: trunc(l.replace(/\t/g, '    '), previewW - 4).padEnd(previewW - 4)}, {text: ' │', color: c.muted, chrome: true}]),
					border(`╰${'─'.repeat(Math.max(0, previewW - 2))}╯`),
				]
			: [];
	const footer = [
		q.multiSelect ? copy.question.footer.toggle : copy.question.footer.select,
		...(tabs > 1 ? [copy.question.footer.tabs] : []),
		request.ask ? copy.question.footer.later : request.dismissible ? copy.question.footer.dismiss : copy.question.footer.cancel,
	].join(' · ');
	const drawn: Row[] = [
		...headRows(q.header || q.question, request.from, more, width),
		...tabBar,
		...(q.header || tabs > 1 ? [BLANK, ...textRows(q.question, width, q.about ? {bold: true} : {})] : []),
		...(q.about ? [BLANK, ...inset(markdownRows(q.about, width - 2))] : []),
		BLANK,
		...(side ? beside(list, listW, previewBox) : [...list, ...(previewBox.length ? [BLANK, ...inset(previewBox, 2)] : [])]),
		...footerRows(footer),
	];
	return <PromptRows rows={drawn} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- secrets

// A field of the secret prompt is edited as the input is (editField), with
// two differences. What its cutting keys take (Ctrl+K, Ctrl+U, Ctrl+W, ⌥⌫)
// stays out of the kill ring, which the input shares: Ctrl+Y there would put
// a secret into a message. And a secret is one line, so line breaks in what
// arrives are dropped, where any other field turns them into spaces.
const unbroken = (text: string) => text.replace(/[\r\n]+/g, '');
const editSecret = (line: Line, input: string, key: Key): Line | null => {
	const ring = [...ed.killRing];
	const edited = editField(line, unbroken(input), key);
	ed.killRing.splice(0, ed.killRing.length, ...ring);
	return edited;
};

// T3 asking for a secret on the agent's behalf (an API token, a password). It
// is typed here and sent straight to T3: it is drawn as dots, and it never
// goes into the conversation, the input's history or anything t3tui keeps.
// A web address the agent gave with the request (a page to sign in on) is a
// link: a click opens it. What is sent has the blanks around it taken off, as
// T3's own card sends it. Esc declines, and the agent is told.
export const SecretPrompt = ({request, more, width, active, mouse, onAnswer, onOther}: Common & {request: SecretRequest; onAnswer: (values: Record<string, string> | null) => void}) => {
	const lines = useLive<Line[]>(() => request.fields.map(() => newLine()));
	const at = useLive(() => 0);
	const n = request.fields.length;
	const change = (fn: (line: Line) => Line) => lines.set(ls => ls.map((l, i) => (i === at.get() ? fn(l) : l)));
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onAnswer(null);
			if (key.tab || key.downArrow) return at.set(i => (i + 1) % n);
			if (key.upArrow) return at.set(i => (i + n - 1) % n);
			if (key.return) {
				// Enter moves to the first field still empty, and saves once none is.
				const values = lines.get().map(l => lineText(l).trim());
				const empty = values.findIndex(v => !v);
				if (empty !== -1) return at.set(empty);
				return onAnswer(Object.fromEntries(request.fields.map((f, i) => [f.name, values[i]!])));
			}
			const edited = editSecret(lines.get()[at.get()]!, input, key);
			if (edited) change(() => edited);
		},
		active,
		onOther,
		pasted => change(l => pasteLine(l, unbroken(pasted))),
	);
	// A request with fields of its own names each one, however many there are.
	const labelW = request.single ? 0 : Math.max(...request.fields.map(f => f.label.length)) + 2;
	// The address is a link under the rule for links an agent writes (links.ts).
	const address: Omit<Span, 'text'> = request.url !== null && markdownOpens(request.url) ? {color: c.accent, underline: true, link: request.url} : {};
	const rows: Row[] = [
		...headRows(request.label, request.from, more, width),
		...textRows(request.reason, width, {color: c.muted}),
		...(request.url !== null ? textRows(request.url, width, address) : []),
		dashRule(width),
		...request.fields.map((f, i): Row => {
			const line = lines.get()[i]!;
			return [
				{text: i === at.get() ? ` ${g.prompt} ` : '   ', color: c.accent, chrome: true},
				...(request.single ? [] : [{text: f.label.padEnd(labelW), color: i === at.get() ? undefined : c.muted}]),
				...fieldSpans({value: line.value, cursor: line.cursor, placeholder: f.placeholder || copy.secret.placeholder, focused: active && i === at.get(), width: width - 4 - labelW, mask: f.secret}),
			];
		}),
		dashRule(width),
		[gap(1), {text: copy.secret.kept, color: c.muted}],
		...footerRows(n > 1 ? copy.secret.footerFields : copy.secret.footer),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- linking a machine

const ACCESS = ['read-only', 'approval-required', 'auto-accept-edits', 'auto', 'full-access'];

// An agent asking for its machine to be linked to another, as T3's link card
// asks: which machine, then how much access agents here get there. A machine
// already linked is used as it is. For one t3tui is connected to, t3tui gets
// the pairing code there itself; for any other, you paste a code from it.
// Esc declines.
export const LinkPrompt = ({
	request,
	more,
	width,
	active,
	mouse,
	load,
	onAnswer,
	onOther,
}: Common & {
	request: LinkRequest;
	load: () => Promise<LinkCandidate[]>;
	onAnswer: (answer: LinkAnswer, target: string) => void;
}) => {
	const candidates = useLive<LinkCandidate[] | null>(() => null);
	const [failed, setFailed] = useState<string | null>(null);
	useEffect(() => {
		load().then(candidates.set, (e: Error) => {
			candidates.set([]);
			setFailed(e.message);
		});
	}, []);
	const step = useLive<'machine' | 'access' | 'fields'>(() => 'machine');
	const sel = useLive<number | null>(() => null);
	const access = useLive(() => Math.max(0, ACCESS.indexOf(request.requestedAccess ?? 'approval-required')));
	const address = useLive(() => request.url ?? '');
	const code = useLive(() => '');
	const field = useLive(() => 0);
	// Where things stand, worked out from the keys so far. An address the
	// agent named that none of the machines has is picked first.
	const now = () => {
		const list = candidates.get();
		const machines = list ?? [];
		const another = machines.length;
		const named = request.url !== null && list !== null && !list.some(m => m.urls.some(u => u === request.url || u.startsWith(request.url!)));
		const row = sel.get() ?? (named ? another : 0);
		const target = row < another ? machines[row]! : null;
		// An address is asked for when the machine has none another machine can
		// reach, and a code when t3tui can't get one there itself.
		const fields = [...(!target || !target.urls.length ? ['address'] : []), ...(!target?.connected ? ['code'] : [])];
		return {list, machines, another, row, target, fields, name: target?.label ?? (address.get().trim() || copy.link.another)};
	};
	const send = () => {
		const {target, name} = now();
		onAnswer(
			{
				type: 'link',
				environmentId: target?.environmentId ?? null,
				label: target?.label ?? null,
				urls: target?.urls.length ? target.urls : [address.get().trim()],
				access: ACCESS[access.get()]!,
				pairingCode: target?.connected ? null : code.get(),
			},
			name,
		);
	};
	const choose = () => {
		const {list, target, fields} = now();
		if (step.get() === 'machine') {
			if (list === null) return;
			if (target?.linked) return onAnswer({type: 'use-existing', environmentId: target.environmentId}, target.label);
			return step.set('access');
		}
		if (step.get() === 'access') return fields.length ? step.set('fields') : send();
		// Enter moves to the first field still empty, and links once none is.
		const empty = fields.findIndex(f => !(f === 'code' ? code : address).get().trim());
		if (empty !== -1) return field.set(empty);
		send();
	};
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onAnswer({type: 'decline'}, '');
			if (key.return) return choose();
			const {another, row, fields} = now();
			if (step.get() === 'machine') {
				if (key.upArrow) return sel.set(Math.max(0, row - 1));
				if (key.downArrow) return sel.set(Math.min(another, row + 1));
				if (/^[1-9]$/.test(input) && Number(input) <= another + 1) return sel.set(Number(input) - 1);
				return;
			}
			if (step.get() === 'access') {
				if (key.leftArrow) return step.set('machine');
				if (key.upArrow) return access.set(a => Math.max(0, a - 1));
				if (key.downArrow) return access.set(a => Math.min(ACCESS.length - 1, a + 1));
				if (/^[1-5]$/.test(input)) return access.set(Number(input) - 1);
				return;
			}
			if (key.tab || key.downArrow || key.upArrow) return field.set(f => (f + 1) % fields.length);
			const into = fields[field.get()] === 'code' ? code : address;
			if (key.leftArrow && !into.get()) return step.set('access');
			if (editLine('', input, key) !== null) into.set(t => editLine(t, input, key)!);
		},
		active,
		onOther,
		pasted => {
			if (step.get() !== 'fields') return;
			(now().fields[field.get()] === 'code' ? code : address).set(t => t + oneLine(pasted).trim());
		},
	);
	// What is drawn: things as the keys so far left them.
	const {list, machines, another, row: pickedRow, fields, name: targetName} = now();
	const stepNow = step.get();
	const accessNow = access.get();
	const fieldNow = field.get();
	const named0 = request.environmentId ? machines.find(m => m.environmentId === request.environmentId)?.label : null;
	const note = (text: string, color: string): Row => [gap(3), {text, color}];
	const rows: Row[] = [
		...headRows(copy.link.title(named0 ?? request.hint ?? request.url), request.from, more, width),
		...textRows(request.reason, width, {color: c.muted}),
		[gap(1), {text: copy.link.subtitle, color: c.muted}],
		dashRule(width),
		...(stepNow === 'machine'
			? [
					[gap(1), {text: copy.link.machine, bold: true}],
					...(list === null ? [note(copy.link.loading, c.muted)] : []),
					...(failed ? [note(trunc(failed, width - 4), c.err)] : []),
					...(list !== null && !machines.length && !failed ? [note(copy.link.none, c.muted)] : []),
					...machines.map((m, i) => optionRow({selected: i === pickedRow, n: i + 1, label: `${m.label}  ${g.dot} ${m.linked ? copy.link.linked : m.connected ? copy.link.connected : copy.link.notConnected}`, width})),
					...(list !== null ? [optionRow({selected: pickedRow === another, n: another + 1, label: copy.link.another, width})] : []),
				]
			: []),
		...(stepNow === 'access'
			? [
					[gap(1), {text: `${copy.link.accessStep} ${g.dot} ${targetName}`, bold: true}],
					...ACCESS.flatMap((a, i): Row[] => [optionRow({selected: i === accessNow, n: i + 1, label: copy.link.access[a]!.name, width}), [gap(6), {text: trunc(copy.link.access[a]!.hint, width - 7), color: c.muted}]]),
				]
			: []),
		...(stepNow === 'fields'
			? [
					[gap(1), {text: `${targetName} ${g.dot} ${copy.link.access[ACCESS[accessNow]!]!.name}`, bold: true}],
					...fields.map((f, i): Row => [
						{text: i === fieldNow ? ` ${g.prompt} ` : '   ', color: c.accent, chrome: true},
						{text: (f === 'code' ? copy.link.code : copy.link.address).padEnd(14), color: i === fieldNow ? undefined : c.muted},
						...fieldSpans({value: (f === 'code' ? code : address).get(), placeholder: f === 'code' ? copy.link.codePlaceholder : copy.link.addressPlaceholder, focused: active && i === fieldNow, width: width - 20}),
					]),
				]
			: []),
		...footerRows(stepNow === 'machine' ? copy.link.footer : stepNow === 'access' ? copy.link.footerAccess : copy.link.footerFields),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- feedback for the T3 team

// A report an agent wrote for the T3 team when you asked it to. T3 sends it
// only once you say so, with an outline of the conversation or, if you choose,
// its text. Esc doesn't send it.
export const FeedbackPrompt = ({request, more, width, active, mouse, onAnswer, onOther}: Common & {request: FeedbackRequest; onAnswer: (send: boolean, includeConversation: boolean) => void}) => {
	const choices: [string, () => void][] = [
		[copy.report.send, () => onAnswer(true, false)],
		...(request.canIncludeConversation ? ([[copy.report.sendWithConversation, () => onAnswer(true, true)]] as [string, () => void][]) : []),
		[copy.report.decline, () => onAnswer(false, false)],
	];
	const sel = useLive(() => 0);
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onAnswer(false, false);
			if (key.upArrow) return sel.set(s => Math.max(0, s - 1));
			if (key.downArrow) return sel.set(s => Math.min(choices.length - 1, s + 1));
			if (/^[1-9]$/.test(input) && Number(input) <= choices.length) return choices[Number(input) - 1]![1]();
			if (key.return) choices[sel.get()]![1]();
		},
		active,
		onOther,
	);
	const r = request.report;
	const labelW = Math.max(...Object.values(copy.report.fields).map(l => l.length)) + 2;
	// A part of the report under its name: the name beside its first row, and
	// at most three rows of it.
	const field = (name: keyof typeof r & string, value: string): Row[] =>
		plainRows(value, width - labelW - 2)
			.slice(0, 3)
			.map((row, i) => [...(i === 0 ? [gap(1), {text: copy.report.fields[name]!.padEnd(labelW), color: c.muted}] : [gap(labelW + 1)]), ...row]);
	const rows: Row[] = [
		...headRows(copy.report.title, request.from, more, width),
		dashRule(width),
		...field('kind', r.kind),
		...field('subject', r.subject),
		...field('expected', r.expected),
		...field('actual', r.actual),
		...field('workaround', r.workaround),
		...(r.turns !== null ? textRows(copy.report.outline(r.turns), width, {color: c.muted}) : []),
		dashRule(width),
		...choices.map(([label], i) => optionRow({selected: i === sel.get(), n: i + 1, label, width})),
		...footerRows(copy.report.footer),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- a guest's message

// A message a guest watching the thread through T3 Connect suggested. It
// reaches the agent only if you send it. Esc leaves it waiting.
export const GuestPrompt = ({request, more, width, active, mouse, onAnswer, onLater, onOther}: Common & {request: GuestMessage; onAnswer: (send: boolean) => void; onLater: () => void}) => {
	const sel = useLive(() => 0);
	const choices = [copy.guest.send, copy.guest.dismiss];
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onLater();
			if (key.upArrow) return sel.set(0);
			if (key.downArrow) return sel.set(1);
			if (input === '1' || input === '2') return onAnswer(input === '1');
			if (key.return) onAnswer(sel.get() === 0);
		},
		active,
		onOther,
	);
	const rows: Row[] = [
		...headRows(copy.guest.title(request.guest), request.from, more, width),
		dashRule(width),
		...textRows(request.text, width).slice(0, 8),
		dashRule(width),
		...choices.map((label, i) => optionRow({selected: i === sel.get(), n: i + 1, label, width})),
		...footerRows(copy.guest.footer),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- a plan ready in plan mode

// A plan the agent proposed in plan mode, asked about as Claude Code asks:
// carry it out, or keep planning. T3 Code has no such question of its own (its
// agent waits for your reply), so this is Claude Code's. Keeping on planning,
// with the choice or with Esc, hands you the input to say what to change.
export const PlanPrompt = ({
	request,
	more,
	width,
	active,
	mouse,
	maxRows,
	onImplement,
	onKeepPlanning,
	onOther,
}: Common & {
	request: PlanReady;
	// How many rows of the plan fit above the choices.
	maxRows: number;
	onImplement: () => void;
	onKeepPlanning: () => void;
}) => {
	const sel = useLive(() => 0);
	const choices = [copy.plan.implement, copy.plan.keepPlanning];
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onKeepPlanning();
			if (key.upArrow) return sel.set(0);
			if (key.downArrow) return sel.set(1);
			if (input === '1') return onImplement();
			if (input === '2') return onKeepPlanning();
			if (key.return) return sel.get() === 0 ? onImplement() : onKeepPlanning();
		},
		active,
		onOther,
	);
	const rows: Row[] = [
		...headRows(copy.plan.title, request.from, more, width),
		...planBoxRows(request.markdown, width, maxRows),
		[gap(1), {text: copy.plan.question}],
		...choices.map((label, i) => optionRow({selected: i === sel.get(), n: i + 1, label, width})),
		...footerRows(copy.plan.footer),
	];
	return <PromptRows rows={rows} width={width} mouse={mouse} />;
};

// ---------------------------------------------------------------- slash commands

// t3tui's own commands first, then the agent's (its built-ins and skills, as
// T3 lists them), without repeating a name t3tui handles itself.
export type SlashItem = {name: string; description: string; agent: boolean};

// `hidden` holds t3tui commands that don't apply right now (/unkick on a
// thread that isn't kicked, and so on).
export const slashMatches = (value: string, agent: AgentCommand[], hidden: Set<string>): SlashItem[] => {
	if (!value.startsWith('/') || value.includes(' ')) return [];
	const own = copy.slash.commands.filter(cmd => !hidden.has(cmd.name)).map(cmd => ({...cmd, agent: false}));
	const taken = new Set(copy.slash.commands.map(cmd => cmd.name));
	const all: SlashItem[] = [...own, ...agent.map(a => ({name: `/${a.name}`, description: a.description, agent: true})).filter(a => !taken.has(a.name))];
	const q = value.slice(1).toLowerCase();
	if (!q) return all;
	const prefix = all.filter(cmd => cmd.name.slice(1).toLowerCase().startsWith(q));
	const inside = all.filter(cmd => !prefix.includes(cmd) && cmd.name.toLowerCase().includes(q));
	return [...prefix, ...inside];
};

// Rows the menu takes: each command is one line, or two when its description
// wraps, up to `max` rows.
const DESCRIPTION_LINES = 2;
const menuLayout = (items: SlashItem[], width: number) => {
	const nameWidth = Math.min(40, Math.max(16, ...items.slice(0, 40).map(i => i.name.length + 4)));
	const descWidth = Math.max(10, width - 4 - nameWidth);
	const lines = items.map(i => {
		const wrapped = wrapText(i.description.replace(/\s+/g, ' '), descWidth);
		if (wrapped.length <= DESCRIPTION_LINES) return wrapped;
		const kept = wrapped.slice(0, DESCRIPTION_LINES);
		kept[DESCRIPTION_LINES - 1] = trunc(kept[DESCRIPTION_LINES - 1]! + ' …', descWidth);
		return kept;
	});
	return {nameWidth, lines};
};

// The run of items that fits in `max` rows and keeps the selection in view.
const visibleItems = (lines: string[][], sel: number, max: number) => {
	const rows = (i: number) => Math.max(1, lines[i]!.length);
	let start = sel;
	let used = rows(sel);
	let end = sel + 1;
	while (end < lines.length && used + rows(end) <= max) used += rows(end++);
	while (start > 0 && used + rows(start - 1) <= max) used += rows(--start);
	return Array.from({length: end - start}, (_, k) => start + k);
};

// Above the input, as Claude Code draws its command menu: the selected command
// in the accent colour, the rest grey, descriptions in a second column.
export const SlashMenu = ({items, sel, width, max}: {items: SlashItem[]; sel: number; width: number; max: number}) => {
	const {nameWidth, lines} = menuLayout(items, width);
	return (
		<Box flexDirection="column" flexShrink={0} width={width}>
			{visibleItems(lines, sel, max).map(i => {
				const cmd = items[i]!;
				const colour = i === sel ? c.accent : c.muted;
				const desc = lines[i]!.length ? lines[i]! : [''];
				return (
					<Box key={cmd.name} flexDirection="column" flexShrink={0}>
						{desc.map((d, k) => (
							<Text key={k} color={colour} wrap="truncate-end">
								{k === 0 ? `  ${i === sel ? g.prompt : ' '} ${cmd.name.padEnd(nameWidth - 2)}` : ' '.repeat(nameWidth + 2)}
								{d}
							</Text>
						))}
					</Box>
				);
			})}
		</Box>
	);
};
