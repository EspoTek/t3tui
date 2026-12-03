import React, {useEffect, useRef, useState} from 'react';
import {Box, Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {initialThreads, machines, projectById, type Msg, type Thread} from './data.ts';
import {isCtrl, useKeys, useTick} from './keys.tsx';
import {Sidebar, orderedThreads, type Grouping} from './Sidebar.tsx';
import {Transcript} from './Transcript.tsx';
import {ComposerView, composerHeight, useComposer} from './Composer.tsx';
import {StatusLine, statusHeight, type StatusVariant} from './StatusLine.tsx';
import {ApprovalPrompt, QuestionPrompt, SlashMenu, approvalHeight, questionHeight, slashMatches} from './prompts.tsx';
import {TerminalPane} from './Terminal.tsx';
import {Help, ImportScan, ModelPicker, NewProject, NewThreadPicker, Rewind, Search, Switcher, type NewThreadOpts} from './overlays.tsx';
import {elapsedFor, pad, padStart, prLong, providerColor, sectionOf} from './ui.tsx';

export type Overlay = null | 'switcher' | 'newThread' | 'rewind' | 'search' | 'help' | 'model' | 'newProject' | 'import';
export type Store = [Thread[], React.Dispatch<React.SetStateAction<Thread[]>>];

// Mock threads carry a starting elapsed time ("3m 12s"); turn it into a start
// time so every view can show a live elapsed time.
export const useThreadStore = (): Store =>
	useState<Thread[]>(() =>
		structuredClone(initialThreads).map(t => (t.workingFor ? {...t, startedAt: Date.now() - parseElapsed(t.workingFor) * 1000} : t)),
	);

export type WorkspaceProps = {
	width: number;
	height: number;
	layout: 'sidebar' | 'full';
	focusModel: 'composer' | 'modal';
	grouping?: Grouping;
	initialThread?: string;
	initialOverlay?: Overlay;
	terminal?: 'bottom' | 'right';
	terminalOpen?: boolean;
	statusVariant?: StatusVariant;
	searchQuery?: string;
	initialComposer?: string;
	demo?: 'notify';
	onBack?: () => void;
	store?: Store;
};

const parseElapsed = (s?: string) => {
	if (!s) return 0;
	const m = /(?:(\d+)m)?\s*(?:(\d+)s)?/.exec(s);
	return Number(m?.[1] ?? 0) * 60 + Number(m?.[2] ?? 0);
};

export const Workspace = (props: WorkspaceProps) => {
	const {width: W, height: H, layout, focusModel} = props;
	const grouping = props.grouping ?? 'status';
	// Below 115 columns the decided statusline doesn't fit, so it drops to the compact one.
	const statusVariant = (props.statusVariant ?? 'inline') === 'inline' && W < 115 ? 'compact' : (props.statusVariant ?? 'inline');
	const placement = props.terminal ?? 'bottom';
	const ownStore = useThreadStore();
	const [threads, setThreads] = props.store ?? ownStore;
	const [currentId, setCurrentId] = useState(props.initialThread ?? 't1');
	const [mode, setMode] = useState<'nav' | 'insert'>(focusModel === 'modal' ? 'nav' : 'insert');
	const [overlay, setOverlay] = useState<Overlay>(props.initialOverlay ?? null);
	const [term, setTerm] = useState({open: props.terminalOpen ?? false, focused: props.terminalOpen ?? false});
	const [scroll, setScroll] = useState(0);
	const [slashSel, setSlashSel] = useState(0);
	const [toast, setToast] = useState<{text: string; color: string} | null>(null);
	const [flashId, setFlashId] = useState<string | null>(null);
	const lastEsc = useRef(0);
	const timers = useRef<NodeJS.Timeout[]>([]);
	const composer = useComposer(
		props.initialComposer ?? '',
		threads.flatMap(t => t.messages.flatMap(m => (m.kind === 'user' ? [m.text] : []))),
	);

	const anyWorking = threads.some(t => t.status === 'working');
	const tick = useTick(150, anyWorking || threads.some(t => t.messages.at(-1)?.kind === 'tool'));
	const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
	useEffect(() => () => timers.current.forEach(clearTimeout), []);

	const current = threads.find(t => t.id === currentId) ?? threads[0]!;
	const project = projectById(current.projectId);
	const order = orderedThreads(threads, grouping);

	const showToast = (text: string, color: string = c.accent, ms = 3500) => {
		setToast({text, color});
		later(ms, () => setToast(t => (t?.text === text ? null : t)));
	};
	const patch = (id: string, fn: (t: Thread) => Thread) => setThreads(ts => ts.map(t => (t.id === id ? fn(t) : t)));
	const select = (id: string) => {
		setCurrentId(id);
		setScroll(0);
	};

	// ---------------------------------------------------------- fake agent
	const reply = (id: string, msgs: Msg[], ms = 2600) =>
		later(ms, () =>
			patch(id, t => ({
				...t,
				status: 'attention',
				reason: 'finished',
				startedAt: undefined,
				updated: 'now',
				messages: [...t.messages.map(m => (m.kind === 'tool' && m.status === 'run' ? {...m, status: 'ok' as const, out: ['done']} : m)), ...msgs],
			})),
		);

	// Anything you send takes a thread off the shelf.
	const unshelveOnSend = (t: Thread) => {
		if (t.shelved) showToast(copy.toasts.unshelvedBySend, c.settled);
		return {...t, shelved: false};
	};

	const send = (text: string) => {
		const at = new Date().toTimeString().slice(0, 5);
		patch(current.id, t => ({
			...unshelveOnSend(t),
			status: 'working',
			reason: undefined,
			startedAt: Date.now(),
			updated: 'now',
			messages: [...t.messages, {kind: 'user', text, at}],
		}));
		setScroll(0);
		reply(current.id, [
			{
				kind: 'assistant',
				text: "This is a mockup, so nothing went to an agent. In the real app the reply streams in here, and the thread moves to Needs attention when it's your turn.",
			},
		]);
	};

	const toggleShelve = (id: string) => {
		const t = threads.find(x => x.id === id);
		if (!t) throw new Error(`toggleShelve: no thread ${id}`);
		patch(id, x => ({...x, shelved: !x.shelved}));
		showToast(t.shelved ? copy.toasts.unshelvedByKey(t.title) : copy.toasts.shelved(t.title), t.shelved ? c.settled : c.shelved);
	};

	const answerApproval = (choice: 0 | 1 | 2) => {
		const id = current.id;
		if (choice === 2) {
			patch(id, t => ({
				...unshelveOnSend(t),
				approval: undefined,
				reason: 'finished',
				messages: t.messages.map(m => (m.kind === 'tool' && m.status === 'run' ? {...m, status: 'err' as const, out: ['You said no']} : m)),
			}));
			composer.setNotice('Tell the agent what to do instead');
			return;
		}
		patch(id, t => ({
			...unshelveOnSend(t),
			approval: undefined,
			status: 'working',
			reason: undefined,
			startedAt: Date.now(),
			messages: t.messages.map(m =>
				m.kind === 'tool' && m.status === 'run' ? {...m, status: 'ok' as const, out: ['INFO  Running upgrade 0046 -> 0047, stock reservations']} : m,
			),
		}));
		reply(id, [
			{kind: 'tool', name: 'Bash', arg: 'pytest tests/test_reservations.py -q', status: 'ok', out: ['14 passed in 2.31s']},
			{kind: 'assistant', text: 'The migration is applied and all 14 reservation tests pass, including expiry after 15 minutes.'},
		]);
	};

	const answerQuestion = (answer: string) => {
		const id = current.id;
		if (answer === copy.question.other) {
			patch(id, t => ({...t, question: undefined}));
			composer.setNotice(copy.question.typeIt);
			return;
		}
		patch(id, t => ({
			...unshelveOnSend(t),
			question: undefined,
			status: 'working',
			reason: undefined,
			startedAt: Date.now(),
			messages: [...t.messages, {kind: 'user', text: answer, at: new Date().toTimeString().slice(0, 5)}],
		}));
		reply(id, [
			{kind: 'tool', name: 'Update', arg: 'src/waves/spawner.ts', status: 'ok', out: ['Added 11 lines, removed 4']},
			{kind: 'assistant', text: `Switched the spawn count to a ${answer.toLowerCase()} curve. Waves 8 to 12 now clear in 52 to 61 seconds in the simulation, up from 44.`},
		]);
	};

	const createThread = (o: NewThreadOpts) => {
		const id = `n${Date.now()}`;
		const thread: Thread = {
			id,
			projectId: o.project.id,
			title: 'New thread',
			provider: o.model.startsWith('GPT') ? 'codex' : o.model.startsWith('Gemini') ? 'agy' : 'claude',
			model: o.model,
			effort: o.effort,
			// A new thread is waiting for your first message, so it sits in Needs attention.
			status: 'attention',
			reason: 'new',
			shelved: false,
			updated: 'now',
			branch: o.branch,
			worktree: o.where === copy.newThread.where[0] ? `~/.t3/worktrees/${o.project.name}/new-thread` : null,
			pr: null,
			ctxUsed: 0,
			ctxMax: o.model.startsWith('GPT') ? 400_000 : 1_000_000,
			messages: [],
		};
		setThreads(ts => [thread, ...ts]);
		select(id);
		setOverlay(null);
		setMode('insert');
		showToast(copy.newThread.started(o.project.name, o.project.machine));
	};

	const runSlash = (name: string) => {
		composer.set('');
		setSlashSel(0);
		switch (name) {
			case '/shelve':
				if (!current.shelved) toggleShelve(current.id);
				return;
			case '/unshelve':
				if (current.shelved) toggleShelve(current.id);
				return;
			case '/new':
			case '/clear':
				return setOverlay('newThread');
			case '/terminal':
				return setTerm({open: true, focused: true});
			case '/search':
				return setOverlay('search');
			case '/project':
				return setOverlay('newProject');
			case '/rewind':
				return setOverlay('rewind');
			case '/model':
				return setOverlay('model');
			case '/effort': {
				const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
				const next = efforts[(efforts.indexOf(current.effort) + 1) % efforts.length]!;
				patch(current.id, t => ({...t, effort: next}));
				return showToast(`Effort is now ${next}`);
			}
			case '/settle':
				patch(current.id, t => ({...t, status: 'settled', shelved: false}));
				return showToast('Settled');
			default:
				return showToast(`(mockup) ${name} would run here`, c.muted);
		}
	};

	// ---------------------------------------------------------- notify demo
	useEffect(() => {
		if (props.demo !== 'notify') return;
		later(3500, () => {
			patch('t6', t => ({
				...t,
				status: 'attention',
				reason: 'finished',
				startedAt: undefined,
				updated: 'now',
				messages: [
					...t.messages.map(m => (m.kind === 'tool' && m.status === 'run' ? {...m, status: 'ok' as const, out: ['9 passed in 1.12s']} : m)),
					{kind: 'assistant', text: 'Soft bounces now retry after 1, 4 and 12 hours before the address is marked dead.'},
				],
			}));
			setFlashId('t6');
			later(2500, () => setFlashId(null));
			// Bell everywhere; the OSC 9 desktop notification only where the terminal supports it.
			if (process.env['TERM_PROGRAM'] !== 'Apple_Terminal') {
				process.stdout.write(`\u001b]9;${copy.notify.title('mailroom')}: ${copy.notify.body('Soft-bounce retry handling', copy.reasons.finished)}\u0007`);
			}
			process.stdout.write('\u0007');
			showToast(copy.notify.toast('mailroom', 'Soft-bounce retry handling', copy.reasons.finished), c.attention, 6000);
		});
		later(7000, () => {
			patch('t1', t => (t.pr ? {...t, pr: {...t.pr, checks: 'pass', passed: 12}} : t));
			showToast(copy.notify.prChecksPassed('orchard', 142), c.ok);
		});
	}, []);

	// ---------------------------------------------------------- keys
	const slashItems = !overlay && mode === 'insert' && !term.focused ? slashMatches(composer.value) : [];
	const prompting = !!(current.approval || current.question) && current.status === 'attention';
	const promptActive = prompting && mode === 'insert' && !overlay && !term.focused;

	const moveThread = (d: 1 | -1) => {
		const i = order.findIndex(t => t.id === current.id);
		const next = order[(i + d + order.length) % order.length];
		if (next) select(next.id);
	};

	const globalChord = (input: string, key: Key): boolean => {
		if (isCtrl(input, key, 'k')) return props.onBack ? props.onBack() : setOverlay('switcher'), true;
		if (isCtrl(input, key, 'n')) return setOverlay('newThread'), true;
		if (isCtrl(input, key, 'f')) return setOverlay('search'), true;
		if (isCtrl(input, key, 's')) return toggleShelve(current.id), true;
		if (isCtrl(input, key, 't')) return setTerm({open: true, focused: true}), true;
		if (key.shift && key.upArrow) return moveThread(-1), true;
		if (key.shift && key.downArrow) return moveThread(1), true;
		if (key.pageUp) return setScroll(s => s + Math.max(3, H - 16)), true;
		if (key.pageDown) return setScroll(s => Math.max(0, s - Math.max(3, H - 16))), true;
		return false;
	};

	useKeys((input, key) => {
		if (globalChord(input, key)) return;

		if (mode === 'nav') {
			if (key.downArrow || input === 'j') return moveThread(1);
			if (key.upArrow || input === 'k') return moveThread(-1);
			if (input === 'g') return select(order[0]!.id);
			if (input === 'G') return select(order.at(-1)!.id);
			if (key.return || input === 'i') return setMode('insert');
			if (input === 's') return toggleShelve(current.id);
			if (input === 'n') return setOverlay('newThread');
			if (input === 't') return setTerm({open: true, focused: true});
			if (input === '/') return setOverlay('search');
			if (input === 'r') return setOverlay('rewind');
			if (input === '?') return setOverlay('help');
			return;
		}

		if (key.escape) {
			if (slashItems.length) return composer.clear(false);
			if (current.status === 'working') {
				patch(current.id, t => ({
					...t,
					status: 'attention',
					reason: 'finished',
					startedAt: undefined,
					messages: t.messages.map(m => (m.kind === 'tool' && m.status === 'run' ? {...m, status: 'err' as const, out: ['Interrupted']} : m)),
				}));
				return showToast(copy.toasts.interrupted, c.warn);
			}
			if (focusModel === 'modal') return setMode('nav');
			if (props.onBack && !composer.value) return props.onBack();
			const now = Date.now();
			if (key.meta || now - lastEsc.current < 600) {
				lastEsc.current = 0;
				if (composer.value) return composer.clear(true);
				return setOverlay('rewind');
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
		if (r.type === 'submit') {
			const name = r.text.trim().split(' ')[0]!;
			if (name.startsWith('/') && copy.slash.commands.some(cmd => cmd.name === name)) return runSlash(name);
			send(r.text);
		}
	});

	// ---------------------------------------------------------- layout
	const sH = statusHeight(statusVariant);
	const mainH = H - sH;
	const sideW = layout === 'sidebar' ? Math.max(30, Math.min(40, Math.round(W * 0.28))) : 0;
	const mainW = layout === 'sidebar' ? W - sideW - 1 : W;
	const termOpen = term.open;
	const termH = termOpen && placement === 'bottom' ? Math.max(8, Math.min(14, Math.floor(mainH * 0.36))) : 0;
	const termW = termOpen && placement === 'right' ? Math.floor(mainW * 0.45) : 0;
	const colW = termOpen && placement === 'right' ? mainW - termW - 1 : mainW;
	const colH = mainH - termH;

	const composerFocused = !overlay && mode === 'insert' && !term.focused && !prompting;
	const working = current.status === 'working';
	const elapsed = working ? elapsedFor(current) : '';
	const slashRows = Math.min(slashItems.length, 8);
	const promptH = current.approval && prompting ? approvalHeight : current.question && prompting ? questionHeight(current.question) : 0;
	const bottomH = (working ? 1 : 0) + (promptH || composerHeight(composer.value, colW)) + slashRows + 1;
	const headerH = 2;
	const transcriptH = Math.max(3, colH - headerH - bottomH);

	const attentionCount = threads.filter(t => sectionOf(t) === 'attention').length;
	const machineName = machines.find(m => m.id === project.machine)?.name ?? project.machine;
	const headRight = props.onBack
		? `${g.attention} ${attentionCount}  ^K dashboard`
		: layout === 'full'
			? `${g.attention} ${copy.dashboard.summary.attention(attentionCount)}  ^K`
			: machineName;
	const pr = current.pr ? prLong(current.pr) : [];

	const footerLeft = toast
		? {text: toast.text, color: toast.color}
		: composer.notice
			? {text: composer.notice, color: c.warn}
			: promptActive
				? {text: current.approval ? copy.approval.footer : copy.question.footer, color: c.faint}
				: slashItems.length
					? {text: copy.slash.footer, color: c.faint}
					: {
							text:
								focusModel === 'modal'
									? mode === 'nav'
										? copy.composer.hintModalNav
										: copy.composer.hintModalInsert
									: props.onBack
										? copy.composer.hintFromDashboard
										: copy.composer.hintComposerFirst,
							color: c.faint,
						};
	const modeLabel = focusModel === 'modal' ? (mode === 'nav' ? copy.modes.nav : copy.modes.insert) : '';

	const threadColumn = (
		<Box width={colW} height={colH} flexDirection="column" flexShrink={0}>
			<Text wrap="truncate-end">
				<Text color={c.repo} bold>
					{' '}
					{project.name}
				</Text>
				<Text color={c.faint}> {g.arrow} </Text>
				<Text bold>
					{pad(current.title, Math.max(0, colW - project.name.length - 4 - headRight.length - 1))}
				</Text>
				<Text color={layout === 'full' && attentionCount ? c.attention : c.muted}>{padStart(headRight, headRight.length + 1)}</Text>
			</Text>
			<Text wrap="truncate-end">
				<Text color={c.branch}>
					{' '}
					{current.branch}
				</Text>
				<Text color={c.faint}>
					{'  '}
					{current.worktree ? `${g.worktree} ${copy.header.worktree}` : copy.header.local}
				</Text>
				<Text color={providerColor[current.provider]}>
					{'  '}
					{g.model} {current.model}·{current.effort}
				</Text>
				{current.shelved ? <Text color={c.shelved}>{`  ${g.shelved} ${copy.sections.shelved.toLowerCase()}`}</Text> : null}
				{pr.map((p, i) => (
					<Text key={i} color={p.color}>
						{i === 0 ? '  ' : ''}
						{p.text}
					</Text>
				))}
			</Text>
			<Transcript messages={current.messages} width={colW - 1} height={transcriptH} scroll={scroll} tick={tick} />
			{working ? (
				<Text color={c.working}>
					{g.spinner[tick % g.spinner.length]} {copy.composer.working(current.model, elapsed)}
				</Text>
			) : null}
			{current.approval && prompting ? (
				<ApprovalPrompt approval={current.approval} width={colW} active={promptActive} onAnswer={answerApproval} onOther={globalChord} />
			) : current.question && prompting ? (
				<QuestionPrompt question={current.question} width={colW} active={promptActive} onAnswer={answerQuestion} onOther={globalChord} />
			) : (
				<ComposerView
					composer={composer}
					width={colW}
					focused={composerFocused}
					placeholder={current.shelved ? copy.composer.placeholderShelved : copy.composer.placeholder}
					accent={focusModel === 'modal' ? c.accent : undefined}
				/>
			)}
			{slashRows ? <SlashMenu items={slashItems} sel={Math.min(slashSel, slashItems.length - 1)} width={colW} rows={slashRows} /> : null}
			<Text wrap="truncate-end">
				<Text color={footerLeft.color}>{pad('  ' + footerLeft.text, colW - modeLabel.length - 2)}</Text>
				<Text color={c.accent} inverse={mode === 'nav'} bold>
					{modeLabel ? ` ${modeLabel} ` : ''}
				</Text>
			</Text>
		</Box>
	);

	const terminal = termOpen ? (
		<TerminalPane
			machine={machineName}
			path={current.worktree ?? project.path}
			width={placement === 'right' ? termW : mainW}
			height={placement === 'right' ? mainH : termH}
			focused={term.focused && !overlay}
			onBlur={() => setTerm({open: true, focused: false})}
			onExit={() => setTerm({open: false, focused: false})}
		/>
	) : null;

	const area = {width: W, height: H};
	return (
		<Box width={W} height={H} flexDirection="column">
			<Box width={W} height={mainH} flexDirection="row" flexShrink={0}>
				{layout === 'sidebar' ? (
					<>
						<Sidebar
							threads={threads}
							width={sideW}
							height={mainH}
							currentId={current.id}
							cursorId={current.id}
							navFocused={mode === 'nav'}
							grouping={grouping}
							tick={tick}
							flashId={flashId}
						/>
						<Box width={1} height={mainH} flexShrink={0} flexDirection="column">
							{Array.from({length: mainH}, (_, i) => (
								<Text key={i} color={mode === 'nav' ? c.accent : c.rule}>
									│
								</Text>
							))}
						</Box>
					</>
				) : null}
				<Box width={mainW} height={mainH} flexDirection="column" flexShrink={0}>
					{placement === 'right' && termOpen ? (
						<Box flexDirection="row" width={mainW} height={mainH}>
							{threadColumn}
							<Box width={1} height={mainH} flexShrink={0} flexDirection="column">
								{Array.from({length: mainH}, (_, i) => (
									<Text key={i} color={c.rule}>
										│
									</Text>
								))}
							</Box>
							{terminal}
						</Box>
					) : (
						<>
							{threadColumn}
							{terminal}
						</>
					)}
				</Box>
			</Box>
			<StatusLine thread={current} width={W} variant={statusVariant} />

			{overlay === 'switcher' ? (
				<Switcher
					area={area}
					threads={threads}
					currentId={current.id}
					tick={tick}
					onPick={id => {
						select(id);
						setOverlay(null);
					}}
					onShelve={toggleShelve}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'newThread' ? <NewThreadPicker area={area} onCreate={createThread} onClose={() => setOverlay(null)} /> : null}
			{overlay === 'rewind' ? (
				<Rewind
					area={area}
					thread={current}
					onRewind={i => {
						const m = current.messages[i];
						patch(current.id, t => ({...t, messages: t.messages.slice(0, i)}));
						if (m?.kind === 'user') composer.set(m.text);
						setOverlay(null);
						showToast(copy.rewind.done);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'search' ? (
				<Search
					area={area}
					threads={threads}
					initialQuery={props.searchQuery ?? ''}
					tick={tick}
					onOpen={id => {
						select(id);
						setOverlay(null);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'help' ? <Help area={area} onClose={() => setOverlay(null)} /> : null}
			{overlay === 'model' ? (
				<ModelPicker
					area={area}
					current={current.model}
					onPick={name => {
						patch(current.id, t => ({...t, model: name}));
						setOverlay(null);
						showToast(`Model is now ${name}`);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'newProject' ? (
				<NewProject
					area={area}
					onCreate={(name, machine, repo) => {
						setOverlay(null);
						showToast(`Created ${name} on ${machine}${repo ? ' with a private repo' : ''} (mockup)`, c.ok);
					}}
					onClose={() => setOverlay(null)}
				/>
			) : null}
			{overlay === 'import' ? <ImportScan area={area} onClose={() => setOverlay(null)} /> : null}
		</Box>
	);
};

