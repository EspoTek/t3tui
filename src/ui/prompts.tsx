import {useEffect, useReducer, useRef, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {AgentCommand, Approval, ApprovalDecision, FeedbackRequest, GuestMessage, LinkAnswer, LinkCandidate, LinkRequest, PlanReady, Question, QuestionItem, SecretRequest} from './model.ts';
import {PlanBox} from './Transcript.tsx';
import {isCtrl, isText, useKeys, type Handler, type PasteHandler} from './keys.tsx';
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
const ARM_MS = 1000;
// Whether a key may act yet: false until no key has come for ARM_MS since
// `active` became true, and each call that answers false starts the wait
// again. Call it before useKeys, so the wait starts before keys arrive.
export const useArmed = (active: boolean) => {
	const armsAt = useRef(0);
	useEffect(() => {
		if (active) armsAt.current = Date.now() + ARM_MS;
	}, [active]);
	return () => {
		const now = Date.now();
		if (now >= armsAt.current) return true;
		armsAt.current = now + ARM_MS;
		return false;
	};
};
const usePromptKeys = (handler: Handler, active: boolean, onOther: (input: string, key: Key) => boolean, onPaste?: PasteHandler) => {
	const armed = useArmed(active);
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

const Option = ({selected, n, label, width, check}: {selected: boolean; n: number; label: string; width: number; check?: boolean}) => (
	<Text wrap="truncate-end">
		<Text color={c.accent}>{selected ? ` ${g.prompt} ` : '   '}</Text>
		<Text color={c.muted}>{`${n}. `}</Text>
		{check === undefined ? null : <Text color={check ? c.ok : c.muted}>{check ? '[✓] ' : '[ ] '}</Text>}
		<Text color={selected ? c.accent : undefined}>{trunc(label, width - 7 - (check === undefined ? 0 : 4))}</Text>
	</Text>
);

// The top of every prompt: the rule, the title, and on the right whether it
// came from a subagent and how many more requests wait behind it.
const Head = ({title, from, more, width}: {title: string; from: string | null; more: number; width: number}) => {
	const right = [from ? copy.fromSubagent(from) : '', more ? copy.moreWaiting(more) : ''].filter(Boolean).join(` ${g.dot} `);
	// The title keeps its room; what is said on the right is cut instead.
	const shown = trunc(title, width - 2);
	return (
		<>
			<Text color={c.accent}>{'─'.repeat(width)}</Text>
			<Text wrap="truncate-end">
				<Text color={c.accent} bold>
					{` ${shown}`}
				</Text>
				{right ? <Text color={c.muted}>{`  ${trunc(right, Math.max(0, width - shown.length - 4))}`}</Text> : null}
			</Text>
		</>
	);
};

const Footer = ({text}: {text: string}) => (
	<Box marginTop={1}>
		<Text color={c.muted} wrap="truncate-end">{` ${text}`}</Text>
	</Box>
);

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
// one the field's end is in view with the cursor after it.
const Field = ({value, cursor, placeholder, focused, width, mask}: {value: string; cursor?: number; placeholder: string; focused: boolean; width: number; mask?: boolean}) => {
	const room = Math.max(4, width);
	const shown = mask ? '•'.repeat(value.length) : value;
	const at = cursor ?? value.length;
	const start = Math.max(0, at >= value.length ? value.length - (room - 1) : at - (room - 2));
	const next = ed.nextGrapheme(value, at);
	return value ? (
		<>
			<Text>{shown.slice(start, at)}</Text>
			{focused ? <Text inverse>{at < value.length ? shown.slice(at, next) : ' '}</Text> : <Text>{shown.slice(at, next)}</Text>}
			<Text>{shown.slice(next, start + room - 1)}</Text>
		</>
	) : (
		<>
			<Text inverse={focused} dimColor>
				{placeholder[0]}
			</Text>
			<Text dimColor>{trunc(placeholder.slice(1), room - 1)}</Text>
		</>
	);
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
	onAnswer,
	onRedirect,
	onOther,
}: {
	request: Approval;
	more: number;
	width: number;
	active: boolean;
	onAnswer: (decision: ApprovalDecision, feedback: string | null) => void;
	// Decline, then send `text` as a message: for a request that takes no feedback.
	onRedirect: (text: string) => void;
	onOther: (input: string, key: Key) => boolean;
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
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={title} from={request.from} more={more} width={width} />
			{request.reason ? <Text color={c.muted}>{` ${trunc(request.reason, width - 2)}`}</Text> : null}
			{/* What is asked for, between dashed rules, as Claude Code shows the command. */}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{wrapText(request.prompt, width - 2)
				.slice(0, 6)
				.map((l, i) => (
					<Text key={i}>{` ${l}`}</Text>
				))}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{request.whyAsked
				? wrapText(request.whyAsked, width - 2).map((l, i) => (
						<Text key={`why${i}`} color={c.muted}>{` ${l}`}</Text>
					))
				: null}
			<Text>{` ${copy.approval.question}`}</Text>
			{choices.map((o, i) => (
				<Box key={o.decision} flexDirection="column" flexShrink={0}>
					<Option selected={i === sel.get()} n={i + 1} label={o.label ?? copy.approval.choices[o.decision]!} width={width} />
					{o.warning ? <Text color={c.warn}>{`      ${trunc(o.warning, width - 7)}`}</Text> : null}
					{o.decision === 'decline' && i === sel.get() ? (
						<Text wrap="truncate-end">
							{'      '}
							<Field value={text.get()} placeholder={request.feedback ? copy.approval.feedbackPlaceholder : copy.approval.redirectPlaceholder} focused={active} width={width - 8} />
						</Text>
					) : null}
				</Box>
			))}
			<Footer text={typing() ? copy.approval.footerTyping : copy.approval.footer} />
		</Box>
	);
};

// ---------------------------------------------------------------- questions

// A question's answer so far: the options chosen (by value) and what you typed.
type Draft = {selected: string[]; custom: string};
// The answer a question would be sent with, or null while it has none, by
// T3's own rule: typed text wins over the options chosen, a multi-select
// question can be sent with none chosen unless it says it needs one, and an
// optional question with no options can be left blank.
export const resolveAnswer = (q: QuestionItem, d: Draft): string | string[] | null => {
	const typed = !q.allowCustom ? null : q.initialAnswer === null ? d.custom.trim() || null : d.custom;
	if (typed !== null && typed.length > 0) return typed;
	if (q.required === false && q.options.length === 0) return '';
	return q.multiSelect ? (d.selected.length ? d.selected : (typed ?? (q.required ? null : []))) : (d.selected[0] ?? typed);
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
	onSubmit,
	onCancel,
	onOther,
}: {
	request: Question;
	more: number;
	width: number;
	active: boolean;
	onSubmit: (answers: Record<string, string | string[]>) => void;
	onCancel: () => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
	const items = request.items;
	// A review tab when there is more than one question, or choices to tick.
	const review = items.length > 1 || items.some(q => q.multiSelect);
	const tabs = items.length + (review ? 1 : 0);
	const tab = useLive(() => 0);
	const drafts = useLive<Record<string, Draft>>(() => Object.fromEntries(items.map(q => [q.id, {selected: [], custom: q.initialAnswer ?? ''}])));
	// The typed answer of each question as it is edited; drafts hold its text.
	const lines = useLive<Record<string, Line>>(() => Object.fromEntries(items.map(q => [q.id, newLine(q.initialAnswer ?? '')])));
	const rows = useLive<number[]>(() => items.map(() => 0));
	const questionAt = (t: number) => (t < items.length ? items[t]! : null);
	const answersNow = () => Object.fromEntries(items.map(x => [x.id, resolveAnswer(x, drafts.get()[x.id]!)]));
	const setRow = (r: number) => rows.set(rs => rs.map((x, i) => (i === tab.get() ? r : x)));
	// Typed text is the answer on its own, so once it says something it
	// clears what was chosen (T3's rule; blank text leaves the choices alone).
	const typeInto = (q: QuestionItem, line: Line) => {
		lines.set(ls => ({...ls, [q.id]: line}));
		const custom = lineText(line);
		drafts.set(ds => {
			const d = ds[q.id]!;
			// Moving the cursor changes nothing that was chosen.
			if (custom === d.custom) return ds;
			return {...ds, [q.id]: {custom, selected: custom.trim() || q.initialAnswer !== null ? [] : d.selected}};
		});
	};
	const submit = () => {
		const answers = answersNow();
		const missing = items.findIndex(x => answers[x.id] === null);
		if (missing !== -1) return tab.set(missing);
		onSubmit(answers as Record<string, string | string[]>);
	};
	// After a question is answered: the next one, or the review, or (for a
	// single question) straight to sending it.
	const advance = (q: QuestionItem) => {
		const answer = resolveAnswer(q, drafts.get()[q.id]!);
		if (answer === null) return;
		if (!review) return onSubmit({[q.id]: answer});
		tab.set(t => Math.min(tabs - 1, t + 1));
	};
	const pick = (q: QuestionItem, i: number) => {
		const value = q.options[i]!.value;
		drafts.set(ds => {
			const now = ds[q.id]!.selected;
			return {...ds, [q.id]: {custom: '', selected: !q.multiSelect ? [value] : now.includes(value) ? now.filter(v => v !== value) : [...now, value]}};
		});
		lines.set(ls => ({...ls, [q.id]: newLine()}));
		if (!q.multiSelect) advance(q);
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
			const last = Math.max(0, q.options.length - (q.allowCustom ? 0 : 1));
			if (key.upArrow) return setRow(Math.max(0, row - 1));
			if (key.downArrow) return setRow(Math.min(last, row + 1));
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

	const tabBar =
		tabs > 1 ? (
			<Text wrap="truncate-end">
				<Text color={c.muted}>{' ← '}</Text>
				{items.map((x, i) => (
					<Text key={x.id} inverse={i === tabNow} color={i === tabNow ? undefined : answered(x) ? c.ok : c.muted}>
						{` ${answered(x) ? '☒' : '☐'} ${trunc(x.header || x.question, 20)} `}
					</Text>
				))}
				{review ? (
					<Text inverse={tabNow === items.length} color={tabNow === items.length ? undefined : c.muted}>
						{` ✔ ${copy.question.submitTab} `}
					</Text>
				) : null}
				<Text color={c.muted}>{' →'}</Text>
			</Text>
		) : null;

	if (!q || !draft) {
		// The review: every answer, then the one choice of sending them.
		return (
			<Box width={width} flexShrink={0} flexDirection="column">
				<Head title={copy.question.review} from={request.from} more={more} width={width} />
				{tabBar}
				<Box flexDirection="column" marginTop={1}>
					{items.map(x => (
						<Box key={x.id} flexDirection="column" flexShrink={0}>
							<Text wrap="truncate-end">{` ${g.attention} ${trunc(x.question, width - 4)}`}</Text>
							<Text wrap="truncate-end" color={answers[x.id] === null ? c.warn : c.accent}>{`   → ${trunc(shownAnswer(answers[x.id]!) ?? copy.question.notAnswered, width - 6)}`}</Text>
						</Box>
					))}
				</Box>
				<Box marginTop={1}>
					<Option selected n={1} label={copy.question.submit} width={width} />
				</Box>
				<Footer text={[copy.question.footer.send, copy.question.footer.tabs, request.dismissible ? copy.question.footer.dismiss : copy.question.footer.cancel].join(' · ')} />
			</Box>
		);
	}

	const highlighted = row < q.options.length ? q.options[row]! : null;
	const preview = q.options.some(o => o.preview) ? (highlighted?.preview ?? null) : null;
	// Beside the options when there is room, otherwise under them.
	const side = preview !== null && width >= 100;
	const listW = side ? Math.floor(width * 0.45) : width;
	const previewW = side ? width - listW - 1 : width - 2;
	const list = (
		<Box flexDirection="column" width={listW} flexShrink={0}>
			{q.options.map((o, i) => (
				<Box key={o.value} flexDirection="column" flexShrink={0}>
					<Option selected={i === row} n={i + 1} label={o.label} width={listW} check={q.multiSelect ? draft.selected.includes(o.value) : undefined} />
					{o.description ? <Text color={c.muted}>{`      ${trunc(o.description, listW - 7)}`}</Text> : null}
				</Box>
			))}
			{q.allowCustom ? (
				<Text wrap="truncate-end">
					<Text color={c.accent}>{onCustom ? ` ${g.prompt} ` : '   '}</Text>
					<Text color={c.muted}>{`${q.options.length + 1}. `}</Text>
					{onCustom || draft.custom ? (
						<Field value={lines.get()[q.id]!.value} cursor={lines.get()[q.id]!.cursor} placeholder={copy.question.otherPlaceholder} focused={onCustom && active} width={listW - 8} />
					) : (
						<Text>{copy.question.other}</Text>
					)}
				</Text>
			) : null}
		</Box>
	);
	const previewBox =
		preview !== null ? (
			<Box flexDirection="column" width={previewW + (side ? 0 : 2)} flexShrink={0} marginLeft={side ? 1 : 2} marginTop={side ? 0 : 1}>
				<Text color={c.muted}>{`╭─ ${copy.question.preview} ${'─'.repeat(Math.max(0, previewW - copy.question.preview.length - 5))}╮`}</Text>
				{preview
					.split('\n')
					.slice(0, 14)
					.map((l, i) => (
						<Text key={i} wrap="truncate-end">
							<Text color={c.muted}>{'│ '}</Text>
							<Text>{trunc(l.replace(/\t/g, '    '), previewW - 4).padEnd(previewW - 4)}</Text>
							<Text color={c.muted}>{' │'}</Text>
						</Text>
					))}
				<Text color={c.muted}>{`╰${'─'.repeat(Math.max(0, previewW - 2))}╯`}</Text>
			</Box>
		) : null;
	const footer = [
		q.multiSelect ? copy.question.footer.toggle : copy.question.footer.select,
		...(tabs > 1 ? [copy.question.footer.tabs] : []),
		request.dismissible ? copy.question.footer.dismiss : copy.question.footer.cancel,
	].join(' · ');
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={q.header || q.question} from={request.from} more={more} width={width} />
			{tabBar}
			{q.header || tabs > 1 ? (
				<Box flexDirection="column" marginTop={1}>
					{wrapText(q.question, width - 2).map((l, i) => (
						<Text key={i}>{` ${l}`}</Text>
					))}
				</Box>
			) : null}
			<Box flexDirection={side ? 'row' : 'column'} marginTop={1} flexShrink={0}>
				{list}
				{previewBox}
			</Box>
			<Footer text={footer} />
		</Box>
	);
};

// ---------------------------------------------------------------- secrets

// T3 asking for a secret on the agent's behalf (an API token, a password). It
// is typed here and sent straight to T3: it is drawn as dots, and it never
// goes into the conversation, the input's history or anything t3tui keeps.
// Esc declines, and the agent is told.
export const SecretPrompt = ({
	request,
	more,
	width,
	active,
	onAnswer,
	onOther,
}: {
	request: SecretRequest;
	more: number;
	width: number;
	active: boolean;
	onAnswer: (values: Record<string, string> | null) => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
	const values = useLive<string[]>(() => request.fields.map(() => ''));
	const at = useLive(() => 0);
	const n = request.fields.length;
	const change = (fn: (v: string) => string) => values.set(vs => vs.map((v, i) => (i === at.get() ? fn(v) : v)));
	// A secret is one line, so line breaks around a pasted one are dropped.
	const add = (text: string) => change(v => v + text.replace(/[\r\n]+/g, ''));
	usePromptKeys(
		(input, key) => {
			if (key.escape) return onAnswer(null);
			if (key.tab || key.downArrow) return at.set(i => (i + 1) % n);
			if (key.upArrow) return at.set(i => (i + n - 1) % n);
			if (key.return) {
				// Enter moves to the first field still empty, and saves once none is.
				const empty = values.get().findIndex(v => !v);
				if (empty !== -1) return at.set(empty);
				return onAnswer(Object.fromEntries(request.fields.map((f, i) => [f.name, values.get()[i]!])));
			}
			if (isCtrl(input, key, 'u') || (key.backspace && (key.meta || key.ctrl))) return change(() => '');
			if (key.backspace) return change(v => v.slice(0, -1));
			if (input && !key.ctrl && !key.meta && !key.super) add(input);
		},
		active,
		onOther,
		add,
	);
	const labelW = n > 1 ? Math.max(...request.fields.map(f => f.label.length)) + 2 : 0;
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={request.label} from={request.from} more={more} width={width} />
			{wrapText(request.reason, width - 2).map((l, i) => (
				<Text key={i} color={c.muted}>{` ${l}`}</Text>
			))}
			{request.url ? <Text wrap="truncate-end">{` ${request.url}`}</Text> : null}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{request.fields.map((f, i) => (
				<Text key={f.name} wrap="truncate-end">
					<Text color={c.accent}>{i === at.get() ? ` ${g.prompt} ` : '   '}</Text>
					{n > 1 ? <Text color={i === at.get() ? undefined : c.muted}>{f.label.padEnd(labelW)}</Text> : null}
					<Field value={values.get()[i]!} placeholder={f.placeholder || copy.secret.placeholder} focused={active && i === at.get()} width={width - 4 - labelW} mask={f.secret} />
				</Text>
			))}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			<Text color={c.muted} wrap="truncate-end">{` ${copy.secret.kept}`}</Text>
			<Footer text={n > 1 ? copy.secret.footerFields : copy.secret.footer} />
		</Box>
	);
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
	load,
	onAnswer,
	onOther,
}: {
	request: LinkRequest;
	more: number;
	width: number;
	active: boolean;
	load: () => Promise<LinkCandidate[]>;
	onAnswer: (answer: LinkAnswer, target: string) => void;
	onOther: (input: string, key: Key) => boolean;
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
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={copy.link.title(named0 ?? request.hint ?? request.url)} from={request.from} more={more} width={width} />
			{wrapText(request.reason, width - 2).map((l, i) => (
				<Text key={i} color={c.muted}>{` ${l}`}</Text>
			))}
			<Text color={c.muted} wrap="truncate-end">{` ${copy.link.subtitle}`}</Text>
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{stepNow === 'machine' ? (
				<>
					<Text bold>{` ${copy.link.machine}`}</Text>
					{list === null ? <Text color={c.muted}>{`   ${copy.link.loading}`}</Text> : null}
					{failed ? <Text color={c.err}>{`   ${trunc(failed, width - 4)}`}</Text> : null}
					{list !== null && !machines.length && !failed ? <Text color={c.muted}>{`   ${copy.link.none}`}</Text> : null}
					{machines.map((m, i) => (
						<Option
							key={m.environmentId}
							selected={i === pickedRow}
							n={i + 1}
							label={`${m.label}  ${g.dot} ${m.linked ? copy.link.linked : m.connected ? copy.link.connected : copy.link.notConnected}`}
							width={width}
						/>
					))}
					{list !== null ? <Option selected={pickedRow === another} n={another + 1} label={copy.link.another} width={width} /> : null}
				</>
			) : null}
			{stepNow === 'access' ? (
				<>
					<Text bold wrap="truncate-end">{` ${copy.link.accessStep} ${g.dot} ${targetName}`}</Text>
					{ACCESS.map((a, i) => (
						<Box key={a} flexDirection="column" flexShrink={0}>
							<Option selected={i === accessNow} n={i + 1} label={copy.link.access[a]!.name} width={width} />
							<Text color={c.muted}>{`      ${trunc(copy.link.access[a]!.hint, width - 7)}`}</Text>
						</Box>
					))}
				</>
			) : null}
			{stepNow === 'fields' ? (
				<>
					<Text bold wrap="truncate-end">{` ${targetName} ${g.dot} ${copy.link.access[ACCESS[accessNow]!]!.name}`}</Text>
					{fields.map((f, i) => (
						<Text key={f} wrap="truncate-end">
							<Text color={c.accent}>{i === fieldNow ? ` ${g.prompt} ` : '   '}</Text>
							<Text color={i === fieldNow ? undefined : c.muted}>{(f === 'code' ? copy.link.code : copy.link.address).padEnd(14)}</Text>
							<Field
								value={(f === 'code' ? code : address).get()}
								placeholder={f === 'code' ? copy.link.codePlaceholder : copy.link.addressPlaceholder}
								focused={active && i === fieldNow}
								width={width - 20}
							/>
						</Text>
					))}
				</>
			) : null}
			<Footer text={stepNow === 'machine' ? copy.link.footer : stepNow === 'access' ? copy.link.footerAccess : copy.link.footerFields} />
		</Box>
	);
};

