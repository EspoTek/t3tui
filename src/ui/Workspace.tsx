import {useEffect, useRef, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {ModelChoice, Project, Thread} from './model.ts';
import {elapsed, useBackend, useSnapshot} from './backend.tsx';
import {useKeys, useTick} from './keys.tsx';
import {Sidebar, navOrder} from './Sidebar.tsx';
import {Header, Transcript} from './Transcript.tsx';
import {ComposerView, composerHeight, useComposer} from './Composer.tsx';
import {STATUS_HEIGHT, StatusLine} from './StatusLine.tsx';
import {ApprovalPrompt, QuestionPrompt, SlashMenu, approvalHeight, questionHeight, slashMatches} from './prompts.tsx';
import {TerminalPane, wheelTerminal} from './Terminal.tsx';
import {WHEEL_LINES, onWheel, type Wheel} from './mouse.ts';
import {EffortPicker, Help, ImportScan, ModelPicker, NewProjectForm, NewThreadPicker, Rewind, Search, Switcher, UsageView} from './overlays.tsx';
import {MOD, pad, sectionOf} from './ui.tsx';

type Overlay = null | 'switcher' | 'newThread' | 'newProject' | 'rewind' | 'search' | 'help' | 'model' | 'effort' | 'usage' | 'import';
type Draft = {project: Project; model: ModelChoice; effort: string | null; worktree: boolean};
type TypedAnswer = {threadId: string; requestId: string; answers: Record<string, unknown>; questionId: string};

const SIDEBAR_AUTO_WIDTH = 120;

export const Workspace = ({width: W, height: H}: {width: number; height: number}) => {
	const backend = useBackend();
	const snap = useSnapshot();
	const order = navOrder(snap.threads);
	const [currentId, setCurrentId] = useState<string | null>(null);
	const [draft, setDraft] = useState<Draft | null>(null);
	const [overlay, setOverlay] = useState<Overlay>(null);
	const [sidebarOpen, setSidebarOpen] = useState(W >= SIDEBAR_AUTO_WIDTH);
	// ⌘B: shows and focuses the thread list; pressed again while focused, hides it.
	const [sidebarFocused, setSidebarFocused] = useState(false);
	const [term, setTerm] = useState({open: false, focused: false});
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
	const tick = useTick(150, anyWorking);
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
		setTerm(t => (!t.open ? {open: true, focused: true} : t.focused ? {open: false, focused: false} : {open: true, focused: true}));
	};

	const detail = current ? snap.details[current.id] : undefined;
	// The current thread's model as T3's model list has it (for /effort).
	const effortModel = current ? (snap.models.find(m => m.name === current.model && m.provider === current.provider) ?? null) : null;
	const approval = detail?.approval ?? null;
	const question = detail?.question && detail.question.requestId !== typedAnswer?.requestId ? detail.question : null;
	const prompting = !draft && !!(approval || question);
	const promptActive = prompting && !overlay && !term.focused && !sidebarFocused;
	const slashItems = !overlay && !term.focused && !sidebarFocused && !prompting ? slashMatches(composer.value) : [];

	const runSlash = (name: string) => {
		composer.set('');
		setSlashSel(0);
		switch (name) {
			case '/shelve':
				if (current && !current.shelved) toggleShelve(current);
				return;
			case '/unshelve':
				if (current?.shelved) toggleShelve(current);
				return;
			case '/new':
				return setOverlay('newThread');
			case '/terminal':
				return toggleTerminal();
			case '/search':
				return setOverlay('search');
			case '/usage':
				return setOverlay('usage');
			case '/import':
				return setOverlay('import');
			case '/effort': {
				if (!current) return;
				// A model T3 no longer offers can't have its effort changed.
				if (!effortModel) return showToast(`${current.model} isn't in T3's model list, so its effort can't be changed here`, c.err);
				return setOverlay('effort');
			}
			case '/model':
				return current ? setOverlay('model') : undefined;
			case '/rewind':
				return current ? setOverlay('rewind') : undefined;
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
				if (!current) return setOverlay('newThread');
				const project = snap.projects.find(p => p.id === current.projectId);
				const model = effortModel ?? snap.models[0];
				if (!project || !model) return setOverlay('newThread');
				setDraft({project, model, effort: current.effort, worktree: !!current.worktree});
				return showToast(copy.newThread.ready(project.name));
			}
			case '/help':
				return setOverlay('help');
		}
	};

	const submit = (text: string) => {
		const name = text.trim().split(' ')[0]!;
		const rest = text.trim().slice(name.length).trim();
		if (name === '/rename' && rest && current) {
			act(backend.rename(current.id, rest).then(() => showToast(copy.toasts.renamed(rest))));
			return;
		}
		if (name.startsWith('/') && copy.slash.commands.some(cmd => cmd.name === name)) return runSlash(name);
		if (draft) {
			const d = draft;
			act(
				backend.createThread({projectId: d.project.id, model: d.model, effort: d.effort, worktree: d.worktree, text}).then(id => {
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

	// ⌘/⌥ shortcuts and thread stepping, shared with the prompts and terminal.
	const globalChord = (input: string, key: Key): boolean => {
		if (key.meta) {
			switch (input) {
				case 'k':
					setOverlay('switcher');
					return true;
				case 'n':
					setOverlay('newThread');
					return true;
				case 't':
					setSidebarFocused(false);
					toggleTerminal();
					return true;
				case 'b':
					if (sidebarOpen && sidebarFocused) {
						setSidebarOpen(false);
						setSidebarFocused(false);
					} else {
						setSidebarOpen(true);
						setSidebarFocused(true);
						setTerm(t => ({...t, focused: false}));
					}
					return true;
				case 'u':
					setOverlay('usage');
					return true;
				case 'f':
					setOverlay('search');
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
		// Shift+Tab steps the thread's mode, as in Claude Code.
		if (key.shift && key.tab && current && !draft) {
			const order = ['auto', 'approval-required', 'auto-accept-edits', 'full-access'];
			const next = order[(order.indexOf(current.mode ?? 'auto') + 1) % order.length]!;
			act(backend.setMode(current.id, next).then(() => showToast(copy.toasts.mode(copy.modes[next] ?? next))));
			return true;
		}
		if (key.shift && key.upArrow) return moveThread(-1), true;
		if (key.shift && key.downArrow) return moveThread(1), true;
		if (key.pageUp) return scrollBy(-Math.max(3, H - 12)), true;
		if (key.pageDown) return scrollBy(Math.max(3, H - 12)), true;
		return false;
	};

	useKeys((input, key) => {
		if (globalChord(input, key)) return;
		if (sidebarFocused) {
			if (key.upArrow || input === 'k') return moveThread(-1);
			if (key.downArrow || input === 'j') return moveThread(1);
			if (input === 's' && current) return toggleShelve(current);
			if (input === 'n') {
				setSidebarFocused(false);
				return setOverlay('newThread');
			}
			if (key.return || key.escape) return setSidebarFocused(false);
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
				if (current) setOverlay('rewind');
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
			if (key.return) return runSlash(item.name);
		}
		if (input === '?' && !composer.value) return setOverlay('help');
		const r = composer.handle(input, key);
		if (r.type === 'handled') setSlashSel(0);
		if (r.type === 'submit') submit(r.text);
	});

	// ---------------------------------------------------------------- layout
	// Claude Code's arrangement: the conversation; a line above the input with
	// what's happening on the left and the effort on the right; the input
	// between two rules; then, full width, the statusline and the mode line.
	const MODE_LINE = 1;
	const mainH = H - STATUS_HEIGHT - MODE_LINE;
	const sideW = sidebarOpen ? Math.max(30, Math.min(42, Math.round(W * 0.26))) : 0;
	const mainW = sidebarOpen ? W - sideW - 1 : W;
	const termH = term.open && current ? Math.max(8, Math.min(16, Math.floor(mainH * 0.4))) : 0;
	const colH = mainH - termH;
	const working = !draft && current?.status === 'working';
	const promptH = prompting ? (approval ? approvalHeight(approval) : question ? questionHeight(question) : 0) : composerHeight(composer.value, mainW);
	const slashRows = Math.min(slashItems.length, 8);
	const transcriptH = Math.max(3, colH - 1 - promptH - slashRows);
	const attentionCount = snap.threads.filter(t => sectionOf(t) === 'attention').length;

	// The wheel scrolls whatever is under the pointer: the thread list, the
	// terminal pane, or (anywhere else) the conversation. Popups take no wheel.
	wheel.current = w => {
		if (overlay) return;
		if (sidebarOpen && w.x <= sideW) {
			const {offset, max} = sideLayout.current;
			if (w.x < sideW && max) setSideScroll(s => Math.max(0, Math.min((s ?? offset) + w.delta * WHEEL_LINES, max)));
			return;
		}
		if (term.open && current && w.y >= colH && w.y < colH + termH) {
			// The pane's first row is its title; the shell starts below it.
			if (w.y > colH) wheelTerminal(current.id, w.delta, w.x - (W - mainW), w.y - colH - 1);
			return;
		}
		if (current && !draft) scrollBy(w.delta * WHEEL_LINES);
	};
	const below = scroll === null ? 0 : overflow - Math.min(scroll, overflow);

	const above = toast
		? toast
		: composer.notice
			? {text: composer.notice, color: c.warn}
			: snap.connection.state !== 'ready' && snap.connection.detail
				? {text: copy.connection.failed(snap.connection.detail), color: c.err}
				: working && current
					? {text: `${g.spinner[tick % g.spinner.length]} ${copy.composer.working(current.model, elapsed(current.startedAt))}`, color: c.working}
					: promptActive
						? {text: approval ? copy.approval.footer : copy.question.footer, color: c.faint}
						: slashItems.length
							? {text: copy.slash.footer, color: c.faint}
							: sidebarFocused
								? {text: copy.sidebar.focusHint, color: c.accent}
								: {text: '', color: c.faint};
	const effort = draft ? draft.effort : (current?.effort ?? null);
	// Scrolled back, the right of this line says how much is below instead.
	const effortText = below ? copy.scroll.below(below) : effort ? `${g.attention} ${effort} ${g.dot} ${copy.composer.effortHint}` : '';
	const mode = !draft && current?.mode ? (copy.modes[current.mode] ?? current.mode) : null;
	const modeText = `${mode ? `►► ${mode} ${g.dot} ` : ''}${copy.composer.help}`;
	const badge = !sidebarOpen && attentionCount ? `${g.attention} ${copy.badge.attention(attentionCount)}  ${MOD}B` : '';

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
			model: draft.model.name,
			effort: draft.effort,
			mode: null,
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
			<Box height={transcriptH} width={mainW} flexDirection="column" flexShrink={0}>
				<Header thread={pseudo} width={mainW} />
			</Box>
		);
	} else if (current) {
		body = <Transcript thread={current} messages={detail ? detail.messages : null} width={mainW} height={transcriptH} scroll={scroll} onOverflow={measured} tick={tick} expanded={expanded} />;
	} else {
		body = (
			<Box height={transcriptH} width={mainW} flexDirection="column" justifyContent="center" alignItems="center" flexShrink={0}>
				<Text color={snap.connection.state === 'error' ? c.err : c.muted}>
					{awaiting.current ? copy.connection.starting : snap.connection.state === 'ready' ? copy.connection.empty : snap.connection.detail ? copy.connection.failed(snap.connection.detail) : copy.connection.connecting}
				</Text>
			</Box>
		);
	}

	const area = {width: W, height: H};
	return (
		<Box width={W} height={H} flexDirection="column">
			<Box width={W} height={mainH} flexDirection="row" flexShrink={0}>
				{sidebarOpen ? (
					<>
						<Sidebar threads={snap.threads} machineCount={snap.machines.length} width={sideW} height={mainH} currentId={draft ? null : (current?.id ?? null)} focused={sidebarFocused && !overlay} tick={tick} flashId={flashId} scroll={sideScroll} onLayout={l => (sideLayout.current = l)} />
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
						<Text wrap="truncate-end">
							<Text color={above.color}>{pad(above.text, mainW - effortText.length - 1)}</Text>
							<Text color={below ? c.accent : c.faint}>{effortText}</Text>
						</Text>
						{prompting && approval && current ? (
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
						) : prompting && question && current ? (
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
						) : (
							<ComposerView composer={composer} width={mainW} focused={!overlay && !term.focused && !sidebarFocused} placeholder={placeholder} />
						)}
						{slashRows ? <SlashMenu items={slashItems} sel={Math.min(slashSel, slashItems.length - 1)} width={mainW} rows={slashRows} /> : null}
					</Box>
					{term.open && current ? (
						<TerminalPane key={current.id} threadId={current.id} label={`${current.machineName}  ${current.cwd}`} width={mainW} height={termH} focused={term.focused && !overlay} onGlobal={globalChord} />
					) : null}
				</Box>
			</Box>
			{current && !draft ? (
				<StatusLine thread={current} usage={snap.usage} local={snap.machines.find(m => m.id === current.machineId)?.local ?? false} width={W} />
			) : (
				<Box height={STATUS_HEIGHT} flexShrink={0} />
			)}
			<Text wrap="truncate-end">
				<Text color={c.faint}>{pad(modeText, W - badge.length - 1)}</Text>
				<Text color={c.attention}>{badge}</Text>
			</Text>

			{overlay === 'switcher' ? (
				<Switcher
					area={area}
					threads={snap.threads}
					currentId={current?.id ?? null}
					tick={tick}
					onPick={id => {
						select(id);
						setOverlay(null);
					}}
					onShelve={id => {
						const t = snap.threads.find(x => x.id === id);
						if (t) toggleShelve(t);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'newThread' ? (
				<NewThreadPicker
					area={area}
					snapshot={snap}
					defaultModel={snap.models.find(m => m.name === current?.model) ?? snap.models[0] ?? null}
					onReady={(project, model, effort, worktree) => {
						setDraft({project, model, effort, worktree});
						setOverlay(null);
						setTerm({open: false, focused: false});
						showToast(copy.newThread.ready(project.name));
					}}
					onCreateProject={() => setOverlay('newProject')}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'newProject' ? (
				<NewProjectForm
					area={area}
					machineName={snap.machines.find(m => m.local)?.name ?? 'this machine'}
					onCreate={(name, privateRepo) => {
						const machine = snap.machines.find(m => m.local);
						if (!machine) return showToast('This machine is not connected to T3', c.err);
						setOverlay(null);
						act(
							backend.createProject({machineId: machine.id, name, privateRepo}).then(p => {
								showToast(copy.newProject.created(p.name));
								const model = snap.models.find(m => m.name === current?.model) ?? snap.models[0];
								if (model) setDraft({project: p, model, effort: null, worktree: false});
							}),
						);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'rewind' && current ? (
				<Rewind
					area={area}
					messages={detail?.messages ?? []}
					worktree={!!current.worktree}
					onRewind={id => {
						setOverlay(null);
						act(
							backend.rewind(current.id, id).then(text => {
								composer.set(text);
								showToast(copy.rewind.done);
							}),
						);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'search' ? (
				<Search
					area={area}
					threads={snap.threads}
					tick={tick}
					onOpen={id => {
						select(id);
						setOverlay(null);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'help' ? <Help area={area} onClose={() => setOverlay(null)} /> : null}
			{overlay === 'usage' ? <UsageView area={area} snapshot={snap} onClose={() => setOverlay(null)} /> : null}
			{overlay === 'import' ? <ImportScan area={area} onClose={() => setOverlay(null)} /> : null}
			{overlay === 'model' && current ? (
				<ModelPicker
					area={area}
					models={snap.models}
					usage={snap.usage}
					current={current}
					onPick={(m, effort) => {
						setOverlay(null);
						act(backend.setModel(current.id, m, effort).then(() => showToast(copy.model.switched(m.name))));
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'effort' && current && effortModel ? (
				<EffortPicker
					area={area}
					model={effortModel}
					current={current.effort}
					onPick={effort => {
						setOverlay(null);
						act(backend.setModel(current.id, effortModel, effort).then(() => showToast(copy.effort.set(effort))));
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
		</Box>
	);
};
