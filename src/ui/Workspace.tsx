import {useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Box, Text, useApp, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {CONTINUE_TEXT, windowName, type ModelChoice, type ModelOffer, type MovePlan, type Msg, type PendingRequest, type Project, type Question, type Thread} from './model.ts';
import {useBackend, useSnapshot} from './backend.tsx';
import {DOUBLE_PRESS_MS, isChord, isCtrl, isText, useChords, useEscapeTakenAt, useInterrupt, useKeys} from './keys.tsx';
import {basename} from 'node:path';
import {homedir} from 'node:os';
import {Sidebar, keptOnLeaving, navOrder, threadList} from './Sidebar.tsx';
import {Header, LoadingLine, Transcript, WorkingLine} from './Transcript.tsx';
import {ASIDE_INSET, AsideBox, asideRows} from './Aside.tsx';
import {ComposerView, useComposer} from './Composer.tsx';
import {STATUS_HEIGHT, StatusLine} from './StatusLine.tsx';
import {ApprovalPrompt, FeedbackPrompt, GuestPrompt, LinkPrompt, PlanPrompt, QuestionPrompt, SecretPrompt, SlashMenu, slashMatches, type Draft as AnswerDraft, type SlashItem} from './prompts.tsx';
import {TerminalPane, startCommandTerminal, typeInShell, wheelTerminal} from './Terminal.tsx';
import {WHEEL_LINES, onButton, onMenu, onPointer, onWheel, type Button, type Pointer, type Wheel} from './mouse.ts';
import {columnsOf, rangeOf, textOf, type Cell, type PaneHandle, type Unit} from './selection.ts';
import {copyImageToClipboard, copyToClipboard, readClipboardImage, readClipboardText} from './clipboard.ts';
import {ContextMenu, insideMenu, itemAt, type Menu, type MenuItem, type MenuSection} from './ContextMenu.tsx';
import {saveToDownloads} from '../t3/fetched.ts';
import {cleanPaste, imagesIn, keepImage} from './editor.ts';
import {useLine, DefaultMachineDialog, DefaultModeDialog, DefaultProjectDialog, EffortDialog, MODEL_ROW, preferenceAt, GitHubDialog, MachineDialog, ModelDialog, MoveDialog, NewProjectDialog, NightlyDialog, ProjectDialog, RewindDialog, SettingsDialog, SettleCheckPanel, SettleDialog, SettledPanel, defaultMachineOf, effortFor, settleCheckRows, settleDialogRows, settledRows, type MoveList} from './dialogs.tsx';
import {findEffort, findModelAndEffort} from './modelArgs.ts';
import {pickCelebration, type Celebration} from './celebrations/index.ts';
import {SearchScreen} from './Search.tsx';
import {AllDone} from './AllDone.tsx';
import {collectUsage, type CollectOptions} from '../usage/collect.ts';
import {loadUsageCache, saveUsageCache} from '../usage/cache.ts';
import * as U from '../usage/model.ts';
import type {SourceProgress, UsageReport} from '../usage/types.ts';
import {UsageView, type KeptUsage} from './UsageView.tsx';
import {LoginsDialog, endingWarning, loginWarning} from './Logins.tsx';
import {linkTarget, openOnThisMachine, revealOnThisMachine, threadLinkText} from './links.ts';
import {NEW_HEADING_ROWS, NEW_TAPIR_ROWS, NewThreadHeading, NewThreadTarget} from './NewThread.tsx';
import {recordSent, sentIn} from './history.ts';
import {MOD, MODES, modeLook, pad, sectionOf, type Section} from './ui.tsx';
import {FindBar} from './FindBar.tsx';
import {ListStrip, NewsColumn, ResultsColumn, SideBar, VerticalRule, restOf, stripWidth, type PaneMouse, type Side} from './Desk.tsx';
import {REPLY, deskAction, type DeskAction} from './deskRows.ts';
import {hideNews, markSeen, newsHidden, pinsOf, seenUpTo, togglePin} from './deskStore.ts';
import {seenOnScreen} from './activity.ts';
import {COUNTED, EMPTY, isErrand, type Desk, type Result} from '../desk/desk.ts';
import {plain, tableText} from '../desk/words.ts';
import type {Draft, Resume, Session} from '../app/resume.ts';
import {SETTINGS_FILE, SettingsError, readSettings, writeSettings, type DefaultModel, type Settings} from '../app/settings.ts';
import {canClassify, defaultModelOf, localModels, modellessOn, modelsOn, newThreadMode, newThreadModel, newThreadStart, samePreference, unavailable, whereYouWorked, type Missed} from './defaults.ts';
import {initialState as noUpdate} from '../update/policy.ts';

// Where settling a thread is up to (see settleFlow in Workspace).
type SettleFlow =
	| {phase: 'checking' | 'settling'; thread: Thread; since: number}
	| {phase: 'asking'; thread: Thread; checked: boolean; why: string}
	| {phase: 'settled'; thread: Thread; celebration: Celebration};

// 'search' is the search screen and 'done' the page after sending to a thread
// in Needs attention (see AllDone.tsx), which take the whole pane; the others
// open at the bottom of the conversation in place of the input.
type Dialog = null | 'search' | 'done' | 'find' | 'machine' | 'project' | 'newProject' | 'github' | 'rewind' | 'model' | 'effort' | 'usage' | 'logins' | 'settings' | 'defaultMachine' | 'defaultProject' | 'defaultMode' | 'defaultModel' | 'nightly' | 'move';
// The lists of where a new thread goes, which only its own screen opens (⌘E, ⌘P).
const NEW_THREAD_LISTS: Dialog[] = ['machine', 'project', 'newProject', 'github'];
// The dialogs about the thread or draft on screen, which act on whichever that is.
const ABOUT_THREAD: Dialog[] = ['find', 'rewind', 'model', 'effort', 'move'];
// A Draft (see resume.ts) is a thread that exists only here until its first
// message creates it in T3. The new-thread screen shows one, and any you typed
// in and left without sending wait in Needs attention as New Thread drafts.
// The panes whose text can be selected with the mouse, and whose links a
// click opens. A prompt takes the input's place, so only one of those two is
// on screen at a time.
type PaneName = 'conversation' | 'terminal' | 'composer' | 'prompt' | 'aside' | 'dialog' | 'news' | 'lists' | 'side' | 'results' | 'reading';
// The panes that scroll by themselves, whichever the wheel is over.
const SCROLLED: PaneName[] = ['news', 'results', 'reading'];
type Selected = {pane: PaneName; anchor: Cell; head: Cell; unit: Unit; block: boolean; text: string};
// The longest gap between the clicks of a double or triple click, the Mac's own default.
const CLICK_MS = 500;
// How often a drag held past a pane's edge scrolls it, a row each time for
// every row the pointer is past the edge.
const DRAG_SCROLL_MS = 50;
// The first message of a new thread, drawn from the moment it is sent until
// T3's own copy of the thread and its conversation has arrived.
type Starting = {draftId: string; thread: Thread; messages: Msg[]};

const SIDEBAR_AUTO_WIDTH = 120;
const SLASH_ROWS = 8;
const HELP_ROWS = Math.max(...copy.help.map(col => col.length));
// What you've typed is kept under the id of the thread or the draft you typed
// it in, and under this name while neither is open.
const NOWHERE = 'nowhere';
// Why a new thread doesn't start where the settings say (see defaults.ts).
const missedText = (m: Missed) => (m.kind === 'gone' ? copy.newThread.missed.gone(m.machine) : copy.newThread.missed.unlinked);
const NEW_MAX_WIDTH = 100;

// How a thread is laid out (see Desk.tsx): the news in a column of its own
// beside its results or the conversation, or, where there isn't the width for
// both, in a band over them.
const TWO_COLUMNS_MIN = 86;
const newsWidth = (mainW: number) => Math.max(36, Math.min(64, Math.round((mainW - 1) * 0.42)));
// The most of the height that band takes.
const BAND = 0.4;
// One list for a right side without them, so that it isn't drawn anew each time.
const NO_RESULTS: Result[] = [];
// This many of the newest results start open; the ones before them, folded.
const RESULTS_OPEN = 3;
// A question the agent put on your desk and worked on past.
type DeskQuestion = Question & {ask: NonNullable<Question['ask']>};
const isAsk = (r: PendingRequest): r is DeskQuestion => r.kind === 'question' && r.ask !== undefined;
const keyOfRequest = (r: PendingRequest) =>
	`${r.kind}:${r.threadId}:${r.kind === 'approval' || r.kind === 'question' ? r.requestId : r.kind === 'guest' ? r.messageId : r.kind === 'plan' ? r.planId : r.itemId}`;

const neverChanges = () => () => {};

// `session` is what this start carries over from the copy before it (after
// /update restarted t3tui) and, in a release build, the updater.
export const Workspace = ({width: W, height: H, session}: {width: number; height: number; session: Session}) => {
	const backend = useBackend();
	const snap = useSnapshot();
	const {exit} = useApp();
	const {resume, release, leftover} = session;
	const order = navOrder(snap.threads);
	const [currentId, setCurrentId] = useState<string | null>(resume ? resume.currentId : null);
	// The thread a restart left open, until it is listed or can't be. It is
	// listed only once its machine has connected and sent its threads, and the
	// resume file doesn't say which machine that is, so t3tui waits for every
	// machine to be listed or to have failed to connect before it gives up on
	// the thread and opens the new-thread screen.
	const [reopening, setReopening] = useState<string | null>(resume && resume.openDraftId === null ? resume.currentId : null);
	// Every new thread not yet sent, newest first: the one on the new-thread
	// screen (`openDraftId`) and the ones waiting in Needs attention.
	const [drafts, setDrafts] = useState<Draft[]>(resume ? resume.drafts : []);
	const [openDraftId, setOpenDraftId] = useState<string | null>(resume ? resume.openDraftId : null);
	const draftCount = useRef(resume ? resume.draftCount : 0);
	const draft = drafts.find(d => d.id === openDraftId) ?? null;
	const [starting, setStarting] = useState<Starting | null>(null);
	// A release build asks about the nightly update first, until it is installed or declined.
	const [dialog, setDialog] = useState<Dialog>(release?.nightly.offer ? 'nightly' : null);
	// The all-done page's thread: the open one, which left Needs attention (see AllDone.tsx).
	const [doneFor, setDoneFor] = useState<string | null>(null);
	// The open thread's section as last seen, to catch it leaving Needs attention.
	const lastSection = useRef<{id: string; section: Section; working: boolean} | null>(null);
	// When you last answered a question from a thread's desk here. The thread
	// leaves Needs attention with the answer, if that was all it needed.
	const answeredAskAt = useRef(0);
	const JUST_NOW_MS = 2000;
	// The open thread, when it left Needs attention while a settle held the
	// screen: it gets the page once the settle is over.
	const leftWhileSettling = useRef<string | null>(null);
	// The last usage report read (⌘U), persisted to disk and refreshed in the
	// background while connected so pressing ⌘U shows results immediately.
	const [usageReport, setUsageReport] = useState<KeptUsage | null>(() => loadUsageCache());
	const recordUsage = (next: KeptUsage) => {
		setUsageReport(next);
		void saveUsageCache(next).catch(() => {});
	};
	type WarmUsage = {
		reader: string;
		abort: AbortController;
		promise: Promise<UsageReport>;
		progress: SourceProgress[] | null;
		partial?: UsageReport;
		listeners: Set<(p: SourceProgress[], partial?: UsageReport) => void>;
	};
	const warmUsage = useRef<WarmUsage | null>(null);
	const usageNow = useRef(snap.usage);
	usageNow.current = snap.usage;
	// What /move has heard from T3 about where the open thread can go. Each
	// /move asks afresh, and only the latest ask's answer is kept.
	const [moveList, setMoveList] = useState<MoveList>({state: 'asking'});
	const moveAsk = useRef(0);
	// /btw: the question asked in a side chat of thread `parentId`, and the
	// side chat once T3 has made it (null until then), shown above the input
	// while that thread is on screen. `asideScroll` is the row of it at the top
	// of its box. `asideAsk` counts questions: a side chat that arrives after
	// its box was closed or another question asked is stopped at once.
	const [aside, setAside] = useState<{parentId: string; question: string; threadId: string | null; startedAt: number} | null>(null);
	const [asideScroll, setAsideScroll] = useState(0);
	const asideAsk = useRef(0);
	// Settling a thread, a modal run that holds the keyboard until it is over:
	// checking whether the thread is finished, asking about one that isn't (or
	// couldn't be checked: `checked` false), settling it, then a celebration.
	// It opens over whatever is there, the search screen included, so it is
	// kept apart from `dialog`. `flowRun` counts runs: a check or a settle that
	// comes back after its run was cancelled changes nothing.
	const [settleFlow, setSettleFlow] = useState<SettleFlow | null>(null);
	const flowRun = useRef(0);
	// Tracks an active checking/asking flow synchronously so a fast double ⌘S
	// before SettleCheckPanel mounts aborts the in-flight check and settles
	// instead of starting a second check and leaking the first controller.
	const settleRef = useRef<{threadId: string; abort: AbortController | null} | null>(null);
	const lastCelebration = useRef<string | null>(null);
	// The machine the project list, New project and Import from GitHub are for.
	const [listMachine, setListMachine] = useState<string | null>(null);
	// /settings: what the panel shows, read from the file when it opens, and the row it is on.
	const [shownSettings, setShownSettings] = useState<Settings | null>(null);
	const [settingsRow, setSettingsRow] = useState(0);
	const savingSettings = useRef(false);
	// The new-thread screen before it can open, while the machine it starts on
	// connects: what the screen says meanwhile. No thread is on screen then, so
	// `current` is null; the one you came from is still `opened`.
	const [waiting, setWaiting] = useState<string | null>(null);
	const waitingNow = useRef(waiting);
	waitingNow.current = waiting;
	// T3 is making a machine's No project for a new thread.
	const makingScratch = useRef(false);
	// ? on an empty input: the shortcuts, under the input, until the next key.
	const [help, setHelp] = useState(false);
	// ⌘B shows and hides the thread list; ← on an empty input puts the keys there.
	const [sidebarOpen, setSidebarOpen] = useState(W >= SIDEBAR_AUTO_WIDTH);
	const [sidebarFocused, setSidebarFocused] = useState(false);
	// command: the thread whose command terminal (/feedback, an editor) the pane shows instead of its shell.
	// client: the pane shows the thread's client terminal, a shell on this machine (⌘⇧T), instead.
	const [term, setTerm] = useState<{open: boolean; focused: boolean; command: string | null; client: boolean}>({open: false, focused: false, command: null, client: false});
	const [expanded, setExpanded] = useState(false);
	// A settled thread that is open without Settled having been opened: one
	// you settled while it was on screen, or one you opened from Search. Settled
	// stays shut and shows that one thread under its heading, until you move
	// away. Walking into Settled with Shift+↑/↓ is what opens the whole list.
	const [broughtOut, setBroughtOut] = useState<string | null>(null);
	// The conversation's scroll position (see Transcript): null follows the newest lines.
	const [scroll, setScroll] = useState<number | null>(null);
	const [overflow, setOverflow] = useState(0);
	// Finding text in the conversation (⌘⇧F): what is typed, the match you are
	// on (null until the conversation has picked the one nearest the view),
	// and how many there are, as the conversation last counted them.
	const findLine = useLine('');
	const [findAt, setFindAt] = useState<number | null>(null);
	const [findCount, setFindCount] = useState(0);
	// The thread list's, when it is taller than the window: null keeps the current thread in view.
	const [sideScroll, setSideScroll] = useState<number | null>(null);
	const sideLayout = useRef({offset: 0, max: 0});
	const wheel = useRef<(w: Wheel) => void>(() => {});
	useEffect(() => onWheel(w => wheel.current(w)), []);
	const button = useRef<(b: Button) => void>(() => {});
	useEffect(() => onButton(b => button.current(b)), []);
	// The menu a right-click opened (see ContextMenu.tsx), and the item chosen in it.
	const [menu, setMenu] = useState<Menu | null>(null);
	const [menuSel, setMenuSel] = useState(0);
	const menuClick = useRef<(at: Pointer) => void>(() => {});
	useEffect(() => onMenu(at => menuClick.current(at)), []);
	const pointerMoved = useRef<(at: Pointer) => void>(() => {});
	useEffect(() => onPointer(at => pointerMoved.current(at)), []);
	// The thread on each row of the thread list under its title, as last drawn.
	const sideRows = useRef<(string | undefined)[]>([]);
	// Text selected with the mouse (see selection.ts): the pane it is in, the
	// cell it began on and the cell it has reached, what it goes by (characters,
	// words or lines), whether it is a rectangle, and the text it covered when
	// last set, so a change to that text can drop it. The panes fill in their
	// handles as they draw.
	const [selection, setSelection] = useState<Selected | null>(null);
	const panes: Record<PaneName, {current: PaneHandle | null}> = {conversation: useRef(null), terminal: useRef(null), composer: useRef(null), prompt: useRef(null), aside: useRef(null), dialog: useRef(null), news: useRef(null), lists: useRef(null), side: useRef(null), results: useRef(null), reading: useRef(null)};
	// The left button while it is down: where it went down, the selection it
	// is making there (none for a press outside every pane), whether it has
	// moved since (a drag) or not (a click), and where the pointer is now.
	// `alt` is whether ⌥ was held as it went down: a ⌥-click opens the menu.
	const held = useRef<{x: number; y: number; making: Omit<Selected, 'head' | 'text'> | null; dragged: boolean; pointer: {x: number; y: number}; alt: boolean} | null>(null);
	// The last press, for counting a double or triple click.
	const lastPress = useRef({x: -1, y: -1, at: 0, count: 0});
	// Scrolls a pane while a drag is held past its top or bottom.
	const dragScroll = useRef<NodeJS.Timeout | null>(null);
	// Finds the link under a cell of the conversation (see Transcript).
	const [slashSel, setSlashSel] = useState(0);
	const [toast, setToast] = useState<{text: string; color?: string} | null>(null);
	const [flashId, setFlashId] = useState<string | null>(null);
	// Guests' messages you chose to decide on later (Esc), by message id.
	const [putOff, setPutOff] = useState<Set<string>>(() => new Set());
	// Plans you chose to keep working on, by plan id: the agent's next plan is
	// asked about again.
	const [keptPlanning, setKeptPlanning] = useState<Set<string>>(() => new Set());
	// ---- the desk (src/desk) ----
	// The message or question you are on in the news, by its id there; null
	// for none, when the conversation is at its live end.
	const [onNews, setOnNews] = useState<string | null>(null);
	// The messages you had seen already are all listed, not only those that fit.
	const [earlier, setEarlier] = useState(false);
	const [allNeeds, setAllNeeds] = useState(false);
	// A place in the conversation you asked to see that isn't a message's.
	const [lookAt, setLookAt] = useState<string | null>(null);
	// Questions on your desk you put away (Esc), or that came while you were
	// typing, by keyOfRequest: they stay in the list, and the input stays. The
	// one you went to is asked first.
	const [putAway, setPutAway] = useState<Set<string>>(() => new Set());
	const [askFirst, setAskFirst] = useState<string | null>(null);
	// The question that has the input's place now, which typing doesn't take away.
	const askUp = useRef<string | null>(null);
	const asksSeen = useRef(new Set<string>());
	// Answers you had begun to give, by what they are to.
	const askDrafts = useRef<Record<string, AnswerDraft>>({});
	// What each thread shows beside its news, once you have opened it: its
	// results if its agent had filed any by then, and otherwise the conversation,
	// until you say. (A thread with only tables from replies opens on the end of
	// its last reply, which may ask you something.)
	const [sides, setSides] = useState<ReadonlyMap<string, Side>>(() => new Map());
	// Results you folded or opened yourself, by thread and result.
	const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map());
	const [newsOff, setNewsOff] = useState(newsHidden);
	// The pins and what you have seen are in a file (deskStore.ts): drawn again
	// when they change.
	const [, setKept] = useState(0);
	const newsOrder = useRef<string[]>([]);
	// The thread on screen and since when, for what you have seen of it.
	const visit = useRef<{id: string; at: number} | null>(null);
	const newestShown = useRef(0);
	// The key (Ctrl-C or Ctrl-D) that will quit if it is pressed again in time.
	const [exitKey, setExitKey] = useState<string | null>(null);
	const lastExit = useRef(0);
	const lastEsc = useRef(0);
	// When Esc last closed something of the workspace's own: the shortcut
	// list, a selection, the command menu or the focused thread list. Along
	// with when a popup or a prompt last took Esc, it tells an Esc that only
	// carries on a reach for Esc from one meant for the agent (see the Esc keys).
	const escClosed = useRef(0);
	const escapeTakenAt = useEscapeTakenAt();
	const timers = useRef<NodeJS.Timeout[]>([]);
	const seenAttention = useRef<Set<string> | null>(null);
	const seenMachines = useRef(new Set<string>());
	const readBefore = useRef(new Set<string>());
	// A thread we just created, until it shows up in T3's list. Nothing may
	// switch away from it meanwhile (or later keys would act on another thread).
	const awaiting = useRef<string | null>(null);
	// What you've typed belongs to the thread or the draft you typed it in (memory only).
	// It never touches the disk, except to cross a restart into a new build.
	const typed = useRef(new Map<string, string>(resume ? resume.typed : []));
	// The draft each thread started in this session was sent from, whose
	// history it carries on.
	const sentFrom = useRef(new Map<string, string>());
	// The drafts that have been kept in Needs attention at least once.
	const kept = useRef(new Set<string>(resume ? resume.drafts.map(d => d.id) : []));
	// After a restart the input holds what it held before, for the same place.
	const composer = useComposer(resume ? (typed.current.get(resume.openDraftId ?? resume.currentId ?? NOWHERE) ?? '') : '', []);
	// What the updater knows: whether a newer build than this one is out.
	const update = useSyncExternalStore(release?.updater.subscribe ?? neverChanges, release?.updater.snapshot ?? (() => noUpdate));
	// What /update is doing, shown above the input while it works.
	const [updating, setUpdating] = useState<string | null>(null);

	const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
	useEffect(() => () => {
		timers.current.forEach(clearTimeout);
		warmUsage.current?.abort.abort();
		settleRef.current?.abort?.abort();
	}, []);

	// Keep the usage report warm in the background while connected so ⌘U is instant.
	const usageSig = snap.usage.map(u => `${u.provider}:${u.windows.map(w => `${windowName(w)}=${w.usedPct}@${w.resetsAt}`).join(',')}`).join('|');
	useEffect(() => {
		if (snap.connection.state !== 'ready' || dialog === 'usage' || !('usageReader' in backend)) return;
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		const now = Date.now();
		const today = U.dayIn(now, tz);
		const cur = usageReport && usageReport.report.tz === tz && usageReport.report.days.at(-1) === today ? usageReport.report : null;
		const live = U.limitsOf(usageNow.current).filter(l => l.window.resetsAt === null || l.window.resetsAt > now);
		const changed = cur !== null && live.some(l => l.ref && !U.splitFor(cur, l));
		const BACKGROUND_REFRESH_MS = 120_000;
		const delay = !cur ? 1500 : changed ? 5000 : Math.max(1500, cur.readAt + BACKGROUND_REFRESH_MS - now);
		const timer = setTimeout(() => {
			if (warmUsage.current) return;
			let reader: CollectOptions['reader'];
			try {
				reader = backend.usageReader();
			} catch {
				return;
			}
			const abort = new AbortController();
			const listeners = new Set<(p: SourceProgress[], partial?: UsageReport) => void>();
			const run: WarmUsage = {
				reader: reader.label,
				abort,
				progress: null,
				listeners,
				promise: Promise.resolve() as unknown as Promise<UsageReport>,
			};
			run.promise = collectUsage({
				reader,
				getWindows: async () => {
					const limits = U.limitsOf(await backend.refreshUsage(false));
					return U.windowRefs(limits.filter(l => l.window.resetsAt === null || l.window.resetsAt > Date.now()));
				},
				tz,
				days: 365,
				onProgress: (p, partial) => {
					run.progress = p;
					if (partial) run.partial = partial;
					for (const fn of listeners) fn(p, partial);
				},
				signal: abort.signal,
			});
			warmUsage.current = run;
			run.promise.then(
				report => {
					if (!abort.signal.aborted) recordUsage({report, reader: reader.label});
				},
				() => {},
			).finally(() => {
				if (warmUsage.current === run) warmUsage.current = null;
			});
		}, delay);
		return () => clearTimeout(timer);
	}, [snap.connection.state, dialog, usageReport, usageSig]);

	const readUsageForView = (opts: CollectOptions): Promise<UsageReport> => {
		const run = warmUsage.current;
		if (run && run.reader === opts.reader.label) {
			if (run.progress) opts.onProgress(run.progress, run.partial);
			run.listeners.add(opts.onProgress);
			return new Promise((resolve, reject) => {
				const onAbort = () => {
					run.listeners.delete(opts.onProgress);
					reject(opts.signal.reason ?? Object.assign(new Error('Aborted'), {name: 'AbortError'}));
				};
				if (opts.signal.aborted) return onAbort();
				opts.signal.addEventListener('abort', onAbort, {once: true});
				run.promise.then(
					r => {
						run.listeners.delete(opts.onProgress);
						opts.signal.removeEventListener('abort', onAbort);
						if (!opts.signal.aborted) resolve(r);
					},
					e => {
						run.listeners.delete(opts.onProgress);
						opts.signal.removeEventListener('abort', onAbort);
						if (!opts.signal.aborted) reject(e);
					},
				);
			});
		}
		return collectUsage(opts);
	};
	const showToast = (text: string, color?: string, ms = 4000) => {
		setToast({text, color});
		later(ms, () => setToast(t => (t?.text === text ? null : t)));
	};
	// What this start couldn't clear up after the update before it, said once.
	useEffect(() => {
		if (leftover) showToast(copy.update.leftover(leftover), c.err, 15_000);
	}, []);
	// Every failed action is shown, never dropped.
	const act = (p: Promise<unknown>) => p.catch((e: Error) => showToast(e.message, c.err, 10_000));

	// The thread that is open, under the new-thread screen when that is up.
	const opened: Thread | null = snap.threads.find(t => t.id === currentId) ?? null;
	const current = waiting === null ? opened : null;
	// Still waiting for the thread a restart left open (see `reopening`), and
	// the machines that haven't yet listed their threads or failed to connect.
	const reopeningNow = reopening !== null && reopening === currentId && !opened && !draft && waiting === null;
	const unlisted = snap.machines.filter(m => m.connecting || (m.online && !m.listed));
	// Where the text in the input belongs: the new-thread screen's draft, or the open thread.
	const place = draft?.id ?? current?.id ?? NOWHERE;
	const placeNow = useRef(place);
	placeNow.current = place;
	const unstash = (key: string) => composer.set(typed.current.get(key) ?? '');
	// Called on the way to somewhere else: what you typed stays with the place
	// you typed it in. A new thread with text in it stays in Needs attention as
	// a draft; one you typed nothing in is dropped, so empty drafts never pile
	// up (keptOnLeaving, which also decides whether its row has a number).
	const leave = () => {
		typed.current.set(place, composer.text);
		if (!draft) return;
		if (keptOnLeaving(composer.text)) {
			// Said once for each draft, the first time it is kept.
			if (!kept.current.has(draft.id)) showToast(copy.toasts.draftKept);
			kept.current.add(draft.id);
			return;
		}
		typed.current.delete(draft.id);
		setDrafts(ds => ds.filter(d => d.id !== draft.id));
	};
	const updateDraft = (patch: Partial<Draft>) => {
		if (draft) setDrafts(ds => ds.map(d => (d.id === draft.id ? {...d, ...patch} : d)));
	};

	// Puts away what the new-thread screen takes the place of.
	const clearForNew = () => {
		setDialog(now => (now === 'search' || now === 'find' || now === 'done' ? null : now));
		setTerm({open: false, focused: false, command: null, client: false});
		setSidebarFocused(false);
		setScroll(null);
	};
	// Opens the new-thread screen on a new draft, with what was typed for it
	// before there was one (while its machine connected, or after /new).
	const addDraft = (fields: Omit<Draft, 'id'>) => {
		leave();
		const d: Draft = {...fields, id: `draft-${++draftCount.current}`};
		unstash(NOWHERE);
		typed.current.delete(NOWHERE);
		setDrafts(ds => [d, ...ds]);
		setOpenDraftId(d.id);
		setWaiting(null);
		clearForNew();
	};
	const machineName = (machineId: string): string => {
		const machine = snap.machines.find(m => m.id === machineId);
		if (!machine) throw new Error(`No machine ${machineId} among T3's machines`);
		return machine.name;
	};
	const lastThread = () => opened ?? [...snap.threads].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
	const draftModel = (project: Project, from: Thread | null, settings: Settings, notes: string[] = []) => {
		const machine = machineName(project.machineId);
		const models = modelsOn(snap, project.machineId);
		if (!models) {
			showToast(copy.newThread.noModelsYet(machine), c.err);
			return null;
		}
		const {pick, missed} = newThreadModel(settings, models, from, project);
		if (!pick) {
			showToast(copy.newThread.noModels(machine), c.err);
			return null;
		}
		const said = [...notes, ...(missed ? [copy.newThread.missed.model(missed.model, machine, missed.reason, pick.model.name)] : [])];
		if (said.length) showToast(said.join('; '), c.attention, 10_000);
		return pick;
	};
	const startDraft = (project: Project, worktree: boolean, from: Thread | null, settings: Settings, notes: string[] = []) => {
		const pick = draftModel(project, from, settings, notes);
		if (pick) addDraft({project, ...pick, autoModel: true, worktree: worktree && !project.scratch, mode: newThreadMode(settings, from)});
	};
	const startDraftNow = useRef(startDraft);
	startDraftNow.current = startDraft;
	// The new-thread screen while the machine it starts on isn't there yet. What
	// you type meanwhile goes into the new thread once it opens (see addDraft).
	const waitForNew = (text: string, quiet: boolean) => {
		if (place !== NOWHERE) {
			leave();
			unstash(NOWHERE);
			setOpenDraftId(null);
		}
		if (!quiet) clearForNew();
		setWaiting(text);
	};
	// `/new fix the login bug`: the new-thread screen with that in its input.
	const openNewWith = (text: string) => {
		if (place === NOWHERE) composer.set(text);
		else typed.current.set(NOWHERE, [typed.current.get(NOWHERE), text].filter(Boolean).join('\n'));
		openNew();
	};
	// The settings file, or null once what is wrong with it has been shown.
	const settingsOrNull = (): Settings | null => {
		try {
			return readSettings();
		} catch (e) {
			if (!(e instanceof SettingsError)) throw e;
			showToast(e.message, c.err, 15_000);
			return null;
		}
	};
	// A new new-thread screen, always where and how /settings says new threads
	// start (see defaults.ts), whatever was on screen: without settings that is
	// the project of the thread you were in, or with no thread open, the one
	// you worked in last. A new-thread screen you had typed in waits in Needs
	// attention. The default machine is waited for until it has connected and
	// said which models it offers. When it or the default project has gone, the
	// thread starts where you worked last, and says why. `quiet` is for when it
	// opens by itself, at start-up or once that machine is there.
	const openNew = (quiet = false) => {
		if (makingScratch.current) return;
		const settings = settingsOrNull();
		if (!settings) return;
		const from = lastThread();
		const {start, missed} = newThreadStart(settings, snap, from);
		const on = start.kind === 'project' ? start.project.machineId : start.kind === 'scratch' ? start.machine.id : null;
		if (start.kind === 'wait') return waitForNew(copy.newThread.waiting(start.machine), quiet);
		if (on !== null && !modelsOn(snap, on)) return waitForNew(copy.newThread.waitingModels(machineName(on)), quiet);
		const notes = missed ? [missedText(missed)] : [];
		if (start.kind === 'nothing') {
			if (notes.length) showToast(notes.join('; '), c.attention, 10_000);
			return quiet ? undefined : showToast(copy.newThread.noProject, c.err);
		}
		const worktree = opened ? !!opened.worktree : true;
		if (start.kind === 'project') return startDraft(start.project, worktree, from, settings, notes);
		// No project on a machine that hasn't used it yet, which T3 makes now. If
		// it can't, the thread starts where you worked last, as when the machine
		// isn't connected, rather than trying again with every change T3 reports.
		makingScratch.current = true;
		backend
			.ensureScratch(start.machine.id)
			.then(
				project => startDraftNow.current(project, worktree, from, settings, notes),
				(e: Error) => {
					const failed = copy.newThread.missed.failed(start.machine.name, e.message);
					const last = whereYouWorked(snap, from);
					if (last.kind === 'project') startDraftNow.current(last.project, worktree, from, settings, [...notes, failed]);
					else showToast(failed, c.err, 15_000);
				},
			)
			.finally(() => (makingScratch.current = false));
	};
	// /settings opens on the file as it is now, which another machine may have changed.
	const openSettings = () => {
		const settings = settingsOrNull();
		if (!settings) return;
		setShownSettings(settings);
		setSettingsRow(0);
		setDialog('settings');
	};
	// A change is saved at once, and the panel shows it once it has been.
	const saveSettings = (next: Settings, row: number) => {
		if (savingSettings.current) return;
		savingSettings.current = true;
		act(
			(async () => {
				try {
					await writeSettings(next);
				} finally {
					savingSettings.current = false;
				}
				setShownSettings(next);
				setSettingsRow(row);
				setDialog('settings');
			})(),
		);
	};
	// The machine a new thread would go to: the new-thread screen's, or with
	// none (T3 has no projects yet, say), the one you worked on last.
	const machineInUse = (): string =>
		draft?.project.machineId ?? [...snap.projects].sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0]?.machineId ?? snap.machines.find(m => m.local)!.id;
	// Re-evaluate the defaults on the destination machine. A manual choice
	// stays put while the destination offers it at the selected effort.
	const pickProject = (project: Project) => {
		const worktree = !project.scratch && (!draft || draft.project.scratch || draft.worktree);
		if (draft && !draft.autoModel) {
			const match = modelsOn(snap, project.machineId)?.find(m => m.providerInstanceId === draft.model.providerInstanceId && m.id === draft.model.id);
			if (match && (!draft.effort || match.efforts.includes(draft.effort))) return updateDraft({project, worktree, model: match});
		}
		const settings = settingsOrNull();
		if (!settings) return;
		if (!draft) return startDraft(project, worktree, lastThread(), settings);
		const pick = draftModel(project, lastThread(), settings);
		if (!pick) return;
		if (!draft.autoModel) showToast(copy.newThread.modelNotThere(draft.model.name, project.machineName, pick.model.name), c.attention, 10_000);
		updateDraft({project, worktree, ...pick, autoModel: true});
	};
	// Esc Esc on an empty new-thread screen: back to the thread you came from.
	const leaveNew = (to: Thread) => {
		leave();
		setOpenDraftId(null);
		setWaiting(null);
		unstash(to.id);
	};

	// Restarts t3tui as the copy that is installed now, carrying over where you
	// were and everything typed and not sent.
	const restart = () => {
		if (!release) throw new Error('only a release build restarts itself');
		const text = new Map(typed.current).set(place, composer.text);
		const state: Resume = {version: 1, currentId, openDraftId, drafts, draftCount: draftCount.current, typed: [...text].filter(([, t]) => t !== '')};
		setUpdating(copy.update.restarting);
		release.restart(state);
	};
	const restartNow = useRef(restart);
	restartNow.current = restart;
	useEffect(() => release?.onRestartAsked(() => restartNow.current()), [release]);
	// /update: checks now and, when there is a newer build, downloads it,
	// checks it, installs it and restarts. Nothing is installed any other way.
	const runUpdate = () => {
		if (!release) return showToast(copy.update.devBuild);
		if (updating) return;
		setUpdating(copy.update.checking);
		release.updater
			.update(p => setUpdating(p.step === 'downloading' ? copy.update.downloading(p.received, p.total) : copy.update[p.step]))
			.then(
				result => {
					if (result === 'installed') return restartNow.current();
					setUpdating(null);
					showToast(copy.update.current);
				},
				(e: Error) => {
					setUpdating(null);
					showToast(copy.update.failed(e.message), c.err, 15_000);
				},
			);
	};

	// A selection is of what was on screen when it was made. It goes when that
	// changes under it: another thread or screen, a different width or folding
	// (which lay the conversation out again), or an edit to the input.
	useEffect(() => setSelection(null), [place, dialog, W, sidebarOpen, expanded, term.open, term.client, sides, newsOff]);
	// So does a menu, which is about something on screen, and it goes with any
	// change of window size or anything opening over it.
	useEffect(() => setMenu(null), [place, dialog, W, H, sidebarOpen, expanded, term.open, term.client, settleFlow]);
	useEffect(() => setSelection(s => (s?.pane === 'composer' ? null : s)), [composer.value]);
	// It lasts only while you stay on that thread. Once you have moved away it
	// is a settled thread like any other, and moving back onto it opens the
	// list with it in its place. (Kept for the whole session, it made the newest
	// settled thread, the top one of Settled, look as if it couldn't be reached.)
	useEffect(() => setBroughtOut(id => (id === place ? id : null)), [place]);

	// t3tui opens on the new-thread screen, and comes back to it whenever no
	// thread is open (the one you were in was archived on another machine, say).
	useEffect(() => {
		if (opened) {
			if (awaiting.current === opened.id) awaiting.current = null;
			if (reopening !== null) setReopening(null);
		}
		if (current || draft) return;
		// A thread on its way comes up by itself, unless you have asked for a new one since.
		if (awaiting.current && waiting === null) return;
		if (reopeningNow) {
			if (!snap.machinesListed || unlisted.length) return;
			setReopening(null);
		}
		// Projects arrive together with the threads, so having one means T3's list
		// is in. The machines and their models are watched too, for a machine
		// that is still connecting or hasn't said which models it offers.
		if (snap.projects.length) openNew(true);
	}, [opened, waiting, draft, reopening, snap.projects.length, snap.models, snap.machines, snap.machinesListed]);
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
		// A machine's threads all arrive at once when it connects; those were
		// already waiting, so they are where its comparing starts.
		const known = new Set(seenMachines.current);
		// A question asked before t3tui had read the thread it is in was waiting
		// already too: T3's list of threads, which comes first, doesn't tell of it.
		const read = readBefore.current;
		readBefore.current = new Set(Object.keys(snap.details));
		for (const t of snap.threads) seenMachines.current.add(t.machineId);
		if (!before || snap.connection.state !== 'ready') return;
		// On the all-done page the open thread isn't on screen, so it rings too.
		const watched = dialog === 'done' ? null : current?.id;
		for (const t of snap.threads) {
			if (!now.has(t.id) || before.has(t.id) || t.id === watched || !known.has(t.machineId) || (t.asking > 0 && t.status === 'working' && !read.has(t.id))) continue;
			const reason = copy.reasons[t.reason ?? 'finished'];
			if (process.env['TERM_PROGRAM'] !== 'Apple_Terminal') process.stdout.write(`\u001b]9;${copy.notify.title(t.projectName)}: ${copy.notify.body(t.title, reason)}\u0007`);
			process.stdout.write('\u0007');
			showToast(copy.notify.toast(t.projectName, t.title, reason), c.attention, 6000);
			setFlashId(t.id);
			later(2500, () => setFlashId(id => (id === t.id ? null : id)));
			break;
		}
	}, [snap]);

	// The open thread leaving Needs attention, however it went (to work, after
	// a message, an approval, an answer, a secret or a plan to implement, or
	// someone answering it elsewhere; kicked; settled), no longer needs you:
	// the all-done page offers what else does. Not over something else in its
	// place (the new-thread screen, a dialog, its terminal). Settling holds the
	// screen for its check and its celebration, so a thread settled out of
	// Needs attention gets the page once that is over.
	const section = current ? sectionOf(current) : null;
	const blocked = !!draft || !!dialog || term.focused;
	useEffect(() => {
		const before = lastSection.current;
		const answered = Date.now() - answeredAskAt.current < JUST_NOW_MS;
		lastSection.current = current && section ? {id: current.id, section, working: current.status === 'working'} : null;
		if (!current || before?.id !== current.id || before.section !== 'attention' || section === 'attention') return;
		// At work all along, it needed you only for a question. When you have
		// answered it, off you go; when its agent took it back, nothing you did ends
		// your being here, so the page doesn't come up over what you are doing.
		if (section === 'working' && before.working && !answered) return;
		if (settleFlow) leftWhileSettling.current = current.id;
		else if (!blocked) {
			setDoneFor(current.id);
			setDialog('done');
		}
	}, [current?.id, section]);
	useEffect(() => {
		if (settleFlow) return;
		const id = leftWhileSettling.current;
		leftWhileSettling.current = null;
		if (id === null || current?.id !== id || section === 'attention' || blocked) return;
		setDoneFor(id);
		setDialog('done');
	}, [settleFlow]);

	// Opens a stop of the thread list: a New Thread draft or a thread. Whatever
	// dialog is up goes, so it can't be answered about a thread it wasn't opened on.
	const select = (id: string) => {
		setDialog(null);
		const toDraft = drafts.some(d => d.id === id);
		// Already open under the search screen.
		if (toDraft ? draft?.id === id : !draft && current?.id === id) return;
		leave();
		unstash(id);
		awaiting.current = null;
		if (toDraft) setOpenDraftId(id);
		else {
			setCurrentId(id);
			setOpenDraftId(null);
		}
		setWaiting(null);
		setScroll(null);
		setSideScroll(null);
		setPutOff(new Set());
		setPutAway(new Set());
		setAskFirst(null);
	};
	// The list from the top: the New Thread drafts, then the threads. It stops
	// at both ends: up from the first row and down from the last stay where
	// they are, so nothing is ever reached by coming round.
	const stops = [...drafts.map(d => d.id), ...order.map(t => t.id)];
	const here = draft?.id ?? current?.id ?? null;
	const moveThread = (d: 1 | -1) => {
		if (!stops.length) return;
		const i = here === null ? -1 : stops.indexOf(here);
		const next = Math.max(0, Math.min(stops.length - 1, i + d));
		if (next !== i) select(stops[next]!);
	};
	// Whether Settled lists its threads or only its count (see Sidebar).
	const settledOpen = !draft && !!current && sectionOf(current) === 'settled' && broughtOut !== current.id;
	// The thread list as the sidebar draws it, with the number on each row,
	// whether or not the list itself is on screen (see threadList). ⌘1 to ⌘9
	// open the row showing that number as Shift+↑/↓ would; a number no row
	// shows does nothing.
	const list = threadList(
		order,
		drafts.map(d => ({id: d.id, preview: d.id === draft?.id ? composer.text : (typed.current.get(d.id) ?? '')})),
		here,
		settledOpen,
	);
	const openNumbered = (n: number) => {
		const row = list.flatMap(s => s.rows).find(r => r.number === n);
		if (row) select(row.id);
	};
	// Moves the conversation by some rows (negative is back in time). Reaching
	// the newest lines goes back to following them.
	const scrollBy = (rows: number) =>
		setScroll(s => {
			if (!overflow) return null;
			const next = Math.min(s ?? overflow, overflow) + rows;
			return next >= overflow ? null : Math.max(0, next);
		});
	// The conversation's count of matches for what is being found, and the
	// match it picked to start on, which is kept from then on so the view
	// scrolling to it can't make another one the nearest.
	const foundIn = ({count, at}: {count: number; at: number | null}) => {
		setFindCount(count);
		if (at !== null) setFindAt(now => now ?? at);
	};
	const measured = (rows: number) => {
		setOverflow(rows);
		// Folding tool output can shrink the conversation below where you were.
		setScroll(s => (s !== null && s >= rows ? null : s));
	};
	// Kicked is called "shelved" in the code and in the tag T3 keeps for it.
	// A settled thread stays in Settled whatever its tag says (see kicked in
	// backend.ts), so kicking one would do nothing.
	const toggleShelve = (t: Thread) => {
		if (t.status === 'settled') return showToast(copy.toasts.kickSettled(t.title));
		showToast(t.shelved ? copy.toasts.unshelved(t.title) : copy.toasts.shelved(t.title));
		act(backend.setShelved(t.id, !t.shelved));
	};
	const endSettle = () => {
		flowRun.current++;
		settleRef.current?.abort?.abort();
		settleRef.current = null;
		setSettleFlow(null);
	};
	// Sends the settle of a thread the check found finished, or that you said
	// to settle when asked, and on success plays a celebration. A settle T3
	// refuses ends the run and says why.
	const settleNow = (t: Thread) => {
		settleRef.current?.abort?.abort();
		settleRef.current = null;
		const run = ++flowRun.current;
		setSettleFlow({phase: 'settling', thread: t, since: Date.now()});
		setBroughtOut(t.id);
		backend.settle(t.id).then(
			() => {
				if (flowRun.current !== run) return;
				const celebration = pickCelebration(lastCelebration.current);
				lastCelebration.current = celebration.name;
				setSettleFlow({phase: 'settled', thread: t, celebration});
			},
			(e: Error) => {
				if (flowRun.current === run) endSettle();
				showToast(e.message, c.err, 10_000);
			},
		);
	};
	// Settles without the check (⌘S again while it checks or asks, and
	// /force-settle): the panel closes at once, any in-flight check is aborted
	// as Esc aborts it, and the thread is put away with a note and no
	// celebration, the way unsettling brings one back.
	const quickSettle = (t: Thread) => {
		endSettle();
		setBroughtOut(t.id);
		showToast(copy.toasts.settled(t.title));
		act(backend.settle(t.id));
	};
	// Settling checks first whether the thread's work is finished (see
	// finished.ts), which takes a few seconds behind a modal panel. A finished
	// thread is settled; any other is asked about, and so is one the check
	// couldn't tell about, with what went wrong. ⌘S again, while it checks or
	// asks, cancels the check and settles the thread there and then (quickSettle).
	const toggleSettle = (t: Thread) => {
		if (t.status === 'settled') {
			showToast(copy.toasts.unsettled);
			return act(backend.unsettle(t.id));
		}
		if (settleRef.current?.threadId === t.id) return quickSettle(t);
		settleRef.current?.abort?.abort();
		const run = ++flowRun.current;
		const abort = new AbortController();
		settleRef.current = {threadId: t.id, abort};
		setSettleFlow({phase: 'checking', thread: t, since: Date.now()});
		backend.checkFinished(t.id, abort.signal).then(
			verdict => {
				if (flowRun.current !== run) return;
				if (verdict.finished) settleNow(t);
				else {
					settleRef.current = {threadId: t.id, abort: null};
					setSettleFlow({phase: 'asking', thread: t, checked: true, why: verdict.why});
				}
			},
			(e: Error) => {
				if (flowRun.current !== run) return;
				settleRef.current = {threadId: t.id, abort: null};
				setSettleFlow({phase: 'asking', thread: t, checked: false, why: copy.settleCheck.failed(e.message)});
			},
		);
	};
	// ⌘T for the shell on the thread's machine, ⌘⇧T for the one on this
	// machine. Each shows and focuses its terminal, hides it when it is
	// focused, and in place of the other one shows it instead.
	const toggleTerminal = (client: boolean) => {
		if (!current || draft) return showToast(copy.newThread.notStarted.terminal);
		setTerm(t =>
			!t.open || t.client !== client ? {open: true, focused: true, command: null, client} : t.focused ? {open: false, focused: false, command: null, client: false} : {...t, focused: true},
		);
	};
	// Tool output is in the conversation, so with the results there it is shown first.
	const toggleExpanded = () => {
		const away = !!view && side !== 'conversation';
		if (away) showSide('conversation');
		const next = away || !expanded;
		setExpanded(next);
		showToast(next ? copy.toasts.expanded : copy.toasts.folded);
	};
	// Claude Code's own /feedback, run on a copy of the thread's Claude session
	// (--fork-session leaves the original alone) in the terminal on the
	// thread's machine, so the report carries the real transcript and goes out
	// under that machine's Claude login. Leaving Claude Code closes the terminal.
	const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
	const feedback = (t: Thread, description: string) =>
		act(
			backend.claudeSession(t.id).then(({sessionId, cwd}) => {
				startCommandTerminal(t.id, `cd ${quote(cwd)} && exec claude --resume ${sessionId} --fork-session ${quote(`/feedback ${description}`.trim())}`);
				setTerm({open: true, focused: true, command: t.id, client: false});
				showToast(copy.feedback.opened);
			}),
		);
	// Moves the thread (see move.ts), saying how far it has got at the bottom
	// of the screen until it is done, then opens it on the machine it moved to. The original is archived on the way, so until the moved thread
	// is open the screen waits for it instead of going to the new-thread screen.
	const moveTo = (t: Thread, plan: MovePlan, to: string) => {
		setToast({text: copy.move.moving(to), color: c.accent});
		awaiting.current = 'moving';
		act(
			backend
				.moveThread(t.id, plan, p =>
					setToast({
						text:
							p.stage === 'copying'
								? copy.move.copying(t.machineName, to)
								: p.stage === 'recording'
									? copy.move.recording(to)
									: copy.github.cloning(p.clone.repository, to, p.clone.stage && (copy.github.stages[p.clone.stage] ?? p.clone.stage), p.clone.percent),
						color: c.accent,
					}),
				)
				.then(
					id => {
						awaiting.current = id;
						setCurrentId(id);
						showToast(copy.move.moved(to, t.machineName), undefined, 6000);
					},
					(e: Error) => {
						if (awaiting.current === 'moving') awaiting.current = null;
						throw e;
					},
				),
		);
	};
	const focusSidebar = () => {
		setSidebarOpen(true);
		setSidebarFocused(true);
		setTerm(t => ({...t, focused: false}));
	};

	const detail = current && !draft ? snap.details[current.id] : undefined;
	// The new thread's conversation is here, so its stand-in has done its job.
	useEffect(() => {
		if (starting && detail) setStarting(null);
	}, [starting, detail]);
	// The thread whose conversation is drawn.
	const view = draft || waiting !== null ? null : (current ?? starting?.thread ?? null);
	// The thread on screen can also change by itself (a fork or a move that has
	// finished, a thread archived elsewhere). A dialog about it goes with it,
	// before another key can reach it, and so do the new-thread screen's lists
	// when a thread takes its place.
	useLayoutEffect(() => {
		setDialog(now => (ABOUT_THREAD.includes(now) || (view && NEW_THREAD_LISTS.includes(now)) ? null : now));
	}, [place]);
	// What the conversation is waiting on until it arrives: this machine, or
	// another one it is synced from, or one whose connection has dropped.
	const loadingText = (() => {
		if (!view) return '';
		const machine = snap.machines.find(m => m.id === view.machineId);
		if (!machine) throw new Error(`Thread ${view.id} is on machine ${view.machineId}, which isn't among T3's machines`);
		if (machine.local) return copy.connection.loading;
		return machine.online ? copy.connection.syncing(machine.name) : copy.connection.reconnecting(machine.name);
	})();
	// The models T3 offers on the machine of the draft or the thread on screen,
	// which are the ones it can switch to; null until that machine has said.
	const modelMachine = draft ? draft.project.machineId : (current?.machineId ?? null);
	const machineModels = modelMachine === null ? null : modelsOn(snap, modelMachine);
	// The model as T3's list has it: the draft's, or the current thread's.
	const threadModel = current ? (machineModels?.find(m => m.name === current.model && m.providerInstanceId === current.providerInstanceId) ?? null) : null;
	// A draft keeps the model it was given, and a restart brings it back as it
	// was then; T3's list has that model's effort levels as they are now.
	const draftOffer = draft && machineModels?.find(m => m.providerInstanceId === draft.model.providerInstanceId && m.id === draft.model.id);
	const activeModel = draft ? (draftOffer ?? draft.model) : threadModel;
	// The models to choose from, for the model dialog and `/model <name>`.
	const modelsToPick = (): ModelOffer[] => {
		if (modelMachine === null) throw new Error('No thread to set the model of');
		if (!machineModels) throw new Error(copy.newThread.noModelsYet(machineName(modelMachine)));
		return machineModels;
	};
	// What the model and effort dialogs, and /model and /effort typed with a
	// name, change: the draft, or the thread on screen.
	const applyModel = (m: ModelChoice, e: string | null) => {
		if (draft) return updateDraft({model: m, effort: e, autoModel: undefined});
		if (!current) return;
		showToast(copy.model.switched(m.name));
		act(backend.setModel(current.id, m, e));
	};
	const applyEffort = (e: string) => {
		if (draft) return updateDraft({effort: e, autoModel: undefined});
		if (!current || !activeModel) return;
		showToast(copy.effort.set(e));
		act(backend.setModel(current.id, activeModel, e));
	};
	// `/model opus`: the effort carries over as the model dialog carries it.
	// `/model sol high` sets it too.
	const modelByName = (query: string) => {
		const {model: m, effort} = findModelAndEffort(modelsToPick(), query);
		if (effort) return applyModel(m, effort);
		const now = draft ? draft.effort : (current?.effort ?? null);
		const index = activeModel?.efforts.indexOf(now ?? '') ?? -1;
		applyModel(m, effortFor(m.efforts, index < 0 ? {level: null, index: 0} : {level: now, index}));
	};
	// `/effort high`, for a model T3 lists with that level.
	const effortByName = (query: string) => {
		if (!activeModel) throw new Error(current ? `${current.model} isn't in T3's model list, so its effort can't be changed here` : 'No thread to set the effort of');
		if (!activeModel.efforts.length) throw new Error(copy.effort.none(activeModel.name));
		applyEffort(findEffort(activeModel, query));
	};
	// The side chat /btw asked, while its thread is on screen, and what T3
	// reports of it once t3tui follows it.
	const asideOn = aside && !draft && current?.id === aside.parentId ? aside : null;
	const asideNow = asideOn?.threadId && snap.aside?.threadId === asideOn.threadId ? snap.aside : null;
	// What T3 waits on you for: the first request that can be answered takes
	// the place of the input. An approval or a question whose agent session
	// has gone can't be answered by anyone, so it is only mentioned. The side
	// chat's own requests come after the thread's.
	const requests = [...(detail?.requests ?? []), ...(asideNow?.requests ?? [])].filter(
		r => (r.kind !== 'guest' || !putOff.has(r.messageId)) && (r.kind !== 'plan' || !keptPlanning.has(r.planId)) && (!isAsk(r) || current?.status !== 'settled'),
	);
	const mustAnswer = requests.filter(r => !isAsk(r) && ((r.kind !== 'approval' && r.kind !== 'question') || r.live));
	// What the agent needs from you holds nobody up, so it never takes the input from
	// under something you are typing: it takes its place only while that is empty as
	// it comes, or when you go to it. Until then it is in the list, and something to
	// do away from here stays there.
	const asks = requests.filter(isAsk);
	const pops = asks.filter(r => r.ask.some(n => !isErrand(n) && !putAway.has(n.key)));
	const askNow = asks.find(r => r.ask.some(n => n.key === askFirst)) ?? pops.find(r => keyOfRequest(r) === askUp.current) ?? (composer.text.trim() === '' ? pops[0] : undefined);
	const answerable = [...mustAnswer, ...(askNow ? [askNow] : [])];
	const request = current ? (answerable[0] ?? null) : null;
	// What tells one request from another: its kind, its thread and its own id.
	const requestKey = request && keyOfRequest(request);
	useEffect(() => {
		askUp.current = request && isAsk(request) ? requestKey : null;
	}, [requestKey]);
	// One that comes while there is text in the input stays in the list until you
	// go to it, even once you have sent that text: your next words aren't for it.
	const askKeys = asks.flatMap(r => r.ask.map(n => n.key));
	useEffect(() => {
		const unseen = askKeys.filter(k => !asksSeen.current.has(k));
		for (const k of unseen) asksSeen.current.add(k);
		if (unseen.length && composer.text.trim() !== '') setPutAway(s => new Set([...s, ...unseen]));
	}, [askKeys.join('\n')]);
	const asksWaiting = current && !(request && isAsk(request)) ? asks.flatMap(r => r.ask.filter(n => !isErrand(n))).length : 0;
	// A selection in a prompt goes when another request takes its place.
	useEffect(() => setSelection(s => (s?.pane === 'prompt' ? null : s)), [requestKey]);
	const stale = requests.find(r => (r.kind === 'approval' || r.kind === 'question') && !r.live) ?? null;
	const prompting = !!request;
	const promptActive = prompting && !dialog && !term.focused && !sidebarFocused;
	const typing = !dialog && !term.focused && !sidebarFocused && !prompting;
	const working = !!view && (current ? current.status === 'working' : true);
	// Messages waiting behind the running turn are drawn after the conversation, as Claude Code draws them.
	const queued = detail?.queued ?? [];
	const messages = useMemo<Msg[] | null>(
		() => (detail ? (detail.queued.length ? [...detail.messages, ...detail.queued.map((q): Msg => ({kind: 'queued', id: `queued-${q.id}`, text: q.text}))] : detail.messages) : (starting?.messages ?? null)),
		[detail?.messages, detail?.queued, starting],
	);
	// ---------------------------------------------------------------- the desk
	const desk = detail?.desk ?? EMPTY;
	const shelved = current?.status === 'settled';
	const stands = mustAnswer.length > 0;
	const shownDesk = useMemo((): Desk => (shelved ? {...desk, needs: [], secrets: [], needsAre: 'off'} : stands && !desk.needs.length ? {...desk, needsAre: 'off'} : desk), [desk, shelved, stands]);
	const thereYet = !!view && !!detail;
	// A settled thread needs nothing of you, and one with no news either has
	// nothing to put beside its conversation.
	const noNews = newsOff || (shelved && !desk.news.length && !desk.untested.length);
	// The right side is for what the agent has to show: its results, or its last
	// reply whole when that answered you and filed no result with it, when it ended
	// its turn without saying what it needs, and when there are no results. The
	// conversation is there when you ask for it, and while there is nothing else.
	const replied = desk.reply !== null && (!desk.results.length || desk.needsAre === 'unsaid' || (desk.answer !== null && desk.answer.reply !== null && !desk.answer.filed));
	const shows: Side = replied ? 'reply' : desk.results.length ? 'results' : 'conversation';
	const side: Side = dialog === 'find' || noNews ? 'conversation' : ((current && sides.get(current.id)) ?? shows);
	const showSide = (to: Side) => current && setSides(s => new Map(s).set(current.id, to));
	// News up to here had been seen when you came to the thread, and stays so
	// marked until you leave it, so nothing turns grey under your eyes.
	const seenAt = useMemo(() => (current ? seenUpTo(current.id, current.lastWroteAt) : 0), [current?.id]);
	// Leaving a thread, however you do, counts its news as seen, if you were
	// there for more than a moment.
	if (visit.current && visit.current.id === current?.id) newestShown.current = desk.news.reduce((at, n) => Math.max(at, n.at), desk.answer?.at ?? 0);
	const leaveVisit = () => {
		const v = visit.current;
		const until = v && seenOnScreen(v.at, Date.now());
		// No further than the newest news that was there: what the agent said while
		// its machine was out of reach comes later with an earlier time.
		if (v && until !== null) markSeen(v.id, Math.min(until!, newestShown.current));
	};
	useEffect(() => {
		setOnNews(null);
		setLookAt(null);
		setEarlier(false);
		setAllNeeds(false);
		visit.current = current && thereYet && !draft && dialog !== 'done' && dialog !== 'search' ? {id: current.id, at: Date.now()} : null;
		return leaveVisit;
	}, [current?.id, thereYet, !!draft, dialog === 'done' || dialog === 'search']);
	const newsOf = (t: Thread) => {
		const d = snap.details[t.id]?.desk;
		if (!d) return {news: 0, finish: null};
		const from = seenUpTo(t.id, t.lastWroteAt);
		return {news: t.id === visit.current?.id || t.status === 'settled' ? 0 : d.news.filter(n => n.at > from && COUNTED.has(n.kind)).length + (d.answer && d.answer.at > from ? 1 : 0), finish: d.eta?.finish ?? null};
	};
	const newsOn = shownDesk.news.find(n => n.id === onNews) ?? null;
	const needOn = shownDesk.needs.find(n => n.key === onNews) ?? null;
	const resultOn = newsOn && (desk.results.find(r => r.id === newsOn.id) ?? desk.results.find(r => r.place === newsOn.place) ?? null);
	// What the agent wrote just before it told you something: the nearest text
	// above it in the same turn.
	const wroteBefore = (place: string): string | null => {
		const all = detail?.messages ?? [];
		for (let i = all.findIndex(m => m.id === place) - 1; i >= 0; i--) {
			const m = all[i]!;
			if (m.kind === 'assistant') return m.text;
			if (m.kind === 'user' || m.kind === 'turn') return null;
		}
		return null;
	};
	const messageAt = (place: string): string | null => {
		const m = detail?.messages.find(x => x.id === place);
		return m?.kind === 'assistant' ? m.text : null;
	};
	// The reply that ended the turn something was said in, which goes into it most:
	// an agent says what it needs just before it writes that.
	const replyAfter = (place: string): string | null => {
		const all = detail?.messages ?? [];
		let last: string | null = null;
		for (const m of all.slice(all.findIndex(x => x.id === place) + 1)) {
			if (m.kind === 'user' || m.kind === 'turn') break;
			if (m.kind === 'assistant') last = m.text;
		}
		return last;
	};
	const reading = useMemo(() => {
		if (newsOn) return restOf(newsOn, wroteBefore);
		// With no results to show, its latest reply is what there is.
		const place = needOn || (side === 'results' && onNews !== REPLY) ? null : desk.reply;
		const text = needOn ? (replyAfter(needOn.place) ?? wroteBefore(needOn.place)) : place && messageAt(place);
		return text ? {id: needOn?.key ?? place!, title: copy.desk.reply, markdown: text, link: null} : null;
	}, [newsOn, needOn, onNews, side, desk.reply, detail?.messages]);
	// The keys go back to the input, or the prompt in its place, from the
	// terminal or the thread list.
	const takeKeys = () => {
		setTerm(x => ({...x, focused: false}));
		setSidebarFocused(false);
	};
	const goToAsk = (key: string) => {
		if (!asks.some(r => r.ask.some(n => n.key === key))) return showToast(copy.desk.unanswerable);
		setOnNews(key);
		setLookAt(null);
		setAskFirst(key);
		takeKeys();
	};
	const goTo = (id: string | null) => {
		if (id !== null && shownDesk.needs.some(n => n.key === id)) return goToAsk(id);
		// Away from what needs you, its prompt goes too, unless it was up by itself.
		setAskFirst(null);
		setOnNews(id);
		setLookAt(null);
		if (id === null) setScroll(null);
	};
	// ⌥↓ and ⌥↑: down the column from its top, what needs you first and then the
	// news, and back up. Up from the first one goes back to where the thread is.
	const stepNews = (by: 1 | -1) => {
		const order = newsOrder.current;
		const at = onNews === null ? -1 : order.indexOf(onNews);
		if (at + by < 0) return onNews === null ? undefined : goTo(null);
		if (at + by < order.length) return goTo(order[at + by]!);
		if (!earlier) setEarlier(true);
	};
	const foldKey = (r: Pick<Result, 'id'>) => `${current?.id} ${r.id}`;
	const pins = current ? pinsOf(current.id) : [];
	const isFolded = (r: Result, nth: number) => folds.get(foldKey(r)) ?? (nth >= RESULTS_OPEN && !pins.includes(r.id));
	// A new function only when what it says may have changed, for the rows made with it.
	const folded = useMemo(() => isFolded, [folds, current?.id, pins.join(' ')]);
	const setFold = (rs: Result[], to: boolean) => setFolds(f => new Map([...f, ...rs.map(r => [foldKey(r), to] as const)]));
	const allFolded = desk.results.length > 0 && desk.results.every(folded);
	const toggleNews = () => {
		hideNews(!newsOff);
		setNewsOff(!newsOff);
		showToast(newsOff ? copy.desk.shown : copy.desk.hidden);
	};
	const pin = (id: string) => {
		if (!current) return;
		togglePin(current.id, id);
		setKept(n => n + 1);
	};
	// What a click in the news, the results or the line over them does.
	const onDesk = ({do: what, on}: DeskAction) => {
		switch (what) {
			case 'read':
				return goTo(onNews === on ? null : on);
			case 'answer':
				return goToAsk(on);
			case 'moreNeeds':
				return setAllNeeds(true);
			case 'earlier':
				return setEarlier(e => !e);
			case 'fold': {
				const i = desk.results.findIndex(r => r.id === on);
				return i === -1 ? undefined : setFold([desk.results[i]!], !folded(desk.results[i]!, i));
			}
			case 'pin':
				return pin(on);
			case 'foldAll':
				return setFold(desk.results, !allFolded);
			case 'conversation':
			case 'results':
				return showSide(what);
			case 'output':
				return toggleExpanded();
		}
	};

	// ↑ recalls what you sent before in this thread, newest first: its messages
	// as T3 has them, and what was sent in it from t3tui (see history.ts), which
	// adds t3tui's own commands and messages T3 no longer has. A draft has only
	// what you did in it this session, which goes with it into its thread.
	const threadId = draft ? null : (current?.id ?? null);
	const historyPlace = threadId ? (sentFrom.current.get(threadId) ?? threadId) : (draft?.id ?? starting?.draftId ?? NOWHERE);
	const [sends, setSends] = useState(0);
	const sent = useMemo(() => {
		const here = (detail?.messages ?? []).flatMap(m => (m.kind === 'user' ? [{text: m.text, at: m.at}] : []));
		const texts = [...(threadId ? sentIn(threadId) : []), ...here].sort((a, b) => a.at - b.at).map(e => e.text);
		// A message sent more than once is recalled once, at its latest place.
		return texts.filter((t, i) => texts.indexOf(t, i + 1) === -1);
	}, [detail?.messages, threadId, sends]);
	useEffect(() => composer.setHistory(historyPlace, sent), [historyPlace, sent]);
	const remember = (text: string) => {
		if (!threadId) return;
		recordSent(text, threadId);
		setSends(n => n + 1);
	};

	// The agent's own commands for the thread on screen (or the draft's model and folder).
	const agentCommands = draft
		? backend.agentCommands(draft.project.machineId, draft.model.providerInstanceId, draft.project.root)
		: current
			? backend.agentCommands(current.machineId, current.providerInstanceId, current.cwd)
			: [];
	// Only one of each opposite pair applies to the thread on screen, and the
	// new-thread screen has no thread yet for the commands that act on one.
	const hiddenCommands = new Set(
		draft || waiting !== null
			? ['/new', '/btw', '/clear', '/compact', '/continue', '/feedback', '/fork', '/move', '/rename', '/rewind', '/settle', '/force-settle', '/unsettle', '/kick', '/unkick', '/stop', '/terminal']
			: [
					...(current?.status === 'settled' ? ['/kick', '/unkick', '/settle', '/force-settle'] : [current?.shelved ? '/kick' : '/unkick', '/unsettle']),
					// Feedback goes to Anthropic, about a Claude thread.
					...(current?.provider !== 'claude' ? ['/feedback'] : []),
				],
	);
	const slashItems = typing ? slashMatches(composer.value, agentCommands, hiddenCommands) : [];

	// The thread a draft will become, for the header and the statusline.
	const pseudo: Thread | null = draft
		? {
				id: 'draft',
				machineId: draft.project.machineId,
				machineName: draft.project.machineName,
				projectId: draft.project.id,
				projectName: draft.project.name,
				title: copy.sidebar.draft,
				provider: draft.model.provider,
				providerInstanceId: draft.model.providerInstanceId,
				runId: null,
				model: draft.model.name,
				modelId: draft.model.id,
				effort: draft.effort,
				mode: draft.mode,
				modeWaits: false,
				status: 'attention',
				reason: 'new',
				asking: 0,
				needs: 0,
				clear: false,
				answered: false,
				shelved: false,
				updatedAt: 0,
				lastWroteAt: null,
				startedAt: null,
				branch: draft.worktree ? 'new worktree' : null,
				worktree: null,
				cwd: draft.project.root,
				pr: null,
			}
		: null;

	// /btw: a side chat of the thread answers the question in a box above the
	// input, while the thread carries on. A new question takes the place of
	// the side chat on screen.
	const startAside = (t: Thread, question: string) => {
		closeAside();
		const ask = ++asideAsk.current;
		setAside({parentId: t.id, question, threadId: null, startedAt: Date.now()});
		setAsideScroll(0);
		act(
			backend.askAside(t.id, question).then(
				threadId => {
					if (ask !== asideAsk.current) return backend.stop(threadId);
					setAside(a => a && {...a, threadId});
					backend.followAside({threadId, parentId: t.id});
				},
				(e: Error) => {
					if (ask === asideAsk.current) setAside(null);
					// The question goes back where it was typed, so it is never lost.
					if (!composer.value) composer.set(`/btw ${question}`);
					throw e;
				},
			),
		);
	};
	// Esc, or another question: the box goes, and a side chat still answering
	// stops, as Claude Code's side question does. One T3 hasn't made yet is
	// stopped as it arrives (startAside).
	const closeAside = () => {
		if (!aside) return;
		asideAsk.current++;
		setAside(null);
		if (!aside.threadId) return;
		backend.followAside(null);
		if (snap.aside?.threadId === aside.threadId && snap.aside.working) act(backend.stop(aside.threadId).then(() => showToast(copy.aside.stopped)));
	};

	const runSlash = (item: SlashItem): void => {
		composer.set('');
		setSlashSel(0);
		// The agent's own commands and skills go to it as the message.
		if (item.agent) return submit(item.name);
		switch (item.name) {
			case '/kick':
				if (current && !current.shelved) toggleShelve(current);
				return;
			case '/unkick':
				if (current?.shelved) toggleShelve(current);
				return;
			case '/new':
			case '/clear':
				return openNew();
			case '/resume':
				return setDialog('search');
			case '/terminal':
				return toggleTerminal(false);
			case '/usage':
				return setDialog('usage');
			case '/login':
				return setDialog('logins');
			case '/effort':
				// A model T3 no longer offers can't have its effort changed.
				if (!activeModel) return current ? showToast(`${current.model} isn't in T3's model list, so its effort can't be changed here`, c.err) : undefined;
				if (!activeModel.efforts.length) return showToast(copy.effort.none(activeModel.name));
				return setDialog('effort');
			case '/model':
				if (modelMachine === null) return;
				return machineModels ? setDialog('model') : showToast(copy.newThread.noModelsYet(machineName(modelMachine)), c.err);
			case '/rewind':
				return current && !draft ? setDialog('rewind') : undefined;
			case '/settle':
				if (current && current.status !== 'settled') toggleSettle(current);
				return;
			// Settles without checking whether the thread is finished.
			case '/force-settle':
				if (current && current.status !== 'settled') quickSettle(current);
				return;
			case '/unsettle':
				if (current?.status === 'settled') toggleSettle(current);
				return;
			case '/rename':
				composer.set('/rename ');
				return showToast(copy.toasts.renameHow);
			case '/btw':
				composer.set('/btw ');
				return showToast(copy.toasts.btwHow);
			case '/stop':
				if (current) act(backend.stop(current.id).then(() => showToast(copy.toasts.stopped)));
				return;
			case '/continue':
				if (!current) return;
				// To the end of the conversation, where the turn carries on.
				setScroll(null);
				act(backend.continueThread(current.id));
				return;
			case '/compact':
				return compact('/compact', null);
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
			case '/move': {
				if (!current) return;
				const ask = ++moveAsk.current;
				setMoveList({state: 'asking'});
				setDialog('move');
				backend.moveTargets(current.id).then(
					targets => ask === moveAsk.current && setMoveList({state: 'done', targets}),
					(e: Error) => ask === moveAsk.current && setMoveList({state: 'error', message: e.message}),
				);
				return;
			}
			case '/settings':
				return openSettings();
			case '/update':
				return runUpdate();
			case '/help':
				return setHelp(true);
			case '/exit':
				return exit();
		}
	};

	// A message T3 refused goes back where it was typed, so it is never lost.
	const refused = (key: string, text: string) => (e: Error) => {
		if (placeNow.current === key && !composer.value) composer.set(text);
		else if (!typed.current.get(key)) typed.current.set(key, text);
		throw new Error(copy.composer.refused(e.message));
	};

	// /compact, and /compact with a message to send once the conversation is
	// compacted. T3 compacts, whichever agent the thread is on, for a message of
	// exactly /compact, so the two go separately, in the order T3 Code's client
	// sends them when it compacts a thread before a message: T3 has the /compact
	// first, and the message goes behind it.
	const compact = (typed: string, then: string | null): void => {
		const keep = (why: string) => {
			composer.set(typed);
			showToast(why, c.err);
		};
		if (draft || waiting !== null) return keep(copy.compact.newThread);
		if (!current) {
			composer.set(typed);
			return showToast(copy.connection.starting);
		}
		// The agent would be sent another of t3tui's commands as words, or run
		// its own of that name.
		const name = then?.split(/\s/)[0];
		if (then !== '/continue' && copy.slash.commands.some(cmd => cmd.name === name)) return keep(copy.compact.cantFollow(name!));
		const threadId = current.id;
		setScroll(null);
		const compacting = backend.send(threadId, '/compact', []).catch(refused(threadId, typed));
		if (then === null) return void act(compacting);
		// The turn that ran last is then the compaction, which leaves /continue
		// nothing to carry on, so the agent is asked to.
		const message = then === '/continue' ? CONTINUE_TEXT : then;
		// Refused once the /compact is in, only the message goes back.
		act(compacting.then(() => backend.sendLast(threadId, message, imagesIn(message)).catch(refused(threadId, message))));
	};

	const submit = (text: string): void => {
		const compacts = /^\/compact(?:\s+([^]+))?$/.exec(text.trim());
		if (compacts) return compact(text, compacts[1] ?? null);
		const name = text.trim().split(' ')[0]!;
		const rest = text.trim().slice(name.length).trim();
		if (name === '/rename' && rest && current && !draft) {
			showToast(copy.toasts.renamed(rest));
			act(backend.rename(current.id, rest));
			return;
		}
		if ((name === '/new' || name === '/clear') && rest) return openNewWith(rest);
		if (name === '/btw' && rest && current && !draft) return startAside(current, rest);
		if (name === '/feedback' && rest && current?.provider === 'claude' && !draft) {
			feedback(current, rest);
			return;
		}
		if ((name === '/model' || name === '/effort') && rest && (draft || current)) {
			try {
				return name === '/model' ? modelByName(rest) : effortByName(rest);
			} catch (e) {
				// A name T3 has no model or level for: what you typed stays, to fix.
				composer.set(text);
				return showToast((e as Error).message, c.err);
			}
		}
		const own = copy.slash.commands.find(cmd => cmd.name === name);
		if (own && !rest) return runSlash({...own, agent: false});
		if (draft && pseudo) {
			let d = draft;
			// A draft can outlive a sign-in or a quota window. Check the latest
			// snapshot before the first send, without retrying a submitted turn.
			if (draft.autoModel) {
				const project = snap.projects.find(p => p.id === draft.project.id && p.machineId === draft.project.machineId) ?? draft.project;
				if (unavailable(draftOffer, draft.effort, project)) {
					const settings = settingsOrNull();
					const pick = settings && draftModel(project, lastThread(), settings);
					if (!pick) return composer.set(text);
					d = {...draft, project, ...pick};
				}
			}
			const now = Date.now();
			// Sent, so it is a draft no longer.
			typed.current.delete(d.id);
			setDrafts(ds => ds.filter(x => x.id !== d.id));
			setOpenDraftId(null);
			// The message and the spinner show now; T3's thread takes their place when it arrives.
			setStarting({draftId: d.id, thread: {...pseudo, provider: d.model.provider, providerInstanceId: d.model.providerInstanceId, model: d.model.name, modelId: d.model.id, effort: d.effort, id: 'starting', title: text.split('\n')[0]!.slice(0, 80), status: 'working', reason: null, startedAt: now, updatedAt: now, lastWroteAt: now}, messages: [{kind: 'user', id: 'starting', text, at: now}]});
			awaiting.current = 'starting';
			setCurrentId(null);
			act(
				backend
					.createThread({projectId: d.project.id, model: d.model, effort: d.effort, worktree: d.worktree, mode: d.mode, text, images: imagesIn(text)})
					.then(id => {
						sentFrom.current.set(id, d.id);
						awaiting.current = id;
						setCurrentId(id);
					})
					.catch((e: Error) => {
						// T3 made no thread, so the draft is back with its message: on
						// the new-thread screen if you were still waiting for the
						// thread, otherwise in Needs attention.
						const awaited = awaiting.current === 'starting';
						if (awaited) awaiting.current = null;
						setStarting(null);
						typed.current.set(d.id, text);
						setDrafts(ds => [d, ...ds]);
						if (!awaited || placeNow.current !== NOWHERE || waitingNow.current !== null) throw new Error(copy.composer.refusedKept(e.message));
						setOpenDraftId(d.id);
						composer.set(text);
						throw new Error(copy.composer.refused(e.message));
					}),
			);
			return;
		}
		if (!current) {
			// No thread to send to yet (a new one is still being made): keep the text.
			composer.set(text);
			return showToast(waiting ?? copy.connection.starting);
		}
		setScroll(null);
		act(sendTo(current.id, text));
	};
	// A message goes with the images whose labels are in it. If T3 refuses it,
	// the text goes back, and its labels still have their images.
	const sendTo = (threadId: string, text: string) => backend.send(threadId, text, imagesIn(text)).catch(refused(threadId, text));

	// Ctrl+V, as in Claude Code: the image on the clipboard goes in at the
	// cursor as its label. Reading it takes a moment; if you have gone to
	// another thread by then, it goes at the end of what you typed there.
	const pasteImage = () => {
		const into = place;
		act(
			readClipboardImage().then(found => {
				if (!found) return composer.setNotice(copy.composer.noImage);
				const image = keepImage(found);
				if (placeNow.current === into) return composer.attachImage(image);
				const there = typed.current.get(into) ?? '';
				typed.current.set(into, `${there}${there && !/\s$/.test(there) ? ' ' : ''}${image.label} `);
			}),
		);
	};

	// ⌘⇧V in the t3tui app: the text on the clipboard goes in at the cursor as
	// it is, however long, where a paste (⌘V) would fold a long one into a
	// placeholder. Like Ctrl+V, if you have gone to another thread by the time
	// it is read, it goes at the end of what you typed there.
	const pasteWhole = () => {
		const into = place;
		act(
			readClipboardText().then(found => {
				if (!found) return composer.setNotice(copy.composer.noText);
				if (placeNow.current === into) return composer.paste(found, true);
				typed.current.set(into, (typed.current.get(into) ?? '') + cleanPaste(found));
			}),
		);
	};

	// ↑ on a queued message, as in Claude Code: every queued message comes out
	// of the queue and into the input, above whatever you had typed.
	const pullQueue = () => {
		if (!current || !queued.length) return;
		composer.set([...queued.map(q => q.text), composer.text].filter(Boolean).join('\n'));
		act(backend.cancelQueued(current.id));
	};

	const cycleMode = () => {
		const now = draft ? draft.mode : (current?.mode ?? 'auto');
		const next = MODES[(MODES.indexOf(now) + 1) % MODES.length]!;
		if (draft) return updateDraft({mode: next});
		if (current) act(backend.setMode(current.id, next));
	};

	// Ctrl+C or Ctrl+D: the first press says how to quit, and the same key
	// again within the double-press time does it. Agents carry on in T3 either way.
	const pressExit = (name: string) => {
		const now = Date.now();
		if (exitKey === name && now - lastExit.current <= DOUBLE_PRESS_MS) return exit();
		lastExit.current = now;
		setExitKey(name);
		later(DOUBLE_PRESS_MS, () => setExitKey(k => (Date.now() - lastExit.current >= DOUBLE_PRESS_MS ? null : k)));
	};
	// The first Ctrl+C also backs out of what is open: a dialog closes, and
	// text in the input is cleared (ctrl+z brings it back). It never interrupts
	// the agent, which Esc does: quitting t3tui leaves agents running.
	useInterrupt(() => {
		if (settleFlow) endSettle();
		else if (dialog) setDialog(null);
		else if (typing && composer.value) composer.clear(true);
		setHelp(false);
		pressExit('Ctrl-C');
	});

	// t3tui's own shortcuts, thread stepping and scrolling. Each shortcut does
	// one thing wherever it is pressed: in the input, in a prompt, in the
	// terminal or with a dialog open (see useChords below). One that opens a
	// dialog closes it again. `editing` is true where ⌥B and ⌥F are wanted as
	// text keys: Terminal.app sends them for ⌥← and ⌥→.
	const toggleDialog = (d: Exclude<Dialog, null>) => setDialog(now => (now === d ? null : d));
	const globalChord = (input: string, key: Key, editing = false): boolean => {
		if (isChord(key)) {
			const letter = input.toLowerCase();
			// Where shortcuts are ⌥ keys, ⌥B and ⌥F are also what the terminal
			// sends for ⌥← and ⌥→. While there is text to move through they are
			// those, and they are the shortcuts (thread list, Search) only on an
			// empty input. In the t3tui app ⌘B and ⌘F are shortcuts everywhere.
			// ⌥⇧F (finding in the thread) is not one of those, so it works with
			// text in the input too.
			if (editing && !key.super && !key.shift && (letter === 'b' || letter === 'f')) return false;
			if (/^[1-9]$/.test(letter)) {
				openNumbered(Number(letter));
				return true;
			}
			switch (letter) {
				// With Shift (⌘⇧F), finding text in the thread on screen instead
				// of searching every thread. It opens empty each time.
				case 'f':
					if (!key.shift) toggleDialog('search');
					else if (dialog === 'find') setDialog(null);
					else if (current && !draft) {
						findLine.setValue('');
						setFindAt(null);
						// The text to find is in the conversation, where it leaves you.
						showSide('conversation');
						setDialog('find');
					}
					return true;
				case 'c':
					if (selection) copySelection(selection);
					return true;
				case 'k':
					if (current && !draft) toggleShelve(current);
					else showToast(copy.newThread.notStarted.kick);
					return true;
				case 's':
					if (current && !draft) toggleSettle(current);
					else showToast(copy.newThread.notStarted.settle);
					return true;
				case 'n':
					setDialog(null);
					openNew();
					return true;
				// The machine, the project, the worktree and the model of a new
				// thread, in the order the new-thread screen lists them. In a
				// thread the first three only say so: ⌘N is what starts a new one.
				case 'e':
					if (view) return showToast(copy.newThread.onlyThere('e')), true;
					toggleDialog('machine');
					return true;
				// A machine that isn't there yet has no projects to choose from.
				case 'p':
					if (view || waiting !== null) return showToast(waiting ?? copy.newThread.onlyThere('p')), true;
					setListMachine(machineInUse());
					toggleDialog('project');
					return true;
				case 'w':
					if (draft?.project.scratch) showToast(copy.newThread.noWorktree);
					else if (draft) updateDraft({worktree: !draft.worktree});
					else showToast(waiting ?? copy.newThread.onlyThere('w'));
					return true;
				case 'm':
					if (modelMachine === null) return true;
					if (machineModels || dialog === 'model') toggleDialog('model');
					else showToast(copy.newThread.noModelsYet(machineName(modelMachine)), c.err);
					return true;
				// With Shift (⌘⇧T), the terminal on this machine instead of the thread's.
				case 't':
					setDialog(null);
					setSidebarFocused(false);
					toggleTerminal(key.shift);
					return true;
				// Shows and hides the thread list, and nothing else: the keys stay
				// where they were. ⌘1 to ⌘9 are how you move in it from here.
				case 'b':
					setSidebarOpen(open => !open);
					setSidebarFocused(false);
					return true;
				case 'u':
					toggleDialog('usage');
					return true;
				case 'l':
					toggleDialog('logins');
					return true;
				case 'o':
					toggleExpanded();
					return true;
				// What is beside the news: the results, or the conversation. With
				// Shift, the news itself, which gives the conversation the whole width.
				case 'j':
					if (!view) return true;
					if (key.shift) toggleNews();
					else if (newsOff) toggleNews();
					else showSide(side !== 'conversation' ? 'conversation' : shows === 'conversation' ? 'results' : shows);
					return true;
			}
		}
		if (key.shift && key.tab) return cycleMode(), true;
		if (key.meta && !key.shift && (key.upArrow || key.downArrow)) {
			if (!view || dialog) return false;
			if (!newsOff) return stepNews(key.upArrow ? -1 : 1), true;
			// With the news hidden there is still a question to go to.
			const first = shownDesk.needs[0];
			return key.downArrow && first ? (goToAsk(first.key), true) : false;
		}
		if (key.shift && key.upArrow) return moveThread(-1), true;
		if (key.shift && key.downArrow) return moveThread(1), true;
		if (key.pageUp || key.pageDown) {
			const by = key.pageUp ? -1 : 1;
			// The rest of a message, when there is more of it than shows, or else the
			// results: a page is what that pane holds, less a row or two to carry on from.
			const more = (p: PaneHandle | null) => p !== null && p.line(p.rect().height) !== undefined;
			const beside = more(panes.reading.current) ? panes.reading.current : panes.results.current;
			if (beside) beside.scroll!(by * Math.max(1, beside.rect().height - 2));
			else scrollBy(by * Math.max(3, H - 12));
			return true;
		}
		return false;
	};

	useChords((input, key) => {
		// While a thread is being settled no shortcut acts here: the panel on
		// screen takes every key, ⌘S included (a second ⌘S settles the thread
		// without waiting for the check), and nothing moves out from under it.
		if (settleFlow) return false;
		// On the search screen, kick and settle act on the thread highlighted there.
		if (dialog === 'search' && (input.toLowerCase() === 'k' || input.toLowerCase() === 's')) return false;
		return globalChord(input, key, true);
	});

	useKeys(
		(input, key) => {
			if (help) {
				setHelp(false);
				if (key.escape) escClosed.current = Date.now();
				if (key.escape || input === '?') return;
			}
			// Claude Code's key for showing tool output in full.
			if (isCtrl(input, key, 'o')) return toggleExpanded();
			if (globalChord(input, key, !sidebarFocused && !!composer.value)) return;
			// ⌘⇧V, which only the t3tui app's window can send. Into the focused
			// thread list it goes to the input, as a paste does.
			if (key.super && key.shift && input === 'v') {
				if (sidebarFocused) {
					setSidebarFocused(false);
					if (prompting) return;
				}
				return pasteWhole();
			}
			// The focused thread list has no letter keys of its own: settling,
			// kicking and a new thread are ⌘ keys everywhere. Anything typed goes
			// back to the input and lands there, so text typed without noticing
			// that the list has the keys isn't lost. A thread waiting on you takes
			// the keys instead, and its prompt drops them until you stop typing.
			if (sidebarFocused) {
				if (key.upArrow) return moveThread(-1);
				if (key.downArrow) return moveThread(1);
				if (key.escape) escClosed.current = Date.now();
				if (key.rightArrow || key.return || key.escape) return setSidebarFocused(false);
				if (!isText(input, key)) return;
				setSidebarFocused(false);
				if (prompting) return;
			}
			if (key.escape) {
				const now = Date.now();
				// An Esc soon after one that closed a dialog, a prompt, the command
				// menu or the like carries on that reach for Esc, so it neither
				// interrupts the agent nor counts towards Esc Esc. Each one starts
				// the wait again.
				if (now - Math.max(escClosed.current, escapeTakenAt()) <= DOUBLE_PRESS_MS) {
					escClosed.current = now;
					return;
				}
				if (slashItems.length) {
					escClosed.current = now;
					return composer.clear(false);
				}
				if (asideOn) {
					escClosed.current = now;
					return closeAside();
				}
				if (working && current) {
					// So does an Esc that interrupts: T3 starts your queued message the
					// moment the turn stops, and a second Esc in the same reach would
					// stop that message's turn before the agent answered it (or, a
					// moment earlier, pull the message back out of the queue).
					escClosed.current = now;
					showToast(copy.toasts.interrupted);
					act(backend.interrupt(current.id));
					return;
				}
				// Nothing is running, so anything still queued can only be edited.
				if (queued.length) return pullQueue();
				if (key.meta || now - lastEsc.current <= DOUBLE_PRESS_MS) {
					lastEsc.current = 0;
					setToast(null);
					if (composer.value) return composer.clear(true);
					// With no thread to go back to, the new-thread screen is where you stay.
					if (draft || waiting !== null) return opened ? leaveNew(opened) : undefined;
					if (current) setDialog('rewind');
					return;
				}
				lastEsc.current = now;
				if (composer.value) showToast(copy.composer.escAgain, undefined, DOUBLE_PRESS_MS);
				return;
			}
			if (slashItems.length) {
				if (key.upArrow) return setSlashSel(s => Math.max(0, s - 1));
				if (key.downArrow) return setSlashSel(s => Math.min(slashItems.length - 1, s + 1));
				const item = slashItems[Math.min(slashSel, slashItems.length - 1)]!;
				if (key.tab) return composer.set(item.name + ' ');
				if (key.return && !key.shift && !key.meta) return runSlash(item);
			}
			if (!composer.value) {
				if (input === '?') return setHelp(true);
				// ← on an empty input goes to the thread list, as Claude Code's goes to its agents.
				if (key.leftArrow && !key.meta && !key.ctrl) return focusSidebar();
				if (isCtrl(input, key, 'd')) return pressExit('Ctrl-D');
			}
			// ↑ from the first line reaches for the queue before the history.
			const up = (key.upArrow && !key.shift) || isCtrl(input, key, 'p');
			if (up && queued.length && !composer.value.slice(0, composer.cursor).includes('\n')) return pullQueue();
			if (isCtrl(input, key, 'v')) return pasteImage();
			const r = composer.handle(input, key);
			if (r.type === 'handled') setSlashSel(0);
			if (r.type === 'submit') {
				remember(r.text);
				submit(r.text);
			}
		},
		0,
		true,
		false,
		text => {
			// A paste into the focused thread list goes to the input, as typing does.
			if (sidebarFocused) {
				setSidebarFocused(false);
				if (prompting) return;
			} else if (!typing) return;
			composer.paste(text);
			setSlashSel(0);
		},
	);

	// ---------------------------------------------------------------- layout
	// Claude Code's arrangement: the conversation; a line above the input with
	// notices on the left and the effort on the right; the input between two
	// rules; then the statusline and the mode line, which are always there. A
	// dialog takes the place of the input and the line above it. A prompt takes
	// the input's place and keeps that line, so what t3tui has to say while the
	// prompt waits (a link that wouldn't open, an answer T3 refused) is said.
	// The shortcuts (?) open between the input and the statusline.
	const footerH = (help ? HELP_ROWS : 0) + STATUS_HEIGHT + 1;
	const mainH = H - footerH;
	const sideW = sidebarOpen ? Math.max(30, Math.min(42, Math.round(W * 0.26))) : 0;
	const mainW = sidebarOpen ? W - sideW - 1 : W;
	// The machine t3tui runs on, where a client terminal opens.
	const localMachine = snap.machines.find(m => m.local)!;
	const termKind = term.client ? 'client' : term.command && term.command === current?.id ? 'command' : 'shell';
	const searching = dialog === 'search';
	const allDone = dialog === 'done' && current && doneFor === current.id;
	// The page is about the open thread: once another is open (a fork, say) or
	// none is, it goes.
	useEffect(() => {
		if (dialog === 'done' && !allDone) setDialog(null);
	}, [dialog, allDone]);
	// The search screen and the all-done page take the whole pane.
	const wholePane = searching || allDone;
	const termH = term.open && current && !draft && !wholePane ? Math.max(8, Math.min(16, Math.floor(mainH * 0.4))) : 0;
	const colH = mainH - termH;
	const attentionCount = snap.threads.filter(t => sectionOf(t) === 'attention').length;
	const dialogSize = {width: mainW, height: Math.max(10, colH - 4)};
	// The input never takes more than about half the window.
	const inputRows = Math.max(3, Math.floor(colH / 2) - 4);
	// The side chat's box (/btw) sits between the conversation and the input,
	// and shows at most about half of the column; the wheel over it scrolls
	// the rest of a longer answer into view.
	const asideShown = asideOn && !wholePane ? asideOn : null;
	const asideList = useMemo(
		() => (asideShown ? asideRows(asideShown.question, asideNow?.messages ?? null, current?.provider === 'claude', mainW - ASIDE_INSET, expanded, new Date().toDateString(), snap.outputs) : []),
		[asideShown?.question, asideNow?.messages, current?.provider, mainW, expanded, snap.outputs],
	);
	useEffect(() => selectionGone('aside'), [asideList]);
	const asideH = Math.max(3, Math.floor(colH / 2) - 6);
	const asideEnd = Math.max(0, asideList.length - asideH);
	const scrollAside = (rows: number) => setAsideScroll(s => Math.max(0, Math.min(Math.min(s, asideEnd) + rows, asideEnd)));

	// The wheel scrolls whatever is under the pointer: the thread list, the
	// terminal pane, or (anywhere else) the conversation.
	wheel.current = w => {
		// The Usage view covers the whole window and takes no mouse input.
		if (dialog === 'usage') return;
		// What the menu was about moves away under it.
		setMenu(null);
		if (sidebarOpen && w.x <= sideW) {
			const {offset, max} = sideLayout.current;
			if (w.x < sideW && max) setSideScroll(s => Math.max(0, Math.min((s ?? offset) + w.delta * WHEEL_LINES, max)));
			return;
		}
		if (termH && current && w.y >= colH && w.y < colH + termH) {
			// The pane's first row is its title; the shell starts below it.
			if (w.y > colH) wheelTerminal(current.id, termKind, w.delta, w.x - (W - mainW), w.y - colH - 1);
			return;
		}
		for (const name of SCROLLED) {
			const r = panes[name].current?.rect();
			if (r && w.x >= r.x && w.x < r.x + r.width && w.y >= r.y && w.y < r.y + r.height) return panes[name].current!.scroll!(w.delta * WHEEL_LINES);
		}
		const box = panes.aside.current?.rect();
		if (box && w.x >= box.x && w.x < box.x + box.width && w.y >= box.y && w.y < box.y + box.height) return scrollAside(w.delta * WHEEL_LINES);
		// Not from under the results, which are there instead of it.
		if (current && !draft && !wholePane && side === 'conversation') scrollBy(w.delta * WHEEL_LINES);
	};
	// A click on a link in the conversation or in a prompt opens it. T3 has its agents link
	// files by their path on the thread's machine: one on this machine opens as
	// it is, and one on another machine is fetched through T3 and opened as a copy.
	// A link to a thread opens that thread here, on whichever machine it is.
	// A dialog (Logins' sign-in page) links only web addresses, and can be
	// open with no thread: `t` is null then. Files and assets are fetched
	// through the thread whose conversation or prompt links them.
	const openLink = (t: Thread | null, raw: string) => {
		const own = deskAction(raw);
		if (own) return onDesk(own);
		const target = linkTarget(raw);
		if (!target) return;
		const thread = () => {
			if (!t) throw new Error(`openLink: a link to a ${target.kind} with no thread open (${raw})`);
			return t;
		};
		if (target.kind === 'url') return act(openOnThisMachine(target.url).then(() => showToast(copy.links.openedUrl(target.url))));
		if (target.kind === 'thread')
			return act(
				(async () => {
					const id = backend.threadOfLink(target.link);
					// Open in the backend first: a thread that is listed only while
					// it is open has to be in the snapshot by the time it is selected.
					backend.openThread(id);
					select(id);
				})(),
			);
		// A page an agent rendered, an image a tool returned, an attachment:
		// always a copy fetched through T3, from whichever machine has it.
		if (target.kind === 'asset') {
			const {asset} = target;
			return act(
				backend.fetchAsset(thread().id, asset).then(async file => {
					await openOnThisMachine(file.path);
					showToast(file.copiedFrom ? copy.links.openedCopy(asset.name, file.copiedFrom) : copy.links.opened(asset.name));
				}),
			);
		}
		const name = basename(target.path);
		act(
			backend.localFile(thread().id, target.path).then(async file => {
				await openOnThisMachine(file.path);
				showToast(file.copiedFrom ? copy.links.openedCopy(name, file.copiedFrom) : copy.links.opened(name));
			}),
		);
	};
	const below = scroll === null ? 0 : overflow - Math.min(scroll, overflow);

	const notice = updating
		? {text: updating, color: c.accent}
		: toast
			? toast
			: composer.notice
			? {text: composer.notice, color: c.warn}
			: snap.connection.state !== 'ready' && snap.connection.detail
				? {text: copy.connection.failed(snap.connection.detail), color: c.err}
				: sidebarFocused
					? {text: copy.sidebar.focusHint, color: c.accent}
					: detail?.problem
						? {text: detail.problem, color: c.err}
						: asideNow?.problem
						? {text: asideNow.problem, color: c.err}
						: stale && !prompting
							? {text: stale.kind === 'approval' ? copy.approval.ended : copy.question.ended, color: c.warn}
							: asksWaiting && !prompting
								? {text: copy.desk.waitingBelow(asksWaiting), color: c.attention}
							: {text: '', color: c.muted};
	const effort = draft ? draft.effort : (view?.effort ?? null);
	// Scrolled back, the right of this line says how much is below instead. The
	// effort and how to change it are for the input, so not said over a prompt.
	const rightText = below ? copy.scroll.below(below) : effort && !prompting ? `${g.attention} ${effort} ${g.dot} ${copy.composer.effortHint}` : '';
	const mode = draft ? draft.mode : (view?.mode ?? null);
	const style = mode ? modeLook(mode) : null;
	const modeText = style ? style.text : '';
	// A mode that waits for the agent to finish says so, in place of how to cycle.
	const waits = view?.modeWaits ? ` ${copy.modeWaits}` : '';
	// With the side chat's box open, Esc closes that first, as the box says.
	const modeHint = working && current && !asideShown && !allDone && !(request?.kind === 'question' && request.dismissible) ? `${waits} ${g.dot} ${copy.interrupt}` : waits || (style?.hint ? ` ${copy.modeHint}` : '');
	const threadsHint = !working && !composer.value && !sidebarFocused ? ` ${g.dot} ${copy.threadsHint}` : '';
	const badge = !sidebarOpen && attentionCount ? `${g.attention} ${copy.badge.attention(attentionCount)} · ${MOD}+b` : '';
	// A newer build is out: said at the right of the bottom line until /update.
	const updateNote = update.available ? copy.update.note : '';
	// An agent signed out on a machine t3tui is connected to: said there too,
	// first, until it is signed in again (⌘L, /login).
	const loginNote = loginWarning(snap);
	// And one that runs out within a week.
	const endingNote = endingWarning(snap, Date.now());
	const rightNotes = [loginNote, endingNote, updateNote, badge].filter(Boolean);
	const bottomRight = rightNotes.reduce((n, t) => n + t.length, 0) + 2 * Math.max(0, rightNotes.length - 1);

	const placeholder = draft || waiting !== null ? copy.newThread.placeholder : queued.length ? copy.composer.queued : current?.shelved ? copy.composer.placeholderShelved : copy.composer.placeholder;

	const shown = pseudo ?? view;
	// The pane under a cell of the screen and the cell of its content there.
	// With `within`, the nearest cell of that pane, for a drag that has left it.
	const cellAt = (x: number, y: number, within?: PaneName): {pane: PaneName; cell: Cell} | null => {
		for (const pane of within ? [within] : (['dialog', 'composer', 'prompt', 'aside', 'terminal', 'news', 'lists', 'side', 'reading', 'results', 'conversation'] as const)) {
			const handle = panes[pane].current;
			if (!handle) continue;
			const r = handle.rect();
			const inside = x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
			if (!inside && !within) continue;
			const col = Math.max(0, Math.min(r.width - 1, x - r.x));
			const row = Math.max(0, Math.min(r.height - 1, y - r.y));
			return {pane, cell: {row: row + handle.top(), col}};
		}
		return null;
	};
	// What a selection covers as its pane's rows are now, and the text there.
	const rangeIn = (s: Omit<Selected, 'text'>) => {
		const handle = panes[s.pane].current;
		return handle && rangeOf(s.anchor, s.head, s.unit, s.block, handle.line);
	};
	const textIn = (s: Omit<Selected, 'text'>) => {
		const handle = panes[s.pane].current;
		const range = rangeIn(s);
		return handle && range ? textOf(range, handle.line) : '';
	};
	const selectText = (s: Omit<Selected, 'text'>) => setSelection({...s, text: textIn(s)});
	// ⌘C, as in Terminal.app: the selection is copied and stays. A selection of
	// nothing but blank space copies nothing.
	const copySelection = (s: Selected) => {
		const text = textIn(s);
		if (text.trim()) act(copyToClipboard(text));
	};

	// How many rows the pointer is past a pane's top (negative) or bottom. A
	// terminal reports no pointer beyond its own window, so where a pane
	// reaches the window's edge, its outermost row stands for beyond it.
	const pastEdge = (handle: PaneHandle, y: number) => {
		const r = handle.rect();
		const first = r.y === 0 ? 1 : r.y;
		const last = r.y + r.height === H ? r.y + r.height - 2 : r.y + r.height - 1;
		return y < first ? y - first : y > last ? y - last : 0;
	};
	const stopDragScroll = () => {
		if (dragScroll.current) clearInterval(dragScroll.current);
		dragScroll.current = null;
	};
	useEffect(() => stopDragScroll, []);
	// A drag held past the top or bottom of its pane scrolls it, faster the
	// further past it is, and the selection follows, as in Terminal.app.
	const dragScrollTick = () => {
		const h = held.current;
		const handle = h?.making && panes[h.making.pane].current;
		const past = handle?.scroll ? pastEdge(handle, h!.pointer.y) : 0;
		if (!h?.making || !h.dragged || !handle?.scroll || !past) return stopDragScroll();
		handle.scroll(past);
		selectText({...h.making, head: cellAt(h.pointer.x, h.pointer.y, h.making.pane)!.cell});
	};
	// A press drops the selection there was, and a double or triple click
	// selects the word or line it is on at once; Shift-click carries the
	// selection on to where it lands. Moving with the button held selects in
	// the pane the press was in, by what the press selected: characters (or a
	// rectangle with ⌥), words or lines. What is selected stays when the button
	// comes up, for ⌘C. A press and release on one cell is a click, which opens
	// the link or the thread there, or with ⌥ held, the menu for what is there (a ⌥-click
	// leaves the selection as it is until it turns out to be a drag, so the
	// menu can offer it).
	button.current = b => {
		if (dialog === 'usage') return;
		// With a menu open, a press on one of its items does that item, and a
		// press anywhere outside it only closes it.
		if (menu) {
			if (b.type !== 'press') return;
			const i = itemAt(menu, W, H, b.x, b.y);
			if (i !== null) return pickFromMenu(menu.sections.flatMap(s => s.items)[i]!);
			if (!insideMenu(menu, W, H, b.x, b.y)) setMenu(null);
			return;
		}
		if (b.type === 'press') {
			stopDragScroll();
			const at = cellAt(b.x, b.y);
			if (b.shift && selection && at?.pane === selection.pane) {
				const making = {pane: selection.pane, anchor: selection.anchor, unit: selection.unit, block: selection.block};
				held.current = {x: b.x, y: b.y, making, dragged: true, pointer: {x: b.x, y: b.y}, alt: false};
				return selectText({...making, head: at.cell});
			}
			const now = Date.now();
			const last = lastPress.current;
			const count = b.x === last.x && b.y === last.y && now - last.at <= CLICK_MS ? Math.min(3, last.count + 1) : 1;
			lastPress.current = {x: b.x, y: b.y, at: now, count};
			const unit: Unit = count === 1 ? 'char' : count === 2 ? 'word' : 'line';
			const making = at && {pane: at.pane, anchor: at.cell, unit, block: b.alt && count === 1};
			const alt = b.alt && count === 1;
			held.current = {x: b.x, y: b.y, making, dragged: count > 1, pointer: {x: b.x, y: b.y}, alt};
			if (making && count > 1) return selectText({...making, head: making.anchor});
			if (!alt) setSelection(null);
			return;
		}
		const h = held.current;
		if (!h) return;
		h.pointer = {x: b.x, y: b.y};
		const moved = b.x !== h.x || b.y !== h.y;
		if (b.type === 'drag') {
			if (!h.making || (!moved && !h.dragged)) return;
			h.dragged = true;
			selectText({...h.making, head: cellAt(b.x, b.y, h.making.pane)!.cell});
			const handle = panes[h.making.pane].current;
			if (!dragScroll.current && handle?.scroll && pastEdge(handle, b.y)) dragScroll.current = setInterval(dragScrollTick, DRAG_SCROLL_MS);
			return;
		}
		held.current = null;
		stopDragScroll();
		if (h.making && (h.dragged || moved)) return selectText({...h.making, head: cellAt(b.x, b.y, h.making.pane)!.cell});
		if (h.alt) return moved ? undefined : menuClick.current({x: b.x, y: b.y});
		// A click on a row of the thread list opens it. Nothing moves out from
		// under a thread that is being settled.
		if (sidebarOpen && b.x < sideW) {
			const id = sideRows.current[b.y - 1];
			if (!moved && !settleFlow && id !== undefined) select(id);
			return;
		}
		// A click: the link drawn under it, in whichever pane it landed in.
		const at = cellAt(b.x, b.y);
		const target = at && panes[at.pane].current!.link?.(at.cell);
		if (target) openLink(view, target);
	};