// ---------------------------------------------------------------- feedback for the T3 team

// A report an agent wrote for the T3 team when you asked it to. T3 sends it
// only once you say so, with an outline of the conversation or, if you choose,
// its text. Esc doesn't send it.
export const FeedbackPrompt = ({
	request,
	more,
	width,
	active,
	onAnswer,
	onOther,
}: {
	request: FeedbackRequest;
	more: number;
	width: number;
	active: boolean;
	onAnswer: (send: boolean, includeConversation: boolean) => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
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
	const field = (name: keyof typeof r & string, value: string) =>
		wrapText(value, width - labelW - 2)
			.slice(0, 3)
			.map((l, i) => (
				<Text key={`${name}${i}`} wrap="truncate-end">
					<Text color={c.muted}>{` ${(i === 0 ? copy.report.fields[name]! : '').padEnd(labelW)}`}</Text>
					<Text>{l}</Text>
				</Text>
			));
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={copy.report.title} from={request.from} more={more} width={width} />
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{field('kind', r.kind)}
			{field('subject', r.subject)}
			{field('expected', r.expected)}
			{field('actual', r.actual)}
			{field('workaround', r.workaround)}
			{r.turns !== null ? <Text color={c.muted}>{` ${copy.report.outline(r.turns)}`}</Text> : null}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{choices.map(([label], i) => (
				<Option key={label} selected={i === sel.get()} n={i + 1} label={label} width={width} />
			))}
			<Footer text={copy.report.footer} />
		</Box>
	);
};

