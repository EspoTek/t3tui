import {useEffect, useRef, useState} from 'react';
import {Box, Text, useApp, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {ModelChoice, Project, Thread} from './model.ts';
import {useBackend, useSnapshot} from './backend.tsx';
import {useKeys, useTick} from './keys.tsx';
import {Sidebar, navOrder} from './Sidebar.tsx';
import {Header, Transcript, WorkingLine} from './Transcript.tsx';
import {ComposerView, useComposer} from './Composer.tsx';
import {STATUS_HEIGHT, StatusLine} from './StatusLine.tsx';
import {ApprovalPrompt, QuestionPrompt, SlashMenu, slashMatches, type SlashItem} from './prompts.tsx';
import {TerminalPane, startFeedbackTerminal, wheelTerminal} from './Terminal.tsx';
import {WHEEL_LINES, onWheel, type Wheel} from './mouse.ts';
import {EffortDialog, ImportDialog, ModelDialog, NewProjectDialog, NewThreadDialog, ResumeDialog, RewindDialog, UsageDialog} from './dialogs.tsx';
import {MOD, pad, sectionOf} from './ui.tsx';

type Dialog = null | 'resume' | 'newThread' | 'newProject' | 'rewind' | 'model' | 'effort' | 'usage' | 'import';
// A thread that exists only here until its first message creates it in T3.
type Draft = {project: Project; model: ModelChoice; effort: string | null; worktree: boolean; mode: string};
type TypedAnswer = {threadId: string; requestId: string; answers: Record<string, unknown>; questionId: string};

const SIDEBAR_AUTO_WIDTH = 120;
// Shift+Tab steps through these, in Claude Code's order with bypass last.
const MODES = ['auto', 'approval-required', 'auto-accept-edits', 'plan', 'full-access'];
const modeStyle: Record<string, {glyph: string; color: string; hint: boolean}> = {
	auto: {glyph: g.play, color: c.warn, hint: true},
	'approval-required': {glyph: g.pause, color: c.muted, hint: false},
	'auto-accept-edits': {glyph: g.play, color: c.acceptEdits, hint: true},
	plan: {glyph: g.pause, color: c.plan, hint: true},
	'full-access': {glyph: g.play, color: c.bypass, hint: true},
};
const SLASH_ROWS = 8;
const HELP_ROWS = Math.max(...copy.help.map(col => col.length));

export const Workspace = ({width: W, height: H}: {width: number; height: number}) => {
	const backend = useBackend();
	const snap = useSnapshot();
	const {exit} = useApp();
	const order = navOrder(snap.threads);
	const [currentId, setCurrentId] = useState<string | null>(null);
	const [draft, setDraft] = useState<Draft | null>(null);
	const [dialog, setDialog] = useState<Dialog>(null);
	// ? on an empty input: the shortcuts, under the input, until the next key.
	const [help, setHelp] = useState(false);
	const [sidebarOpen, setSidebarOpen] = useState(W >= SIDEBAR_AUTO_WIDTH);
	// ⌘B or ←: shows and focuses the thread list; ⌘B again while focused hides it.
	const [sidebarFocused, setSidebarFocused] = useState(false);
	// feedback: the thread whose /feedback terminal the pane shows instead of its shell.
	const [term, setTerm] = useState<{open: boolean; focused: boolean; feedback: string | null}>({open: false, focused: false, feedback: null});
	const [expanded, setExpanded] = useState(false);
	// The conversation's scroll position (see Transcript): null follows the newest lines.
	const [scroll, setScroll] = useState<number | null>(null);
	const [overflow, setOverflow] = useState(0);
	// The thread list's, when it is taller than the window: null keeps the current thread in view.
	const [sideScroll, setSideScroll] = useState<number | null>(null);
	const sideLayout = useRef({offset: 0, max: 0});
	const wheel = useRef<(w: Wheel) => void>(() => {});
	useEffect(() => onWheel(w => wheel.current(w)), []);
	const [slashSel, setSlashSel] = useState(0);
	const [toast, setToast] = useState<{text: string; color?: string} | null>(null);
	const [flashId, setFlashId] = useState<string | null>(null);
	const [typedAnswer, setTypedAnswer] = useState<TypedAnswer | null>(null);
	const lastEsc = useRef(0);
	const timers = useRef<NodeJS.Timeout[]>([]);
	const seenAttention = useRef<Set<string> | null>(null);
	// A thread we just created, until it shows up in T3's list. Nothing may
	// switch away from it meanwhile (or later keys would act on another thread).
	const awaiting = useRef<string | null>(null);
	// What you've typed belongs to the thread you typed it in (memory only).
	const drafts = useRef(new Map<string, string>());
	const composer = useComposer('', []);
	const anyWorking = snap.threads.some(t => t.status === 'working');
	const tick = useTick(120, anyWorking);
	useTick(1000, anyWorking); // elapsed times

	const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
	useEffect(() => () => timers.current.forEach(clearTimeout), []);
	const showToast = (text: string, color?: string, ms = 4000) => {
		setToast({text, color});
		later(ms, () => setToast(t => (t?.text === text ? null : t)));
	};
	// Every failed action is shown, never dropped.
	const act = (p: Promise<unknown>) => p.catch((e: Error) => showToast(e.message, c.err, 10_000));

	// Start on the most recent thread that needs you.
	const current: Thread | null = snap.threads.find(t => t.id === currentId) ?? null;
	useEffect(() => {
		if (current) {
			if (awaiting.current === current.id) awaiting.current = null;
			return;
		}
		if (draft || awaiting.current) return;
		if (order[0]) setCurrentId(order[0].id);
	}, [current, draft, order[0]?.id]);
	useEffect(() => {
		if (current) backend.openThread(current.id);
	}, [current?.id, backend]);

	// A thread arriving in Needs attention: bell, desktop notification where the
	// terminal supports OSC 9 (the Dock app does; Terminal.app ignores it), a
	// toast and a flash in the list. Not on start-up, and not for shelved threads.
	useEffect(() => {
		const now = new Set(snap.threads.filter(t => sectionOf(t) === 'attention').map(t => t.id));
		const before = seenAttention.current;
		seenAttention.current = now;
		if (!before || snap.connection.state !== 'ready') return;
		for (const t of snap.threads) {
			if (!now.has(t.id) || before.has(t.id) || t.id === current?.id) continue;
			const reason = copy.reasons[t.reason ?? 'finished'];
			if (process.env['TERM_PROGRAM'] !== 'Apple_Terminal') process.stdout.write(`\u001b]9;${copy.notify.title(t.projectName)}: ${copy.notify.body(t.title, reason)}\u0007`);
			process.stdout.write('\u0007');
			showToast(copy.notify.toast(t.projectName, t.title, reason), c.attention, 6000);
			setFlashId(t.id);
			later(2500, () => setFlashId(id => (id === t.id ? null : id)));
			break;
		}
	}, [snap]);

	const select = (id: string) => {
		if (current) drafts.current.set(current.id, composer.value);
		composer.set(drafts.current.get(id) ?? '');
		awaiting.current = null;
		setCurrentId(id);
		setDraft(null);
		setScroll(null);
		setSideScroll(null);
		setTypedAnswer(null);
	};
	const moveThread = (d: 1 | -1) => {
		if (!order.length) return;
		const i = order.findIndex(t => t.id === current?.id);
		select(order[(i + d + order.length) % order.length]!.id);
	};
	// Moves the conversation by some rows (negative is back in time). Reaching
	// the newest lines goes back to following them.
	const scrollBy = (rows: number) =>
		setScroll(s => {
			if (!overflow) return null;
			const next = Math.min(s ?? overflow, overflow) + rows;
			return next >= overflow ? null : Math.max(0, next);
		});
	const measured = (rows: number) => {
		setOverflow(rows);
		// Folding tool output can shrink the conversation below where you were.
		setScroll(s => (s !== null && s >= rows ? null : s));
	};
	const toggleShelve = (t: Thread) => {
		act(backend.setShelved(t.id, !t.shelved).then(() => showToast(t.shelved ? copy.toasts.unshelved(t.title) : copy.toasts.shelved(t.title))));
	};
	const toggleTerminal = () => {
		if (!current) return;
		setTerm(t => (!t.open ? {open: true, focused: true, feedback: null} : t.focused ? {open: false, focused: false, feedback: null} : {...t, focused: true}));
	};
	// Claude Code's own /feedback, run on a copy of the thread's Claude session
	// (--fork-session leaves the original alone) in the terminal on the
	// thread's machine, so the report carries the real transcript and goes out
	// under that machine's Claude login. Leaving Claude Code closes the terminal.
	const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
	const feedback = (t: Thread, description: string) =>
		act(
			backend.claudeSession(t.id).then(({sessionId, cwd}) => {
				startFeedbackTerminal(t.id, `cd ${quote(cwd)} && exec claude --resume ${sessionId} --fork-session ${quote(`/feedback ${description}`.trim())}`);
				setTerm({open: true, focused: true, feedback: t.id});
				showToast(copy.feedback.opened);
			}),
		);
	const focusSidebar = () => {
		setSidebarOpen(true);
		setSidebarFocused(true);
		setTerm(t => ({...t, focused: false}));
	};

	const detail = current ? snap.details[current.id] : undefined;
	// The model as T3's list has it: the draft's, or the current thread's.
	const threadModel = current ? (snap.models.find(m => m.name === current.model && m.provider === current.provider) ?? null) : null;
	const activeModel = draft ? draft.model : threadModel;
	const approval = detail?.approval ?? null;
	const question = detail?.question && detail.question.requestId !== typedAnswer?.requestId ? detail.question : null;
	const prompting = !draft && !!(approval || question);
	const promptActive = prompting && !dialog && !term.focused && !sidebarFocused;
	const typing = !dialog && !term.focused && !sidebarFocused && !prompting;
	// The agent's own commands for the thread on screen (or the draft's model and folder).
	const agentCommands = draft
		? backend.agentCommands(draft.project.machineId, draft.model.providerInstanceId, draft.project.path)
		: current
			? backend.agentCommands(current.machineId, current.providerInstanceId, current.cwd)
			: [];
	// Only one of each opposite pair applies to the thread on screen.
	const hiddenCommands = new Set([
		current?.shelved ? '/shelve' : '/unshelve',
		current?.status === 'settled' ? '/settle' : '/unsettle',
		// Feedback goes to Anthropic, about a Claude thread.
		...(draft || current?.provider !== 'claude' ? ['/feedback'] : []),
	]);
	const slashItems = typing ? slashMatches(composer.value, agentCommands, hiddenCommands) : [];

	const startDraft = (project: Project, worktree: boolean, from: Thread | null) => {
		const model = (from && snap.models.find(m => m.name === from.model && m.provider === from.provider)) ?? snap.models[0];
		if (!model) return showToast('T3 offers no models to start a thread with', c.err);
		setDraft({project, model, effort: from?.effort ?? null, worktree, mode: from?.mode ?? 'auto'});
		setTerm({open: false, focused: false, feedback: null});
		showToast(copy.newThread.ready(project.name));
	};

	const runSlash = (item: SlashItem): void => {
		composer.set('');
		setSlashSel(0);
		// The agent's own commands and skills go to it as the message.
		if (item.agent) return submit(item.name);
		switch (item.name) {
			case '/shelve':
				if (current && !current.shelved) toggleShelve(current);
				return;
			case '/unshelve':
				if (current?.shelved) toggleShelve(current);
				return;
			case '/new':
				return setDialog('newThread');
			case '/resume':
				return setDialog('resume');
			case '/terminal':
				return toggleTerminal();
			case '/usage':
				return setDialog('usage');
			case '/import':
				return setDialog('import');
			case '/effort':
				// A model T3 no longer offers can't have its effort changed.
				if (!activeModel) return current ? showToast(`${current.model} isn't in T3's model list, so its effort can't be changed here`, c.err) : undefined;
				return setDialog('effort');
			case '/model':
				return draft || current ? setDialog('model') : undefined;
			case '/rewind':
				return current ? setDialog('rewind') : undefined;
			case '/settle':
				if (current) act(backend.settle(current.id));
				return;
			case '/unsettle':
				if (current) act(backend.unsettle(current.id).then(() => showToast(copy.toasts.unsettled)));
				return;
			case '/rename':
				composer.set('/rename ');
				return showToast(copy.toasts.renameHow);
			case '/stop':
				if (current) act(backend.stop(current.id).then(() => showToast(copy.toasts.stopped)));
				return;
			case '/feedback':
				if (current) feedback(current, '');
				return;
			case '/fork':
				if (current)
					act(
						backend.fork(current.id).then(id => {
							awaiting.current = id;
							setCurrentId(id);
							showToast(copy.toasts.forked);
						}),
					);
				return;
			case '/clear': {
				// Claude Code's /clear: a fresh thread in the same project and model.
				const project = current && snap.projects.find(p => p.id === current.projectId);
				if (!current || !project) return setDialog('newThread');
				return startDraft(project, !!current.worktree, current);
			}
			case '/help':
				return setHelp(true);
			case '/exit':
				return exit();
		}
	};

	const submit = (text: string): void => {
		const name = text.trim().split(' ')[0]!;
		const rest = text.trim().slice(name.length).trim();
		if (name === '/rename' && rest && current) {
			act(backend.rename(current.id, rest).then(() => showToast(copy.toasts.renamed(rest))));
			return;
		}
		if (name === '/feedback' && rest && current?.provider === 'claude' && !draft) {
			feedback(current, rest);
			return;
		}
		const own = copy.slash.commands.find(cmd => cmd.name === name);
		if (own && !rest) return runSlash({...own, agent: false});
		if (draft) {
			const d = draft;
			act(
				backend.createThread({projectId: d.project.id, model: d.model, effort: d.effort, worktree: d.worktree, mode: d.mode, text}).then(id => {
					awaiting.current = id;
					setCurrentId(id);
					setDraft(null);
				}),
			);
			return;
		}
		if (!current) return;
		if (typedAnswer && typedAnswer.threadId === current.id) {
			const a = typedAnswer;
			setTypedAnswer(null);
			act(backend.answerQuestion(a.threadId, a.requestId, {...a.answers, [a.questionId]: text}));
			return;
		}
		setScroll(null);
		act(backend.send(current.id, text));
	};

	const cycleMode = () => {
		const now = draft ? draft.mode : (current?.mode ?? 'auto');
		const next = MODES[(MODES.indexOf(now) + 1) % MODES.length]!;
		if (draft) return setDraft({...draft, mode: next});
		if (current) act(backend.setMode(current.id, next));
	};

	// ⌘/⌥ shortcuts and thread stepping, shared with the prompts and terminal.
	const globalChord = (input: string, key: Key): boolean => {
		if (key.meta) {
			switch (input) {
				case 'k':
				case 'f':
					setDialog('resume');
					return true;
				case 'n':
					setDialog('newThread');
					return true;
				case 't':
					setSidebarFocused(false);
					toggleTerminal();
					return true;
				case 'b':
					if (sidebarOpen && sidebarFocused) {
						setSidebarOpen(false);
						setSidebarFocused(false);
					} else focusSidebar();
					return true;
				case 'u':
					setDialog('usage');
					return true;
				// Claude Code's opt+p: switch model.
				case 'p':
					if (draft || current) setDialog('model');
					return true;
				case 's':
					if (current) toggleShelve(current);
					return true;
				case 'o':
					setExpanded(e => !e);
					showToast(expanded ? copy.toasts.folded : copy.toasts.expanded);
					return true;
			}
		}
		if (key.shift && key.tab) return cycleMode(), true;
		if (key.shift && key.upArrow) return moveThread(-1), true;
		if (key.shift && key.downArrow) return moveThread(1), true;
		if (key.pageUp) return scrollBy(-Math.max(3, H - 12)), true;
		if (key.pageDown) return scrollBy(Math.max(3, H - 12)), true;
		return false;
	};

	useKeys((input, key) => {
		if (help) {
			setHelp(false);
			if (key.escape || input === '?') return;
		}
		if (globalChord(input, key)) return;
		if (sidebarFocused) {
			if (key.upArrow || input === 'k') return moveThread(-1);
			if (key.downArrow || input === 'j') return moveThread(1);
			if (input === 's' && current) return toggleShelve(current);
			if (input === 'n') {
				setSidebarFocused(false);
				return setDialog('newThread');
			}
			if (key.rightArrow || key.return || key.escape) return setSidebarFocused(false);
			return;
		}
		if (key.escape) {
			if (slashItems.length) return composer.clear(false);
			if (current?.status === 'working' && !draft) {
				act(backend.interrupt(current.id).then(() => showToast(copy.toasts.interrupted)));
				return;
			}
			const now = Date.now();
			if (key.meta || now - lastEsc.current < 600) {
				lastEsc.current = 0;
				if (composer.value) return composer.clear(true);
				if (draft) return setDraft(null);
				if (current) setDialog('rewind');
				return;
			}
			lastEsc.current = now;
			return;
		}
		if (slashItems.length) {
			if (key.upArrow) return setSlashSel(s => Math.max(0, s - 1));
			if (key.downArrow) return setSlashSel(s => Math.min(slashItems.length - 1, s + 1));
			const item = slashItems[Math.min(slashSel, slashItems.length - 1)]!;
			if (key.tab) return composer.set(item.name + ' ');
			if (key.return) return runSlash(item);
		}
		if (!composer.value) {
			if (input === '?') return setHelp(true);
			// ← on an empty input goes to the thread list, as Claude Code's goes to its agents.
			if (key.leftArrow) return focusSidebar();
		}
		const r = composer.handle(input, key);
		if (r.type === 'handled') setSlashSel(0);
		if (r.type === 'submit') submit(r.text);
	});

	// ---------------------------------------------------------------- layout
	// Claude Code's arrangement: the conversation; a line above the input with
	// notices on the left and the effort on the right; the input between two
	// rules; then the statusline and the mode line. A dialog or a permission
	// prompt replaces everything from the line above the input down.
	const takeover = !!dialog || prompting;
	const footerH = takeover ? 0 : help ? HELP_ROWS : STATUS_HEIGHT + 1;
	const mainH = H - footerH;
	const sideW = sidebarOpen ? Math.max(30, Math.min(42, Math.round(W * 0.26))) : 0;
	const mainW = sidebarOpen ? W - sideW - 1 : W;
	const termKind = term.feedback && term.feedback === current?.id ? 'feedback' : 'shell';
	const termH = term.open && current ? Math.max(8, Math.min(16, Math.floor(mainH * 0.4))) : 0;
	const colH = mainH - termH;
	const working = !draft && current?.status === 'working';
	const attentionCount = snap.threads.filter(t => sectionOf(t) === 'attention').length;
	const dialogSize = {width: mainW, height: Math.max(10, colH - 4)};

	// The wheel scrolls whatever is under the pointer: the thread list, the
	// terminal pane, or (anywhere else) the conversation.
	wheel.current = w => {
		if (sidebarOpen && w.x <= sideW) {
			const {offset, max} = sideLayout.current;
			if (w.x < sideW && max) setSideScroll(s => Math.max(0, Math.min((s ?? offset) + w.delta * WHEEL_LINES, max)));
			return;
		}
		if (term.open && current && w.y >= colH && w.y < colH + termH) {
			// The pane's first row is its title; the shell starts below it.
			if (w.y > colH) wheelTerminal(current.id, termKind, w.delta, w.x - (W - mainW), w.y - colH - 1);
			return;
		}
		if (current && !draft) scrollBy(w.delta * WHEEL_LINES);
	};
	const below = scroll === null ? 0 : overflow - Math.min(scroll, overflow);

	const notice = toast
		? toast
		: composer.notice
			? {text: composer.notice, color: c.warn}
			: snap.connection.state !== 'ready' && snap.connection.detail
				? {text: copy.connection.failed(snap.connection.detail), color: c.err}
				: sidebarFocused
					? {text: copy.sidebar.focusHint, color: c.accent}
					: {text: '', color: c.muted};
	const effort = draft ? draft.effort : (current?.effort ?? null);
	// Scrolled back, the right of this line says how much is below instead.
	const rightText = below ? copy.scroll.below(below) : effort ? `${g.attention} ${effort} ${g.dot} ${copy.composer.effortHint}` : '';
	const mode = draft ? draft.mode : (current?.mode ?? null);
	const style = mode ? (modeStyle[mode] ?? {glyph: g.play, color: c.muted, hint: false}) : null;
	const modeHint = working ? ` ${g.dot} ${copy.interrupt}` : style?.hint ? ` ${copy.modeHint}` : '';
	const threadsHint = !working && !composer.value && !sidebarFocused ? ` ${g.dot} ${copy.threadsHint}` : '';
	const badge = !sidebarOpen && attentionCount ? `${g.attention} ${copy.badge.attention(attentionCount)} · ${MOD}+b` : '';

	const placeholder = draft
		? copy.composer.placeholderNew(draft.project.name, draft.project.machineName)
		: typedAnswer
			? copy.composer.typeAnswer
			: current?.shelved
				? copy.composer.placeholderShelved
				: copy.composer.placeholder;

	let body;
	if (draft) {
		const pseudo: Thread = {
			id: 'draft',
			machineId: draft.project.machineId,
			machineName: draft.project.machineName,
			projectId: draft.project.id,
			projectName: draft.project.name,
			title: 'New thread',
			provider: draft.model.provider,
			providerInstanceId: draft.model.providerInstanceId,
			runId: null,
			model: draft.model.name,
			effort: draft.effort,
			mode: draft.mode,
			status: 'attention',
			reason: 'new',
			shelved: false,
			updatedAt: Date.now(),
			startedAt: null,
			branch: draft.worktree ? 'new worktree' : null,
			worktree: null,
			cwd: draft.project.path,
			pr: null,
			ctxUsed: null,
			ctxMax: null,
		};
		body = (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="column" overflow="hidden">
				<Header thread={pseudo} width={mainW} />
			</Box>
		);
	} else if (current) {
		body = (
			<Transcript thread={current} messages={detail ? detail.messages : null} width={mainW} scroll={scroll} onOverflow={measured} expanded={expanded}>
				{working ? <WorkingLine seed={current.runId ?? current.id} seconds={Math.max(0, Math.floor((Date.now() - (current.startedAt ?? Date.now())) / 1000))} tick={tick} /> : null}
			</Transcript>
		);
	} else {
		body = (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="column" justifyContent="center" alignItems="center">
				<Text color={snap.connection.state === 'error' ? c.err : c.muted}>
					{awaiting.current ? copy.connection.starting : snap.connection.state === 'ready' ? copy.connection.empty : snap.connection.detail ? copy.connection.failed(snap.connection.detail) : copy.connection.connecting}
				</Text>
			</Box>
		);
	}

	const close = () => setDialog(null);
	let bottom;
	if (dialog === 'resume') {
		bottom = (
			<ResumeDialog
				size={dialogSize}
				threads={snap.threads}
				currentId={current?.id ?? null}
				tick={tick}
				onPick={id => {
					select(id);
					close();
				}}
				onShelve={id => {
					const t = snap.threads.find(x => x.id === id);
					if (t) toggleShelve(t);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'newThread') {
		bottom = (
			<NewThreadDialog
				size={dialogSize}
				snapshot={snap}
				onPick={(project, worktree) => {
					close();
					startDraft(project, worktree, current);
				}}
				onCreateProject={() => setDialog('newProject')}
				onClose={close}
			/>
		);
	} else if (dialog === 'newProject') {
		bottom = (
			<NewProjectDialog
				size={dialogSize}
				machineName={snap.machines.find(m => m.local)?.name ?? 'this machine'}
				onCreate={(name, privateRepo) => {
					const machine = snap.machines.find(m => m.local);
					if (!machine) return showToast('This machine is not connected to T3', c.err);
					close();
					act(backend.createProject({machineId: machine.id, name, privateRepo}).then(p => (showToast(copy.newProject.created(p.name)), startDraft(p, false, current))));
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'rewind' && current) {
		bottom = (
			<RewindDialog
				size={dialogSize}
				messages={detail?.messages ?? []}
				worktree={!!current.worktree}
				onRewind={id => {
					close();
					act(
						backend.rewind(current.id, id).then(text => {
							composer.set(text);
							showToast(copy.rewind.done);
						}),
					);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'usage') {
		bottom = <UsageDialog size={dialogSize} snapshot={snap} onClose={close} />;
	} else if (dialog === 'import') {
		bottom = <ImportDialog size={dialogSize} onClose={close} />;
	} else if (dialog === 'model' && (draft || current)) {
		bottom = (
			<ModelDialog
				size={dialogSize}
				models={snap.models}
				usage={snap.usage}
				currentModel={draft ? draft.model.name : current!.model}
				currentEffort={draft ? draft.effort : current!.effort}
				onPick={(m, e) => {
					close();
					if (draft) return setDraft({...draft, model: m, effort: e});
					act(backend.setModel(current!.id, m, e).then(() => showToast(copy.model.switched(m.name))));
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'effort' && activeModel) {
		bottom = (
			<EffortDialog
				size={dialogSize}
				levels={activeModel.efforts}
				current={effort}
				onPick={e => {
					close();
					if (draft) return setDraft({...draft, effort: e});
					act(backend.setModel(current!.id, activeModel, e).then(() => showToast(copy.effort.set(e))));
				}}
				onClose={close}
			/>
		);
	} else if (prompting && approval && current) {
		bottom = (
			<ApprovalPrompt
				key={approval.requestId}
				approval={approval}
				width={mainW}
				active={promptActive}
				onOther={globalChord}
				onAnswer={choice => {
					act(backend.answerApproval(current.id, approval.requestId, choice === 0 ? 'accept' : choice === 1 ? 'acceptForProject' : 'decline'));
					if (choice === 2) composer.setNotice(copy.composer.sayInstead);
				}}
			/>
		);
	} else if (prompting && question && current) {
		bottom = (
			<QuestionPrompt
				key={question.requestId}
				question={question}
				width={mainW}
				active={promptActive}
				onOther={globalChord}
				onDone={answers => act(backend.answerQuestion(current.id, question.requestId, answers))}
				onTypeAnswer={(answers, questionId) => {
					setTypedAnswer({threadId: current.id, requestId: question.requestId, answers, questionId});
					composer.setNotice(copy.composer.typeAnswer);
				}}
			/>
		);
	} else {
		bottom = (
			<>
				{slashItems.length ? (
					<SlashMenu items={slashItems} sel={Math.min(slashSel, slashItems.length - 1)} width={mainW} max={SLASH_ROWS} />
				) : (
					<Text wrap="truncate-end">
						<Text color={notice.color}>{pad(notice.text ? `  ${notice.text}` : '', mainW - rightText.length - 1)}</Text>
						<Text color={below ? c.accent : c.muted}>{rightText}</Text>
					</Text>
				)}
				<ComposerView composer={composer} width={mainW} focused={typing} dim={working} placeholder={placeholder} />
			</>
		);
	}

	const helpWidths = copy.help.map(col => Math.max(...col.map(s => s.length)) + 4);
	return (
		<Box width={W} height={H} flexDirection="column">
			<Box width={W} height={mainH} flexDirection="row" flexShrink={0}>
				{sidebarOpen ? (
					<>
						<Sidebar
							threads={snap.threads}
							machineCount={snap.machines.length}
							width={sideW}
							height={mainH}
							currentId={draft ? null : (current?.id ?? null)}
							focused={sidebarFocused && !dialog}
							tick={tick}
							flashId={flashId}
							scroll={sideScroll}
							onLayout={l => {
								sideLayout.current = l;
							}}
						/>
						<Box width={1} height={mainH} flexShrink={0} flexDirection="column">
							{Array.from({length: mainH}, (_, i) => (
								<Text key={i} color={sidebarFocused ? c.accent : c.rule}>
									│
								</Text>
							))}
						</Box>
					</>
				) : null}
				<Box width={mainW} height={mainH} flexDirection="column" flexShrink={0}>
					<Box width={mainW} height={colH} flexDirection="column" flexShrink={0}>
						{body}
						{bottom}
					</Box>
					{term.open && current ? (
						<TerminalPane key={current.id} threadId={current.id} kind={termKind} label={`${current.machineName}  ${current.cwd}`} width={mainW} height={termH} focused={term.focused && !dialog} onGlobal={globalChord} />
					) : null}
				</Box>
			</Box>
			{takeover ? null : help ? (
				<Box flexDirection="column" height={HELP_ROWS} flexShrink={0}>
					{Array.from({length: HELP_ROWS}, (_, row) => (
						<Text key={row} color={c.muted} wrap="truncate-end">
							{'  ' + copy.help.map((col, i) => pad(col[row] ?? '', helpWidths[i]!)).join('')}
						</Text>
					))}
				</Box>
			) : (
				<>
					{current && !draft ? (
						<StatusLine thread={current} usage={snap.usage} local={snap.machines.find(m => m.id === current.machineId)?.local ?? false} width={W} />
					) : (
						<Box height={STATUS_HEIGHT} flexShrink={0} />
					)}
					<Text wrap="truncate-end">
						{'  '}
						{style && mode ? <Text color={style.color}>{`${style.glyph} ${copy.modes[mode] ?? mode}`}</Text> : null}
						<Text color={c.muted}>{pad(`${modeHint}${threadsHint}`, W - 2 - (style && mode ? `${style.glyph} ${copy.modes[mode] ?? mode}`.length : 0) - badge.length - 1)}</Text>
						<Text color={c.attention}>{badge}</Text>
					</Text>
				</>
			)}
		</Box>
	);
};