// ---------------------------------------------------------------- the menu
	const pickFromMenu = (item: MenuItem) => {
		setMenu(null);
		item.run();
	};
	const copyText = (text: string, what: string) => act(copyToClipboard(text).then(() => showToast(copy.menu.copied(what))));
	// $EDITOR on the thread's machine, in a terminal of its own in the pane
	// (the one /feedback uses), at the line the agent cited. Leaving the
	// editor ends that terminal. Without $EDITOR the shell says so there.
	const editInTerminal = (t: Thread, path: string, line: number | null) => {
		startCommandTerminal(t.id, `exec \${EDITOR:?${copy.menu.noEditor}} ${line ? `+${line} ` : ''}${quote(path)}`);
		setTerm({open: true, focused: true, command: t.id, client: false});
	};
	// The MIME type of an image a tool returned, from the extension its name
	// was given for that type (Transcript.tsx).
	const imageType = (name: string): string => {
		const type = ({png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp'} as Record<string, string>)[name.split('.').pop()!.toLowerCase()];
		if (!type) throw new Error(`No image type for ${name}`);
		return type;
	};
	// What a link in thread `t`'s conversation or prompt offers, or in a dialog, where `t` is null.
	const deskSections = ({do: what, on}: DeskAction): MenuSection[] => {
		const show = (place: string): MenuItem => ({
			label: copy.desk.showThere,
			run: () => {
				setOnNews(desk.news.find(n => n.place === place)?.id ?? null);
				setLookAt(place);
				showSide('conversation');
			},
		});
		const need = what === 'answer' && shownDesk.needs.find(n => n.key === on);
		if (need) {
			const place = need.place;
			return [{title: need.text, items: [show(place), {label: copy.desk.copyText, run: () => copyText([need.text, need.why].filter(Boolean).join('\n\n'), copy.menu.selection)}]}];
		}
		const news = what === 'read' && desk.news.find(n => n.id === on);
		if (news) return [{title: news.text, items: [show(news.place), {label: copy.desk.copyText, run: () => copyText([news.text, news.detail].filter(Boolean).join('\n\n'), copy.menu.selection)}]}];
		const i = what === 'fold' || what === 'pin' ? desk.results.findIndex(r => r.id === on) : -1;
		if (i === -1) return [];
		const r = desk.results[i]!;
		return [
			{
				title: r.title ?? r.columns.map(plain).join(' '),
				items: [
					{label: folded(r, i) ? copy.desk.open : copy.desk.fold, run: () => setFold([r], !folded(r, i))},
					{label: pins.includes(r.id) ? copy.desk.unpin : copy.desk.pinTop, run: () => pin(r.id)},
					{label: copy.desk.copyTable, run: () => copyText(tableText(r.columns, r.rows), copy.menu.selection)},
					show(r.place),
				],
			},
		];
	};
	const linkSections = (t: Thread | null, raw: string): MenuSection[] => {
		const own = deskAction(raw);
		if (own) return deskSections(own);
		const target = linkTarget(raw);
		if (!target) return [];
		const open = {label: copy.menu.open, run: () => openLink(t, raw)};
		if (target.kind === 'url') return [{title: target.url, items: [{...open, label: copy.menu.openInBrowser}, {label: copy.menu.copyAddress, run: () => copyText(target.url, copy.menu.address)}]}];
		if (target.kind === 'thread') return [{title: copy.menu.threadLink, items: [open, {label: copy.menu.copyLink, run: () => copyText(raw, copy.menu.link)}]}];
		// Files and assets are linked only from a thread (see openLink).
		if (!t) throw new Error(`linkSections: a link to a ${target.kind} with no thread open (${raw})`);
		if (target.kind === 'asset') {
			const {asset} = target;
			const mimeType = asset.kind === 'attachment' ? asset.mimeType : imageType(asset.name);
			const fetched = () => backend.fetchAsset(t.id, asset);
			const items: MenuItem[] = [open, {label: copy.menu.saveToDownloads, run: () => act(fetched().then(f => showToast(copy.menu.saved(asset.name, saveToDownloads(f.path)))))}];
			if (mimeType.startsWith('image/')) items.push({label: copy.menu.copyImage, run: () => act(fetched().then(f => copyImageToClipboard(f.path, mimeType)).then(() => showToast(copy.menu.copied(asset.name))))});
			return [{title: asset.name, items}];
		}
		const {path, line} = target;
		const name = `${basename(path)}${line ? `:${line}` : ''}`;
		const machine = snap.machines.find(m => m.id === t.machineId);
		if (!machine) throw new Error(`Thread ${t.id} is on machine ${t.machineId}, which isn't among T3's machines`);
		const items: MenuItem[] = machine.local
			? [open, {label: copy.menu.reveal, run: () => act(revealOnThisMachine(path))}]
			: [
					{...open, label: copy.menu.openCopy},
					{label: copy.menu.saveToDownloads, run: () => act(backend.localFile(t.id, path).then(f => showToast(copy.menu.saved(basename(path), saveToDownloads(f.path)))))},
				];
		// The terminal pane is the open thread's.
		if (current?.id === t.id && !draft) items.push({label: copy.menu.edit(line), run: () => editInTerminal(t, path, line)});
		items.push({label: copy.menu.copyPath, run: () => copyText(path, copy.menu.path)});
		return [{title: machine.local ? name : copy.menu.onMachine(name, machine.name), items}];
	};
	// What a thread in the thread list offers.
	const threadSections = (t: Thread): MenuSection[] => {
		const items: MenuItem[] = [];
		if (t.id !== here) items.push({label: copy.menu.open, run: () => select(t.id)});
		items.push({label: t.status === 'settled' ? copy.menu.unsettle : copy.menu.settle, run: () => toggleSettle(t)});
		// A settled thread stays in Settled whatever its kick says (toggleShelve).
		if (t.status !== 'settled') items.push({label: t.shelved ? copy.menu.unkick : copy.menu.kick, run: () => toggleShelve(t)});
		// T3's link names the machine by T3's id for it, which t3tui learns once it has connected.
		const environmentId = snap.machines.find(m => m.id === t.machineId)?.environmentId;
		if (environmentId) items.push({label: copy.menu.copyLink, run: () => copyText(threadLinkText({environmentId, threadId: t.id}), copy.menu.link)});
		return [{title: t.title, items}];
	};
	// Everything the menu offers for what is under a cell of the screen: the
	// selection, if the cell is in it; the link drawn there; the code block it
	// is part of; or the thread on that row of the thread list (an unsent new
	// thread has nothing to offer).
	const menuAt = (x: number, y: number): MenuSection[] => {
		if (sidebarOpen && x < sideW) {
			const id = sideRows.current[y - 1];
			const t = id === undefined ? undefined : snap.threads.find(th => th.id === id);
			return t ? threadSections(t) : [];
		}
		const at = cellAt(x, y);
		if (!at) return [];
		const sections: MenuSection[] = [];
		const range = selection?.pane === at.pane ? rangeIn(selection) : null;
		const cols = range && columnsOf(range, at.cell.row);
		if (selection && cols && at.cell.col >= cols[0] && at.cell.col < cols[1]) {
			const s = selection;
			const items: MenuItem[] = [{label: copy.menu.copy, run: () => copySelection(s)}];
			// Into the input as a Markdown quote, while the input is there to take it.
			if (at.pane !== 'composer' && typing) items.push({label: copy.menu.quote, run: () => composer.insert(`${textIn(s).trimEnd().split('\n').map(l => `> ${l}`).join('\n')}\n\n`)});
			sections.push({title: copy.menu.selection, items});
		}
		const handle = panes[at.pane].current!;
		const raw = handle.link?.(at.cell);
		if (raw) sections.push(...linkSections(view, raw));
		const code = handle.code?.(at.cell);
		if (code) sections.push({title: copy.menu.codeBlock, items: [{label: copy.menu.copyCode, run: () => copyText(code, copy.menu.code)}]});
		return sections;
	};
	// A right-click: the menu for what is under it, or none (and any open one
	// closes) where nothing there has one.
	menuClick.current = at => {
		if (dialog === 'usage') return;
		held.current = null;
		stopDragScroll();
		const sections = menuAt(at.x, at.y);
		setMenu(sections.length ? {x: at.x, y: at.y, sections} : null);
		setMenuSel(0);
	};
	// The pointer chooses the item it is over.
	pointerMoved.current = at => {
		if (!menu) return;
		const i = itemAt(menu, W, H, at.x, at.y);
		if (i !== null && i !== menuSel) setMenuSel(i);
	};

	const selectedIn = (pane: PaneName) => (selection?.pane === pane ? rangeIn(selection) : null);
	// Terminal.app drops a selection once the text under it changes: new
	// output in the conversation or the terminal that lands where it was.
	const selectionGone = (pane: PaneName) => setSelection(s => (s?.pane === pane && textIn(s) !== s.text ? null : s));
	useEffect(() => selectionGone('conversation'), [messages]);

	// The lists sit beside a question from the desk while it is up.
	const stripW = view && !noNews && !dialog && request?.kind === 'question' && request.ask ? stripWidth(shownDesk, mainW) : 0;
	let body;
	if (pseudo) {
		body = (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="column" overflow="hidden">
				<Header thread={pseudo} width={mainW} />
			</Box>
		);
	} else if (view) {
		const mouse = (name: PaneName): PaneMouse => ({pane: panes[name], selected: selectedIn(name), onChanged: () => selectionGone(name)});
		const running = working ? {seed: view.runId ?? view.id, startedAt: view.startedAt ?? view.updatedAt} : null;
		const beside = !noNews && mainW >= TWO_COLUMNS_MIN;
		const newsW = beside ? newsWidth(mainW) : mainW;
		const sideW = noNews ? mainW : beside ? mainW - newsW - 1 : mainW;
		const jumpTo = newsOn?.place ?? needOn?.place ?? (onNews === REPLY ? desk.reply : lookAt);
		const conversation = (width: number) => (
			<Transcript thread={view} messages={messages} width={width} scroll={scroll} onOverflow={measured} expanded={expanded} outputs={snap.outputs} onReadOutputs={backend.readOutputs} pane={panes.conversation} selected={selectedIn('conversation')} scrollBy={scrollBy} scrollTo={setScroll} loading={loadingText} find={dialog === 'find' ? {query: findLine.value, at: findAt} : null} onFound={foundIn} jump={jumpTo}>
				{running && noNews ? <WorkingLine seed={running.seed} startedAt={running.startedAt} /> : null}
			</Transcript>
		);
		const news = <NewsColumn desk={shownDesk} threadId={view.id} width={newsW} on={onNews} seenAt={seenAt} earlier={earlier} allNeeds={allNeeds} working={running} compact={!beside} withLists={!stripW} mouse={mouse('news')} listsMouse={mouse('lists')} onLayout={order => {
			newsOrder.current = order;
		}} />;
		const right = (
			<>
				<SideBar width={sideW} view={side} about={jumpTo !== null ? copy.desk.thereSaid : copy.desk.live} results={desk.results.length} folded={allFolded} expanded={expanded} mouse={mouse('side')} />
				{side !== 'conversation' ? (
					<ResultsColumn results={side === 'reply' ? NO_RESULTS : desk.results} threadId={view.id} width={sideW} pins={pins} folded={folded} about={resultOn?.id ?? null} seenAt={seenAt} reading={reading} mouse={mouse('results')} readingMouse={mouse('reading')} />
				) : (
					<Box flexGrow={1} flexShrink={1} flexBasis={0} flexDirection="column" paddingLeft={1}>
						{conversation(sideW - 2)}
					</Box>
				)}
			</>
		);
		body = noNews ? (
			conversation(mainW)
		) : beside ? (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="row" overflow="hidden">
				<Box width={newsW} flexShrink={0} flexDirection="column">
					{news}
				</Box>
				<VerticalRule>{right}</VerticalRule>
			</Box>
		) : (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="column" overflow="hidden">
				<Box height={Math.max(4, Math.min(Math.floor(colH * BAND), 2 + (running ? 1 : 0) + (shownDesk.answer ? 6 : 0) + (shownDesk.needs.length + shownDesk.secrets.length) * 4 + Math.min(4, shownDesk.news.length)))} flexShrink={0} flexDirection="column">
					{news}
				</Box>
				<Text color={c.subtle}>{'─'.repeat(mainW)}</Text>
				{right}
			</Box>
		);
	} else {
		body = (
			<Box flexGrow={1} flexShrink={1} flexBasis={0} width={mainW} flexDirection="column" justifyContent="center" alignItems="center">
				{reopeningNow && !awaiting.current && snap.connection.state !== 'error' ? (
					<LoadingLine text={copy.connection.reopening(snap.machinesListed ? unlisted.map(m => m.name) : [])} />
				) : (
					<Text color={snap.connection.state === 'error' ? c.err : c.muted}>
					{awaiting.current && waiting === null ? copy.connection.starting : snap.connection.state === 'ready' ? (waiting ?? copy.connection.empty) : snap.connection.detail ? copy.connection.failed(snap.connection.detail) : copy.connection.connecting}
					</Text>
				)}
				{waiting !== null && opened ? <Text color={c.muted}>{copy.newThread.back}</Text> : null}
			</Box>
		);
	}

	const close = () => setDialog(null);
	let overlay = null;
	// Whether what takes the input's place is a prompt (and not a dialog).
	let prompted = false;
	const listFor = snap.machines.find(m => m.id === listMachine);
	if (dialog === 'find') {
		overlay = (
			<FindBar
				width={mainW}
				query={findLine.value}
				count={findCount}
				at={findAt}
				folded={!expanded}
				onType={(input, key) => {
					// What you type starts again from the match nearest the view.
					if (findLine.handle(input, key)) setFindAt(null);
				}}
				onStep={by => setFindAt(at => (at === null ? null : (at + by + findCount) % findCount))}
				onClose={close}
				onOther={globalChord}
			/>
		);
	} else if (dialog === 'machine') {
		overlay = (
			<MachineDialog
				size={dialogSize}
				snapshot={snap}
				current={machineInUse()}
				onPick={m => {
					setListMachine(m.id);
					setDialog('project');
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'project' && listFor) {
		overlay = (
			<ProjectDialog
				size={dialogSize}
				snapshot={snap}
				machine={listFor}
				onPick={project => {
					close();
					pickProject(project);
				}}
				onFound={repo => {
					close();
					act(backend.addRepo(repo).then(pickProject));
				}}
				onScratch={() => {
					close();
					act(backend.ensureScratch(listFor.id).then(pickProject));
				}}
				onCreateProject={() => setDialog('newProject')}
				onImport={() => setDialog('github')}
				onClose={close}
			/>
		);
	} else if (dialog === 'newProject' && listFor) {
		overlay = (
			<NewProjectDialog
				size={dialogSize}
				machine={listFor}
				onCreate={(name, privateRepo) => {
					close();
					act(backend.createProject({machineId: listFor.id, name, privateRepo}).then(p => (showToast(copy.newProject.created(p.name)), pickProject(p))));
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'logins') {
		overlay = <LoginsDialog size={dialogSize} snapshot={snap} mouse={{pane: panes.dialog, selected: selectedIn('dialog'), onChanged: () => selectionGone('dialog')}} onError={e => showToast(e.message, c.err, 10_000)} onClose={close} />;
	} else if (dialog === 'github' && listFor) {
		overlay = (
			<GitHubDialog
				size={dialogSize}
				machine={listFor}
				onClone={repository => {
					close();
					// The clone's progress stays on screen until it has finished.
					setToast({text: copy.github.looking(repository), color: c.accent});
					act(
						backend
							.cloneRepo(listFor.id, repository, p => setToast({text: copy.github.cloning(p.repository, listFor.name, p.stage && (copy.github.stages[p.stage] ?? p.stage), p.percent), color: c.accent}))
							.then(p => (showToast(copy.github.cloned(p.name, listFor.name)), pickProject(p))),
					);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'move' && current) {
		const t = current;
		overlay = (
			<MoveDialog
				size={dialogSize}
				machine={t.machineName}
				list={moveList}
				onMove={(plan, to) => {
					close();
					moveTo(t, plan, to);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'settings' && shownSettings) {
		overlay = (
			<SettingsDialog
				size={dialogSize}
				snapshot={snap}
				settings={shownSettings}
				file={SETTINGS_FILE.replace(homedir(), '~')}
				row={settingsRow}
				onRow={setSettingsRow}
				onSave={saveSettings}
				onEdit={() => {
					if (settingsRow >= MODEL_ROW && !localModels(snap)) return showToast(copy.newThread.noModelsYet(snap.machines.find(m => m.local)!.name), c.err);
					setDialog(settingsRow === 0 ? 'defaultMachine' : settingsRow === 1 ? 'defaultProject' : settingsRow === 2 ? 'defaultMode' : 'defaultModel');
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'defaultMachine' && shownSettings) {
		const s = shownSettings;
		overlay = (
			<DefaultMachineDialog
				size={dialogSize}
				snapshot={snap}
				current={s.defaultMachine}
				onPick={m => {
					// A project is one of its machine's, so it goes with any change of machine.
					const dm = s.defaultMachine;
					const same = m.kind === 'machine' && dm.kind === 'machine' && m.environmentId === dm.environmentId;
					saveSettings({...s, defaultMachine: m, defaultProject: s.defaultProject.kind === 'project' && !same ? {kind: 'last'} : s.defaultProject}, 0);
				}}
				onClose={() => (setSettingsRow(0), setDialog('settings'))}
			/>
		);
	} else if (dialog === 'defaultProject' && shownSettings) {
		const s = shownSettings;
		overlay = (
			<DefaultProjectDialog
				size={dialogSize}
				snapshot={snap}
				machine={defaultMachineOf(s, snap)}
				current={s.defaultProject}
				onPick={p => saveSettings({...s, defaultProject: p}, 1)}
				onClose={() => (setSettingsRow(1), setDialog('settings'))}
			/>
		);
	} else if (dialog === 'defaultMode' && shownSettings) {
		const s = shownSettings;
		overlay = <DefaultModeDialog size={dialogSize} current={s.defaultMode} onPick={m => saveSettings({...s, defaultMode: m}, 2)} onClose={() => (setSettingsRow(2), setDialog('settings'))} />;
	} else if (dialog === 'defaultModel' && shownSettings && localModels(snap)) {
		const s = shownSettings;
		const {list, index, models: entries} = preferenceAt(s, settingsRow);
		const settle = list === 'settleModels';
		const dm = entries[index];
		const choose = (entry: DefaultModel) => {
			if (entries.some((other, i) => i !== index && samePreference(other, entry))) return showToast(copy.settings.duplicate, c.err);
			saveSettings({...s, [list]: entries.toSpliced(index, 1, entry)}, settingsRow);
		};
		const local = localModels(snap)!;
		const models = settle ? local.filter(canClassify) : local;
		const here = snap.machines.find(m => m.local)!.id;
		overlay = (
			<ModelDialog
				size={dialogSize}
				machineId={here}
				models={models}
				modelless={modellessOn(snap, here)}
				usage={snap.usage}
				currentModel={dm ? defaultModelOf(dm, models) ?? null : null}
				currentEffort={dm?.kind === 'model' ? dm.effort : null}
				title={copy.settings.modelRow(list, index)}
				subtitle={settle ? copy.settings.settleSubtitle : copy.settings.modelSubtitle}
				footer={copy.settings.modelFooter}
				last={settle ? null : {current: dm?.kind === 'last', label: copy.settings.lastModel, hint: copy.settings.lastModelHint, onPick: () => choose({kind: 'last'})}}
				onPick={(m, e) => choose({kind: 'model', instanceId: m.providerInstanceId, model: m.id, effort: e})}
				onClose={() => setDialog('settings')}
			/>
		);
	} else if (dialog === 'rewind' && current && !draft) {
		overlay = (
			<RewindDialog
				size={dialogSize}
				messages={detail?.messages ?? []}
				// A scratch thread's folder isn't a git repository, so T3 keeps no
				// copy of its files to go back to.
				worktree={!!current.worktree && snap.projects.some(p => p.id === current.projectId && !p.scratch)}
				onRewind={id => {
					close();
					act(
						backend.rewind(current.id, id).then(({text, restoredFiles}) => {
							// Anything you had typed meanwhile stays within reach of ↑.
							composer.replace(text);
							showToast(copy.rewind.done(restoredFiles));
						}),
					);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'nightly' && release) {
		overlay = (
			<NightlyDialog
				width={mainW}
				onInstall={() => {
					close();
					act(release.nightly.install().then(() => showToast(copy.nightly.installed, undefined, 10_000)));
				}}
				onDecline={() => {
					close();
					act(release.nightly.decline().then(() => showToast(copy.nightly.declined, undefined, 10_000)));
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'model' && (draft || current) && machineModels) {
		overlay = (
			<ModelDialog
				size={dialogSize}
				machineId={modelMachine!}
				models={machineModels}
				modelless={modellessOn(snap, modelMachine!)}
				usage={snap.usage}
				currentModel={activeModel}
				currentEffort={draft ? draft.effort : current!.effort}
				onPick={(m, e) => {
					close();
					applyModel(m, e);
				}}
				onClose={close}
			/>
		);
	} else if (dialog === 'effort' && activeModel) {
		overlay = (
			<EffortDialog
				size={dialogSize}
				levels={activeModel.efforts}
				current={effort}
				onPick={e => {
					close();
					applyEffort(e);
				}}
				onClose={close}
			/>
		);
	} else if (request && current) {
		const more = answerable.length - 1;
		const key = requestKey!;
		prompted = true;
		const common = {more, width: mainW - (request.kind === 'question' && request.ask ? stripW : 0), active: promptActive, onOther: globalChord, mouse: {pane: panes.prompt, selected: selectedIn('prompt'), onChanged: () => selectionGone('prompt')}};
		if (request.kind === 'approval')
			overlay = (
				<ApprovalPrompt
					key={key}
					{...common}
					request={request}
					onAnswer={(decision, feedback) => {
						act(backend.answerApproval(request, decision, feedback));
						// Stopping the agent leaves the next move to you, as Claude Code's Esc does.
						if (decision === 'cancel') composer.setNotice(copy.approval.cancelled);
					}}
					// T3 takes no feedback with this request: decline it, then send what you typed.
					// The text goes to the thread on screen, as in T3, and back into the input if T3 refuses it.
					onRedirect={text => act(backend.answerApproval(request, 'decline', null).then(() => sendTo(current.id, text)))}
				/>
			);
		else if (request.kind === 'question' && request.ask) {
			const {ask} = request;
			// A command for you to run is shown as it is, with the machine it is for.
			// One for the thread's own can go into the terminal there, where it waits
			// for your Enter; any control character in it could press that itself.
			const items = request.items.map((item, i) => {
				const {command} = ask[i]!;
				if (command === null) return item;
				const here = command.on === null || command.on.toLowerCase() === current.machineName.toLowerCase();
				const inTerminal = {
					label: copy.desk.inTerminal,
					description: copy.desk.inTerminalHint(current.machineName),
					value: copy.desk.inTerminal,
					preview: null,
					run: () => {
						typeInShell(current.id, command.text);
						setTerm({open: true, focused: true, command: null, client: false});
					},
				};
				return {...item, question: `${item.question}\n\n${copy.desk.runThere(command.on ?? current.machineName)}\n${command.text}`, options: [...(here && !/\p{Cc}/u.test(command.text) ? [inTerminal] : []), ...item.options]};
			});
			// Done with it, one way or the other: back to where the thread is. What you
			// left stays in the list, and doesn't come back up by itself.
			const leave = () => {
				setPutAway(s => new Set([...s, ...askKeys]));
				if (ask.some(n => n.key === onNews)) goTo(null);
				else setAskFirst(null);
			};
			const drafts = askDrafts.current;
			const first = ask.findIndex(n => n.key === askFirst);
			const prompt = (
				<QuestionPrompt
					// Made anew when the list changes, with what you had begun in it.
					key={ask.map(n => n.key).join(' ')}
					{...common}
					request={{...request, items}}
					start={first === -1 ? Math.max(0, ask.findIndex(n => !putAway.has(n.key))) : first}
					onTab={n => goToAsk(ask[n]!.key)}
					drafts={drafts}
					onDrafts={now => Object.assign(drafts, now)}
					wait={first === -1}
					onSubmit={answers => {
						leave();
						answeredAskAt.current = Date.now();
						act(backend.answerQuestion(request, answers));
					}}
					onCancel={() => {
						// All of them, so that one Esc gives you the input back, and the
						// next one is for the agent.
						leave();
						showToast(copy.desk.putAway);
					}}
				/>
			);
			overlay = stripW ? (
				<Box width={mainW} flexShrink={0}>
					<Box width={mainW - stripW} flexShrink={0} flexDirection="column">
						{prompt}
					</Box>
					<ListStrip desk={shownDesk} threadId={current.id} width={stripW} mouse={{pane: panes.lists, selected: selectedIn('lists'), onChanged: () => selectionGone('lists')}} />
				</Box>
			) : prompt;
		} else if (request.kind === 'question')
			overlay = (
				<QuestionPrompt
					key={key}
					{...common}
					request={request}
					onSubmit={answers => act(backend.answerQuestion(request, answers))}
					onCancel={() => {
						if (request.dismissible) return act(backend.dismissQuestion(request).then(() => showToast(copy.question.dismissed)));
						showToast(copy.question.cancelled);
						act(backend.interrupt(current.id));
					}}
				/>
			);
		else if (request.kind === 'secret')
			overlay = (
				<SecretPrompt
					key={key}
					{...common}
					request={request}
					onAnswer={values => {
						showToast(values ? copy.secret.saved : copy.secret.declined);
						act(backend.answerSecret(request, values));
					}}
				/>
			);
		else if (request.kind === 'link')
			overlay = (
				<LinkPrompt
					key={key}
					{...common}
					request={request}
					load={() => backend.linkCandidates(request)}
					onAnswer={(answer, target) => {
						showToast(answer.type === 'decline' ? copy.link.declined : answer.type === 'use-existing' ? copy.link.reused(target) : copy.link.linking);
						act(backend.answerLink(request, answer).then(() => (answer.type === 'link' ? showToast(copy.link.done(target)) : undefined)));
					}}
				/>
			);
		else if (request.kind === 'feedback')
			overlay = (
				<FeedbackPrompt key={key} {...common} request={request} onAnswer={(send, withText) => act(backend.answerFeedback(request, send, withText).then(() => showToast(send ? copy.report.sent : copy.report.declined)))} />
			);
		else if (request.kind === 'plan')
			overlay = (
				<PlanPrompt
					key={key}
					{...common}
					request={request}
					// Half the space above the input, less the prompt's own lines.
					maxRows={Math.max(4, Math.floor(colH / 2) - 8)}
					onImplement={() => act(backend.implementPlan(request).then(() => showToast(copy.plan.implementing)))}
					onKeepPlanning={() => {
						setKeptPlanning(k => new Set(k).add(request.planId));
						composer.setNotice(copy.plan.keptPlanning);
					}}
				/>
			);
		else
			overlay = (
				<GuestPrompt
					key={key}
					{...common}
					request={request}
					onAnswer={send => act(backend.answerGuest(request, send).then(() => showToast(send ? copy.guest.sent : copy.guest.dismissed)))}
					onLater={() => {
						setPutOff(l => new Set(l).add(request.messageId));
						showToast(copy.guest.later);
					}}
				/>
			);
	}

	const settlePanel = !settleFlow ? null : settleFlow.phase === 'asking' ? (
		<SettleDialog
			width={mainW}
			thread={settleFlow.thread.title}
			checked={settleFlow.checked}
			why={settleFlow.why}
			onSettle={() => settleNow(settleFlow.thread)}
			onQuickSettle={() => quickSettle(settleFlow.thread)}
			onClose={endSettle}
		/>
	) : settleFlow.phase === 'settled' ? (
		<SettledPanel width={mainW} threadId={settleFlow.thread.id} thread={settleFlow.thread.title} celebration={settleFlow.celebration} onDone={endSettle} />
	) : (
		<SettleCheckPanel width={mainW} thread={settleFlow.thread.title} settling={settleFlow.phase === 'settling'} since={settleFlow.since} onQuickSettle={() => quickSettle(settleFlow.thread)} onCancel={endSettle} />
	);
	if (settlePanel) {
		overlay = settlePanel;
		prompted = false;
	}

	const noticeLine = (width: number) => (
		<Text wrap="truncate-end">
			<Text color={notice.color}>{pad(notice.text ? `  ${notice.text}` : '', width - rightText.length - 2)} </Text>
			<Text color={below ? c.accent : c.muted}>{rightText}</Text>
		</Text>
	);
	const slashMenu = (width: number) => <SlashMenu items={slashItems} sel={Math.min(slashSel, slashItems.length - 1)} width={width} max={SLASH_ROWS} />;

	// Only Claude agents act on the keywords the input colours (see keywords.ts).
	const keywords = (draft ? draft.model.provider : view?.provider) === 'claude';
	let column;
	// Settling takes the bottom of the search screen or the all-done page,
	// which keep what you typed and where you were.
	const asking = !settleFlow
		? 0
		: settleFlow.phase === 'asking'
			? settleDialogRows(settleFlow.thread.title, settleFlow.why, mainW)
			: settleFlow.phase === 'settled'
				? settledRows()
				: settleCheckRows(settleFlow.thread.title, mainW);
	if (searching) {
		const withThread = (id: string, fn: (t: Thread) => void) => {
			const t = snap.threads.find(x => x.id === id);
			if (t) fn(t);
		};
		column = (
			<Box width={mainW} height={colH} flexDirection="column" flexShrink={0}>
				<SearchScreen
					width={mainW}
					height={colH - asking}
					threads={snap.threads}
					currentId={draft ? null : (current?.id ?? null)}
					onPick={id => {
						// A settled thread found by searching comes out on its own.
						if (snap.threads.some(t => t.id === id && sectionOf(t) === 'settled')) setBroughtOut(id);
						select(id);
					}}
					onKick={id => withThread(id, toggleShelve)}
					onSettle={id => withThread(id, toggleSettle)}
					onClose={close}
					onOther={globalChord}
				/>
				{settlePanel}
			</Box>
		);
	} else if (allDone && current) {
		column = (
			<Box width={mainW} height={colH} flexDirection="column" flexShrink={0}>
				<AllDone
					width={mainW}
					height={colH - asking}
					threads={snap.threads}
					thread={current}
						notice={notice.text ? notice : null}
					onPick={select}
					onNew={() => {
						close();
						openNew();
					}}
					onClose={close}
					onOther={globalChord}
				/>
				{settlePanel}
			</Box>
		);
	} else if (draft && !overlay) {
		// The new-thread screen: the question and the input in the middle of the window.
		// The space under the input is a fixed height, so opening the command
		// menu there doesn't move the input.
		const newW = Math.min(mainW - 4, NEW_MAX_WIDTH);
		column = (
			<Box width={mainW} height={colH} flexDirection="column" alignItems="center" flexShrink={0}>
				<Box flexGrow={1} />
				<NewThreadHeading width={newW} tapir={colH >= NEW_TAPIR_ROWS + NEW_HEADING_ROWS + 3 + SLASH_ROWS} />
				<ComposerView composer={composer} width={newW} focused={typing} dim={false} placeholder={placeholder} keywords={keywords} pane={panes.composer} selected={selectedIn('composer')} maxRows={inputRows} />
				<Box width={newW} height={SLASH_ROWS} flexDirection="column" flexShrink={0} overflow="hidden">
					{slashItems.length ? (
						slashMenu(newW)
					) : (
						<>
							<NewThreadTarget
								width={newW}
								project={draft.project.name}
								machine={draft.project.machineName}
								model={draft.model.name}
								effort={draft.effort}
								mode={draft.mode}
								worktree={draft.worktree}
								scratch={draft.project.scratch}
								canGoBack={!!current}
							/>
							{notice.text ? (
								<Box marginTop={1}>
									<Text color={notice.color} wrap="truncate-end">{`  ${notice.text}`}</Text>
								</Box>
							) : null}
						</>
					)}
				</Box>
				<Box flexGrow={1} />
			</Box>
		);
	} else {
		column = (
			<Box width={mainW} height={colH} flexDirection="column" flexShrink={0}>
				{body}
				{asideShown ? (
					<AsideBox
						rows={asideList}
						width={mainW}
						height={asideH}
						top={Math.min(asideScroll, asideEnd)}
						state={!asideNow ? 'starting' : asideNow.working ? 'working' : 'done'}
						seed={asideShown.threadId ?? asideShown.question}
						startedAt={asideShown.startedAt}
						pane={panes.aside}
						selected={selectedIn('aside')}
						scrollBy={scrollAside}
					/>
				) : null}
				{prompted ? noticeLine(mainW) : null}
				{overlay ?? (
					<>
						{slashItems.length ? slashMenu(mainW) : noticeLine(mainW)}
						<ComposerView composer={composer} width={mainW} focused={typing} dim={working} placeholder={placeholder} keywords={keywords} pane={panes.composer} selected={selectedIn('composer')} maxRows={inputRows} />
					</>
				)}
			</Box>
		);
	}

	// The Usage view takes the whole window, thread list and all, for its table.
	if (dialog === 'usage') return <UsageView width={W} height={H} usage={snap.connection.state === 'ready' ? snap.usage : []} threads={snap.threads} kept={usageReport} onRead={recordUsage} read={readUsageForView} pickReader={backend.usageReader} refreshUsage={backend.refreshUsage} onClose={close} />;

	const helpWidths = copy.help.map(col => Math.max(...col.map(s => s.length)) + 4);
	// The thread list takes the whole height of the window on the left. Beside
	// it, top to bottom: the conversation (or the new-thread or search screen),
	// the terminal, the shortcuts, the statusline and the mode line.
	return (
		<Box width={W} height={H} flexDirection="row">
			{sidebarOpen ? (
				<>
					<Sidebar
						list={list}
						machineCount={snap.machines.length}
						width={sideW}
						height={H}
						cursor={here}
						focused={sidebarFocused && !dialog}
						flashId={flashId}
						scroll={sideScroll}
						onLayout={l => {
							sideLayout.current = l;
						}}
						rowIds={sideRows}
						forYou={newsOf}
					/>
					<Box width={1} height={H} flexShrink={0} flexDirection="column">
						{Array.from({length: H}, (_, i) => (
							<Text key={i} color={sidebarFocused ? c.accent : c.rule}>
								│
							</Text>
						))}
					</Box>
				</>
			) : null}
			<Box width={mainW} height={H} flexDirection="column" flexShrink={0}>
				{column}
				{termH && current ? (
					<TerminalPane
						key={current.id}
						threadId={current.id}
						kind={termKind}
						machine={termKind === 'client' ? localMachine.name : current.machineName}
						width={mainW}
						height={termH}
						focused={term.focused && !dialog}
						onGlobal={(input, key) => globalChord(input, key, true)}
						pane={panes.terminal}
						selected={selectedIn('terminal')}
						onChanged={() => selectionGone('terminal')}
					/>
				) : null}
				{help ? (
					<Box flexDirection="column" height={HELP_ROWS} flexShrink={0}>
						{Array.from({length: HELP_ROWS}, (_, row) => (
							<Text key={row} color={c.muted} wrap="truncate-end">
								{'  ' + copy.help.map((col, i) => pad(col[row] ?? '', helpWidths[i]!)).join('')}
							</Text>
						))}
					</Box>
				) : null}
				{shown ? <StatusLine thread={shown} context={detail?.context ?? null} usage={snap.usage} local={snap.machines.find(m => m.id === shown.machineId)?.local ?? false} width={mainW} /> : <Box height={STATUS_HEIGHT} flexShrink={0} />}
				<Text wrap="truncate-end">
					{'  '}
					{exitKey ? (
						<Text color={c.muted}>{pad(copy.exitHint(exitKey), mainW - 2 - bottomRight - 2)} </Text>
					) : (
						<>
							{modeText ? <Text color={style!.color}>{modeText}</Text> : null}
							<Text color={c.muted}>{pad(`${modeHint}${threadsHint}`, mainW - 2 - modeText.length - bottomRight - 2)} </Text>
						</>
					)}
					<Text color={c.err}>{loginNote}</Text>
					{loginNote && (endingNote || updateNote || badge) ? '  ' : null}
					<Text color={c.warn}>{endingNote}</Text>
					{endingNote && (updateNote || badge) ? '  ' : null}
					<Text color={c.accent}>{updateNote}</Text>
					{updateNote && badge ? '  ' : null}
					<Text color={c.attention}>{badge}</Text>
				</Text>
			</Box>
			{menu ? <ContextMenu menu={menu} width={W} height={H} sel={menuSel} onSel={setMenuSel} onPick={pickFromMenu} onClose={() => setMenu(null)} /> : null}
		</Box>
	);
};