// ---------------------------------------------------------------- a guest's message

// A message a guest watching the thread through T3 Connect suggested. It
// reaches the agent only if you send it. Esc leaves it waiting.
export const GuestPrompt = ({
	request,
	more,
	width,
	active,
	onAnswer,
	onLater,
	onOther,
}: {
	request: GuestMessage;
	more: number;
	width: number;
	active: boolean;
	onAnswer: (send: boolean) => void;
	onLater: () => void;
	onOther: (input: string, key: Key) => boolean;
}) => {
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
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={copy.guest.title(request.guest)} from={request.from} more={more} width={width} />
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{wrapText(request.text, width - 2)
				.slice(0, 8)
				.map((l, i) => (
					<Text key={i}>{` ${l}`}</Text>
				))}
			<Text color={c.subtle}>{g.dash.repeat(width)}</Text>
			{choices.map((label, i) => (
				<Option key={label} selected={i === sel.get()} n={i + 1} label={label} width={width} />
			))}
			<Footer text={copy.guest.footer} />
		</Box>
	);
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
	maxRows,
	onImplement,
	onKeepPlanning,
	onOther,
}: {
	request: PlanReady;
	more: number;
	width: number;
	active: boolean;
	// How many rows of the plan fit above the choices.
	maxRows: number;
	onImplement: () => void;
	onKeepPlanning: () => void;
	onOther: (input: string, key: Key) => boolean;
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
	return (
		<Box width={width} flexShrink={0} flexDirection="column">
			<Head title={copy.plan.title} from={request.from} more={more} width={width} />
			<PlanBox markdown={request.markdown} width={width} maxRows={maxRows} />
			<Text>{` ${copy.plan.question}`}</Text>
			{choices.map((label, i) => (
				<Option key={label} selected={i === sel.get()} n={i + 1} label={label} width={width} />
			))}
			<Footer text={copy.plan.footer} />
		</Box>
	);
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
	const taken = new Set(own.map(cmd => cmd.name));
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
