// The T3 data source: one WebSocket connection per T3 server, mapped into the
// view model the UI draws. Every write is a T3 orchestration command.
//
// This machine's server is always connected, and so is each machine it is
// linked to, with a login t3tui gets there over ssh when it has none or the
// one saved is refused.
//
// The screen never waits for T3 to answer. A change T3 sends about the open
// thread is applied as it arrives, and what you do yourself (send, kick,
// switch mode, rename) shows at once and is confirmed or undone when T3 replies.

import {execFile, execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync} from 'node:fs';
import {homedir, hostname} from 'node:os';
import {basename, dirname, join, posix, relative} from 'node:path';
import {promisify} from 'node:util';
import {lockDownPage, saveFetchedCopy} from './fetched.ts';
import {log} from '../app/log.ts';
import {fullOutput, needsFullOutput, outputRevision} from './toolOutput.ts';
import {ConnectionLost, RpcConnection, RpcError, type ConnectionState} from './rpc.ts';
import {newSessionId, PACK, readRecords, readSession, RECORDS_READ, RECORDS_WRITE, runScript, SESSION_READ, SESSION_WRITE, TIPS, UNPACK, type Agent, type Shell} from './move.ts';
import {SSH_OPTIONS, sshHostOf} from './ssh.ts';
import {activity, onActivityChange} from '../ui/activity.ts';
import {sentFromContext, thisClient} from './sent-from.ts';
import {readLoginEnd} from './login-end.ts';
import {claudeLogins} from './claude-login.ts';
import {copy} from '../ui/copy.ts';
import {dismiss, dismissedIn} from '../ui/deskStore.ts';
import {deskOf, EMPTY, entryOf, isDismissed, isErrand, isPendingSecret, saysNothing, toldIn, withoutDismissed, wroteAt, type Answer, type Desk, type DeskItem, type Need} from '../desk/desk.ts';
import {sidesText} from '../desk/sides.ts';
import type {Entry} from '../desk/tools/tool.ts';
import {figure, headline, plain} from '../desk/words.ts';
import {createPages} from './pages.ts';
import type {Stored} from '../pages/store.ts';
import {assetLink} from '../ui/links.ts';
import {g} from '../ui/theme.ts';
import {CONTINUE_TEXT, KICKED_FOR_GOOD, outputKey} from '../ui/model.ts';
import type {
	Approval,
	Aside,
	ApprovalDecision,
	Backend,
	CloneProgress,
	FoundRepo,
	LinkCandidate,
	LinkRequest,
	Login,
	LoginEnd,
	OutputRef,
	Machine,
	ModelOffer,
	ModellessAgent,
	MoveTarget,
	Msg,
	NewProject,
	PastedImage,
	PendingRequest,
	Project,
	Provider,
	PullRequest,
	Question,
	QueuedMessage,
	RepoScan,
	SearchHit,
	SignIn,
	Snapshot,
	TerminalSession,
	Thread,
	Standing,
	ThreadDetail,
	ToolOutput,
	Usage,
} from '../ui/model.ts';

const execFileAsync = promisify(execFile);
// When a thread comes back from Kicked by itself, or null for one that isn't in it.
// Kicked is T3's snooze, by T3's own rule for it (isSnoozed in T3 0.1.18): it holds until
// its time, or until something comes up that wasn't there when you kicked the thread. That
// is an approval or a guest's message, a question asked since, or a turn that has failed
// since. T3 says nothing when any of these ends a snooze; each client works it out.
// `asks` is the request the thread waits on you for, its subagents' included.
type Snoozed = Pick<ShellThread, 'snoozedUntil' | 'snoozedAt' | 'status' | 'latestRunCompletedAt' | 'pendingGuestMessageCount'>;
export const kickedUntil = (t: Snoozed, status: Thread['status'], asks: ShellThread['pendingRuntimeRequest'], now: number): number | null => {
	if (t.snoozedUntil === null || status === 'settled') return null;
	const until = Date.parse(t.snoozedUntil);
	if (until <= now || (t.pendingGuestMessageCount ?? 0) > 0) return null;
	if (asks && (asks.kind !== 'user_input' || since(t, asks.createdAt))) return null;
	return t.status === 'failed' && since(t, t.latestRunCompletedAt) ? null : until;
};
// Whether something happened after you kicked the thread.
const since = (t: Pick<ShellThread, 'snoozedAt'>, at: string | null): boolean => at !== null && Date.parse(at) > time(t.snoozedAt);
// Whether a thread is in the thread list and in Search. A task delegated from
// another machine is once you have written in it, and before that only while
// something in it waits on you, which nothing else would show, or while you
// have it open, so that answering it doesn't take it off the screen under you.
// Every other thread is: one you started, one T3 imported, and one an agent
// launched, which T3 tells its agents to do only when you ask for a new
// thread. (A subagent's thread, on the thread's own machine, is listed only
// while you have it open, from a link to it: its requests show in the thread
// that started it.)
export const listed = (t: {delegatedFrom?: unknown; latestUserAuthoredMessageAt: string | null}, waitsOnYou: boolean, open: boolean): boolean =>
	!t.delegatedFrom || t.latestUserAuthoredMessageAt !== null || waitsOnYou || open;

// ---- T3 shapes we read (only the fields used) ----------------------------

type ModelSelection = {instanceId: string; model: string; options?: {id: string; value: unknown}[]};
type ShellThread = {
	id: string;
	projectId: string;
	title: string;
	modelSelection: ModelSelection;
	runtimeMode: string;
	interactionMode: string;
	branch: string | null;
	worktreePath: string | null;
	status: string;
	activeRunId: string | null;
	// Set while a run is doing something (T3 counts the thread as live).
	activityRunStatus: string | null;
	// Waiting on another thread to finish.
	blockedOnThreadWait: boolean;
	// Work the agent left running after its turn, such as a subagent or a
	// monitor. T3 shows the thread as waiting until it ends.
	pendingBackgroundTasks: unknown[];
	latestRunId: string | null;
	latestRunStartedAt?: string | null;
	latestRunCompletedAt: string | null;
	// The request the thread waits on. Secret and link cards count as input
	// only you can give (`userOnly`).
	pendingRuntimeRequest: {id: string; kind: string; createdAt: string; userOnly?: boolean} | null;
	// Messages a guest suggested that wait for you to send or dismiss.
	pendingGuestMessageCount?: number;
	// A plan proposed in plan mode that hasn't been acted on.
	hasActionableProposedPlan: boolean;
	// 'provider' for a subagent the agent itself started (Claude's Task),
	// which asks on its parent; T3 starts the others, such as delegated tasks.
	creationSource?: string;
	// When you last wrote in the thread. Messages an agent sends into it
	// (a delegated task's brief, a follow-up) don't count.
	latestUserAuthoredMessageAt: string | null;
	lastError: unknown;
	linkedPullRequest?: {projectId: string; repository: string; number: number} | null;
	pullRequests?: {number?: number; repository?: string; snapshot?: {state?: string; isDraft?: boolean}}[];
	// T3's snooze, which is t3tui's Kicked (see kickedUntil).
	snoozedUntil: string | null;
	snoozedAt: string | null;
	settledOverride: 'settled' | 'active' | null;
	settledAt: string | null;
	archivedAt: string | null;
	deletedAt?: string | null;
	updatedAt: string;
	// `sideChat` marks a side chat (T3's /btw and /side), a fork that belongs to its parent.
	lineage?: {parentThreadId: string | null; relationshipToParent: 'fork' | 'subagent' | null; sideChat?: true};
	// On a thread that a thread on another machine delegated: that thread, and
	// the machine it is on. T3 records nothing about it on the parent's side.
	delegatedFrom?: {environmentId: string; threadId: string} | null;
};
// `repositoryIdentity` is the git remote T3 recognised in the project's folder,
// which is how T3 finds the same project on another machine; it is null for a
// folder with none, such as No project's.
type ShellProject = {
	id: string;
	title: string;
	workspaceRoot: string;
	archivedAt?: string | null;
	updatedAt: string;
	trackedFolders?: {path: string; name: string; discovered?: boolean}[];
	repositoryIdentity: {canonicalKey: string; displayName: string; provider?: string; owner?: string; name?: string} | null;
};
type ShellItem =
	| {kind: 'snapshot'; snapshot: {threads: ShellThread[]; projects: ShellProject[]}}
	| {kind: 'synchronized'}
	| {kind: 'snapshot-required'}
	| {kind: 'project.updated'; project: ShellProject}
	| {kind: 'project.removed'; projectId: string}
	| {kind: 'thread.updated'; location: 'active' | 'archive'; thread: ShellThread}
	| {kind: 'thread.removed'; threadId: string};
export type TurnItem = {id: string; type: string; status: string; ordinal: number; title: string | null; startedAt: string | null; updatedAt: string; [k: string]: unknown};
// How full the agent's context window is, as the agent last reported it.
type TokenUsage = {usedTokens: number; maxTokens?: number | null; updatedAt: string};
// A run that is waiting behind the active one has status 'queued'; T3 holds
// queued runs back (`queueHeld`) in some cases where a thread was stopped.
// A run that carries on a stopped one names it in `manualContinuationOfRunId`.
type Run = {
	id: string;
	ordinal: number;
	userMessageId: string | null;
	status: string;
	startedAt: string | null;
	completedAt: string | null;
	queuePosition?: number | null;
	queueHeld?: boolean;
	providerInstanceId: string;
	providerThreadId: string | null;
	manualContinuationOfRunId?: string;
};
// Each time T3 started a run on the agent; a steer can restart one.
type RunAttempt = {id: string; runId: string; attemptOrdinal: number; reason: string};
// T3's own follow-ups (a delegated task finishing, a notification) are
// messages too, and are marked as such.
type ThreadMessage = {id: string; createdAt?: string; createdBy?: string; text?: string; context?: {guest?: {text?: string}; records?: {kind: string; payload?: unknown}[]}; delegatedCompletion?: unknown; notification?: unknown};
// What the agent waits on. Only a `live` request can still be answered; a
// `message` one is a question the agent asked and kept working past.
export type RuntimeRequest = {
	id: string;
	kind: string;
	status: string;
	responseCapability: {type: 'live' | 'message' | 'not_resumable'; supportsFeedback?: boolean; reason?: string};
	decision?: string;
	feedback?: string;
	answers?: Record<string, unknown>;
};
type GuestShare = {guestName: string | null; messages: {id: string; text: string; status: string}[]};
// A snapshot T3 took of the thread: one when it started (runId and
// appRunOrdinal null), then one as each run finishes. `status` is `ready` when
// the files were saved too and `missing` when they couldn't be (a scratch
// folder isn't a git repository), which leaves the conversation alone to go
// back to; T3 marks one `stale` once it no longer counts.
type Checkpoint = {id: string; scopeId: string; runId: string | null; ordinalWithinScope: number; appRunOrdinal: number | null; status: string; conversationOnly?: boolean};
export type Projection = {
	// `activeProviderThreadId` is the agent conversation the thread is on, null
	// until it has one.
	thread: ShellThread & {guestShare?: GuestShare | null; activeProviderThreadId: string | null};
	runs: Run[];
	messages: ThreadMessage[];
	checkpoints: Checkpoint[];
	// A scope with a repositoryPath holds the snapshots of one of a task
	// folder's other repositories, not the thread's own.
	checkpointScopes: {id: string; repositoryPath?: string}[];
	runtimeRequests: RuntimeRequest[];
	// `visibility` is 'local' for the thread's own items; a fork also shows
	// the ones it inherited, and their cards are answered where they were asked.
	visibleTurnItems: {item: TurnItem; visibility: string}[];
	// The plans the thread's agent made; a proposed plan is `active` until it
	// is carried out or replaced.
	plans: {id: string; kind: string; status: string}[];
	// The agent conversations behind the thread; one handed between agents has
	// several. Its subagents' conversations are here too, and `appThreadId` is
	// the thread each belongs to. For Claude, nativeId is the Claude Code
	// session id. lastRunOrdinal counts the runs of the conversation's own
	// thread, so a subagent's says nothing next to this thread's; it is null for
	// a session T3 imported and hasn't run yet.
	providerThreads: {id: string; appThreadId: string | null; driver: string; providerSessionId: string | null; lastRunOrdinal: number | null; nativeThreadRef: {nativeId: string} | null; contextUsage: TokenUsage | null; updatedAt: string}[];
	// One per turn the agent took; a turn reports its token use once the agent
	// has answered. `promptDropped`: the message never reached the agent.
	providerTurns: {providerThreadId: string; runAttemptId: string | null; promptDropped?: boolean; ordinal: number; tokenUsage?: TokenUsage | null}[];
	attempts: RunAttempt[];
	// The agent sessions behind the thread. A session that doesn't say whether
	// it can pick up a stopped turn can, as T3 reads it.
	providerSessions: {id: string; providerInstanceId: string; capabilities: {turns: {supportsNativeResume?: boolean}}}[];
};
type ServerProvider = {
	instanceId: string;
	driver: string;
	displayName?: string;
	enabled?: boolean;
	installed: boolean;
	status: 'ready' | 'warning' | 'error' | 'disabled';
	availability?: 'available' | 'unavailable';
	// What T3 says about the agent's state, such as Antigravity's "Google
	// account access is not checked yet"; absent when it has nothing to say.
	message?: string;
	// The agent's sign-in as T3 last checked it. `label` names the account
	// ("Claude Max Subscription"); `canLogout` is sent only by agents that
	// say whether they can sign out, the others going by setup.canAuthenticate.
	auth: {status: 'authenticated' | 'unauthenticated' | 'unknown'; label?: string; canLogout?: boolean};
	// Whether T3 can sign the agent in from its window. T3's own client reads
	// a missing field as yes.
	setup?: {canAuthenticate?: boolean};
	models?: ServerModel[];
	usageLimits?: {windows: {id: string; label: string; kind: string; usedPercent: number; resetsAt?: string; modelIds?: string[]; providerIds?: string[]}[]};
	// The agent's own slash commands (built-ins and skills); a workspace
	// snapshot holds the ones it offers in a particular folder.
	slashCommands?: SlashCommandInfo[];
	workspaceSnapshots?: {cwd: string; slashCommands: SlashCommandInfo[]}[];
};
// An agent's sign-in under way, as provider.auth.subscribe sends it.
// `interaction` is the step it waits on you for: a page to open (whose end
// has a code or address to paste back when `acceptsCallback`), a code to
// enter on a page, a terminal or a form of fields to fill in. A form can go
// with a page at `authorizationUrl`, which T3's own window links to beside
// it: Antigravity's Google sign-in is a page whose end shows a code, and a
// one-field form to paste that code into.
export type ServerSignIn = {
	phase: SignIn['phase'];
	flowId: string | null;
	message: string | null;
	authorizationUrl: string | null;
	interaction:
		| null
		| {type: 'browser'; id: string; url: string; requiresConsent: boolean; acceptsCallback?: boolean}
		| {type: 'deviceCode'; id: string; url: string; userCode: string}
		| {type: 'credentials'; id: string; fields: {name: string; label: string; secret: boolean}[]}
		| {type: 'terminal'; id: string};
};
// The terminal is left to T3's own window.
export const signInOf = (s: ServerSignIn): SignIn => {
	const i = s.interaction;
	const step: SignIn['step'] =
		i === null
			? null
			: i.type === 'browser'
				? {kind: 'browser', id: i.id, url: i.url, consent: i.requiresConsent, pasteCode: i.acceptsCallback === true}
				: i.type === 'deviceCode'
					? {kind: 'deviceCode', id: i.id, url: i.url, userCode: i.userCode}
					: i.type === 'credentials'
						? {kind: 'form', id: i.id, url: s.authorizationUrl, fields: i.fields}
						: {kind: 'elsewhere', id: i.id};
	return {phase: s.phase, flowId: s.flowId, message: s.message, step};
};
// A model and the options T3 offers for it (each one a select or an on/off
// switch). The options are the model's own, as its agent reports them.
// `aliases`: short names T3 gives the model, such as `opus` for the current
// Claude Opus; absent for a model that has none.
export type ServerModel = {slug: string; name: string; isLegacy?: boolean; aliases?: string[] | null; capabilities?: {optionDescriptors?: OptionDescriptor[]} | null};
// `promptInjectedValues`: choices T3 makes by adding to the prompt (Claude's
// ultrathink) rather than by setting the option. `role` marks the reasoning
// option when its id is the agent's own, such as an ACP thought_level.
type OptionDescriptor = {id: string; type: 'select'; options: {id: string}[]; promptInjectedValues?: string[]; role?: string} | {id: string; type: 'boolean'};
type SlashCommandInfo = {name: string; description?: string; input?: {hint?: string}};
// `directEndpoints`: where other machines can reach this one, where it says.
type ServerConfig = {
	providers: ServerProvider[];
	settings: {projectSettingsOverrides: Record<string, {providerInstances?: Record<string, {enabled?: boolean}>}>};
	homeDirectory: string;
	scratchWorkspaceRoot?: string;
	newProjectsRoot?: string;
	directEndpoints?: {httpBaseUrl: string}[] | null;
};
type PeerLink = {environmentId: string; label: string; urls: string[]; status: string};

// ---- mapping ---------------------------------------------------------------

const WORKING = new Set(['preparing', 'queued', 'starting', 'running', 'waiting']);
// T3's own rule for a thread that is still at work: a run in progress, or work
// the thread is waiting on (a subagent, a monitor, another thread).
const busy = (t: ShellThread) => WORKING.has(t.status) || t.activityRunStatus !== null || t.blockedOnThreadWait || t.pendingBackgroundTasks.length > 0;
// A thread's mode as t3tui names it: plan while T3's plan interaction mode
// is on, otherwise T3's runtime mode.
const modeOf = (t: ShellThread) => (t.interactionMode === 'plan' ? 'plan' : t.runtimeMode);
const providerOf = (driverOrInstance: string): Provider =>
	driverOrInstance.startsWith('claude') ? 'claude' : driverOrInstance.startsWith('codex') ? 'codex' : driverOrInstance.startsWith('antigravity') ? 'agy' : 'other';
// The agents t3tui can start threads on.
const DRIVERS = new Set(['claudeAgent', 'codex', 'antigravity']);

// Follow T3's exhaustedUsageWindow and Claude's windowLimitsModel. Use the
// destination instance's raw percentages, before the status line rounds them.
// Unknown auth and absent usage reports aren't evidence of a block.
export const modelBlock = (p: Pick<ServerProvider, 'driver' | 'auth' | 'status' | 'availability' | 'usageLimits'>, slug: string, now: number): ModelOffer['blocked'] => {
	if (p.auth.status === 'unauthenticated') return 'signedOut';
	if (p.availability === 'unavailable' || p.status === 'error' || p.status === 'disabled') return 'unavailable';
	const windows = p.usageLimits?.windows;
	const exhausted = windows?.some(w => {
		if (w.usedPercent < 100 || (w.resetsAt && Date.parse(w.resetsAt) <= now)) return false;
		if (w.modelIds && !w.modelIds.includes(slug)) return false;
		if (w.providerIds && !w.providerIds.includes(slug.split('/')[0]!)) return false;
		if (p.driver === 'claudeAgent' && w.id.startsWith('seven_day_')) return slug.toLowerCase().replace(/[^a-z0-9]+/g, '_').includes(w.id.slice('seven_day_'.length));
		if (p.driver === 'antigravity' && /^(gemini|3p)-/.test(w.id) && /^(gemini|claude|gpt)-/.test(slug)) return w.id.startsWith('gemini-') === slug.startsWith('gemini-');
		// Codex seat plans use individual credits only after their plan windows.
		if (p.driver === 'codex' && w.id === 'individual') return !windows.some(x => x.id === 'primary' || x.id === 'secondary');
		return true;
	});
	return exhausted ? 'quota' : undefined;
};

// Antigravity's limit windows come in model groups, each with a 5-hour and a
// weekly window, and the group is in the window's id, which is agy's own
// bucket id: gemini-5h and gemini-weekly for Gemini models, 3p-5h and
// 3p-weekly for Claude and GPT models. Not in the label, which is T3's
// wording and changed in T3 0.1.17 ("Gemini Models · 5-hour" became
// "Session", "Claude and GPT models · Weekly" became "Claude and GPT weekly").
const agyGroup = (id: string): string => {
	if (id.startsWith('gemini-')) return 'Gemini';
	if (id.startsWith('3p-')) return 'Claude and GPT';
	throw new Error(`T3 reports an Antigravity usage window "${id}", in no model group t3tui knows (gemini-… or 3p-…)`);
};

// The agents' usage windows as t3tui shows them, from T3's report. The
// session window is '5h' and a weekly one '7d', which statusline.sh reads.
// `model` is set for a window that covers only some of the agent's models:
// Claude's weekly limit for one model (an id like seven_day_fable, labelled
// "Weekly · Fable") and each of Antigravity's groups. Any other weekly
// window past the agent's first keeps T3's label.
export const usageOf = (providers: Pick<ServerProvider, 'driver' | 'instanceId' | 'displayName' | 'usageLimits'>[]): Usage =>
	providers
		.filter(p => p.usageLimits?.windows?.length)
		.map(p => {
			let weekly = 0;
			return {
				provider: providerOf(p.driver),
				label: p.displayName ?? p.instanceId,
				windows: p.usageLimits!.windows.map(w => {
					const model = p.driver === 'antigravity' ? agyGroup(w.id) : /^seven_day_./.test(w.id) ? (w.label.split('·').pop()?.trim() ?? null) : null;
					const label = w.kind === 'session' ? '5h' : w.kind === 'weekly' && (model !== null || weekly++ === 0) ? '7d' : w.label;
					return {label, usedPct: Math.round(w.usedPercent), resetsAt: w.resetsAt ? Date.parse(w.resetsAt) : null, model};
				}),
			};
		});

// Each driver names its reasoning option differently.
const EFFORT_OPTIONS = new Set(['effort', 'reasoningEffort', 'thought_level']);
// A model's effort levels, lowest first, as T3 lists them for that model, and
// the option that sets them. They differ from model to model: some Codex
// models go up to max or ultra, some Claude models have no xhigh, and most
// Antigravity models have no levels at all. Levels T3 gets by adding to the
// prompt aren't levels of the option, so they are left out.
export const effortsOf = (m: ServerModel): {efforts: string[]; effortOption: string | null} => {
	const option = m.capabilities?.optionDescriptors?.find(o => o.type === 'select' && (o.role === 'reasoning' || EFFORT_OPTIONS.has(o.id)));
	if (option?.type !== 'select') return {efforts: [], effortOption: null};
	const injected = new Set(option.promptInjectedValues ?? []);
	const efforts = option.options.map(o => o.id).filter(id => !injected.has(id));
	return efforts.length ? {efforts, effortOption: option.id} : {efforts: [], effortOption: null};
};
const effortOf = (sel: ModelSelection): string | null => {
	const opt = sel.options?.find(o => EFFORT_OPTIONS.has(o.id));
	return typeof opt?.value === 'string' ? opt.value : null;
};
// "Chris’s Mac mini" → "Mac mini": the owner's name is the same on every machine.
const shortLabel = (label: string) => label.replace(/^\S+[’']s\s+/, '');
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
const posixBasename = (path: string) => posix.basename(path);
// A file the agent changed: from the thread's folder when it is inside it,
// otherwise in full (from ~ when it is in the home folder).
const shownPath = (file: string, cwd: string): string => {
	if (!file.startsWith('/')) return file;
	const inside = relative(cwd, file);
	if (inside && !inside.startsWith('..')) return inside;
	return file.startsWith(homedir() + '/') ? `~${file.slice(homedir().length)}` : file;
};
const lines = (v: unknown): string[] => (typeof v === 'string' && v.trim() ? v.replace(/\n+$/, '').split('\n') : []);

const toolArg = (input: unknown): string => {
	if (typeof input === 'string') return input.split('\n')[0]!;
	if (input && typeof input === 'object') {
		const o = input as Record<string, unknown>;
		for (const k of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'skill', 'description', 'prompt']) {
			if (typeof o[k] === 'string') return (o[k] as string).split('\n')[0]!;
		}
		return JSON.stringify(input).slice(0, 120);
	}
	return '';
};

const itemStatus = (it: TurnItem): 'ok' | 'err' | 'run' => {
	if (it.status === 'completed') return typeof it['exitCode'] === 'number' && it['exitCode'] !== 0 ? 'err' : 'ok';
	if (it.status === 'failed' || it.status === 'cancelled' || it.status === 'interrupted') return 'err';
	return 'run';
};

// ---- what tools leave behind ---------------------------------------------

// The name T3 knows one of its own tools by, from the names agents call it
// (mcp__t3-code__html_render, t3-code.html_render, html_render), read the way
// T3's client reads them. Null for another MCP server's tool.
const T3_SERVERS = new Set(['t3-code', 't3_code', 't3code', 't3-code-direct', 't3_code_direct']);
const t3ToolName = (name: string): string | null => {
	const n = name.replace(/\s+(?:complete|completed)\s*$/i, '').trim();
	const mcp = /^mcp__(.+?)__(.+)$/i.exec(n);
	if (mcp) return T3_SERVERS.has(mcp[1]!.toLowerCase()) ? mcp[2]! : null;
	const dotted = /^(?:t3[-_]code[-_]direct|t3-code|t3_code|t3code)(?:[.:/]|\s*·\s*)(.+)$/i.exec(n);
	if (dotted) return dotted[1]!;
	return /^(?:mcp[-_]{1,2})?t3[-_ ]?code(?:__|[-_.:/ ])(.+)$/i.exec(n)?.[1] ?? n;
};
// Codex runs tools through one of its own, which T3's client reads as any of them.
const CODEX_EXECUTE = 'execute';

// The data a tool's output carries, or null for output that is plain text or
// reports a failure. T3 sends outputs trimmed (`outputOmitted`) but keeps the
// parts its client draws, such as a message an agent sent you or a page it
// rendered. An output is JSON text, an object, or MCP content blocks, and is
// read here as T3's client reads it.
const outputData = (v: unknown, depth = 0): Record<string, unknown> | null => {
	if (depth > 6) return null;
	if (typeof v === 'string') {
		let parsed: unknown;
		try {
			parsed = JSON.parse(v);
		} catch (e) {
			// Most tool output is text, not JSON.
			if (e instanceof SyntaxError) return null;
			throw e;
		}
		return outputData(parsed, depth + 1);
	}
	if (Array.isArray(v)) {
		for (const block of v) {
			const text = block && typeof block === 'object' ? (block as {text?: unknown}).text : undefined;
			const found = outputData(text ?? block, depth + 1);
			if (found) return found;
		}
		return null;
	}
	if (!v || typeof v !== 'object') return null;
	const o = v as Record<string, unknown>;
	if (o['isError'] === true || o['is_error'] === true || o['_tag'] === 'OrchestratorMcpFailure' || o['error'] != null) return null;
	const inner = o['structuredContent'] ?? o['content'];
	return inner === undefined ? o : outputData(inner, depth + 1);
};

// A page html_render made: T3 keeps it as an attachment of the thread.
const htmlRenderOf = (v: unknown): {attachmentId: string; title: string} | null => {
	if (!v || typeof v !== 'object') return null;
	const r = v as Record<string, unknown>;
	if (typeof r['attachmentId'] !== 'string' || !r['attachmentId'] || typeof r['title'] !== 'string' || typeof r['height'] !== 'number') return null;
	return {attachmentId: r['attachmentId'], title: r['title'].trim().slice(0, 200) || 'HTML'};
};
// An MCP app (an interactive page an MCP server's tool returns), when the
// output is that tool's own.
const mcpAppOf = (v: unknown, toolName: string): {attachmentId: string; title: string} | null => {
	if (!v || typeof v !== 'object') return null;
	const a = v as Record<string, unknown>;
	if (typeof a['attachmentId'] !== 'string' || typeof a['server'] !== 'string' || typeof a['tool'] !== 'string') return null;
	if (toolName !== `${a['server']}.${a['tool']}` && toolName !== `mcp__${a['server']}__${a['tool']}`) return null;
	return {attachmentId: a['attachmentId'], title: `${a['server']} ${a['tool']}`};
};
// A page's title as a file name, the way T3's client names a saved page.
const pageFileName = (title: string) =>
	`${
		title
			.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 120)
			.trim() || 'Page'
	}.html`;

// ---- the conversation -------------------------------------------------------

type DiffLine = {n: number; s: ' ' | '+' | '-'; t: string};
type ChatAttachment = {type: string; id: string; name: string; mimeType: string};
type T3Question = {id: string; header: string; question: string; options: {label: string; description: string; value?: string; preview?: string}[]; multiSelect?: boolean; allowCustomAnswer?: boolean; initialAnswer?: string; required?: boolean};

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const answerText = (a: unknown): string => (Array.isArray(a) ? a.map(String).join(', ') : typeof a === 'string' ? a : JSON.stringify(a));

// Where the expanded view reads an item's whole output, when T3 trimmed it.
const fullRef = (it: TurnItem) => (needsFullOutput(it) ? {threadId: String(it['threadId']), itemId: it.id, revision: outputRevision(it)} : null);

const toolMsg = (it: TurnItem): Msg => ({
	kind: 'tool',
	id: it.id,
	name: String(it['toolName'] ?? (it.type === 'web_search' ? 'WebSearch' : 'Search')),
	arg: toolArg(it['input'] ?? it['pattern'] ?? (it['patterns'] as string[] | undefined)?.[0] ?? it.title),
	status: itemStatus(it),
	out: lines(typeof it['output'] === 'string' ? it['output'] : ''),
	full: fullRef(it),
});

// The message T3 Code's client used to send to carry out a plan, which T3
// still keeps out of the input's history. The plan follows it.
export const PLAN_IMPLEMENTATION_PREFIX = 'PLEASE IMPLEMENT THIS PLAN:\n';

// Files attached to a message, each a line a click opens.
const attachmentMsgs = (it: TurnItem): Msg[] =>
	// An assistant's message may have none.
	((it['attachments'] ?? []) as ChatAttachment[]).map((a, i) => ({
		kind: 'open',
		id: `${it.id}:attachment:${i}`,
		what: a.type === 'image' ? 'image' : 'file',
		title: a.name,
		target: assetLink({kind: 'attachment', attachmentId: a.id, name: a.name, mimeType: a.mimeType}),
	}));

// Whether an approval or a question still waits for you. Its item can arrive
// a moment before the runtime request it belongs to, and is still waiting then.
const waiting = (it: TurnItem, request: RuntimeRequest | undefined) => (request ? request.status === 'pending' : it.status === 'waiting' || it.status === 'pending' || it.status === 'running');

// A call to one of t3tui's own tools, as the conversation shows it: what it
// said, and not that it was a call.
const saidMsgs = (id: string, e: Entry): Msg[] => {
	const logged = (lines: {text: string; note: string | null}[]): Msg[] => lines.map((l, i) => ({kind: 'said', id: `${id}:${i}`, what: 'log', text: plain(l.text), detail: l.note}));
	if (e.type === 'tries') return logged(e.tries.map(t => ({text: copy.log.tried(e.figure, t.name, t.value === null ? copy.log.noFigure : figure(t.value, e.unit)), note: t.note})));
	if (e.type === 'jobs') return logged(e.jobs.map(j => ({text: copy.log.job(copy.log.states[j.state], j.text), note: j.note})));
	if (e.type === 'withdraw') return [{kind: 'said', id, what: 'withdrawn', text: copy.desk.withdrew(plain(e.because)), detail: null}];
	return e.type === 'news'
		? [{kind: 'said', id, what: 'news', text: plain(e.text), detail: null}]
		: [
				{
					kind: 'said',
					id,
					what: e.need.kind,
					text: e.need.text,
					detail: [e.need.why, e.need.options.map(o => `- ${o.label}${o.detail ? `: ${o.detail}` : ''}`).join('\n'), e.need.command && `\`\`\`sh\n${e.need.command.text}\n\`\`\``].filter(Boolean).join('\n\n') || null,
				},
			];
};

// What T3's own tools gave you, as the conversation shows it: a message sent
// with send_to_user, or a page made with html_render.
const gaveYou = (it: DeskItem): ReturnType<NonNullable<Parameters<typeof deskOf>[0]['gave']>> => {
	if (it.type !== 'dynamic_tool' || it.status !== 'completed') return null;
	const [m] = itemMsgsOf(it as TurnItem, homedir(), undefined);
	if (m?.kind === 'assistant') return {kind: 'sent', text: headline(m.text)};
	return m?.kind === 'open' && m.what === 'page' ? {kind: 'made', text: m.title, link: m.target} : null;
};
// A step of the agent's in a few words, for the strip over the page while it works.
// Claude says with each command what it is for, which T3 keeps; Codex's are shown as they
// are. Reading a file says nothing to anyone but the agent.
const stepOf = (it: DeskItem): string | null => {
	const said = String(it['description'] ?? '').trim();
	const base = (path: unknown) => String(path ?? '').split('/').at(-1)!;
	switch (it.type) {
		case 'command_execution':
			return said || String(it['input'] ?? it['command'] ?? '').trim().split('\n')[0]! || null;
		case 'web_search':
			return copy.step.searched(toolArg(it['input'] ?? it['patterns'] ?? it['title']));
		case 'file_change': {
			const [change] = (it['changes'] ?? []) as {path?: string}[];
			const path = base(change?.path ?? it['path'] ?? it['title']);
			return path && copy.step.changed(path);
		}
		case 'subagent':
			return copy.step.helper(String(it['title'] ?? '').trim());
		case 'dynamic_tool': {
			const name = String(it['toolName'] ?? '');
			if (/^(Read|Glob|Grep|LS|ToolSearch|TodoWrite|TaskUpdate|TaskCreate|TaskList)$/.test(name)) return null;
			return said || name.replace(/^mcp__/, '').replace(/__/g, ': ').replace(/_/g, ' ') || null;
		}
		default:
			return null;
	}
};
// T3 sends a new version of a thread for every change to it, most of which are
// no change to its desk, so whatever in it says the same as before stays the same
// object. What draws it is made again only for what differs.
const sameAs = <T>(old: T, now: T): T => {
	if (old === now || typeof old !== 'object' || typeof now !== 'object' || old === null || now === null || Array.isArray(old) !== Array.isArray(now)) return now;
	const [x, y] = [old as Record<string, unknown>, now as Record<string, unknown>];
	const keys = Object.keys(y);
	const merged = keys.map(k => sameAs(x[k], y[k]));
	if (keys.length === Object.keys(x).length && merged.every((v, i) => Object.is(v, x[keys[i]!]))) return old;
	return (Array.isArray(now) ? merged : Object.fromEntries(keys.map((k, i) => [k, merged[i]]))) as T;
};
const desks = new WeakMap<Projection, {page: Stored | null; desk: Desk}>();
const lastDesk = new Map<string, WeakRef<Desk>>();
export const deskOfThread = (p: Projection, page: Stored | null): Desk => {
	const known = desks.get(p);
	if (known && known.page === page) return known.desk;
	let desk = deskOf({items: p.visibleTurnItems.map(v => ({item: v.item, own: v.visibility === 'local'})), runs: p.runs, messages: p.messages, page, gave: gaveYou, step: stepOf});
	const old = lastDesk.get(p.thread.id)?.deref();
	if (old) desk = sameAs(old, desk);
	desks.set(p, {page, desk});
	lastDesk.set(p.thread.id, new WeakRef(desk));
	return desk;
};
// What the agent needs from you, as the prompt asks it: everything to answer, and
// every command to run, together, so that your answers go in one message. What you
// have to do away from the screen has a prompt of its own, for when you have done
// it, and so has what was asked before you last wrote. T3 knows nothing of these,
// so their request ids are t3tui's own.
//
// The answers to pick from are the agent's, and t3tui adds only that a task is
// done: anything else it could offer would be a guess at what fits (it used to
// offer "You decide" for what your username is). With none of the agent's own, you
// start in the line you type in.
const needsRequest = (threadId: string, requestId: string, needs: Need[]): Question => ({
	kind: 'question',
	threadId,
	from: null,
	requestId,
	live: true,
	dismissible: true,
	ask: needs,
	items: needs.map(n => ({
		id: n.key,
		header: copy.desk.needsYou,
		question: n.text,
		about: [n.why, n.sides && sidesText(n.sides, copy.desk.sides), n.how.map((t, i) => `${i + 1}. ${t}`).join('\n')].filter(Boolean).join('\n\n') || null,
		options: [
			...n.options.map(o => ({label: o.label, description: o.detail ?? '', value: o.label, preview: null})),
			...(n.kind === 'action' ? [{label: copy.desk.doneIt, description: '', value: copy.desk.doneIt, preview: null}] : []),
		],
		multiSelect: false,
		allowCustom: true,
		typeFirst: n.options.length === 0 && n.command === null,
		initialAnswer: null,
		required: null,
	})),
});
const needsRequests = (threadId: string, {needs, passed}: Pick<Desk, 'needs' | 'passed'>): Question[] => {
	const here = needs.filter(n => !isErrand(n));
	return [...(here.length ? [needsRequest(threadId, 'desk', here)] : []), ...[...needs.filter(isErrand), ...passed].map(n => needsRequest(threadId, `desk:${n.key}`, [n]))];
};

// The lines of the conversation a turn item becomes, in T3's order. `request`
// is the runtime request an approval or a question item belongs to, which
// holds how it was answered. Items T3's own client leaves out of its timeline
// become nothing here too (checkpoints, T3 preparing the workspace), as do
// requests still waiting, which show in place of the input instead.
export const buildItemMsgs = (it: TurnItem, cwd: string, request: RuntimeRequest | undefined): Msg[] => {
	const event = (tone: Extract<Msg, {kind: 'event'}>['tone'], title: string, more: string[] = []): Msg[] => [{kind: 'event', id: it.id, tone, title, lines: more}];
	switch (it.type) {
		case 'user_message':
			// Approving a plan sends the plan back; it is shown as the approval, as Claude Code shows it.
			if (String(it['text']).startsWith(PLAN_IMPLEMENTATION_PREFIX)) return [{kind: 'event', id: it.id, tone: 'ok', title: copy.items.planApproved, lines: []}];
			return [{kind: 'user', id: it.id, text: String(it['text'] ?? ''), at: time(it.startedAt)}, ...attachmentMsgs(it)];
		case 'assistant_message': {
			const text = String(it['text'] ?? '').replace(/^\n+/, '').trimEnd();
			return [...(text.trim() ? [{kind: 'assistant' as const, id: it.id, text}] : []), ...attachmentMsgs(it)];
		}
		case 'reasoning':
			return String(it['text'] ?? '').trim() ? [{kind: 'thinking', id: it.id, text: String(it['text']).trim()}] : [];
		case 'command_execution': {
			// T3's own "Preparing workspace" step isn't something the agent did.
			if (it['input'] === 'Preparing workspace') return [];
			const failed = it['outputIndicatesFailure'] === true || (typeof it['exitCode'] === 'number' && it['exitCode'] !== 0);
			return [
				{
					kind: 'tool',
					id: it.id,
					name: 'Bash',
					arg: toolArg(it['input']),
					status: failed && it.status === 'completed' ? 'err' : itemStatus(it),
					out: lines(it['output']).length ? lines(it['output']) : typeof it['exitCode'] === 'number' && it['exitCode'] !== 0 ? [`exit ${it['exitCode']}`] : [],
					full: fullRef(it),
				},
			];
		}
		case 'dynamic_tool': {
			const name = String(it['toolName'] ?? '');
			// Shown as the plan they propose and the answers you gave.
			if (name === 'ExitPlanMode' || name === 'AskUserQuestion') return [];
			const entry = entryOf(it);
			if (entry) return saidMsgs(it.id, entry);
			const own = name === CODEX_EXECUTE ? CODEX_EXECUTE : t3ToolName(name);
			const data = it.status === 'completed' ? outputData(it['output']) : null;
			const sent = data?.['sentMessage'];
			if ((own === 'send_to_user' || own === CODEX_EXECUTE) && typeof sent === 'string' && sent.trim() && sent.length <= 4000) return [{kind: 'assistant', id: it.id, text: sent}];
			const page = (own === 'html_render' || own === CODEX_EXECUTE) && data ? htmlRenderOf(data['htmlRender']) : null;
			if (page) return [{kind: 'open', id: it.id, what: 'page', title: page.title, target: assetLink({kind: 'attachment', attachmentId: page.attachmentId, name: pageFileName(page.title), mimeType: 'text/html'})}];
			const out: Msg[] = [toolMsg(it)];
			const app = data ? mcpAppOf(data['t3McpApp'], name) : null;
			if (app) out.push({kind: 'open', id: `${it.id}:app`, what: 'app', title: app.title, target: assetLink({kind: 'attachment', attachmentId: app.attachmentId, name: pageFileName(app.title), mimeType: 'text/html'})});
			// An image the agent looked at (Claude's Read of a picture), on the thread's machine.
			const viewed = it['viewedImagePath'];
			if (typeof viewed === 'string') out.push({kind: 'open', id: `${it.id}:viewed`, what: 'image', title: posixBasename(viewed), target: viewed});
			// Images a tool returned are left out of the conversation T3 sends,
			// as its own conversation leaves them out.
			return out;
		}
		case 'file_search':
		case 'web_search':
			return [toolMsg(it)];
		case 'file_change': {
			const file = String(it['fileName'] ?? '');
			const add = it['additions'];
			const del = it['deletions'];
			const oldStr = typeof it['oldStr'] === 'string' ? it['oldStr'] : null;
			const newStr = typeof it['newStr'] === 'string' ? it['newStr'] : null;
			let oldN = 0;
			let newN = 0;
			// The diff when T3 has one; otherwise the old and new text of the edit, unnumbered.
			const diff = lines(it['diffStr']).length
				? lines(it['diffStr'])
						.filter(l => !l.startsWith('+++') && !l.startsWith('---'))
						.flatMap((l): DiffLine[] => {
							// A hunk header only sets where each side's numbering continues.
							// Removed lines carry their old line number, others their new one.
							const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
							if (hunk) {
								oldN = Number(hunk[1]) - 1;
								newN = Number(hunk[2]) - 1;
								return [];
							}
							const s = l[0] === '+' ? '+' : l[0] === '-' ? '-' : ' ';
							if (s === '-') return [{n: ++oldN, s, t: l.slice(1)}];
							if (s === '+') return [{n: ++newN, s, t: l.slice(1)}];
							oldN++;
							return [{n: ++newN, s, t: l.slice(1)}];
						})
				: [...lines(oldStr).map((t): DiffLine => ({n: 0, s: '-', t})), ...lines(newStr).map((t): DiffLine => ({n: 0, s: '+', t}))];
			return [
				{
					kind: 'diff',
					id: it.id,
					file: shownPath(file, cwd),
					added: typeof add === 'number' ? add : null,
					removed: typeof del === 'number' ? del : null,
					created: newStr !== null && !oldStr,
					lines: diff,
				},
			];
		}
		case 'subagent':
			return [{kind: 'tool', id: it.id, name: 'Agent', arg: toolArg(it['prompt']), status: itemStatus(it), out: lines(it['result']), full: null}];
		case 'run_interrupt_request':
			return event('muted', String(it['message']) || copy.items.stopping);
		case 'run_interrupt_result':
			return [{kind: 'interrupted', id: it.id}];
		case 'error': {
			const f = it['failure'] as {message: string; code: string | null; verificationUrl?: string};
			// T3 leaves out a workspace that was being prepared when the run was cancelled.
			if (it.status === 'cancelled' && f.code === 'workspace_preparation_failed') return [];
			const err: Msg = {kind: 'error', id: it.id, text: f.message};
			return f.verificationUrl ? [err, {kind: 'open', id: `${it.id}:verify`, what: 'link', title: copy.items.verify, target: f.verificationUrl}] : [err];
		}
		case 'proposed_plan':
			return [{kind: 'plan', id: it.id, markdown: String(it['markdown'] ?? '')}];
		case 'todo_list':
			return [{kind: 'todo', id: it.id, steps: (it['steps'] as {text: string; status: 'pending' | 'running' | 'completed'}[]).map(s => ({text: s.text, status: s.status})), explanation: String(it['explanation'] ?? '')}];
		case 'system_notice': {
			const [first = '', ...rest] = String(it['message']).split('\n');
			const level = it['level'];
			return event(level === 'error' ? 'err' : level === 'info' ? 'muted' : 'warn', first, rest);
		}
		case 'notification':
			return event(it['outcome'] === 'failed' ? 'err' : 'muted', String(it['summary']), lines(it['detail']));
		case 'compaction': {
			const before = it['beforeTokenCount'];
			const after = it['afterTokenCount'];
			return event('muted', typeof before === 'number' && typeof after === 'number' ? copy.items.compactedTokens(tokens(before), tokens(after)) : copy.items.compacted);
		}
		case 'handoff':
			return event('muted', copy.items.handoff(typeof it['toModel'] === 'string' ? it['toModel'] : null), lines(it['summary']));
		case 'fork':
			return event('muted', copy.items.forked);
		case 'thread_created':
			return event('muted', copy.items.threadCreated(String(it['targetModel'])));
		case 'checkpoint':
			return [];
		case 'approval_request': {
			if (waiting(it, request)) return [];
			const prompt = String(it['prompt'] ?? it['requestKind']);
			const d = request?.decision;
			const title =
				d === 'accept' ? copy.items.approved : d === 'acceptForSession' ? copy.items.approvedSession : d === 'acceptAlways' ? copy.items.approvedAlways : d === 'decline' ? copy.items.declined : d === 'cancel' ? copy.items.stopped : copy.items.requestEnded;
			const tone = d === 'accept' || d === 'acceptForSession' || d === 'acceptAlways' ? 'ok' : d === 'decline' || d === 'cancel' ? 'err' : 'muted';
			// Feedback sent with a decline follows as a message of yours, as T3 records it.
			return event(tone, `${title} ${g.dot} ${prompt.split('\n')[0]}`);
		}
		case 'user_input_request': {
			if (waiting(it, request)) return [];
			const questions = it['questions'] as T3Question[];
			const answers = (it['questionAnswer'] as {answers: Record<string, unknown>} | undefined)?.answers ?? request?.answers;
			if (!answers) return event('muted', copy.items.notAnswered, questions.map(q => `${g.dot} ${q.question}`));
			return event('muted', copy.items.answered, questions.map(q => `${g.dot} ${q.question} → ${q.id in answers ? answerText(answers[q.id]) || copy.items.blank : copy.items.skipped}`));
		}
		case 'secret_request': {
			const label = String(it['label']);
			const s = it['secretStatus'];
			if (s === 'pending') return [];
			return event(s === 'saved' ? 'ok' : 'muted', s === 'saved' ? copy.items.secretSaved(label) : s === 'declined' ? copy.items.secretDeclined(label) : copy.items.secretEnded(label));
		}
		case 'link_request': {
			const s = it['linkStatus'];
			if (s === 'pending') return [];
			const target = typeof it['linkedLabel'] === 'string' ? shortLabel(it['linkedLabel']) : typeof it['url'] === 'string' ? it['url'] : null;
			const linkedAccess = it['linkedAccess'];
			const access = typeof linkedAccess === 'string' ? copy.link.access[linkedAccess]?.name : null;
			if (access === undefined) throw new Error(`T3 linked a machine with an access level t3tui doesn't know: ${String(linkedAccess)}`);
			if (s === 'linked') return event('ok', copy.items.linked(target, access));
			if (s === 'failed') return event('err', copy.items.linkFailed(typeof it['failure'] === 'string' ? it['failure'] : null));
			return event('muted', s === 'declined' ? copy.items.linkDeclined : copy.items.requestEnded);
		}
		case 'feedback_request': {
			const s = it['feedbackStatus'];
			if (s === 'pending') return [];
			return event(s === 'sent' ? 'ok' : 'muted', s === 'sent' ? copy.items.feedbackSent : s === 'declined' ? copy.items.feedbackDeclined : copy.items.requestEnded);
		}
		default:
			// A kind of item newer than this client.
			return event('muted', copy.items.unknown(it.type.replaceAll('_', ' ')));
	}
};

// A run that has finished ends with a line saying how long it took, as Claude
// Code ends each turn.
const FINISHED_RUN = new Set(['completed', 'failed']);
const buildTurnMsg = (r: Run): Msg | null =>
	FINISHED_RUN.has(r.status) && r.startedAt && r.completedAt
		? {kind: 'turn', id: `turn-${r.id}`, seconds: Math.max(1, Math.round((time(r.completedAt) - time(r.startedAt)) / 1000)), at: time(r.completedAt)}
		: null;

// Each item's lines are remembered against the records they were made from.
// T3's records keep their objects until they change (see `kept`), so an
// unchanged item is the same object every time, and the conversation view
// only lays out the ones that are new.
const itemMsgs = new WeakMap<TurnItem, {cwd: string; request: RuntimeRequest | undefined; msgs: Msg[]}>();
const turnMsgs = new WeakMap<Run, Msg | null>();
const itemMsgsOf = (it: TurnItem, cwd: string, request: RuntimeRequest | undefined): Msg[] => {
	const known = itemMsgs.get(it);
	if (known && known.cwd === cwd && known.request === request) return known.msgs;
	const msgs = buildItemMsgs(it, cwd, request);
	itemMsgs.set(it, {cwd, request, msgs});
	return msgs;
};
const turnMsg = (r: Run): Msg | null => {
	if (!turnMsgs.has(r)) turnMsgs.set(r, buildTurnMsg(r));
	return turnMsgs.get(r)!;
};

const toMessages = (items: TurnItem[], cwd: string, runs: Run[], requests: RuntimeRequest[]): Msg[] => {
	const out: Msg[] = [];
	const runsById = new Map(runs.map(r => [r.id, r]));
	const requestsById = new Map(requests.map(r => [r.id, r]));
	// An answer to a question the agent asked while it kept working arrives as
	// a message of yours, which T3's client leaves out: the question shows it.
	const asyncAnswers = new Set(items.flatMap(it => (it.type === 'user_input_request' && it['questionAnswer'] ? [`async-answer:${(it['questionAnswer'] as {requestId: string}).requestId}`] : [])));
	items.forEach((it, i) => {
		const hidden = it.type === 'user_message' && asyncAnswers.has(String(it['messageId']));
		const requestId = it['requestId'];
		if (!hidden) for (const m of itemMsgsOf(it, cwd, typeof requestId === 'string' ? requestsById.get(requestId) : undefined)) out.push(m);
		// The last item of a finished run is followed by its duration.
		const next = items[i + 1];
		const run = it['runId'] && (!next || next['runId'] !== it['runId']) ? runsById.get(String(it['runId'])) : undefined;
		const turn = run ? turnMsg(run) : null;
		if (turn) out.push(turn);
	});
	return out;
};

// ---- keeping the open thread current --------------------------------------

const upsert = <T extends {id: string}>(list: T[], value: T): T[] => {
	const i = list.findIndex(x => x.id === value.id);
	if (i === -1) return [...list, value];
	const next = list.slice();
	next[i] = value;
	return next;
};

// T3 reports each change to a thread as the whole changed record. The kinds
// the screen draws go straight into the thread's projection, so a message or
// a finished tool shows as it happens. Returns null for a change that isn't
// applied this way (a record removed, or a kind the screen doesn't draw); the
// thread is read again shortly after every event, which picks those up.
type ThreadEvent = {type: string; payload?: {id?: unknown}};
// What a thread's stream (subscribeThread) sends: the thread whole, each event
// after that, and, once it is up to date, "synchronized".
type ThreadItem = {kind: 'snapshot'; snapshotSequence: number; projection: Projection} | {kind: 'event'; sequence: number; event: ThreadEvent} | {kind: 'synchronized'};
const applyEvent = (p: Projection, event: ThreadEvent): Projection | null => {
	const kind = /^(.+)\.(created|updated)$/.exec(event.type)?.[1];
	const payload = event.payload;
	if (!kind || !payload || typeof payload.id !== 'string') return null;
	if (kind === 'run') {
		const run = payload as Run;
		// A rewind says so on each run it takes back, and T3 leaves all such a
		// run wrote out of the thread.
		return {...p, runs: upsert(p.runs, run), ...(run.status === 'rolled_back' && {visibleTurnItems: p.visibleTurnItems.filter(v => v.item.runId !== run.id)})};
	}
	if (kind === 'message') return {...p, messages: upsert(p.messages, payload as ThreadMessage)};
	if (kind === 'runtime-request') return {...p, runtimeRequests: upsert(p.runtimeRequests, payload as RuntimeRequest)};
	if (kind === 'turn-item') {
		const item = payload as TurnItem;
		const i = p.visibleTurnItems.findIndex(v => v.item.id === item.id);
		// An item arriving as it happens is the thread's own.
		if (i === -1) return {...p, visibleTurnItems: [...p.visibleTurnItems, {item, visibility: 'local'}]};
		const next = p.visibleTurnItems.slice();
		next[i] = {...next[i]!, item};
		return {...p, visibleTurnItems: next};
	}
	return null;
};

// A thread read again from T3 comes back as all-new objects. Records that are
// unchanged keep the objects already held, so everything remembered against
// them (the lines above, and the rows the view laid out) stays valid.
const asText = new WeakMap<object, string>();
const textOf = (o: object) => {
	let text = asText.get(o);
	if (text === undefined) asText.set(o, (text = JSON.stringify(o)));
	return text;
};
const kept = <T extends object>(old: T[], fresh: T[], idOf: (x: T) => string): T[] => {
	const byId = new Map(old.map(x => [idOf(x), x]));
	return fresh.map(x => {
		const before = byId.get(idOf(x));
		return before && textOf(before) === textOf(x) ? before : x;
	});
};
//
// Only opening a thread (subscribeThread) gets all of it. Reading it again
// (getThreadProjection) gets its newest part only, the last 77 items in T3
// Code 0.1.12, so the items held from before that part's first item are kept
// ahead of it. They are still the thread's: T3 always leaves out the oldest
// items and never the ones between, and a rewind, the one thing that removes
// items, cuts the newest end.
export const settled = (old: Projection | undefined, fresh: Projection): Projection => {
	if (!old) return fresh;
	const first = fresh.visibleTurnItems[0]?.item.id;
	const older = old.visibleTurnItems.slice(0, Math.max(0, old.visibleTurnItems.findIndex(v => v.item.id === first)));
	// It has only the newest messages and runs too, those of the items it has.
	const firstRun = Math.min(...fresh.runs.map(r => r.ordinal));
	const firstMessage = fresh.messages.map(m => m.createdAt ?? '').sort()[0];
	const olderRuns = fresh.runs.length ? old.runs.filter(r => r.ordinal < firstRun) : [];
	const olderMessages = firstMessage === undefined ? [] : old.messages.filter(m => (m.createdAt ?? '') < firstMessage);
	const items = kept(old.visibleTurnItems.map(v => v.item), fresh.visibleTurnItems.map(v => v.item), x => x.id);
	return {
		...fresh,
		runs: [...olderRuns, ...kept(old.runs, fresh.runs, x => x.id)],
		messages: [...olderMessages, ...kept(old.messages, fresh.messages, x => x.id)],
		runtimeRequests: kept(old.runtimeRequests, fresh.runtimeRequests, x => x.id),
		visibleTurnItems: [...older, ...fresh.visibleTurnItems.map((v, i) => (v.item === items[i] ? v : {...v, item: items[i]!}))],
	};
};

// The messages waiting behind the running turn, in the order T3 will send them.
const queuedMessages = (p: Projection): QueuedMessage[] => {
	const own = new Map(p.messages.filter(m => m.delegatedCompletion === undefined && m.notification === undefined).map(m => [m.id, m]));
	return p.runs
		.filter(r => r.status === 'queued' && r.userMessageId !== null && own.has(r.userMessageId))
		.sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal)
		.map(r => {
			const m = own.get(r.userMessageId!)!;
			return {id: m.id, text: m.context?.guest?.text ?? m.text ?? '', at: time(m.createdAt), answers: toldIn(m).answers};
		});
};

// ---- /continue ---------------------------------------------------------------

// Where a rewind to a message goes back to, by T3 Code 0.1.15's own rule for
// its "Edit from here" button: the checkpoint T3 took as the run before that
// message's run finished, or, for the thread's first run, the one it took as
// the thread started. A message whose earlier run left no checkpoint (it
// failed, say) can't be rewound to, in T3 either. Files go back too only in a
// thread with its own worktree, and only from a checkpoint that saved them;
// T3 refuses to restore files from any other.
export const rewindPoint = (p: Pick<Projection, 'runs' | 'checkpoints' | 'checkpointScopes'>, messageId: string, worktree: boolean): {checkpoint: Checkpoint; restoreFiles: boolean} => {
	// A run an earlier rewind took back stays listed, but its messages are gone
	// from the thread, so it isn't the run before anything.
	const runs = p.runs.filter(r => r.status !== 'rolled_back').sort((a, b) => a.ordinal - b.ordinal);
	const at = runs.findIndex(r => r.userMessageId === messageId);
	if (at === -1) throw new Error('No run started from that message, so there is nothing to rewind');
	const otherRepositories = new Set(p.checkpointScopes.filter(s => typeof s.repositoryPath === 'string').map(s => s.id));
	const usable = p.checkpoints.filter(c => !otherRepositories.has(c.scopeId) && c.status !== 'stale');
	const before = runs[at - 1];
	const turnCount = before ? usable.findLast(c => c.runId === before.id && c.appRunOrdinal !== null)?.appRunOrdinal : 0;
	const checkpoint =
		turnCount === undefined
			? undefined
			: usable.findLast(c => c.appRunOrdinal === turnCount || (c.appRunOrdinal === null && c.ordinalWithinScope === turnCount && (turnCount === 0 || c.conversationOnly === true)));
	if (!checkpoint) throw new Error('T3 has no checkpoint from before that message, so it cannot be rewound');
	return {checkpoint, restoreFiles: worktree && !checkpoint.conversationOnly && checkpoint.status === 'ready'};
};

// What /continue carries on, by T3 Code 0.1.12's own rule for its "Resume
// thread" button (its web client's, which its server checks again): `stopped`
// is the run that ran last, when it was stopped (Esc and /stop both interrupt
// it); `resumable` says whether T3 can carry it on; `heldQueue` whether T3 is
// holding back queued messages, which T3's button releases as well.
// `failed` is for the run that ran last having failed (the agent was signed
// out, the network dropped, a usage limit ran out), which T3's button doesn't
// cover and its server refuses to carry on as a stopped run: `heard` when the
// message behind it reached the agent, whose session then holds it, so that an
// ordinary message carries on from there; `unheard` when it never did.
export type Continuation = {stopped: string | null; resumable: boolean; failed: 'heard' | 'unheard' | null; heldQueue: boolean};
export const toContinue = (p: Pick<Projection, 'runs' | 'attempts' | 'providerThreads' | 'providerSessions' | 'providerTurns'>): Continuation => {
	const last = lastRun(p.runs);
	const stopped = last?.status === 'interrupted' ? last : null;
	return {
		stopped: stopped?.id ?? null,
		resumable: stopped !== null && (resumesNatively(p, stopped) || neverReachedAgent(p, stopped.id)),
		failed: last?.status !== 'failed' ? null : neverReachedAgent(p, last.id) ? 'unheard' : 'heard',
		heldQueue: p.runs.some(r => r.status === 'queued' && r.queueHeld === true),
	};
};
// The run that ran last: the one still going, or else the one that finished
// last (the later one when two finished together). Queued runs, and runs
// cancelled before they started, never ran.
const lastRun = (runs: Run[]): Run | null => {
	const end = (r: Run) => (r.completedAt ? Date.parse(r.completedAt) : Infinity);
	let last: Run | null = null;
	for (const r of runs) {
		if (r.status === 'queued' || (r.status === 'cancelled' && r.startedAt === null)) continue;
		if (last === null || (end(r) === end(last) ? r.ordinal > last.ordinal : end(r) > end(last))) last = r;
	}
	return last;
};
// Whether the agent session the run was on can pick up a stopped turn where
// it was cut off. Claude's and Codex's can; Antigravity's can't.
const resumesNatively = (p: Pick<Projection, 'providerThreads' | 'providerSessions'>, run: Run): boolean => {
	const sessionId = p.providerThreads.find(t => t.id === run.providerThreadId)?.providerSessionId;
	const session = sessionId == null ? p.providerSessions.findLast(s => s.providerInstanceId === run.providerInstanceId) : p.providerSessions.find(s => s.id === sessionId);
	return session?.capabilities.turns.supportsNativeResume !== false;
};
// Whether the message behind a run never reached the agent, so that T3 can
// send it again if the run was stopped: following the run, and the runs it
// carried on in turn, back to one that never reached the agent or was
// restarted by a steer since it last did. (T3's unsentManualContinuationSource.)
const neverReachedAgent = (p: Pick<Projection, 'runs' | 'attempts' | 'providerTurns'>, runId: string): boolean => {
	const runs = new Map(p.runs.map(r => [r.id, r]));
	const delivered = new Set(p.providerTurns.filter(t => t.promptDropped !== true).map(t => t.runAttemptId));
	const latest = (id: string, matches: (a: RunAttempt) => boolean) => Math.max(0, ...p.attempts.filter(a => a.runId === id && matches(a)).map(a => a.attemptOrdinal));
	const seen = new Set<string>();
	for (let id: string | undefined = runId; id !== undefined && !seen.has(id); ) {
		seen.add(id);
		const run = runs.get(id);
		if (!run) return false;
		const reached = latest(id, a => delivered.has(a.id));
		if (latest(id, a => a.reason === 'steering_restart') > reached) return true;
		if (reached > 0) return false;
		if (run.manualContinuationOfRunId === undefined) return true;
		id = run.manualContinuationOfRunId;
	}
	return false;
};

type Conversations = Pick<Projection, 'providerThreads'> & {thread: Pick<Projection['thread'], 'id' | 'activeProviderThreadId'>};
// The agent conversation the thread is on; undefined until it has one.
export const conversationOf = (p: Conversations) => p.providerThreads.find(pt => pt.id === p.thread.activeProviderThreadId);
// The thread's own Claude conversation that ran last, which it may since have
// handed to another agent; undefined when Claude never started one. One T3
// imported and hasn't run yet comes after those that have.
export const claudeConversationOf = (p: Conversations) =>
	p.providerThreads
		.filter(pt => pt.appThreadId === p.thread.id && pt.driver === 'claudeAgent' && pt.nativeThreadRef)
		.sort((a, b) => (b.lastRunOrdinal ?? -1) - (a.lastRunOrdinal ?? -1))[0];

// How much of its context window the thread's agent has used, from the two
// places T3's own meter reads, in its order (T3 Code 0.1.12's web client,
// the functions that pick the usage and build the meter): the newest token
// report among the turns of the agent conversation the thread is on, and when
// no turn has reported, that conversation's own contextUsage. Null until the
// agent has reported one. After the conversation is compacted the old figure
// no longer holds, so it is null until the next report; T3's meter shows the
// compaction's own after-count there, which t3tui doesn't read.
export const contextOf = (p: Conversations & Pick<Projection, 'providerTurns' | 'visibleTurnItems'>): ThreadDetail['context'] => {
	const conversation = conversationOf(p);
	if (!conversation) return null;
	const reported = p.providerTurns
		.flatMap(t => (t.providerThreadId === conversation.id && t.tokenUsage ? [t.tokenUsage] : []))
		.sort((a, b) => time(b.updatedAt) - time(a.updatedAt))[0];
	const usage = reported ?? conversation.contextUsage;
	if (!usage) return null;
	const reportedAt = time(reported ? reported.updatedAt : conversation.updatedAt);
	const compacted = p.visibleTurnItems.some(v => v.item.type === 'compaction' && v.item.status === 'completed' && time((v.item['completedAt'] as string | null | undefined) ?? v.item.startedAt) > reportedAt);
	return compacted ? null : {used: usage.usedTokens, max: usage.maxTokens ?? null};
};

// T3's own choices for an approval when the agent offers none of its own.
const DEFAULT_APPROVAL_OPTIONS: Approval['options'] = (['accept', 'acceptForSession', 'decline', 'cancel'] as const).map(decision => ({decision, label: null, warning: null}));
const APPROVAL_DECISIONS = new Set<string>(['accept', 'acceptForSession', 'acceptAlways', 'decline', 'cancel']);

// What T3 waits on you for in a thread, oldest first: the runtime requests
// it shows a prompt for (approvals and questions; T3 answers the other kinds
// itself), the cards only you can answer (a secret, a machine to link, a
// report to send), and the messages a guest suggested. A card inherited by a
// fork is answered in the thread that asked, as in T3. `from` names the
// subagent the requests are from, for a subagent's thread.
export const pendingRequests = (p: Projection, from: string | null): PendingRequest[] => {
	const threadId = p.thread.id;
	const runtime = new Map(p.runtimeRequests.filter(r => r.status === 'pending').map(r => [r.id, r]));
	// The latest item of each runtime request, as T3's client picks it.
	const byRequest = new Map<string, {ordinal: number; request: PendingRequest}>();
	const cards: {ordinal: number; request: PendingRequest}[] = [];
	for (const {item: it, visibility} of p.visibleTurnItems) {
		const requestId = it['requestId'];
		const r = typeof requestId === 'string' ? runtime.get(requestId) : undefined;
		if (r && it.type === 'approval_request') {
			const options = it['options'] as {decision: string; label: string; warning?: string}[] | undefined;
			const override = it['fullAccessOverride'];
			byRequest.set(r.id, {
				ordinal: it.ordinal,
				request: {
					kind: 'approval',
					threadId,
					from,
					requestId: r.id,
					requestKind: String(it['requestKind']),
					prompt: String(it['prompt'] ?? it['requestKind']),
					reason: String(it['reason'] ?? ''),
					options: options
						? options.map(o => {
								if (!APPROVAL_DECISIONS.has(o.decision)) throw new Error(`T3 offered an approval choice t3tui doesn't know: ${o.decision}`);
								return {decision: o.decision as ApprovalDecision, label: o.label, warning: o.warning ?? null};
							})
						: DEFAULT_APPROVAL_OPTIONS,
					live: r.responseCapability.type === 'live',
					feedback: r.responseCapability.type === 'live' && r.responseCapability.supportsFeedback === true,
					whyAsked: override === 'ask_rule' ? copy.approval.whyAskRule : override === 'provider_check' ? copy.approval.whyProviderCheck : null,
				},
			});
		}
		if (r && it.type === 'user_input_request') {
			const message = it['responseMode'] === 'message' || r.responseCapability.type === 'message';
			byRequest.set(r.id, {
				ordinal: it.ordinal,
				request: {
					kind: 'question',
					threadId,
					from,
					requestId: r.id,
					live: r.responseCapability.type !== 'not_resumable',
					dismissible: message,
					items: (it['questions'] as T3Question[]).map(q => ({
						id: q.id,
						header: q.header,
						question: q.question,
						// An option is answered by its own value, or else by its label.
						options: q.options.map(o => ({label: o.label, description: o.description, value: o.value ?? o.label.trim(), preview: o.preview ?? null})),
						multiSelect: q.multiSelect === true,
						allowCustom: q.allowCustomAnswer !== false,
						initialAnswer: q.initialAnswer ?? null,
						required: q.required ?? null,
					})),
				},
			});
		}
		if (visibility !== 'local') continue;
		if (isPendingSecret(it)) {
			const fields = it['fields'] as {name: string; label: string; placeholder?: string; secret?: boolean}[] | undefined;
			const label = String(it['label']);
			cards.push({
				ordinal: it.ordinal,
				request: {
					kind: 'secret',
					threadId,
					from,
					itemId: it.id,
					label,
					reason: String(it['reason']),
					url: typeof it['url'] === 'string' ? it['url'] : null,
					fields: fields
						? fields.map(f => ({name: f.name, label: f.label, placeholder: f.placeholder ?? '', secret: f.secret ?? true}))
						: [{name: '', label, placeholder: typeof it['placeholder'] === 'string' ? it['placeholder'] : '', secret: true}],
					single: !fields,
				},
			});
		}
		if (it.type === 'link_request' && it['linkStatus'] === 'pending') {
			const str = (k: string) => (typeof it[k] === 'string' ? (it[k] as string) : null);
			cards.push({
				ordinal: it.ordinal,
				request: {kind: 'link', threadId, from, itemId: it.id, reason: String(it['reason']), url: str('url'), environmentId: str('environmentId'), hint: str('hint'), requestedAccess: str('requestedAccess')},
			});
		}
		if (it.type === 'feedback_request' && it['feedbackStatus'] === 'pending') {
			const preview = it['preview'] as {kind: string; subject: string; expected: string; actual: string; workaround: string; trace: {turns: number} | null};
			cards.push({
				ordinal: it.ordinal,
				request: {
					kind: 'feedback',
					threadId,
					from,
					itemId: it.id,
					report: {kind: preview.kind, subject: preview.subject, expected: preview.expected, actual: preview.actual, workaround: preview.workaround, turns: preview.trace?.turns ?? null},
					canIncludeConversation: it['conversationTrace'] !== undefined,
				},
			});
		}
	}
	const guests: PendingRequest[] = (p.thread.guestShare?.messages ?? [])
		.filter(m => m.status === 'pending')
		.map(m => ({kind: 'guest', threadId, from, messageId: m.id, guest: p.thread.guestShare!.guestName, text: m.text}));
	// A plan proposed in plan mode, once the agent has stopped: the newest
	// one still active. T3 counts the thread as waiting on you then.
	const active = new Set(p.plans.filter(x => x.kind === 'proposed_plan' && x.status === 'active').map(x => x.id));
	const proposed =
		p.thread.interactionMode === 'plan' && !p.runs.some(r => WORKING.has(r.status))
			? p.visibleTurnItems.map(v => v.item).findLast(it => it.type === 'proposed_plan' && active.has(String(it['planId'])))
			: undefined;
	const plan: PendingRequest[] = proposed ? [{kind: 'plan', threadId, from, planId: String(proposed['planId']), markdown: String(proposed['markdown'])}] : [];
	return [...[...byRequest.values(), ...cards].sort((a, b) => a.ordinal - b.ordinal).map(x => x.request), ...guests, ...plan];
};

// The addresses of a machine another machine could use: not this machine's
// own loopback addresses, which T3's link card leaves out too.
const reachable = (urls: string[]): string[] => urls.filter(u => {
	if (!u) return false;
	const host = originOf(u) === null ? null : new URL(u).hostname;
	return host !== null && !/^(localhost|127(?:\.\d+){3}|\[::1\]|::1)$/i.test(host);
});
// The address part of a URL, or null for text that isn't one.
const originOf = (url: string): string | null => {
	try {
		return new URL(url).origin;
	} catch (e) {
		if (e instanceof TypeError) return null;
		throw e;
	}
};
// T3's own ranking of a machine's name against the word an agent used for
// it ("vps", "my mac mini"): 0 is the same name, 4 no likeness at all.
const hintRank = (label: string, hint: string): number => {
	const words = (s: string) => ` ${s.toLowerCase().split(/[^\p{L}\p{N}]+/u).join(' ').trim()} `;
	const name = label.trim().toLowerCase();
	const h = hint.trim().toLowerCase().replace(/^(?:my|our|the)\s+/, '');
	return name === h ? 0 : name.startsWith(h) ? 1 : name.includes(h) ? 2 : words(h).includes(words(name)) ? 3 : 4;
};
// The machines for a link request, the one it asks for first: the machine
// it names, then one at the address it names, then by its hint.
const rankForLink = (list: LinkCandidate[], r: LinkRequest): LinkCandidate[] => {
	const at = r.url ? originOf(r.url) : null;
	const score = (c: LinkCandidate) => (c.environmentId === r.environmentId ? -2 : at && c.urls.some(u => originOf(u) === at) ? -1 : r.hint ? hintRank(c.label, r.hint) : 4);
	return list
		.map((c, i) => ({c, i, s: score(c)}))
		.sort((a, b) => a.s - b.s || a.i - b.i)
		.map(x => x.c);
};

// The id an answer to a request is remembered by until T3 reports it answered.
const requestKey = (r: PendingRequest): string =>
	r.kind === 'approval' || r.kind === 'question' ? r.requestId : r.kind === 'guest' ? r.messageId : r.kind === 'plan' ? r.planId : r.itemId;

// A request the thread waits on that you are the one to answer. T3 deals
// with the other kinds itself, and doesn't show them.
const asksYou = (t: ShellThread): boolean => {
	const kind = t.pendingRuntimeRequest?.kind;
	return kind !== undefined && kind !== 'auth_refresh' && kind !== 'dynamic_tool_call';
};
// A subagent T3 started (a delegated task) that waits on you: for an approval,
// or for a card only you can answer. Its questions are for the agent that
// started it, which T3 asks instead. This is T3's own rule (subagentAwaitsUser).
const subagentAwaitsYou = (t: ShellThread): boolean => {
	const pending = t.pendingRuntimeRequest;
	return (
		pending !== null &&
		pending.kind !== 'auth_refresh' &&
		(pending.kind !== 'user_input' || pending.userOnly === true) &&
		t.lineage?.relationshipToParent === 'subagent' &&
		t.creationSource !== 'provider' &&
		t.activityRunStatus != null
	);
};

// ---- environments -----------------------------------------------------------

// T3 refusing to list a folder because it isn't there.
const isMissingFolder = (e: RpcError): boolean =>
	Array.isArray(e.cause_) && e.cause_.some((c: {_tag?: string; error?: {_tag?: string; pathMissing?: boolean}}) => c._tag === 'Fail' && c.error?._tag === 'FilesystemBrowseError' && c.error.pathMissing === true);

type Env = {
	id: string;
	// The id T3 itself knows the machine by, which is what a delegated thread
	// names its parent's machine with. Known for this machine once it has said who it is.
	environmentId: string | null;
	label: string;
	local: boolean;
	conn: RpcConnection | null;
	// Where the machine's server answers HTTP, once t3tui is connected to it,
	// and the login t3tui has there.
	origin: (() => string) | null;
	token: string | null;
	state: ConnectionState;
	projects: Map<string, ShellProject>;
	threads: Map<string, ShellThread>;
	config: ServerConfig | null;
	// When each signed-in Claude's sign-in there runs out, by agent, with when
	// that was last asked (readLoginEnds).
	loginEnds: Map<string, {askedAt: number; end: LoginEnd | null}>;
	// The git repos in the machine's ~/git, from the last look there that
	// finished, and the look under way, if any.
	repos: {state: 'done'; repos: {name: string; root: string}[]} | {state: 'error'; message: string} | null;
	looking: Promise<void> | null;
	// Its first whole snapshot of projects and threads has arrived.
	listed: boolean;
};

// T3CODE_HOME picks a different T3 data directory, as it does for the t3 CLI
// (used to test against a separate server that can't touch real threads).
// The machine usage is read on (the Usage view, ⌘U): this one when its T3 is
// up, otherwise the first linked machine whose T3 is up, in the order T3
// lists its links (`envs` comes in that order), reached as its shell is.
// Every machine has the same sources file, so any of them can read it.
export const readerOf = <E extends {local: boolean; state: {state: string}}>(envs: E[], shellOf: (env: E) => Shell): Shell => {
	const up = [...envs.filter(e => e.local), ...envs.filter(e => !e.local)].find(e => e.state.state === 'ready');
	if (!up) throw new Error(copy.usage.noReader);
	return shellOf(up);
};

export const T3_HOME = process.env['T3CODE_HOME'] ?? join(homedir(), '.t3');

// T3's record of the server running on this machine, written whole by the
// server as it starts and deleted as it stops.
export const SERVER_RUNTIME_FILE = join(T3_HOME, 'userdata', 'server-runtime.json');

const runtimeFile = (): string => {
	const file = SERVER_RUNTIME_FILE;
	if (!existsSync(file)) throw new Error(`No T3 server is running on this machine (${file} is missing); start one with \`t3 up\` or \`t3 serve\``);
	return readFileSync(file, 'utf8');
};

export const runtimeOrigin = (): string => (JSON.parse(runtimeFile()) as {origin: string}).origin;

// The server running on this machine, as server-runtime.json describes it.
export type Running = {version: string; pid: number; serviceManaged: boolean};

// T3 writes `serviceManaged` only when it is true. A file that has a
// serverVersion and no serviceManaged is therefore a server T3's background
// service doesn't run: serverVersion is the newer of the two fields (0.1.0,
// and serviceManaged 0.0.42), so no T3 is too old to have said.
export const parseRunning = (text: string, file: string): Running => {
	const {serverVersion, pid, serviceManaged = false} = JSON.parse(text) as {serverVersion?: unknown; pid?: unknown; serviceManaged?: unknown};
	if (typeof serverVersion !== 'string') throw new Error(`${file} has no serverVersion`);
	if (typeof pid !== 'number') throw new Error(`${file} has no pid`);
	if (typeof serviceManaged !== 'boolean') throw new Error(`${file} has a serviceManaged that is neither true nor false: ${JSON.stringify(serviceManaged)}`);
	return {version: serverVersion, pid, serviceManaged};
};

// The server running on this machine now.
export const runningServer = (): Running => parseRunning(runtimeFile(), SERVER_RUNTIME_FILE);

// The program a process runs, by full path, as the system knows it (`ps`
// gives the name it was started under, which can be anything).
const programOf = (pid: number): string => {
	if (process.platform === 'linux') return readlinkSync(`/proc/${pid}/exe`);
	// One field a line: p<pid>, then f<descriptor> and n<path> for each file
	// the process has mapped to run, its own program first.
	const out = execFileSync('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'txt', '-Fn'], {encoding: 'utf8'});
	const name = out.split('\n').find(l => l.startsWith('n'));
	if (name === undefined) throw new Error(`lsof doesn't say which program process ${pid} runs: ${JSON.stringify(out)}`);
	return name.slice(1);
};

// The t3 that this machine's server is running. Only that version's t3 may
// mint a login while the server runs: once `t3 update` has moved the t3
// command on, the newer t3 refuses ("Another T3 Code process ... owns
// userdata, and this CLI would change its database schema. Use the `t3` that
// matches the running server"), and it stays moved on until the server
// restarts, which `t3tui update` holds back while turns are running. It is
// asked of the process because T3's folder needn't hold it: `t3 serve
// --base-dir` runs the t3 of the usual T3 folder on another.
//
// The T3 Code desktop app's server is the app itself, run in a way of its own,
// so t3tui has no t3 to log in with there. It must not be run to find out: that
// would open the app.
export const serverT3 = (pid: number): string => {
	try {
		process.kill(pid, 0);
	} catch (error) {
		// A server that crashed leaves its file behind.
		if ((error as NodeJS.ErrnoException).code === 'ESRCH') throw new Error(`the T3 server on this machine has stopped without saying so (${SERVER_RUNTIME_FILE} names process ${pid}, which is gone); start it with \`t3 up\` or \`t3 serve\``);
		throw error;
	}
	const program = programOf(pid);
	if (basename(program) !== 't3') throw new Error(`t3tui can only log in to a T3 server run by \`t3 up\` or \`t3 serve\`, and the one on this machine (process ${pid}) runs ${program}; the T3 Code desktop app's own server isn't supported`);
	return program;
};

// A bearer token for this machine's server, minted from the local T3 state by
// the server's own t3, as T3's CLI does it. By full path, so it needs nothing
// on your PATH (`t3tui update` runs from launchd or systemd with none).
export const localToken = (running: Running): string => execFileSync(serverT3(running.pid), ['auth', 'session', 'issue', '--token-only', '--ttl', '1d', '--label', 't3tui'], {encoding: 'utf8'}).trim();

// A connection to this machine's server for the commands that run without
// the workspace (`t3tui link`, `t3tui update`), with a token from localToken.
export const localConnection = (token: string): RpcConnection => {
	const origin = runtimeOrigin();
	return new RpcConnection(
		'this machine',
		async () => {
			const res = await fetch(`${origin}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${token}`}});
			if (!res.ok) throw new Error(`T3 refused a connection ticket (HTTP ${res.status})`);
			const {ticket} = (await res.json()) as {ticket: string};
			return `${origin.replace(/^http/, 'ws')}/ws?orchestrationProtocol=2&clientSurface=cli&wsTicket=${encodeURIComponent(ticket)}`;
		},
		() => {},
	);
};

// Tokens for the other machines, minted there (by `t3tui link`, or by t3tui
// itself when a machine has none or refuses the one saved) and kept in a
// file only you can read: {environmentId: {label, url, token}}.
// T3TUI_TOKENS names a different file (the tests use a scratch one).
export const TOKENS_FILE = process.env['T3TUI_TOKENS'] ?? join(homedir(), '.config', 't3tui', 'tokens.json');
export type SavedToken = {label: string; url: string; token: string};
export const readTokens = (): Record<string, SavedToken> => (existsSync(TOKENS_FILE) ? (JSON.parse(readFileSync(TOKENS_FILE, 'utf8')) as Record<string, SavedToken>) : {});
// Saves one machine's token, keeping the others as the file has them now.
export const saveToken = (environmentId: string, saved: SavedToken) => {
	const tokens = readTokens();
	tokens[environmentId] = saved;
	mkdirSync(dirname(TOKENS_FILE), {recursive: true});
	writeFileSync(TOKENS_FILE, JSON.stringify(tokens, null, '\t') + '\n', {mode: 0o600});
	chmodSync(TOKENS_FILE, 0o600);
};

// A new login for t3tui on the machine T3 links at `url`, minted by that
// machine's own t3 over ssh. Never printed.
export const mintPeerToken = async (url: string): Promise<string> => {
	const sshHost = sshHostOf(url);
	const label = `t3tui on ${hostname().replace(/\.local$/, '')}`;
	try {
		const {stdout} = await execFileAsync('ssh', [...SSH_OPTIONS, sshHost, `PATH="$HOME/.local/bin:$PATH" t3 auth session issue --token-only --ttl 30d --label "${label}"`], {encoding: 'utf8'});
		return stdout.trim();
	} catch (error) {
		const e = error as {stderr?: string; message: string};
		throw new Error(`couldn't get a login over ssh ${sshHost}: ${(e.stderr || e.message).trim().split('\n')[0]}`);
	}
};

// What t3tui tells each server about you using it (activity.ts): the same
// 45-second lease, renewed every 25 seconds, that T3's own app keeps. The id
// is this run of t3tui's.
const CLIENT_ID = randomUUID();
const LEASE_MS = 45_000;
const REPORT_EVERY_MS = 25_000;
// How often each machine is asked when its Claude sign-ins run out.
const LOGIN_END_EVERY_MS = 15 * 60_000;

export const createT3Backend = (): Backend => {
	const listeners = new Set<() => void>();
	const envs = new Map<string, Env>();
	const projections = new Map<string, Projection>();
	// How far through its machine's events each of those is, so that T3 can be
	// asked for only what came after. A moved thread keeps its id, and each
	// machine numbers its own events.
	const heldAt = new Map<string, {env: Env; sequence: number}>();
	const prChecks = new Map<string, {passed: number; total: number; checks: PullRequest['checks']}>();
	let cached: Snapshot | null = null;
	let connection: Snapshot['connection'] = {state: 'connecting', detail: null};
	// The thread on screen, and the side chat /btw asked that t3tui follows
	// beside it, each with the machine it is on: a moved thread keeps its id on
	// the machine it moved to.
	let openThreadId: string | null = null;
	let openThreadEnv: Env | null = null;
	let aside: {threadId: string; parentId: string; env: Env} | null = null;
	const onScreen = (threadId: string) => threadId === openThreadId || threadId === aside?.threadId;
	// The threads t3tui follows every change of (those two, and the ones it
	// keeps ready, see inBackground): each one's stream from its machine,
	// whether that has caught up with T3, how many events it has had, whether
	// any came since the thread was last read whole or again, and its re-read
	// (reread).
	type Watch = {env: Env; stop: () => void; caughtUp: boolean; events: number; behind: boolean; timer: NodeJS.Timeout | null};
	const watched = new Map<string, Watch>();
	// A followed thread's re-read that failed for a reason other than its
	// machine's connection dropping, by thread.
	const rereadFailed = new Map<string, string>();
	// The threads each thread delegated to other machines, by the delegating
	// thread's machine and id. Worked out again after every change.
	let delegated: Map<string, {env: Env; thread: ShellThread}[]> | null = null;
	// The subagents T3 started for each thread (delegated tasks on the same
	// machine), by machine and parent thread. Worked out again after every change.
	let subagents: Map<string, ShellThread[]> | null = null;

	// What you have just done, shown before T3 confirms it.
	// A message on its way to T3: drawn in the conversation, or in the queue
	// when a turn is running, until T3's own record of it arrives.
	type PendingSend = {threadId: string; messageId: string; text: string; at: number; queued: boolean; sent: Promise<void>; answers: Answer[]};
	let pendingSends: PendingSend[] = [];
	const pendingMsgs = new WeakMap<PendingSend, Msg>();
	// Queued messages you took back, hidden from the moment you did.
	const withdrawn = new Set<string>();
	// Requests you have answered (see requestKey), hidden from the moment you
	// did until T3 reports them answered.
	const answered = new Set<string>();
	// Changes to a thread's own fields (mode, shelf, title, model), laid over
	// what T3 last reported until T3 reports the same thing or the wait runs out.
	const optimistic = new Map<string, {patch: Partial<Thread>; timer: NodeJS.Timeout}>();
	const OPTIMISTIC_MS = 8000;
	// A mode you chose that T3 can't switch the thread to yet (see modeHeld),
	// by thread, with the promise setMode returned for it. It shows beside the
	// mode the thread is in (Thread.modeNext) until releaseModes sends it.
	const waitingModes = new Map<string, {mode: string; resolve: () => void; reject: (e: Error) => void}>();

	// Reads a machine's config (its agents, their models and usage) again.
	const readConfig = async (env: Env, conn: RpcConnection) => {
		env.config = await conn.call<ServerConfig>('server.getConfig', {});
		readLoginEnds(env, conn, env.config);
		changed();
	};
	// Asks a machine when each Claude signed in there runs out, once every
	// LOGIN_END_EVERY_MS, since you can also sign in again there without t3tui.
	// It goes on by itself, and the answer is shown once it comes.
	const readLoginEnds = (env: Env, conn: RpcConnection, config: ServerConfig) => {
		for (const p of agentsOf(config)) {
			if (p.driver !== 'claudeAgent') continue;
			if (p.auth.status !== 'authenticated') {
				env.loginEnds.delete(p.instanceId);
				continue;
			}
			const last = env.loginEnds.get(p.instanceId);
			if (last && Date.now() - last.askedAt < LOGIN_END_EVERY_MS) continue;
			const asked = {askedAt: Date.now(), end: last?.end ?? null};
			env.loginEnds.set(p.instanceId, asked);
			const answer = (end: LoginEnd | null) => {
				// An answer about a sign-in that has since changed is dropped.
				if (env.loginEnds.get(p.instanceId) !== asked) return;
				asked.end = end;
				changed();
			};
			readLoginEnd(conn, p.instanceId, config.homeDirectory).then(
				at => answer(at === null ? null : {at}),
				(e: Error) => {
					// Asked again with the next config, once it has reconnected.
					if (!(e instanceof ConnectionLost)) answer({error: e.message});
					else if (env.loginEnds.get(p.instanceId) === asked) env.loginEnds.delete(p.instanceId);
				},
			);
		}
	};
	const changed = () => {
		cached = null;
		delegated = null;
		subagents = null;
		listeners.forEach(fn => fn());
	};

	// The git repos one folder down in a machine's ~/git, read through its T3
	// so that every machine, this one included, is read the same way. A folder
	// whose .git is a file is a worktree of a repo kept elsewhere, and is left
	// out. A machine with no ~/git has no repos there.
	const reposIn = async (conn: RpcConnection): Promise<{name: string; root: string}[]> => {
		let listing: {entries: {name: string; fullPath: string}[]};
		try {
			listing = await conn.call('filesystem.browse', {partialPath: '~/git/'});
		} catch (e) {
			if (e instanceof RpcError && isMissingFolder(e)) return [];
			throw e;
		}
		const {entries} = listing;
		// T3 reads at most 64 paths a time.
		const batches = await Promise.all(
			Array.from({length: Math.ceil(entries.length / 64)}, (_, i) =>
				conn.call<{entries: ({kind: string} | null)[]}>('filesystem.getMetadata', {paths: entries.slice(i * 64, i * 64 + 64).map(e => `${e.fullPath}/.git`)}),
			),
		);
		const kinds = batches.flatMap(b => b.entries);
		return entries.filter((_, i) => kinds[i]?.kind === 'directory').map(e => ({name: e.name, root: e.fullPath}));
	};
	// Looks in a machine's ~/git, one look at a time: one asked for while
	// another is under way is left to that one.
	const lookForRepos = (env: Env) => {
		if (env.looking) return;
		if (!env.conn || env.state.state !== 'ready') {
			env.repos = {state: 'error', message: `${env.label} is not connected`};
			return changed();
		}
		env.looking = reposIn(env.conn)
			.then(
				repos => void (env.repos = {state: 'done', repos}),
				(e: Error) => void (env.repos = {state: 'error', message: e.message}),
			)
			.finally(() => {
				env.looking = null;
				changed();
			});
	};

	// One live connection per machine: its threads and projects stream in,
	// and its config (providers, usage) is read on every connect and refreshed
	// every minute. `login` is asked for a login on every connect, with null,
	// and asked again with the one the machine refused (it ran out, or was
	// revoked) for a new one. What needs the machine to answer goes in
	// `onReady` and not after attach(): t3tui can be opened before the machine
	// is up or can be reached, as when this one restarts.
	const attach = (env: Env, base: () => string, login: (refused: string | null) => Promise<string>, onReady: (conn: RpcConnection) => void) => {
		const conn = new RpcConnection(
			env.label,
			async () => {
				const origin = base();
				const ticketFor = (bearer: string) => fetch(`${origin}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${bearer}`}});
				let bearer = await login(null);
				let res = await ticketFor(bearer);
				if (res.status === 401) {
					bearer = await login(bearer);
					res = await ticketFor(bearer);
				}
				if (res.status === 401) throw new Error(`${env.label} refused a login t3tui had just been given there`);
				if (!res.ok) throw new Error(`${env.label} refused a connection ticket (HTTP ${res.status})`);
				env.token = bearer;
				const {ticket} = (await res.json()) as {ticket: string};
				return `${origin.replace(/^http/, 'ws')}/ws?orchestrationProtocol=2&clientSurface=cli&wsTicket=${encodeURIComponent(ticket)}`;
			},
			state => {
				env.state = state;
				if (env.local) connection = state;
				// Each time t3tui connects, it looks in the machine's ~/git again,
				// and tells the server it is in use, since a lease ends with the
				// connection that took it.
				if (state.state === 'ready') {
					lookForRepos(env);
					reportActivity();
					void refreshConfig();
					pages.follow(env.id, conn);
					onReady(conn);
				} else if (state.state === 'error') stopDownloads(env);
				changed();
			},
		);
		env.conn = conn;
		env.origin = base;
		// T3 checks its agents again (sign-in, models, usage limits) only while
		// a client says someone is looking at it; without this, the usage that
		// getConfig hands back stays at whatever it was when T3's own window
		// was last in front. Each report holds for LEASE_MS and is renewed
		// every REPORT_EVERY_MS while connected, and focus coming or going is
		// told at once. A connection that is down is already shown as such.
		const reportActivity = () => {
			if (conn.state.state !== 'ready') return;
			conn.call('server.reportClientActivity', {clientId: CLIENT_ID, clientKind: 'unknown', visible: true, ...activity(Date.now()), scopes: [{type: 'provider-status'}], ttlMs: LEASE_MS, observedAt: new Date().toISOString()}).then(
				() => undefined,
				(e: Error) => {
					// A dropped connection says so in its own state, and reconnects.
					if (e instanceof ConnectionLost) return;
					env.state = {state: 'error', detail: `server.reportClientActivity: ${e.message}`};
					if (env.local) connection = env.state;
					changed();
				},
			);
		};
		setInterval(reportActivity, REPORT_EVERY_MS).unref();
		onActivityChange(reportActivity);
		// A snapshot arrives in parts. Parts of a fresh one (first connect, or
		// after a reconnect) are collected and swapped in on "synchronized";
		// any later part only adds or updates (a part can hold a single project).
		let fresh: {threads: Map<string, ShellThread>; projects: Map<string, ShellProject>} | null = null;
		const onStart = () => {
			fresh = {threads: new Map(), projects: new Map()};
		};
		conn.stream('orchestration.subscribeShell', () => ({requestCompletionMarker: true}), values => {
			for (const v of values as ShellItem[]) {
				if (v.kind === 'snapshot') {
					const into = fresh ?? env;
					for (const t of v.snapshot.threads) into.threads.set(t.id, t);
					for (const p of v.snapshot.projects) into.projects.set(p.id, p);
				} else if (v.kind === 'synchronized') {
					if (fresh) {
						env.threads = fresh.threads;
						env.projects = fresh.projects;
						fresh = null;
					}
					env.listed = true;
				} else if (v.kind === 'thread.updated') {
					if (v.location === 'archive') env.threads.delete(v.thread.id);
					else env.threads.set(v.thread.id, v.thread);
					confirmed(env, v.thread);
				} else if (v.kind === 'thread.removed') env.threads.delete(v.threadId);
				else if (v.kind === 'project.updated') env.projects.set(v.project.id, v.project);
				else if (v.kind === 'project.removed') env.projects.delete(v.projectId);
			}
			changed();
			releaseModes();
			syncWatched();
		}, undefined, onStart);
		const refreshConfig = () =>
			readConfig(env, conn).then(
				() => undefined,
				(e: Error) => {
					if (e instanceof ConnectionLost) return;
					env.state = {state: 'error', detail: `server.getConfig: ${e.message}`};
					if (env.local) connection = env.state;
					changed();
				},
			);
		setInterval(() => void refreshConfig(), 60_000).unref();
	};

	const local: Env = {id: 'local', environmentId: null, label: 'this machine', local: true, conn: null, origin: null, token: null, state: {state: 'connecting', detail: null}, projects: new Map(), threads: new Map(), config: null, loginEnds: new Map(), repos: null, looking: null, listed: false};
	envs.set(local.id, local);

	// Who this machine is, and the other machines it's linked to. Each linked
	// machine gets its own connection, with the login saved for it; when there
	// is none, or the machine refuses it, t3tui gets a new one there over ssh,
	// as `t3tui link` does, and saves that.
	// Until T3 has listed the links, `envs` holds this machine alone.
	let linksListed = false;
	const readLinks = async (conn: RpcConnection) => {
		const descriptor = (await (await fetch(`${runtimeOrigin()}/.well-known/t3/environment`)).json()) as {environmentId: string; label: string};
		local.label = shortLabel(descriptor.label);
		local.environmentId = descriptor.environmentId;
		const tokens = readTokens();
		const {links} = await conn.call<{links: PeerLink[]}>('peerLinks.list', {});
		// A read begun on a connection that has since dropped can end beside the
		// one begun on the next.
		if (linksListed) return;
		for (const l of links) {
			const env: Env = {
				id: l.environmentId,
				environmentId: l.environmentId,
				label: shortLabel(l.label),
				local: false,
				conn: null,
				origin: null,
				token: null,
				state: {state: 'connecting', detail: null},
				projects: new Map(),
				threads: new Map(),
				config: null,
				loginEnds: new Map(),
				repos: null,
				looking: null,
				listed: false,
			};
			envs.set(env.id, env);
			const url = l.urls[0];
			if (!url) {
				env.state = {state: 'error', detail: 'not connected: T3 has no address for it'};
				continue;
			}
			let saved = tokens[l.environmentId]?.token ?? null;
			attach(env, () => url, async refused => {
				if (saved !== null && saved !== refused) return saved;
				saved = await mintPeerToken(url);
				saveToken(l.environmentId, {label: l.label, url, token: saved});
				return saved;
			}, () => {});
		}
		linksListed = true;
		changed();
	};
	// This machine's login lasts a day and t3tui runs for longer, so a new
	// one is minted for each connect.
	attach(local, runtimeOrigin, async () => localToken(runningServer()), conn => {
		if (linksListed) return;
		readLinks(conn).catch((e: Error) => {
			// The connection says so itself, and the links are read on the next one.
			if (e instanceof ConnectionLost) return;
			connection = {state: 'error', detail: e.message};
			changed();
		});
	});

	// ---- view model ----

	// The agents on a machine that t3tui can start threads on: installed and
	// switched on in T3, whether or not they offer models yet.
	const agentsOf = (config: ServerConfig): ServerProvider[] => config.providers.filter(p => p.enabled !== false && p.installed && DRIVERS.has(p.driver));
	// The models a machine's T3 offers, which differ from machine to machine
	// (an agent installed or signed in on one only). Each agent's older models
	// come after its current ones, so the dialog can fold them away below.
	const modelsOf = (config: ServerConfig, now: number): ModelOffer[] =>
		agentsOf(config)
			.filter(p => (p.models ?? []).length)
			.flatMap(p =>
				[...(p.models ?? []).filter(m => !m.isLegacy), ...(p.models ?? []).filter(m => m.isLegacy)]
					.map(m => ({
						provider: providerOf(p.driver),
						providerInstanceId: p.instanceId,
						id: m.slug,
						blocked: modelBlock(p, m.slug, now),
						name: m.name,
						...effortsOf(m),
						// T3 sends aliases only for models it has some for (Claude's,
						// from its model manifest); Codex's come with none.
						aliases: m.aliases ?? [],
						// T3 sends isLegacy only for a legacy model.
						legacy: m.isLegacy === true,
					})),
			);

	const modellessOf = (config: ServerConfig): ModellessAgent[] =>
		agentsOf(config)
			.filter(p => !(p.models ?? []).length)
			.map(p => ({provider: providerOf(p.driver), providerInstanceId: p.instanceId, message: p.message ?? null}));

	// The sign-ins of the agents t3tui starts threads with. Sign-out is offered
	// as T3's settings page offers it: when signed in, and the agent can.
	const loginsOf = (env: Env, config: ServerConfig): Login[] =>
		agentsOf(config).map(p => {
			const canSignIn = p.setup?.canAuthenticate !== false;
			return {
				provider: providerOf(p.driver),
				providerInstanceId: p.instanceId,
				name: p.displayName ?? p.instanceId,
				status: p.auth.status,
				account: p.auth.label ?? null,
				message: p.auth.status === 'unauthenticated' ? (p.message ?? null) : null,
				end: env.loginEnds.get(p.instanceId)?.end ?? null,
				canSignIn,
				canSignOut: p.auth.status === 'authenticated' && (p.auth.canLogout ?? canSignIn),
			};
		});

	const modelName = (env: Env, sel: ModelSelection) => {
		const p = (env.config ?? local.config)?.providers.find(x => x.instanceId === sel.instanceId);
		return p?.models?.find(m => m.slug === sel.model)?.name ?? sel.model;
	};

	// What each thread's page says, as that machine's writer keeps it (pages.ts).
	const pages = createPages(
		threads => {
			if (threads.some(onScreen)) changed();
			else for (const id of threads) noticeDesk(id);
			if (!threads.length) changed();
		},
		e => log(`couldn't read a machine's pages: ${e.message}`),
	);
	const deskFor = (threadId: string, p: Projection): Desk => deskOfThread(p, pages.pageOf(threadId));
	// A thread's desk as it is now: what its page and its agent have for you, less what you
	// dismissed and what a message of yours is on its way to, one you have just sent or one
	// waiting in T3's queue. A message that T3 refuses, or that you take back, brings
	// back what it was to.
	const nowDesks = new Map<string, {base: Desk; under: string; desk: Desk}>();
	const deskNow = (threadId: string, p: Projection): Desk => {
		const base = withoutDismissed(deskFor(threadId, p), dismissedIn(threadId));
		const sent = [...pendingSends.filter(s => s.threadId === threadId && !arrived(p, s)).map(s => ({id: s.messageId, at: s.at, text: s.text, answers: s.answers})), ...queuedMessages(p)].filter(s => !withdrawn.has(s.id));
		const keys = new Set(sent.flatMap(s => s.answers.map(a => a.key)));
		// Something of your own, and not only answers: see `passed` in desk.ts.
		const moved = sent.some(s => !s.answers.length && !saysNothing(s.text));
		const waits = base.needs.filter(n => !keys.has(n.key));
		// A secret you have typed goes at once, as its prompt does.
		const secrets = base.secrets.filter(s => !answered.has(s.key));
		// One that starts a turn: T3 has it in a moment, under the turn's own id.
		const starts = pendingSends.find(s => s.threadId === threadId && !s.queued && !arrived(p, s) && !withdrawn.has(s.messageId) && !saysNothing(s.text));
		if (!keys.size && !moved && !starts && secrets.length === base.secrets.length) return base;
		const under = `${[...keys].join(' ')} ${moved} ${secrets.map(s => s.key).join(' ')} ${starts?.messageId ?? ''}`;
		const before = nowDesks.get(threadId);
		if (before?.base === base && before.under === under) return before.desk;
		const desk: Desk = {
			...base,
			secrets,
			needs: moved ? [] : waits,
			passed: [...base.passed.filter(n => !keys.has(n.key)), ...(moved ? waits : [])],
			...(starts && {
				current: false,
				reply: null,
				news: [],
				yours: {text: starts.answers.length ? starts.answers.map(a => plain(a.text)).join(' · ') : plain(starts.text), at: starts.at},
				going: {run: starts.messageId, byYou: true, steps: {count: 0, last: []}},
			}),
		};
		nowDesks.set(threadId, {base, under, desk});
		return desk;
	};

	// How a thread that has stopped stands, for the list and the top of its page. What
	// T3 itself waits on you for, or a turn that failed, says more than its page does.
	const JUST_ENDED_MS = 2 * 60_000;
	const standsOf = (env: Env, t: ShellThread, told: Thread, desk: Desk | null): Standing | null => {
		const of = pages.listed(env.id, t.id);
		const page = of?.page?.run === t.latestRunId ? of!.page : null;
		// One whose turn is over while something it left running goes on is at work, and its
		// page says until when.
		if (told.status === 'working' && page && !desk?.going && !desk?.needs.length) return {look: 'later', until: page.settle.until};
		if (told.status !== 'attention' || told.reason !== 'finished') return null;
		const wrote = told.lastWroteAt ?? 0;
		const count = desk ? desk.needs.length + desk.secrets.length : (page?.yours.filter(n => !isDismissed(n, dismissedIn(t.id), wrote)).length ?? 0);
		if (count) return {look: 'yours', count};
		if (page) return page.settle.ready ? {look: 'ready'} : {look: 'later', until: page.settle.until};
		const coming = pages.writer(env.id) === 'on' && of?.problem?.run !== t.latestRunId && (of?.writing === t.latestRunId || (t.status === 'completed' && Date.now() - time(t.updatedAt) < JUST_ENDED_MS));
		return coming ? {look: 'writing'} : null;
	};
	// Why a thread has no page for its last turn, or none at all.
	const noPageFor = (threadId: string): string | null => {
		const env = envWithThreadOrNone(threadId);
		if (!env) return null;
		const writer = pages.writer(env.id);
		if (writer === 'none') return copy.page.noWriter(env.label);
		if (writer === 'stopped') return copy.page.stopped(env.label);
		const problem = pages.listed(env.id, threadId)?.problem;
		return problem ? copy.page.problem(problem.text) : null;
	};

	// The thread as the screen shows it: what T3 reports, with your own
	// unconfirmed changes on top, and the mode that waits for it, if any.
	const toThread = (env: Env, t: ShellThread): Thread | null => {
		const told = reportedThread(env, t);
		const p = projections.get(t.id);
		const desk = told && told.status !== 'settled' && p ? deskNow(t.id, p) : null;
		// A secret T3 asks for is something to answer, as a question is.
		const waits = desk ? desk.needs.length + desk.secrets.length : 0;
		const stands = told && standsOf(env, t, told, desk);
		// T3 knows of a question only when the agent stops to ask it. One in the reply of a
		// turn that has ended since you kicked the thread brings it back just as well.
		const kicked = told && !(stands?.look === 'yours' && since(t, t.latestRunCompletedAt)) ? told.kickedUntil : null;
		const bare = told && {...told, stands, kickedUntil: kicked, needs: desk ? waits : stands?.look === 'yours' ? stands.count : 0};
		const asked = !!desk && (desk.needs.some(n => !isErrand(n)) || desk.secrets.length > 0);
		// What waits on you anyway keeps its own reason (an approval, a failure).
		const reported = bare && asked ? {...bare, reason: bare.reason === null || bare.reason === 'finished' ? ('question' as const) : bare.reason} : bare;
		const mine = optimistic.get(t.id);
		const shown = reported && mine ? {...reported, ...mine.patch} : reported;
		const waiting = waitingModes.get(t.id);
		return shown && waiting ? {...shown, modeNext: waiting.mode} : shown;
	};

	const forget = (threadId: string) => {
		const mine = optimistic.get(threadId);
		if (!mine) return;
		clearTimeout(mine.timer);
		optimistic.delete(threadId);
	};
	// T3 has reported on a thread: once it says what you asked for, your own
	// version of it is no longer needed. When a run started is T3's to say.
	const confirmed = (env: Env, t: ShellThread) => {
		const mine = optimistic.get(t.id);
		const reported = mine && reportedThread(env, t);
		if (!mine || !reported) return;
		const keys = Object.keys(mine.patch).filter(k => k !== 'startedAt') as (keyof Thread)[];
		if (keys.every(k => reported[k] === mine.patch[k])) forget(t.id);
	};
	// Shows `patch` on the thread now and runs `action`. If T3 refuses, the
	// thread goes back to what T3 reports and the error carries on to the caller.
	const expect = (threadId: string, patch: Partial<Thread>, action: () => Promise<void>): Promise<void> => {
		const before = optimistic.get(threadId);
		if (before) clearTimeout(before.timer);
		const timer = setTimeout(() => {
			optimistic.delete(threadId);
			changed();
		}, OPTIMISTIC_MS);
		timer.unref();
		optimistic.set(threadId, {patch: {...before?.patch, ...patch}, timer});
		changed();
		return action().catch((e: Error) => {
			forget(threadId);
			changed();
			throw e;
		});
	};

	const delegatesOf = (env: Env, t: ShellThread) => {
		if (!delegated) {
			delegated = new Map();
			for (const e of envs.values()) {
				for (const d of e.threads.values()) {
					if (!d.delegatedFrom || d.archivedAt || d.deletedAt) continue;
					const key = `${d.delegatedFrom.environmentId} ${d.delegatedFrom.threadId}`;
					delegated.set(key, [...(delegated.get(key) ?? []), {env: e, thread: d}]);
				}
			}
		}
		return env.environmentId ? (delegated.get(`${env.environmentId} ${t.id}`) ?? []) : [];
	};
	// The machine a thread is on, or undefined for one no connected machine
	// has (archived or removed since it was read).
	const envWithThreadOrNone = (threadId: string): Env | undefined => [...envs.values()].find(e => e.threads.has(threadId));
	const subagentsOf = (env: Env, parentId: string): ShellThread[] => {
		if (!subagents) {
			subagents = new Map();
			for (const e of envs.values()) {
				for (const t of e.threads.values()) {
					const parent = t.lineage?.relationshipToParent === 'subagent' ? t.lineage.parentThreadId : null;
					if (!parent || t.archivedAt || t.deletedAt) continue;
					const key = `${e.id} ${parent}`;
					subagents.set(key, [...(subagents.get(key) ?? []), t]);
				}
			}
		}
		return subagents.get(`${env.id} ${parentId}`) ?? [];
	};
	// Every subagent below a thread (a subagent's own included) that waits on
	// you. T3 shows these requests in the thread that started the subagent,
	// whose own conversation is the only one listed.
	const waitingSubagents = (env: Env, t: ShellThread): ShellThread[] => {
		const out: ShellThread[] = [];
		const seen = new Set([t.id]);
		const visit = (id: string) => {
			for (const child of subagentsOf(env, id)) {
				if (seen.has(child.id)) continue;
				seen.add(child.id);
				if (subagentAwaitsYou(child)) out.push(child);
				visit(child.id);
			}
		};
		visit(t.id);
		return out;
	};
	// Whether something in a thread waits on you: a request of its own or of a
	// subagent's, or a message a guest suggested.
	const waitsOnYou = (env: Env, t: ShellThread) => asksYou(t) || (t.pendingGuestMessageCount ?? 0) > 0 || waitingSubagents(env, t).length > 0;
	// Whether a thread is at work and so belongs under Working: T3's own rule,
	// plus one thing T3's sidebar leaves out. A thread that delegated work to
	// another machine is at work until every such delegate is done; T3 links
	// the two only from the delegate's side, so its own rule sees the parent as
	// finished. Only delegates on connected machines are known about. A thread
	// that waits on you is never at work.
	const atWork = (env: Env, t: ShellThread): boolean => !waitsOnYou(env, t) && (busy(t) || delegatesOf(env, t).some(d => atWork(d.env, d.thread)));
	// Whether changing a thread's mode now would end something. A Claude
	// session can't switch mode in place, so T3 drops the live session and
	// starts a new one on the next turn. While a turn is in progress, waiting
	// on your answer to a question or an approval included, that ends the turn:
	// it fails with "The provider event stream closed unexpectedly". While the
	// session runs a subagent or a background task, T3 refuses the change
	// instead ("still running background agents or commands"). Plan needs a new
	// session as much as the others do, but it is T3's interaction mode, which
	// T3 takes at any time without a word: it then refuses every message you
	// send until the background work ends.
	const modeHeld = (env: Env, t: ShellThread) => providerOf(t.modelSelection.instanceId) === 'claude' && (busy(t) || subagentsOf(env, t.id).some(busy));

	// Whether t3tui shows a thread, in the list and as the open thread, with
	// `open` saying whether it is the one you have open.
	const shown = (env: Env, t: ShellThread, open: boolean): boolean => {
		// A sub-agent's thread belongs to its parent, and so does a side chat
		// (/btw), so each shows only while you have it open (from a link); a fork
		// is a thread of its own.
		if (t.archivedAt || t.deletedAt || ((t.lineage?.relationshipToParent === 'subagent' || t.lineage?.sideChat) && !open)) return false;
		if (!listed(t, waitsOnYou(env, t), open)) return false;
		const project = env.projects.get(t.projectId);
		return project !== undefined && !project.archivedAt;
	};

	const reportedThread = (env: Env, t: ShellThread): Thread | null => {
		if (!shown(env, t, t.id === openThreadId)) return null;
		const project = env.projects.get(t.projectId)!;
		const scratch = project.workspaceRoot === env.config?.scratchWorkspaceRoot;
		const asks = asksYou(t) ? t.pendingRuntimeRequest : (waitingSubagents(env, t)[0]?.pendingRuntimeRequest ?? null);
		const guests = (t.pendingGuestMessageCount ?? 0) > 0;
		const working = atWork(env, t);
		const settled = t.settledOverride === 'settled' || (t.settledAt !== null && t.settledOverride !== 'active');
		const status: Thread['status'] = asks || guests ? 'attention' : working ? 'working' : settled ? 'settled' : 'attention';
		const reason: Thread['reason'] = asks
			? asks.kind === 'user_input'
				? 'question'
				: 'approval'
			: guests
				? 'guest'
				: status !== 'attention'
					? null
					: t.lastError || t.status === 'failed'
						? 'error'
						: !t.latestRunId
							? 'new'
							: // A plan proposed in plan mode waits for your answer, as T3 counts it.
								t.interactionMode === 'plan' && t.hasActionableProposedPlan
								? 'plan'
								: 'finished';
		const prLink = t.pullRequests?.[0];
		const prNumber = t.linkedPullRequest?.number ?? prLink?.number;
		const checks = prNumber ? prChecks.get(`${t.id}#${prNumber}`) : undefined;
		const pr: PullRequest | null = prNumber
			? {
					number: prNumber,
					state: prLink?.snapshot?.state === 'merged' ? 'merged' : prLink?.snapshot?.state === 'closed' ? 'closed' : prLink?.snapshot?.isDraft ? 'draft' : 'open',
					checks: checks ? checks.checks : 'none',
					passed: checks ? checks.passed : 0,
					total: checks ? checks.total : 0,
					review: null,
				}
			: null;
		return {
			id: t.id,
			machineId: env.id,
			machineName: env.label,
			projectId: project.id,
			projectName: scratch ? 'No project' : project.title,
			title: t.title,
			provider: providerOf(t.modelSelection.instanceId),
			model: modelName(env, t.modelSelection),
			modelId: t.modelSelection.model,
			effort: effortOf(t.modelSelection),
			mode: modeOf(t),
			modeNext: null,
			providerInstanceId: t.modelSelection.instanceId,
			runId: t.activeRunId ?? t.latestRunId,
			status,
			reason,
			needs: 0,
			stands: null,
			kickedUntil: kickedUntil(t, status, asks, Date.now()),
			updatedAt: time(t.updatedAt),
			lastWroteAt: t.latestUserAuthoredMessageAt ? Date.parse(t.latestUserAuthoredMessageAt) : null,
			startedAt: working ? time(t.latestRunStartedAt) || time(t.updatedAt) : null,
			branch: t.branch,
			worktree: t.worktreePath,
			cwd: t.worktreePath ?? project.workspaceRoot,
			pr,
		};
	};

	// What T3 holds for a thread, worked out once for each version of it.
	// The folder a thread's paths are shown against.
	const cwdOf = (p: Projection): string => {
		const project = [...envs.values()].map(e => e.projects.get(p.thread.projectId)).find(x => x !== undefined);
		return p.thread.worktreePath ?? project?.workspaceRoot ?? homedir();
	};
	const reportedDetails = new WeakMap<Projection, ThreadDetail>();
	const reportedDetail = (p: Projection): ThreadDetail => {
		let detail = reportedDetails.get(p);
		if (!detail) {
			detail = {messages: toMessages(p.visibleTurnItems.map(v => v.item), cwdOf(p), p.runs, p.runtimeRequests), requests: pendingRequests(p, null), problem: null, queued: queuedMessages(p), context: contextOf(p), desk: EMPTY, noPage: null};
			reportedDetails.set(p, detail);
		}
		return detail;
	};
	// The side chat t3tui follows, as the snapshot has it. Its messages are its
	// own items only: a fork's projection also has the conversation it was
	// forked with, which is the parent's to show. Its requests are answered
	// while it is on screen, so they say where they are from.
	const asideMessages = new WeakMap<Projection, Msg[]>();
	const asideView = (): Aside | null => {
		if (!aside) return null;
		const {threadId, parentId} = aside;
		const p = projections.get(threadId);
		let own = p && asideMessages.get(p);
		if (p && !own) {
			own = toMessages(p.visibleTurnItems.filter(v => v.visibility === 'local').map(v => v.item), cwdOf(p), p.runs, p.runtimeRequests);
			asideMessages.set(p, own);
		}
		const mine = pendingSends.filter(s => s.threadId === threadId && !(p && arrived(p, s)));
		const t = aside.env.threads.get(threadId);
		return {
			threadId,
			parentId,
			messages: own ? (mine.length ? [...own, ...mine.map(pendingMsg)] : own) : null,
			requests: p ? pendingRequests(p, copy.aside.from).filter(r => !answered.has(requestKey(r))) : [],
			problem: staleBecause(threadId),
			working: mine.length > 0 || (t !== undefined && busy(t)),
		};
	};

	// The requests of a thread's subagents that wait on you: approvals, and
	// the cards only you can answer. Each subagent's conversation is read once
	// for every version of it T3 reports, and its requests show once that read
	// is in. A read that fails is reported and not tried again until the
	// subagent changes.
	// A read that fails is said above the input and tried again after a while.
	// Reads are numbered, so one that finishes late never replaces a newer one.
	const subagentReads = new Map<string, {updatedAt: string; projection: Projection; n: number}>();
	const reading = new Set<string>();
	const unreadable = new Map<string, {updatedAt: string; message: string}>();
	const RETRY_MS = 5000;
	let reads = 0;
	const readSubagent = (child: ShellThread) => {
		const key = `${child.id}@${child.updatedAt}`;
		if (reading.has(key)) return;
		reading.add(key);
		const n = ++reads;
		readThread(child.id).then(
			projection => {
				if ((subagentReads.get(child.id)?.n ?? 0) < n) subagentReads.set(child.id, {updatedAt: child.updatedAt, projection, n});
				unreadable.delete(child.id);
				changed();
			},
			(e: Error) => {
				unreadable.set(child.id, {updatedAt: child.updatedAt, message: e.message});
				setTimeout(() => {
					reading.delete(key);
					changed();
				}, RETRY_MS).unref();
				changed();
			},
		);
	};
	const subagentRequests = (threadId: string): {requests: PendingRequest[]; problem: string | null} => {
		const env = envWithThreadOrNone(threadId);
		const t = env?.threads.get(threadId);
		if (!env || !t) return {requests: [], problem: null};
		const waiting = waitingSubagents(env, t);
		const requests = waiting.flatMap(child => {
			const read = subagentReads.get(child.id);
			if (read?.updatedAt !== child.updatedAt) readSubagent(child);
			return read ? pendingRequests(read.projection, copy.fromSubagent(child.title)).filter(r => r.kind === 'approval' || r.kind === 'secret' || r.kind === 'link') : [];
		});
		const failed = waiting.find(child => unreadable.has(child.id));
		return {requests, problem: failed ? `Couldn't read the subagent "${failed.title}" to show what it is asking (${unreadable.get(failed.id)!.message}); trying again` : null};
	};

	// T3's record of a message you sent has arrived: as a line of the
	// conversation, or as a run waiting in the queue.
	const arrived = (p: Projection, s: PendingSend) =>
		p.visibleTurnItems.some(v => v.item.id === `turn-item:message:${s.messageId}`) || p.runs.some(r => r.status === 'queued' && r.userMessageId === s.messageId);
	const pendingMsg = (s: PendingSend): Msg => {
		let msg = pendingMsgs.get(s);
		// The id T3 will give the line, so the view sees one message throughout.
		if (!msg) pendingMsgs.set(s, (msg = {kind: 'user', id: `turn-item:message:${s.messageId}`, text: s.text, at: s.at}));
		return msg;
	};
	const detailOf = (threadId: string, p: Projection): ThreadDetail => {
		// A thread that is put away isn't among those whose pages are kept at hand.
		if (threadId === openThreadId) pages.want(envWithThreadOrNone(threadId)?.id ?? '', threadId);
		const reported = reportedDetail(p);
		const mine = pendingSends.filter(s => s.threadId === threadId && !arrived(p, s));
		// Subagents are read only for the thread on screen.
		const sub = threadId === openThreadId ? subagentRequests(threadId) : {requests: [], problem: null};
		const all = [...reported.requests, ...sub.requests];
		// A request you have answered is gone from the screen at once.
		const desk = deskNow(threadId, p);
		const left = all.filter(r => !answered.has(requestKey(r)));
		const requests = [...left, ...needsRequests(threadId, desk)];
		const problem = staleBecause(threadId) ?? sub.problem;
		return detailOver({...reported, requests, problem, noPage: noPageFor(threadId)}, mine, desk);
	};
	// Why a thread may be out of date: the other machine it is on has lost its
	// connection (this machine's own is said above the input as T3's, for every
	// thread), or reading it again failed. Each clears once it is put right.
	const staleBecause = (threadId: string): string | null => {
		const env = envWithThreadOrNone(threadId);
		if (!env) return null;
		if (!env.local && env.state.state !== 'ready') return env.state.detail ? copy.connection.failed(env.state.detail) : copy.connection.reconnecting(env.label);
		const failed = rereadFailed.get(threadId);
		return failed === undefined ? null : copy.connection.rereadFailed(env.label, failed);
	};
	const detailOver = (reported: ThreadDetail, mine: PendingSend[], desk: Desk): ThreadDetail => {
		if (!mine.length && !reported.queued.length) return {...reported, desk};
		const echoed = mine.filter(s => !s.queued);
		const queued = [...reported.queued, ...mine.filter(s => s.queued).map(s => ({id: s.messageId, text: s.text, at: s.at, answers: s.answers}))].filter(q => !withdrawn.has(q.id));
		return {
			...reported,
			messages: echoed.length ? [...reported.messages, ...echoed.map(pendingMsg)] : reported.messages,
			queued,
			desk,
		};
	};

	const toProject = (e: Env, p: ShellProject): Project => {
		const scratch = p.workspaceRoot === e.config?.scratchWorkspaceRoot;
		const overrides = e.config?.settings.projectSettingsOverrides[p.id]?.providerInstances;
		return {
			...(overrides && {disabledProviders: Object.keys(overrides).filter(id => overrides[id]!.enabled === false)}),
			id: p.id,
			machineId: e.id,
			machineName: e.label,
			name: scratch ? 'No project' : p.title,
			path: p.workspaceRoot.replace(homedir(), '~'),
			root: p.workspaceRoot,
			repo: null,
			lastUsedAt: time(p.updatedAt),
			scratch,
		};
	};

	// T3 doesn't say when a kicked thread's time has come, so the list is drawn again then.
	// (A timer holds at most 2^31 - 1 ms, some 24 days; one that goes off early sets the next.)
	let nextBack: NodeJS.Timeout | null = null;
	const drawWhenBack = (threads: Thread[]) => {
		if (nextBack) clearTimeout(nextBack);
		const at = Math.min(...threads.flatMap(t => (t.kickedUntil === null || t.kickedUntil >= KICKED_FOR_GOOD ? [] : [t.kickedUntil])));
		nextBack = at === Infinity ? null : setTimeout(changed, Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1)).unref();
	};

	const build = (): Snapshot => {
		// A machine's No project is told apart by its config, so its projects count as listed once that has arrived too.
		const machines: Machine[] = [...envs.values()].map(e => ({id: e.id, environmentId: e.environmentId, name: e.label, local: e.local, online: e.state.state === 'ready', connecting: e.state.state === 'connecting', listed: e.listed && e.config !== null}));
		const projects: Project[] = [...envs.values()].flatMap(e =>
			[...e.projects.values()].filter(p => !p.archivedAt).map(p => toProject(e, p)),
		);
		const threads = [...envs.values()].flatMap(e => [...e.threads.values()].map(t => toThread(e, t)).filter((t): t is Thread => t !== null));
		drawWhenBack(threads);
		const details: Record<string, ThreadDetail> = {};
		for (const [id, p] of projections) details[id] = detailOf(id, p);
		const usage = usageOf(local.config?.providers ?? []);
		// A repo that is already a T3 project, archived ones included, isn't listed.
		const repos: Record<string, RepoScan> = {};
		for (const e of envs.values()) {
			if (e.repos?.state !== 'done') {
				if (e.repos) repos[e.id] = e.repos;
				continue;
			}
			const known = new Set([...e.projects.values()].map(p => p.workspaceRoot.replace(/\/+$/, '')));
			repos[e.id] = {state: 'done', repos: e.repos.repos.filter(r => !known.has(r.root)).map(r => ({machineId: e.id, name: r.name, path: `~/git/${r.name}`, root: r.root}))};
		}
		return {connection, machines, machinesListed: linksListed, projects, threads, details, aside: asideView(), usage, models: Object.fromEntries([...envs.values()].flatMap(e => (e.config ? [[e.id, modelsOf(e.config, Date.now())]] : []))), modelless: Object.fromEntries([...envs.values()].flatMap(e => (e.config ? [[e.id, modellessOf(e.config)]] : []))), logins: Object.fromEntries([...envs.values()].flatMap(e => (e.config && e.state.state === 'ready' ? [[e.id, loginsOf(e, e.config)]] : []))), outputs: new Map(outputs), repos};
	};

	// ---- helpers ----

	const envOfThread = (threadId: string): Env => {
		for (const e of envs.values()) if (e.threads.has(threadId)) return e;
		throw new Error(`No thread ${threadId} on any connected machine`);
	};
	// A machine whose T3 t3tui is connected to right now.
	const readyEnv = (machineId: string): Env & {conn: RpcConnection} => {
		const env = envs.get(machineId);
		if (!env) throw new Error(`No machine ${machineId}`);
		if (!env.conn || env.state.state !== 'ready') throw new Error(`${env.label} is not connected`);
		return env as Env & {conn: RpcConnection};
	};
	const claude = claudeLogins();
	const isClaude = (machineId: string, providerInstanceId: string) => envs.get(machineId)?.config?.providers.find(p => p.instanceId === providerInstanceId)?.driver === 'claudeAgent';
	// Makes a folder in a machine's ~/git a T3 project for a thread moving
	// there, once T3 has recognised it as the thread's own repository (the
	// remote T3 matches projects by, which it reads after the project is made).
	// A folder holding another repository (or none T3 recognises) isn't left
	// behind as a project: the move made it one, so it takes it away again
	// before saying why. (T3 keeps what it once read of a folder's remote, so a
	// folder that held this repository earlier can still pass; the commits the
	// move sends then don't fit it, and unpacking stops there.)
	const addedFor = async (env: Env & {conn: RpcConnection}, repo: FoundRepo, repository: string): Promise<string> => {
		const project = await backend.addRepo(repo);
		try {
			await sameRepository(env, project.id, repo, repository);
		} catch (e) {
			await forgetProject(env, project.id);
			throw e;
		}
		return project.id;
	};
	const forgetProject = (env: Env & {conn: RpcConnection}, projectId: string) => env.conn.call('projects.mutate', {type: 'project.delete', commandId: randomUUID(), projectId});
	const sameRepository = async (env: Env, projectId: string, repo: FoundRepo, repository: string): Promise<void> => {
		type Identity = NonNullable<ShellProject['repositoryIdentity']>;
		const recognised = await new Promise<Identity>((resolve, reject) => {
			// Null until T3 has read the folder's remote.
			const identity = () => env.projects.get(projectId)?.repositoryIdentity ?? null;
			const now = identity();
			if (now) return resolve(now);
			const timer = setTimeout(() => {
				listeners.delete(check);
				reject(new Error(copy.move.unrecognised(repo.path, env.label)));
			}, 10_000);
			const check = () => {
				const seen = identity();
				if (!seen) return;
				clearTimeout(timer);
				listeners.delete(check);
				resolve(seen);
			};
			listeners.add(check);
		});
		const named = `${recognised.owner}/${recognised.name}`;
		if (named.toLowerCase() !== repository.toLowerCase()) throw new Error(copy.move.otherRepo(repo.path, env.label, named, repository));
	};
	// Something T3 has just made reaches t3tui through its machine's streams a
	// moment later. Resolves once `has` says it is here, or rejects with
	// `late` if it hasn't come within `ms`.
	const reported = (has: () => boolean, ms: number, late: () => Error): Promise<void> =>
		new Promise<void>((resolve, reject) => {
			if (has()) return resolve();
			const timer = setTimeout(() => {
				listeners.delete(check);
				reject(late());
			}, ms);
			const check = () => {
				if (!has()) return;
				clearTimeout(timer);
				listeners.delete(check);
				resolve();
			};
			listeners.add(check);
		});
	// A thread can only be started in a project t3tui has heard of.
	const reportedProject = async (env: Env, projectId: string, what: string): Promise<Project> => {
		await reported(() => env.projects.has(projectId), 10_000, () => new Error(`T3 on ${env.label} made ${what} but has not reported it yet; try again`));
		return toProject(env, env.projects.get(projectId)!);
	};
	const shellThread = (threadId: string): ShellThread => {
		const t = envOfThread(threadId).threads.get(threadId);
		if (!t) throw new Error(`No thread ${threadId}`);
		return t;
	};
	// Where the thread's agent works, and where its terminal opens.
	const threadFolder = (threadId: string): string => {
		const t = shellThread(threadId);
		const cwd = t.worktreePath ?? envOfThread(threadId).projects.get(t.projectId)?.workspaceRoot;
		if (!cwd) throw new Error(`Thread ${threadId} has no worktree and its project ${t.projectId} has no folder`);
		return cwd;
	};
	const dispatch = async (env: Env, command: Record<string, unknown>) => {
		if (!env.conn) throw new Error(`${env.label} is not connected`);
		await env.conn.call('orchestration.dispatchCommand', {commandId: randomUUID(), ...command});
	};
	// An answer of any kind brings a thread back from Kicked. T3 does so itself for a
	// message, but not for an approval or for what a subagent asks.
	const unkick = async (threadId: string) => {
		if (shellThread(threadId).snoozedUntil !== null) await dispatch(envOfThread(threadId), {type: 'thread.unsnooze', threadId, reason: 'user'});
	};

	// T3 sends more of a thread than t3tui reads: every item a second time
	// (turnItems), and the records of its own graph. For the threads kept in
	// memory that was over a third of what they took.
	const UNREAD = ['turnItems', 'nodes', 'subagents', 'contextHandoffs', 'contextTransfers'];
	const lean = (p: Projection): Projection => Object.fromEntries(Object.entries(p).filter(([k]) => !UNREAD.includes(k))) as Projection;
	const readThread = async (threadId: string): Promise<Projection> => {
		const env = envOfThread(threadId);
		if (!env.conn) throw new Error(`${env.label} is not connected`);
		const r = await env.conn.call<{projection: Projection} | Projection>('orchestration.getThreadProjection', {threadId});
		return lean('projection' in r ? r.projection : r);
	};
	// The session a move carries: the one the thread is on, which has to be one
	// t3tui can carry (see move.ts). It can't carry Neon's (agy's) yet.
	const MOVABLE: Record<string, Agent> = {claudeAgent: 'claude', codex: 'codex'};
	const sessionToMove = async (threadId: string): Promise<{driver: string; agent: Agent; sessionId: string}> => {
		const conversation = conversationOf(await readThread(threadId));
		if (!conversation?.nativeThreadRef) throw new Error(copy.move.noSession);
		const agent = MOVABLE[conversation.driver];
		if (!agent) throw new Error(copy.move.unsupported(providerOf(conversation.driver)));
		return {driver: conversation.driver, agent, sessionId: conversation.nativeThreadRef.nativeId};
	};
	// A machine's shell: this machine's own, or another's over ssh at the
	// address t3tui is linked to it by.
	const shellOf = (env: Env): Shell => {
		if (env.local) return {label: env.label, ssh: null};
		const saved = env.environmentId ? readTokens()[env.environmentId] : undefined;
		if (!saved) throw new Error(`t3tui has no address for ${env.label}; run t3tui link`);
		return {label: env.label, ssh: sshHostOf(saved.url)};
	};
	// A newer version of a thread: your own sends that T3 now has are dropped.
	// One that isn't on screen changes nothing there, so nothing is redrawn.
	const hold = (threadId: string, p: Projection) => {
		projections.set(threadId, p);
		pendingSends = pendingSends.filter(s => s.threadId !== threadId || !arrived(p, s));
		if (onScreen(threadId)) changed();
		else noticeDesk(threadId);
	};
	// The thread list says what each thread has for you, so a thread that isn't on
	// screen changes something there after all when that does. A thread at work
	// changes many times a second and has something new for you every few minutes,
	// so they are looked over together, once a second at most.
	const DESK_EVERY_MS = 1000;
	const deskSeen = new Map<string, string>();
	const deskStirred = new Set<string>();
	let deskTimer: NodeJS.Timeout | null = null;
	const noticeDesk = (threadId: string) => {
		deskStirred.add(threadId);
		deskTimer ??= setTimeout(() => {
			deskTimer = null;
			let news = false;
			for (const id of deskStirred) {
				const p = projections.get(id);
				if (!p) continue;
				const desk = deskNow(id, p);
				const now = [desk.page?.at, desk.current, desk.reply?.at, ...desk.needs.map(n => n.key), ...queuedMessages(p).map(q => q.id)].join(' ');
				if (deskSeen.get(id) !== now) news = true;
				deskSeen.set(id, now);
			}
			deskStirred.clear();
			if (news) changed();
		}, DESK_EVERY_MS);
		deskTimer.unref();
	};

	// A followed thread that t3tui has no copy of arrives whole when its stream
	// starts. With a copy, the stream carries on from it, as it does after a
	// reconnect, and T3 sends the events since, or the whole thread again when
	// there are more than it replays (128 in T3 Code 0.1.17). After that, events
	// only add or replace records. What applyEvent has no use for (a
	// checkpoint, say) comes from reading the thread again once it has been
	// quiet for a moment; that read has only the newest part of a long thread,
	// and settled keeps the rest. A read that newer events overtook is dropped,
	// because those events have already asked for another. A read lost with its
	// machine's connection is made once the stream has caught up again, while
	// the thread says its machine is down (detailOf). Any other failure is said
	// on the thread and tried again. Only a thread on screen is read again; one
	// kept ready is when you open it, if it has had events.
	const QUIET_MS = 600;
	const reread = (threadId: string, after = QUIET_MS) => {
		const w = watched.get(threadId);
		if (!w || !onScreen(threadId)) return;
		if (w.timer) clearTimeout(w.timer);
		w.timer = setTimeout(() => {
			w.timer = null;
			const seen = w.events;
			readThread(threadId).then(
				p => {
					if (watched.get(threadId) !== w) return;
					const recovered = rereadFailed.delete(threadId);
					if (w.events === seen) {
						w.behind = false;
						hold(threadId, settled(projections.get(threadId), p));
					} else if (recovered) changed();
				},
				(e: Error) => {
					if (e instanceof ConnectionLost || watched.get(threadId) !== w || !onScreen(threadId)) return;
					rereadFailed.set(threadId, e.message);
					changed();
					reread(threadId, RETRY_MS);
				},
			);
		}, after);
	};
	const holds = (env: Env, threadId: string) => heldAt.get(threadId)?.env === env;
	const watch = (env: Env, threadId: string) => {
		const w: Watch = {env, stop: () => {}, caughtUp: false, events: 0, behind: false, timer: null};
		watched.set(threadId, w);
		w.stop = env.conn!.stream(
			'orchestration.subscribeThread',
			() => ({threadId, requestCompletionMarker: true, ...(holds(env, threadId) ? {afterSequence: heldAt.get(threadId)!.sequence} : {})}),
			values => {
				for (const v of values as ThreadItem[]) {
					if (v.kind === 'snapshot') {
						heldAt.set(threadId, {env, sequence: v.snapshotSequence});
						w.behind = false;
						hold(threadId, settled(projections.get(threadId), lean(v.projection)));
					} else if (v.kind === 'event') {
						w.events++;
						w.behind = true;
						const now = projections.get(threadId);
						if (now) heldAt.set(threadId, {env, sequence: v.sequence});
						const next = now ? applyEvent(now, v.event) : null;
						if (next) hold(threadId, next);
						reread(threadId);
					} else if (v.kind === 'synchronized') {
						w.caughtUp = true;
						if (w.behind) reread(threadId);
						syncWatched();
					}
				}
			},
			// T3 has ended the stream (a dropped connection only pauses it). The
			// thread is followed again when its machine next reports a change, or
			// when you open it.
			error => {
				if (watched.get(threadId) !== w) return;
				unwatch(threadId, w);
				giveUp(env, threadId, error ? error.message : 'T3 ended its stream');
			},
			() => {
				w.caughtUp = false;
			},
		);
	};
	const unwatch = (threadId: string, w: Watch) => {
		w.stop();
		if (w.timer) clearTimeout(w.timer);
		watched.delete(threadId);
		rereadFailed.delete(threadId);
	};

	// The threads that aren't settled are kept ready, so that opening one shows
	// it at once (a long thread is many megabytes, which T3 takes a while to send
	// from another machine), and so that the thread list can say what each has
	// for you, which T3's own list of threads doesn't know. Each is downloaded
	// once and then followed, since T3 would send a thread at work whole again
	// after a few minutes unfollowed. The ones you are likeliest to open come
	// first: those not kicked, newest first.
	const inBackground = (): {env: Env; id: string}[] =>
		[...envs.values()]
			.filter(env => env.listed)
			.flatMap(env => [...env.threads.values()].map(t => ({env, t: reportedThread(env, t)})))
			.flatMap(({env, t}) => (t && t.status !== 'settled' ? [{env, id: t.id, kicked: t.kickedUntil !== null, updatedAt: t.updatedAt}] : []))
			.sort((a, b) => Number(a.kicked) - Number(b.kicked) || b.updatedAt - a.updatedAt);
	// They are downloaded over HTTP, as T3's own client loads a thread before
	// it follows it. On the machine's socket a thread is a single message, and
	// everything else there would wait behind it: what you send, the thread you
	// open, and the answers to t3tui's pings, without which it takes the
	// connection for dead. Few at a time, and none started while a thread on
	// screen is loading from that machine, so that they don't slow it down.
	const DOWNLOADS_AT_ONCE = 4;
	const downloads = new Map<string, {env: Env; abort: AbortController}>();
	// Threads that couldn't be downloaded or followed, with their updatedAt at
	// the time: they are left until they change or their machine reconnects.
	const givenUp = new Map<string, {env: Env; updatedAt: string | undefined}>();
	const giveUp = (env: Env, threadId: string, why: string) => {
		givenUp.set(threadId, {env, updatedAt: env.threads.get(threadId)?.updatedAt});
		log(`couldn't keep thread ${threadId} on ${env.label} synced: ${why}`);
	};
	const hasGivenUp = (env: Env, threadId: string) => {
		const at = givenUp.get(threadId);
		return at !== undefined && at.env === env && at.updatedAt === env.threads.get(threadId)?.updatedAt;
	};
	const stopDownloads = (env: Env) => {
		for (const d of downloads.values()) if (d.env === env) d.abort.abort();
		for (const [id, at] of givenUp) if (at.env === env) givenUp.delete(id);
	};
	const downloadThread = async (env: Env, threadId: string) => {
		const abort = new AbortController();
		downloads.set(threadId, {env, abort});
		try {
			const res = await fetch(`${env.origin!()}/api/orchestration/threads/${encodeURIComponent(threadId)}`, {
				headers: {authorization: `Bearer ${env.token}`, 'x-t3-orchestration-protocol': '2'},
				signal: abort.signal,
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
			const {snapshotSequence, projection} = (await res.json()) as {snapshotSequence: number; projection: Projection};
			heldAt.set(threadId, {env, sequence: snapshotSequence});
			hold(threadId, settled(projections.get(threadId), lean(projection)));
		} catch (e) {
			// Stopped because the machine's connection dropped, which starts it again.
			if (!abort.signal.aborted) giveUp(env, threadId, (e as Error).message);
		} finally {
			downloads.delete(threadId);
			syncWatched();
		}
	};

	// Follows the open thread and the side chat, each on its machine, and the
	// threads kept ready that have been downloaded, stops following the rest,
	// and downloads the next of those still to come.
	const syncWatched = () => {
		const wanted = new Map<string, Env>();
		if (openThreadId && openThreadEnv) wanted.set(openThreadId, openThreadEnv);
		if (aside) wanted.set(aside.threadId, aside.env);
		const background = inBackground().filter(b => !wanted.has(b.id));
		for (const {env, id} of background) if (holds(env, id) && !hasGivenUp(env, id)) wanted.set(id, env);
		for (const [id, w] of watched) {
			if (wanted.get(id) !== w.env) unwatch(id, w);
			else if (!onScreen(id)) rereadFailed.delete(id);
		}
		// One opened while it is being downloaded is followed once that is done.
		for (const [id, env] of wanted) if (!watched.has(id) && downloads.get(id)?.env !== env) watch(env, id);

		const loading = new Set([...watched].filter(([id, w]) => onScreen(id) && !w.caughtUp).map(([, w]) => w.env));
		for (const {env, id} of background) {
			if (env.state.state !== 'ready' || loading.has(env) || holds(env, id) || downloads.has(id) || hasGivenUp(env, id)) continue;
			if ([...downloads.values()].filter(d => d.env === env).length < DOWNLOADS_AT_ONCE) void downloadThread(env, id);
		}

		const stays = new Set([...lastOpened, ...wanted.keys(), ...background.map(b => b.id)]);
		for (const id of projections.keys()) {
			if (stays.has(id)) continue;
			projections.delete(id);
			heldAt.delete(id);
			deskSeen.delete(id);
		}
	};

	// The threads opened last stay in memory too, wherever they are, so going
	// back to one shows it at once, as it was, while T3 sends what has changed.
	// The rest are let go, and show that they are loading until T3 has sent them.
	const KEPT_THREADS = 12;
	let lastOpened: string[] = [];
	const keepOpened = (threadId: string) => {
		lastOpened = [threadId, ...lastOpened.filter(id => id !== threadId)].slice(0, KEPT_THREADS);
		const stays = new Set([...lastOpened, ...(aside ? [aside.threadId] : [])]);
		for (const key of outputs.keys()) if (!stays.has(key.split('\0')[0]!)) outputs.delete(key);
	};

	// PR check summaries for threads that have a PR, refreshed every two minutes.
	const refreshChecks = async () => {
		for (const env of envs.values()) {
		if (!env.conn || env.state.state !== 'ready') continue;
		for (const t of env.threads.values()) {
			const link = t.linkedPullRequest;
			if (!link || t.archivedAt) continue;
			if (t.settledOverride === 'settled' || t.settledAt) continue;
			// A repo whose checks can't be read shows its PR with a '?' rather than as having none.
			const r = await env.conn
				.call<{checks: {status: string}[]} | null>('pullRequests.checks', {projectId: link.projectId, repository: link.repository, number: link.number, allowStale: true})
				.catch(() => 'error' as const);
			if (r === 'error') {
				prChecks.set(`${t.id}#${link.number}`, {passed: 0, total: 0, checks: 'error'});
				continue;
			}
			if (!r) continue;
			const passed = r.checks.filter(c => c.status === 'success' || c.status === 'skipped' || c.status === 'neutral').length;
			const failed = r.checks.some(c => c.status === 'failure' || c.status === 'cancelled');
			prChecks.set(`${t.id}#${link.number}`, {passed, total: r.checks.length, checks: failed ? 'fail' : passed === r.checks.length ? 'pass' : 'pending'});
		}
		}
		changed();
	};
	setTimeout(() => void refreshChecks(), 4000).unref();
	setInterval(() => void refreshChecks(), 120_000).unref();

	// ---- answering what T3 waits on ----

	// A request is hidden from the moment you answer it, and back on screen
	// if T3 refuses the answer, whose error carries on to the caller.
	const answering = async (request: PendingRequest, action: () => Promise<void>): Promise<void> => {
		const key = requestKey(request);
		answered.add(key);
		changed();
		try {
			await action();
		} catch (e) {
			answered.delete(key);
			changed();
			throw e;
		}
	};
	// The thread a request shows in: a subagent's show in the thread that started it.
	const listedThreadOf = (threadId: string): string => {
		let t = shellThread(threadId);
		const seen = new Set<string>();
		while (t.lineage?.relationshipToParent === 'subagent' && t.lineage.parentThreadId && !seen.has(t.id)) {
			seen.add(t.id);
			t = shellThread(t.lineage.parentThreadId);
		}
		return t.id;
	};
	// A one-time code from a machine t3tui is connected to, for linking
	// another machine to it with `access`, got the way T3's own client gets one.
	const mintPairingCode = async (environmentId: string | null, access: string): Promise<string> => {
		const env = [...envs.values()].find(e => e.environmentId !== null && e.environmentId === environmentId);
		if (!env?.origin || !env.token) throw new Error('t3tui isn’t connected to that machine, so it can’t get a pairing code there; paste one from that machine instead');
		const res = await fetch(`${env.origin()}/api/auth/pairing-token`, {
			method: 'POST',
			headers: {authorization: `Bearer ${env.token}`, 'content-type': 'application/json'},
			body: JSON.stringify({label: 'T3 Code link', access, purpose: 'peer-link'}),
		});
		if (!res.ok) throw new Error(`${env.label} wouldn’t give t3tui a pairing code (HTTP ${res.status}: ${(await res.text()).slice(0, 200)})`);
		return ((await res.json()) as {credential: string}).credential;
	};
	// A file T3 serves for a thread (a file in its folder, or an attachment),
	// to be saved on this Mac as a copy from somewhere untrusted (see
	// fetched.ts). T3 is asked for it as a download, since it otherwise serves
	// only the kinds of file its own viewer can preview.
	const download = async (env: Env, resource: Record<string, unknown>, name: string): Promise<Buffer> => {
		if (!env.conn || !env.origin) throw new Error(`${env.label} is not connected, so ${name} can't be fetched from it`);
		const {relativeUrl} = await env.conn.call<{relativeUrl: string}>('assets.createUrl', {resource}).catch((e: Error) => {
			// T3's name for "no such file" says little to a reader.
			throw new Error(/NotFound/.test(e.message) ? `There is no ${name} on ${env.label}` : `${env.label} can't send ${name} (${e.message})`);
		});
		const res = await fetch(`${env.origin()}${relativeUrl}`);
		if (!res.ok) throw new Error(`${env.label} refused to send ${name} (HTTP ${res.status})`);
		return Buffer.from(await res.arrayBuffer());
	};

	// Tools' whole outputs, by outputKey, read when the expanded view shows
	// them, the way T3 Code's item detail view reads an item whole.
	const outputs = new Map<string, ToolOutput>();
	const readFullOutput = async (ref: OutputRef): Promise<ToolOutput> => {
		const env = envOfThread(ref.threadId);
		if (!env.conn) throw new Error(`${env.label} is not connected`);
		const {item} = await env.conn.call<{item: TurnItem | null}>('orchestration.getTurnItem', {threadId: ref.threadId, itemId: ref.itemId});
		if (!item) throw new Error('T3 no longer has this item');
		const full = fullOutput(item);
		return {state: 'ok', lines: full.text === null ? [] : full.text.replace(/\n+$/, '').split('\n'), images: full.images};
	};

	// Pasted images go up before the message that carries them, the way T3's
	// own client sends them: T3 gives each one an address to post it to, and
	// the message names the attachment T3 made of it.
	const uploadImages = (env: Env, images: PastedImage[]) =>
		Promise.all(
			images.map(async image => {
				if (!env.conn || !env.origin) throw new Error(`${env.label} is not connected, so ${image.label} can't be sent to it`);
				const sizeBytes = image.data.length;
				const {attachmentId, relativeUrl} = await env.conn.call<{attachmentId: string; relativeUrl: string}>('attachments.createUploadUrl', {type: 'image', name: image.name, mimeType: image.mimeType, sizeBytes});
				const res = await fetch(`${env.origin()}${relativeUrl}`, {method: 'POST', headers: {'content-type': image.mimeType}, body: new Uint8Array(image.data)});
				if (!res.ok) throw new Error(`${env.label} refused ${image.label} (HTTP ${res.status}: ${(await res.text()).trim().slice(0, 200)})`);
				return {type: 'image', id: attachmentId, name: image.name, mimeType: image.mimeType, sizeBytes};
			}),
		);

	// How T3 is to deliver a message. `typed` is how T3 Code's own client sends
	// one: T3 starts a turn when none is running, steers the message into the
	// running one when its agent takes messages mid-turn, and queues it otherwise
	// (while the turn is still starting, for a slash command, or for an agent
	// that can't take one), never interrupting the turn to deliver it. `last`
	// goes behind everything running and queued, and is never steered in.
	const DELIVERY = {
		typed: {dispatchMode: {type: 'start_immediately'}, deliveryIntent: 'auto'},
		last: {dispatchMode: {type: 'queue_after_active'}},
	};
	// Sends a message as typed in the thread, with its pasted images and
	// `extra` fields for T3 (such as the plan it carries out).
	const sendMessage = (threadId: string, text: string, images: PastedImage[], extra: Record<string, unknown>, delivery: keyof typeof DELIVERY = 'typed', answers: Answer[] = []): Promise<void> => {
		const t = shellThread(threadId);
		const env = envOfThread(threadId);
		const messageId = randomUUID();
		// What you have taken off its list since you last wrote to it.
		const p = projections.get(threadId);
		const wrote = p ? wroteAt(deskFor(threadId, p)) : 0;
		const dismissed = dismissedIn(threadId).filter(d => d.at > wrote).map(({id, text}) => ({id, text}));
		// Behind the running turn, or behind a message of yours that is about to
		// start one. Drawn in the queue until T3 records it: T3 steers it into the
		// running turn when the agent can take it there (Claude Code reads it after
		// the tool call it is on), and otherwise queues it.
		const queued = delivery === 'last' || WORKING.has(t.status) || pendingSends.some(s => s.threadId === threadId);
		const sent = (async () => {
			const attachments = await uploadImages(env, images);
			await dispatch(env, {
				type: 'message.dispatch',
				createdBy: 'user',
				creationSource: 'web',
				threadId,
				messageId,
				text,
				context: sentFromContext(thisClient(), {answers, dismissed}),
				attachments,
				...DELIVERY[delivery],
				...extra,
			});
		})();
		const mine: PendingSend = {threadId, messageId, text, at: Date.now(), queued, sent, answers};
		pendingSends.push(mine);
		const refused = (e: Error) => {
			pendingSends = pendingSends.filter(s => s !== mine);
			changed();
			throw e;
		};
		// A message that starts a turn shows the thread working from now.
		if (queued) {
			changed();
			return sent.catch(refused);
		}
		return expect(threadId, {status: 'working', reason: null, kickedUntil: null, startedAt: mine.at}, () => sent).catch(refused);
	};

	// Plan is T3's interaction mode, separate from the runtime mode, so every
	// other mode sets both. It doesn't ask whether plan is on: T3 reports a
	// change up to 50 ms after it answers the command that made it, so a second
	// Shift+Tab right after plan would find it still off and leave it on. The
	// two go together, so a message sent next is behind both.
	const applyMode = (threadId: string, mode: string) =>
		expect(threadId, {mode}, async () => {
			const env = envOfThread(threadId);
			if (mode === 'plan') return dispatch(env, {type: 'thread.interaction-mode.set', threadId, interactionMode: 'plan'});
			await Promise.all([
				dispatch(env, {type: 'thread.interaction-mode.set', threadId, interactionMode: 'default'}),
				dispatch(env, {type: 'thread.runtime-mode.set', threadId, runtimeMode: mode}),
			]);
		});
	// Sends each waiting mode once its thread has stopped working altogether
	// (see modeHeld), not as soon as the subagents end: the agent usually goes
	// on to read what they found, and changing the mode then would end that turn.
	const releaseModes = () => {
		for (const [threadId, waiting] of waitingModes) {
			const env = envWithThreadOrNone(threadId);
			const t = env?.threads.get(threadId);
			if (env && t && modeHeld(env, t)) continue;
			waitingModes.delete(threadId);
			applyMode(threadId, waiting.mode).then(waiting.resolve, waiting.reject);
		}
	};

	const backend: Backend = {
		snapshot: () => (cached ??= build()),
		subscribe: fn => {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		openThread: threadId => {
			const env = envOfThread(threadId);
			if (openThreadId === threadId && openThreadEnv === env) return;
			openThreadId = threadId;
			openThreadEnv = env;
			keepOpened(threadId);
			syncWatched();
			// One kept ready may have changed in ways its events don't say.
			if (watched.get(threadId)?.behind) reread(threadId, 0);
			// The thread left may have been listed only while it was open.
			changed();
		},
		// A task delegated from another machine that you haven't written in
		// isn't listed until it is open (see listed), so a thread is checked
		// here against what it will be once open.
		threadOfLink: ({environmentId, threadId}) => {
			const env = [...envs.values()].find(e => e.environmentId === environmentId);
			if (!env) throw new Error('That thread is on a machine t3tui isn’t connected to');
			const t = env.threads.get(threadId);
			if (!t) throw new Error(env.state.state === 'ready' ? `There’s no thread ${threadId} on ${env.label}; it may have been archived or deleted` : `${env.label} is not connected`);
			if (!shown(env, t, true)) throw new Error(`“${t.title}” or its project is archived, so t3tui doesn’t show it`);
			return t.id;
		},
		send: (threadId, text, images) => sendMessage(threadId, text, images, {}),
		sendLast: (threadId, text, images) => sendMessage(threadId, text, images, {}, 'last'),
		implementPlan: request =>
			answering(request, async () => {
				const env = envOfThread(request.threadId);
				const t = shellThread(request.threadId);
				// Out of plan mode, keeping the permission mode the thread had.
				if (t.interactionMode === 'plan') await expect(request.threadId, {mode: t.runtimeMode}, () => dispatch(env, {type: 'thread.interaction-mode.set', threadId: request.threadId, interactionMode: 'default'}));
				// The plan goes with the message, which T3 records as carrying it out.
				await sendMessage(request.threadId, PLAN_IMPLEMENTATION_PREFIX + request.markdown, [], {sourcePlanRef: {threadId: request.threadId, planId: request.planId}});
			}),
		readOutputs: refs => {
			for (const ref of refs) {
				const key = outputKey(ref);
				if (outputs.has(key)) continue;
				outputs.set(key, {state: 'loading'});
				readFullOutput(ref).then(
					o => outputs.set(key, o),
					(e: Error) => outputs.set(key, {state: 'error', message: e.message}),
				).finally(changed);
			}
			changed();
		},
		cancelQueued: async threadId => {
			const env = envOfThread(threadId);
			const p = projections.get(threadId);
			if (!p) throw new Error('This thread is still loading');
			const ids = detailOf(threadId, p).queued.map(q => q.id);
			for (const id of ids) withdrawn.add(id);
			changed();
			try {
				// Messages of yours still on their way have to reach T3 before it can cancel them.
				await Promise.all(pendingSends.filter(s => ids.includes(s.messageId)).map(s => s.sent));
				const latest = await readThread(threadId);
				// One that started in the meantime is no longer queued, and stays sent.
				for (const run of latest.runs) if (run.status === 'queued' && run.userMessageId && ids.includes(run.userMessageId)) await dispatch(env, {type: 'queued-run.cancel', threadId, runId: run.id});
			} catch (e) {
				for (const id of ids) withdrawn.delete(id);
				changed();
				throw e;
			}
			reread(threadId, 0);
		},
		// Every request is answered as T3's own client answers it (T3 Code
		// 0.1.12: EnvironmentCommands and the answer RPCs of its cards). The
		// thread listed for a subagent's request is the one that started it,
		// which is what an answer brings back from Kicked.
		answerApproval: (request, decision, feedback) =>
			answering(request, async () => {
				await unkick(listedThreadOf(request.threadId));
				await dispatch(envOfThread(request.threadId), {type: 'runtime-request.respond', threadId: request.threadId, requestId: request.requestId, decision, ...(feedback ? {feedback} : {})});
			}),
		answerQuestion: (request, answers) => {
			// What the agent needs from you is answered with a message, each answer under
			// the words it is to, which says so out of the agent's sight as well. It is
			// off your desk for as long as that message stands (see deskNow).
			if (request.ask) {
				const given = request.ask.flatMap(n => (n.key in answers ? [{need: n, text: String(answers[n.key])}] : []));
				return sendMessage(request.threadId, copy.desk.answers(given.map(a => ({question: a.need.text, answer: a.text}))), [], {}, 'typed', given.map(a => ({key: a.need.key, text: a.text})));
			}
			return answering(request, async () => {
				await unkick(listedThreadOf(request.threadId));
				await dispatch(envOfThread(request.threadId), {type: 'runtime-request.respond', threadId: request.threadId, requestId: request.requestId, answers});
			});
		},
		dismissNeeds: (threadId, needs) => {
			dismiss(threadId, needs);
			changed();
		},
		dismissQuestion: request =>
			answering(request, () => dispatch(envOfThread(request.threadId), {type: 'thread.user-input.dismiss', threadId: request.threadId, requestId: request.requestId})),
		answerSecret: (request, values) =>
			answering(request, async () => {
				const env = envOfThread(request.threadId);
				if (!env.conn) throw new Error(`${env.label} is not connected`);
				const one = values?.[''];
				if (values && request.single && one === undefined) throw new Error('answerSecret: a single-value request was answered without its value');
				const answer = values === null ? {type: 'decline'} : request.single ? {type: 'save', secret: one} : {type: 'save', values};
				await unkick(listedThreadOf(request.threadId));
				await env.conn.call('secrets.answerRequest', {threadId: request.threadId, turnItemId: request.itemId, answer});
			}),
		// The machines the thread's machine could link: every other machine
		// t3tui knows, and those that machine already links to. The one the
		// agent named, or whose name is closest to the word it gave, comes first.
		linkCandidates: async request => {
			const source = envOfThread(request.threadId);
			if (!source.conn) throw new Error(`${source.label} is not connected`);
			const {links} = await source.conn.call<{links: PeerLink[]}>('peerLinks.list', {});
			const linked = new Map(links.filter(l => l.status !== 'expired').map(l => [l.environmentId, l]));
			const known = [...envs.values()].filter(e => e !== source && e.environmentId !== null && e.environmentId !== source.environmentId);
			const candidates: LinkCandidate[] = [
				...known.map(e => {
					const link = linked.get(e.environmentId!);
					// Where the thread's machine reaches it already, or else where the
					// machine says it can be reached and where t3tui reaches it.
					const urls = link?.urls ?? [...new Set([...(e.config?.directEndpoints ?? []).map(d => d.httpBaseUrl), ...(e.local ? [] : [readTokens()[e.environmentId!]?.url ?? ''])])];
					return {environmentId: e.environmentId!, label: e.label, linked: !!link, connected: e.state.state === 'ready' && !!e.token, urls: reachable(urls)};
				}),
				...links.filter(l => l.status !== 'expired' && !known.some(e => e.environmentId === l.environmentId)).map(l => ({environmentId: l.environmentId, label: shortLabel(l.label), linked: true, connected: false, urls: reachable(l.urls)})),
			];
			return rankForLink(candidates, request);
		},
		answerLink: (request, answer) =>
			answering(request, async () => {
				const source = envOfThread(request.threadId);
				if (!source.conn) throw new Error(`${source.label} is not connected`);
				let sent: Record<string, unknown> = answer;
				if (answer.type === 'link') {
					if (!answer.urls.length) throw new Error('There is no address for that machine that another machine can reach, so it can’t be linked from here');
					const pairingCode = answer.pairingCode ?? (await mintPairingCode(answer.environmentId, answer.access));
					sent = {
						type: 'link',
						...(answer.environmentId ? {environmentId: answer.environmentId} : {}),
						...(answer.label ? {label: answer.label} : {}),
						urls: answer.urls,
						access: answer.access,
						pairingCode: pairingCode.trim(),
					};
				}
				await unkick(listedThreadOf(request.threadId));
				await source.conn.call('peerLinks.answerRequest', {threadId: request.threadId, turnItemId: request.itemId, answer: sent});
			}),
		answerFeedback: (request, send, includeConversation) =>
			answering(request, async () => {
				const env = envOfThread(request.threadId);
				if (!env.conn) throw new Error(`${env.label} is not connected`);
				await unkick(listedThreadOf(request.threadId));
				await env.conn.call('agentFeedback.answerRequest', {threadId: request.threadId, turnItemId: request.itemId, answer: send ? 'send' : 'decline', ...(send && includeConversation ? {includeConversation: true} : {})});
			}),
		// Sending a guest's message queues it behind any running turn, with the
		// guest's own text, which T3 fills in from the message.
		answerGuest: (request, send) =>
			answering(request, async () => {
				const env = envOfThread(request.threadId);
				if (!send) return dispatch(env, {type: 'thread.guest-message.dismiss', threadId: request.threadId, guestMessageId: request.messageId});
				await unkick(listedThreadOf(request.threadId));
				const commandId = randomUUID();
				await env.conn!.call('orchestration.dispatchCommand', {
					type: 'message.dispatch',
					commandId,
					threadId: request.threadId,
					messageId: commandId,
					guestMessageId: request.messageId,
					text: '',
					attachments: [],
					dispatchMode: {type: 'queue_after_active'},
					createdBy: 'user',
					creationSource: 'web',
				});
			}),
		fetchAsset: async (threadId, asset) => {
			const env = envOfThread(threadId);
			if (asset.kind === 'tool-image') {
				// Only raster images are listed (see toolOutput.ts), so nothing here runs.
				const contents = await download(env, {_tag: 'tool-output-image', threadId: asset.threadId, itemId: asset.itemId, index: asset.index}, asset.name);
				return {path: saveFetchedCopy(asset.name, contents), copiedFrom: env.local ? null : env.label};
			}
			const contents = await download(env, {_tag: 'attachment', attachmentId: asset.attachmentId, fileName: asset.name, mimeType: asset.mimeType, disposition: 'attachment'}, asset.name);
			// A page an agent made runs in your browser, so it gets the walls
			// T3 Code's own frame gives it (see lockDownPage).
			const page = /^text\/html\b/i.test(asset.mimeType);
			return {path: saveFetchedCopy(asset.name, page ? lockDownPage(contents) : contents), copiedFrom: env.local ? null : env.label};
		},
		interrupt: async threadId => {
			const t = shellThread(threadId);
			const runId = t.activeRunId ?? t.latestRunId;
			if (!runId) throw new Error('Nothing is running in this thread');
			await dispatch(envOfThread(threadId), {type: 'run.interrupt', threadId, runId});
		},
		setKicked: (threadId, until) =>
			expect(threadId, {kickedUntil: until}, () =>
				dispatch(envOfThread(threadId), until === null ? {type: 'thread.unsnooze', threadId, reason: 'user'} : {type: 'thread.snooze', threadId, snoozedUntil: new Date(until).toISOString()}),
			),
		setModel: (threadId, model, effort) =>
			expect(threadId, {model: model.name, modelId: model.id, provider: model.provider, providerInstanceId: model.providerInstanceId, effort: model.effortOption ? effort : null}, () =>
				dispatch(envOfThread(threadId), {
					type: 'thread.model-selection.set',
					threadId,
					modelSelection: {instanceId: model.providerInstanceId, model: model.id, ...(effort && model.effortOption ? {options: [{id: model.effortOption, value: effort}]} : {})},
				}),
			),
		settle: threadId => expect(threadId, {status: 'settled', reason: null}, () => dispatch(envOfThread(threadId), {type: 'thread.settle', threadId})),
		// Back to Needs attention, as it says: settling a kicked thread ended the kick.
		unsettle: threadId => expect(threadId, {status: 'attention', reason: 'finished'}, () => dispatch(envOfThread(threadId), {type: 'thread.unsettle', threadId, reason: 'user'})),
		// By what the thread list and the top of its page say of it (standsOf).
		checkFinished: threadId => {
			const env = envOfThread(threadId);
			const t = shellThread(threadId);
			const told = toThread(env, t);
			const p = projections.get(threadId);
			const needs = p ? deskNow(threadId, p).needs : (pages.listed(env.id, threadId)?.page?.yours ?? []);
			switch (told?.stands?.look) {
				case 'ready':
					return {finished: true};
				case 'yours':
				case 'later': {
					const page = pages.listed(env.id, threadId)?.page;
					const open = [...(page?.run === t.latestRunId ? [page!.settle.why] : []), ...needs.map(n => plain(n.text))];
					return {finished: false, known: true, why: open.map(x => (/[.?!]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`)).join(' ')};
				}
				case 'writing':
					return {finished: false, known: false, why: copy.settleCheck.writing};
				default:
					return told?.status === 'working' ? {finished: false, known: true, why: copy.settleCheck.working} : {finished: false, known: false, why: noPageFor(threadId) ?? copy.settleCheck.noPage};
			}
		},
		rename: (threadId, title) => expect(threadId, {title}, () => dispatch(envOfThread(threadId), {type: 'thread.metadata.update', threadId, title})),
		// A mode T3 can't switch to now (see modeHeld) waits instead, shown as
		// Thread.modeNext, and the promise settles once releaseModes has sent it.
		// A later choice replaces a waiting one, whose promise then resolves.
		setMode: (threadId, mode) => {
			const before = waitingModes.get(threadId);
			if (before) {
				waitingModes.delete(threadId);
				before.resolve();
				changed();
			}
			const t = shellThread(threadId);
			if (!modeHeld(envOfThread(threadId), t)) return applyMode(threadId, mode);
			// Back to the mode T3 has, or is about to have: nothing to wait for.
			if (mode === (optimistic.get(threadId)?.patch.mode ?? modeOf(t))) return Promise.resolve();
			return new Promise<void>((resolve, reject) => {
				waitingModes.set(threadId, {mode, resolve, reject});
				changed();
			});
		},
		refreshModelCatalog: async machineId => {
			const env = readyEnv(machineId);
			await env.conn.call('server.refreshProviders', {modelCatalogOnly: true});
			await readConfig(env, env.conn);
		},
		// One call per agent, all at once: T3 takes about 3 s for the slowest
		// (agy starting), where a single call for every agent also checks all
		// of them over and takes about 10 s.
		refreshModels: async machineId => {
			const env = readyEnv(machineId);
			if (!env.config) throw new Error(copy.newThread.noModelsYet(env.label));
			const agents = agentsOf(env.config);
			const results = await Promise.allSettled(agents.map(p => env.conn.call('server.refreshProviders', {instanceId: p.instanceId, refreshModels: true})));
			await readConfig(env, env.conn);
			const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${agents[i]!.displayName ?? agents[i]!.instanceId}: ${r.reason instanceof RpcError ? r.reason.detail : (r.reason as Error).message}`] : []));
			if (failed.length) throw new Error(copy.model.refreshFailed(failed.join('; ')));
		},
		// A linked machine is ready only once it has connected with its saved
		// token, so shellOf has its address.
		usageReader: () => readerOf([...envs.values()], shellOf),
		refreshUsage: async fresh => {
			// Only local providers supply Snapshot.usage. A linked reader can
			// still collect spend when this machine's T3 is disconnected.
			if (local.state.state !== 'ready') return [];
			const {conn} = readyEnv(local.id);
			await conn.call('server.refreshProviders', {limitsOnly: true, fresh});
			await readConfig(local, conn);
			return backend.snapshot().usage;
		},
		// Sign-ins go through the machine's T3 as its settings page does them,
		// always with the page's code pasted back here ("client" callbacks):
		// T3's own window has the machine's T3 catch the page's redirect
		// itself only when the browser runs on that machine, which t3tui
		// can't know of the browser you open the page in. All but Claude's, which
		// goes around T3 so that its threads go on working (claude-login.ts).
		followSignIn: (machineId, providerInstanceId, onState) =>
			isClaude(machineId, providerInstanceId) ? claude.follow(`${machineId}\n${providerInstanceId}`, onState) : readyEnv(machineId).conn.stream('provider.auth.subscribe', () => ({instanceId: providerInstanceId}), values => {
				for (const v of values as ServerSignIn[]) onState(signInOf(v));
			}),
		startSignIn: async (machineId, providerInstanceId) => {
			const env = readyEnv(machineId);
			if (isClaude(machineId, providerInstanceId)) return claude.start(`${machineId}\n${providerInstanceId}`, env.conn, providerInstanceId, env.config!.homeDirectory);
			const started = await env.conn.call<ServerSignIn>('provider.auth.start', {instanceId: providerInstanceId, callbackMode: 'client'});
			if (!started.flowId) throw new Error(`T3 started no sign-in for ${providerInstanceId}: ${started.message ?? `it answered with phase ${started.phase}`}`);
			return started.flowId;
		},
		acceptSignIn: async (machineId, providerInstanceId, flowId, stepId) => {
			await readyEnv(machineId).conn.call('provider.auth.respond', {instanceId: providerInstanceId, flowId, interactionId: stepId, response: {type: 'browser', action: 'accept'}});
		},
		fillSignIn: async (machineId, providerInstanceId, flowId, stepId, values) => {
			await readyEnv(machineId).conn.call('provider.auth.respond', {instanceId: providerInstanceId, flowId, interactionId: stepId, response: {type: 'credentials', values}});
		},
		finishSignIn: async (machineId, providerInstanceId, flowId, code) => {
			if (isClaude(machineId, providerInstanceId)) return claude.finish(flowId, code);
			await readyEnv(machineId).conn.call('provider.auth.complete', {instanceId: providerInstanceId, flowId, callbackUrl: code});
		},
		cancelSignIn: async (machineId, providerInstanceId, flowId) => {
			if (isClaude(machineId, providerInstanceId)) return claude.cancel(flowId);
			await readyEnv(machineId).conn.call('provider.auth.cancel', {instanceId: providerInstanceId, flowId});
		},
		checkLogin: async (machineId, providerInstanceId) => {
			const env = readyEnv(machineId);
			await env.conn.call('server.refreshProviders', {instanceId: providerInstanceId});
			// Called once its sign-in has changed, so the end known is the old one's.
			env.loginEnds.delete(providerInstanceId);
			await readConfig(env, env.conn);
		},
		signOut: async (machineId, providerInstanceId) => {
			const env = readyEnv(machineId);
			await env.conn.call('provider.auth.logout', {instanceId: providerInstanceId});
			await backend.checkLogin(machineId, providerInstanceId);
		},
		agentCommands: (machineId, providerInstanceId, cwd) => {
			const env = envs.get(machineId);
			// A draft brought back across a restart (/update) is drawn straight
			// away, and if it is for a linked machine that can be before T3 has
			// listed the links. There are no commands to offer until then, as for
			// a machine whose config hasn't arrived; once they are listed, a
			// machine that isn't among them is a bug.
			if (!env && !linksListed) return [];
			if (!env) throw new Error(`agentCommands: no machine ${machineId}`);
			const provider = (env.config ?? local.config)?.providers.find(p => p.instanceId === providerInstanceId);
			if (!provider) return [];
			// T3 keeps a per-folder list (project commands and skills) next to the
			// agent's general one, and its own client uses the folder's when it has it.
			const list = provider.workspaceSnapshots?.find(w => w.cwd === cwd)?.slashCommands ?? provider.slashCommands ?? [];
			return list.map(c => ({name: c.name, description: c.description ?? '', hint: c.input?.hint ?? null}));
		},
		stop: threadId => dispatch(envOfThread(threadId), {type: 'thread.stop', threadId, reason: 'Stopped from t3tui', stopDelegatedTasks: true}),
		// What T3 Code's "Resume thread" button does: the stopped run carries
		// on, then T3 sends the queued messages it held back. A failed run, which
		// T3 won't carry on that way, gets an ordinary message. Read from T3 now,
		// as T3 checks it again against what it has.
		continueThread: async threadId => {
			const p = await readThread(threadId);
			const {stopped, resumable, failed, heldQueue} = toContinue(p);
			const carriesOn = resumable || failed === 'heard';
			if (!carriesOn && !heldQueue) throw new Error(failed === 'unheard' ? copy.continueThread.unheard : stopped === null ? copy.continueThread.nothing : copy.continueThread.cantResume);
			if (carriesOn && p.runtimeRequests.some(r => r.status === 'pending')) throw new Error(copy.continueThread.waiting);
			if (carriesOn) await sendMessage(threadId, CONTINUE_TEXT, [], resumable ? {manualContinuationOfRunId: stopped} : {});
			if (heldQueue)
				await expect(threadId, {status: 'working', reason: null, kickedUntil: null, startedAt: Date.now()}, async () => {
					await unkick(threadId);
					await dispatch(envOfThread(threadId), {type: 'queue.resume', threadId});
				});
		},
		claudeSession: async threadId => {
			const latest = claudeConversationOf(await readThread(threadId));
			if (!latest) throw new Error("This thread hasn't started a Claude Code session yet, so there is nothing to send feedback about");
			return {sessionId: latest.nativeThreadRef!.nativeId, cwd: threadFolder(threadId)};
		},
		fork: async threadId => {
			const targetThreadId = randomUUID();
			const t = shellThread(threadId);
			await dispatch(envOfThread(threadId), {
				type: 'thread.fork',
				createdBy: 'user',
				creationSource: 'web',
				sourceThreadId: threadId,
				targetThreadId,
				sourcePoint: {type: 'latest_stable'},
				title: `${t.title} (fork)`.slice(0, 120),
			});
			return targetThreadId;
		},
		// T3 Code's own /btw (useSideChat in its client, 0.1.16): the thread
		// forked at its latest stable point as a side chat, then the question
		// sent there once the side chat has reached t3tui. T3 keeps a side chat
		// out of its lists and tells its agent to answer beside the thread, not
		// to carry on the thread's work.
		askAside: async (threadId, question) => {
			const env = envOfThread(threadId);
			const t = shellThread(threadId);
			// T3's client offers no side chat in either of these.
			if (t.lineage?.relationshipToParent === 'subagent') throw new Error(copy.aside.inSubagent);
			if (t.lineage?.sideChat) throw new Error(copy.aside.inSideChat);
			// An older T3, which doesn't say it has side chats, would make a plain fork.
			if (!env.origin) throw new Error(`${env.label} is not connected`);
			const res = await fetch(`${env.origin()}/.well-known/t3/environment`);
			if (!res.ok) throw new Error(`T3 on ${env.label} didn't say what it can do (HTTP ${res.status})`);
			const descriptor = (await res.json()) as {capabilities: {sideChats?: boolean}};
			if (descriptor.capabilities.sideChats !== true) throw new Error(copy.aside.unsupported(env.label));
			const sideId = randomUUID();
			await dispatch(env, {type: 'thread.fork', createdBy: 'user', creationSource: 'web', sourceThreadId: threadId, targetThreadId: sideId, sourcePoint: {type: 'latest_stable'}, sideChat: true, title: 'Side chat'});
			await reported(() => env.threads.has(sideId), 15_000, () => new Error(copy.aside.notShown(env.label)));
			// A side chat forked in plan mode would answer with a plan. T3's own
			// client sends the question in its default mode.
			if (env.threads.get(sideId)!.interactionMode === 'plan') await dispatch(env, {type: 'thread.interaction-mode.set', threadId: sideId, interactionMode: 'default'});
			await sendMessage(sideId, question, [], {});
			return sideId;
		},
		followAside: next => {
			aside = next && {...next, env: envOfThread(next.threadId)};
			syncWatched();
			changed();
		},
		// Every other machine t3tui is connected to, with the project there that
		// has the thread's repository (matched by its git remote, as T3 matches
		// projects), or what the move would make one of first.
		moveTargets: async threadId => {
			const env = envOfThread(threadId);
			const t = shellThread(threadId);
			// T3 doesn't move a subagent's thread on its own either (canMoveWorkspace).
			if (t.lineage?.relationshipToParent === 'subagent') throw new Error(copy.move.subagent);
			const project = env.projects.get(t.projectId);
			if (!project) throw new Error(`The thread's project isn't on ${env.label}`);
			if (project.workspaceRoot === env.config?.scratchWorkspaceRoot) throw new Error(copy.move.scratch);
			const repo = project.repositoryIdentity;
			if (!repo) throw new Error(copy.move.noRemote(project.title));
			await sessionToMove(threadId);
			return Promise.all(
				[...envs.values()]
					.filter(there => there !== env)
					.map(async (there): Promise<MoveTarget> => {
						const name = there.label;
						if (!there.conn || there.state.state !== 'ready' || !there.config) return {name, kind: 'blocked', why: copy.move.notConnected(name)};
						const matches = [...there.projects.values()].filter(p => !p.archivedAt && p.repositoryIdentity?.canonicalKey === repo.canonicalKey);
						if (matches.length === 1) return {name, kind: 'into', machineId: there.id, projectId: matches[0]!.id, projectName: matches[0]!.title};
						if (matches.length > 1) return {name, kind: 'pick', machineId: there.id, choices: matches.map(p => ({projectId: p.id, projectName: p.title}))};
						if (repo.provider !== 'github') return {name, kind: 'blocked', why: copy.move.noProject(repo.displayName)};
						if (!repo.owner || !repo.name) throw new Error(`T3 recognised ${project.title} as a GitHub repository without naming its owner and name`);
						const repository = `${repo.owner}/${repo.name}`;
						// The folder of that name in its ~/git, when T3 has no project for
						// it (checked to be the same repository when it is made one).
						const known = new Set([...there.projects.values()].map(p => p.workspaceRoot.replace(/\/+$/, '')));
						const found = (await reposIn(there.conn)).find(r => r.name === repo.name && !known.has(r.root));
						if (found) return {name, kind: 'add', machineId: there.id, repository, repo: {machineId: there.id, name: found.name, path: `~/git/${found.name}`, root: found.root}};
						return {name, kind: 'clone', machineId: there.id, repository};
					}),
			);
		},
		// See move.ts. A thread whose turn is still running is refused, since the
		// session would go on changing after it had been copied.
		moveThread: async (threadId, plan, onProgress) => {
			const env = envOfThread(threadId);
			const there = readyEnv(plan.machineId);
			const t = shellThread(threadId);
			if (busy(t) || t.pendingRuntimeRequest) throw new Error(copy.move.busy);
			const {driver, agent, sessionId} = await sessionToMove(threadId);
			const cwd = threadFolder(threadId);
			let projectId: string;
			if ('clone' in plan) projectId = (await backend.cloneRepo(plan.machineId, plan.clone, clone => onProgress({stage: 'cloning', clone}))).id;
			else if ('add' in plan) projectId = await addedFor(there, plan.add, plan.repository);
			else projectId = plan.projectId;
			const root = there.projects.get(projectId)?.workspaceRoot;
			if (!root) throw new Error(`There is no project ${projectId} on ${there.label}`);
			const instances = (there.config?.providers ?? []).filter(p => p.driver === driver);
			if (instances.length !== 1) throw new Error(`T3 on ${there.label} has ${instances.length} ${providerOf(driver)} agents set up, so t3tui can't tell which one the session belongs to`);
			const instance = instances[0]!.instanceId;
			onProgress({stage: 'copying'});
			const from = shellOf(env);
			const to = shellOf(there);
			const tips = await runScript(to, TIPS, {ROOT: root});
			const packed = await runScript(from, PACK, {CWD: cwd, AGENT: agent, SID: sessionId}, tips);
			const {home, folder, session} = readSession(await runScript(from, SESSION_READ, {AGENT: agent, SID: sessionId}));
			const moved = {AGENT: agent, SID: sessionId, NEWSID: newSessionId(agent), SRC_CWD: cwd, SRC_HOME: home, SRC_ENC: folder};
			const worktree = (await runScript(to, UNPACK, {ROOT: root, ...moved}, packed)).toString().trim();
			await runScript(to, SESSION_WRITE, {WT: worktree, ...moved}, session);
			onProgress({stage: 'recording'});
			const {version, records} = readRecords(await runScript(from, RECORDS_READ, {THREAD: threadId}));
			await runScript(to, RECORDS_WRITE, {THREAD: threadId, SRC_VERSION: version, PROJECT: projectId, SRC_CWD: cwd, WT: worktree, SID: sessionId, NEWSID: moved.NEWSID, INSTANCE: instance}, records);
			// The thread keeps its id, as do the threads under it, so the copies
			// here are archived before t3tui hears of them there; T3 there reads the
			// thread from its database from now on, and tells those watching about
			// it when it next changes: here, as it takes T3's agent there.
			const under = (id: string): string[] => [...env.threads.values()].filter(c => c.lineage?.parentThreadId === id).flatMap(c => [...under(c.id), c.id]);
			for (const id of [...under(threadId), threadId]) await dispatch(env, {type: 'thread.archive', threadId: id});
			await dispatch(there, {type: 'thread.model-selection.set', threadId, modelSelection: {...t.modelSelection, instanceId: instance}});
			await reported(() => there.threads.has(threadId), 15_000, () => new Error(copy.move.notShown(there.label)));
			return threadId;
		},
		rewind: async (threadId, userItemId) => {
			const p = projections.get(threadId);
			if (!p) throw new Error('This thread is still loading');
			const item = p.visibleTurnItems.map(v => v.item).find(i => i.id === userItemId);
			if (!item) throw new Error('That message is no longer in the thread');
			if (typeof item['messageId'] !== 'string') throw new Error(`Turn item ${item.id} has no messageId`);
			const {checkpoint, restoreFiles} = rewindPoint(p, item['messageId'], !!shellThread(threadId).worktreePath);
			await dispatch(envOfThread(threadId), {type: 'checkpoint.rollback', threadId, scopeId: checkpoint.scopeId, checkpointId: checkpoint.id, restoreFiles});
			// The messages after that point are gone, which only a fresh read shows.
			reread(threadId, 0);
			return {text: String(item['text'] ?? ''), restoredFiles: restoreFiles};
		},
		createThread: async t => {
			const env = [...envs.values()].find(e => e.projects.has(t.projectId));
			if (!env?.conn) throw new Error('That project is on a machine that is not connected');
			const project = env.projects.get(t.projectId)!;
			const scratch = project.workspaceRoot === env.config?.scratchWorkspaceRoot;
			const attachments = await uploadImages(env, t.images);
			const result = await env.conn.call<{threadId: string}>('orchestration.launchThread', {
				commandId: randomUUID(),
				creationSource: 'web',
				// t3tui names the thread, as T3's own client does: T3 gives the
				// uploaded images to the thread named at launch, and takes none without one.
				threadId: randomUUID(),
				projectId: t.projectId,
				title: t.text.split('\n')[0]!.slice(0, 80),
				generateTitle: true,
				modelSelection: {instanceId: t.model.providerInstanceId, model: t.model.id, ...(t.effort && t.model.effortOption ? {options: [{id: t.model.effortOption, value: t.effort}]} : {})},
				runtimeMode: t.mode === 'plan' ? 'auto' : t.mode,
				interactionMode: t.mode === 'plan' ? 'plan' : 'default',
				workspaceStrategy: t.worktree && !scratch ? {type: 'worktree', baseRef: 'HEAD'} : {type: 'root'},
				initialMessage: {messageId: randomUUID(), text: t.text, context: sentFromContext(thisClient()), attachments},
			});
			return result.threadId;
		},
		ensureScratch: async machineId => {
			const env = readyEnv(machineId);
			const {projectId} = await env.conn.call<{projectId: string}>('projects.ensureScratch', {});
			return reportedProject(env, projectId, 'its No project folder');
		},
		// Every step runs through the chosen machine's T3, this machine's
		// included, so a project is made the same way wherever it goes. T3's own
		// projects.createNew would put it in ~/.t3/projects; yours live in ~/git.
		createProject: async (p: NewProject) => {
			const env = readyEnv(p.machineId);
			const {conn} = env;
			const shown = `~/git/${p.name}`;
			const {parentPath: home} = await conn.call<{parentPath: string}>('filesystem.browse', {partialPath: '~/'});
			const workspaceRoot = posix.join(home, 'git', p.name);
			const {entries} = await conn.call<{entries: unknown[]}>('filesystem.getMetadata', {paths: [workspaceRoot]});
			if (entries[0] !== null) throw new Error(`${shown} already exists on ${env.label}`);
			const projectId = randomUUID();
			await conn.call('projects.mutate', {type: 'project.create', commandId: randomUUID(), projectId, title: p.name, workspaceRoot, createWorkspaceRootIfMissing: true});
			// T3's git init starts on the machine's default branch, and projects are on master.
			await conn.call('vcs.init', {cwd: workspaceRoot});
			const {refName} = await conn.call<{refName: string | null}>('vcs.refreshStatus', {cwd: workspaceRoot});
			if (refName !== 'master') throw new Error(`git on ${env.label} started ${shown} on ${refName ?? 'no branch'} instead of master; run \`git config --global init.defaultBranch master\` there and rename the branch with \`git branch -m master\``);
			// A worktree needs a commit to start from, and T3 won't make an empty one,
			// so the first commit holds a README with the project's name.
			await conn.call('projects.writeFile', {cwd: workspaceRoot, relativePath: 'README.md', contents: `# ${p.name}\n`});
			const progress: {kind: string; result?: {commit: {status: string}}; message?: string}[] = [];
			await conn.call('git.runStackedAction', {actionId: randomUUID(), cwd: workspaceRoot, action: 'commit', commitMessage: 'Initial commit', filePaths: ['README.md'], projectId}, values => progress.push(...(values as typeof progress)));
			const finished = progress.find(e => e.kind === 'action_finished');
			if (finished?.result?.commit.status !== 'created') throw new Error(`T3 on ${env.label} did not make the first commit in ${shown}: ${JSON.stringify(progress.at(-1) ?? 'no progress reported').slice(0, 300)}`);
			// T3 makes the repo with that machine's GitHub login (from gh), adds it as
			// origin and pushes master. It would pick the SSH address, which needs a key
			// GitHub knows; HTTPS goes through gh's login, as `gh repo create` did.
			if (p.privateRepo) await conn.call('sourceControl.publishRepository', {cwd: workspaceRoot, provider: 'github', repository: p.name, visibility: 'private', remoteName: 'origin', protocol: 'https'});
			return reportedProject(env, projectId, shown);
		},
		findRepos: machineId => {
			const env = envs.get(machineId);
			if (!env) throw new Error(`No machine ${machineId}`);
			lookForRepos(env);
		},
		addRepo: async (repo: FoundRepo) => {
			const env = readyEnv(repo.machineId);
			const projectId = randomUUID();
			await env.conn.call('projects.mutate', {type: 'project.create', commandId: randomUUID(), projectId, title: repo.name, workspaceRoot: repo.root});
			return reportedProject(env, projectId, repo.path);
		},
		// The way T3's own client clones: projectClone.start makes the project
		// and starts the clone, which carries on in the background, and every
		// clone T3 is making reports through subscribeProjectClones as it moves on.
		cloneRepo: async (machineId: string, repository: string, onProgress: (p: CloneProgress) => void) => {
			const env = readyEnv(machineId);
			const {conn} = env;
			// T3 names the repo as GitHub does, in whatever form it was typed.
			const {nameWithOwner} = await conn.call<{nameWithOwner: string}>('sourceControl.lookupRepository', {provider: 'github', repository: repository.trim()});
			const name = nameWithOwner.split('/').pop()!;
			const shown = `~/git/${name}`;
			const {parentPath: home} = await conn.call<{parentPath: string}>('filesystem.browse', {partialPath: '~/'});
			const destinationPath = posix.join(home, 'git', name);
			const {entries} = await conn.call<{entries: unknown[]}>('filesystem.getMetadata', {paths: [destinationPath]});
			if (entries[0] !== null) throw new Error(`${shown} already exists on ${env.label}`);
			onProgress({repository: nameWithOwner, stage: null, percent: null});
			type Clone = {projectId: string; phase: 'running' | 'done' | 'failed' | 'cancelled'; stage: string; percent: number | null; error: string | null};
			// Every report lists all of T3's clones, so the latest one says where
			// this clone is, even if it finished before T3 had said which it is.
			let clones: Clone[] = [];
			let projectId: string | null = null;
			let settle = (_error: Error | null) => {};
			const finished = new Promise<void>((resolve, reject) => (settle = error => (error ? reject(error) : resolve())));
			const check = () => {
				const clone = clones.find(c => c.projectId === projectId);
				if (!clone) return;
				if (clone.phase === 'running') return onProgress({repository: nameWithOwner, stage: clone.stage, percent: clone.percent});
				stop();
				settle(clone.phase === 'done' ? null : new Error(`Cloning ${nameWithOwner} on ${env.label} ${clone.phase === 'cancelled' ? 'was cancelled' : `failed: ${clone.error ?? 'T3 gave no reason'}`}`));
			};
			const stop = conn.stream(
				'subscribeProjectClones',
				() => ({}),
				values => {
					clones = values.at(-1) as Clone[];
					check();
				},
				// The subscription only ends if T3 stops it, so an end is a failure here.
				error => settle(error ?? new Error(`T3 on ${env.label} stopped reporting the clone of ${nameWithOwner} before it finished`)),
			);
			let started: {projectId: string};
			try {
				// HTTPS goes through the machine's gh login, as New project's push does.
				started = await conn.call<{projectId: string}>('projectClone.start', {projectId: randomUUID(), title: name, createdAt: new Date().toISOString(), provider: 'github', repository: nameWithOwner, destinationPath, protocol: 'https'});
			} catch (e) {
				stop();
				throw e;
			}
			projectId = started.projectId;
			check();
			await finished;
			return reportedProject(env, started.projectId, shown);
		},
		// Each machine's server searches its own threads, so every connected one is asked.
		search: async query => {
			const asked = [...envs.values()].filter(e => e.conn && e.state.state === 'ready');
			const found = await Promise.all(asked.map(e => e.conn!.call<{matches: {threadId: string; snippet: string}[]}>('orchestration.searchThreads', {query, limit: 30})));
			return found.flatMap(f => f.matches).map((m): SearchHit => {
				const at = m.snippet.toLowerCase().indexOf(query.toLowerCase());
				return at === -1
					? {threadId: m.threadId, before: m.snippet, match: '', after: ''}
					: {threadId: m.threadId, before: m.snippet.slice(0, at), match: m.snippet.slice(at, at + query.length), after: m.snippet.slice(at + query.length)};
			});
		},
		localFile: async (threadId, path) => {
			const env = envOfThread(threadId);
			if (env.local) return {path, copiedFrom: null};
			// T3's own client shows a thread's files through a signed address on
			// the thread's machine; the same address gives t3tui the file. The path
			// and the contents are an agent's on another machine: see fetched.ts.
			return {path: saveFetchedCopy(path, await download(env, {_tag: 'media-file', threadId, path, disposition: 'attachment'}, path)), copiedFrom: env.label};
		},
		openTerminal: async (threadId, kind, cols, rows) => {
			const home = envOfThread(threadId);
			// A client terminal is a shell on this machine, the one t3tui runs
			// on, opened by its own T3 under the thread's id: T3 keeps a terminal
			// for any id it is given, whether or not the thread is one of its own.
			// It starts in the thread's folder when the thread is on this machine
			// too, and otherwise in your home folder here.
			const env = kind === 'client' ? local : home;
			if (!env.conn) throw new Error(`${env.label} is not connected`);
			const t = shellThread(threadId);
			const onThreadsMachine = kind !== 'client' || home.local;
			const cwd = onThreadsMachine ? threadFolder(threadId) : homedir();
			const terminalId = {shell: `t3tui-${threadId}`, command: `t3tui-command-${threadId}`, client: `t3tui-client-${threadId}`}[kind].slice(0, 128);
			// A command starts in a new shell each time; closing one that isn't open is a no-op.
			if (kind === 'command') await env.conn.call('terminal.close', {threadId, terminalId});
			const opened = await env.conn.call<{cwd: string}>('terminal.open', {threadId, terminalId, cwd, ...(onThreadsMachine && t.worktreePath ? {worktreePath: t.worktreePath} : {}), cols, rows});
			const listeners = new Set<(d: string) => void>();
			const cancel = env.conn.stream('terminal.attach', () => ({threadId, terminalId, cols, rows, restartIfNotRunning: true}), values => {
				for (const v of values as {type: string; data?: string; snapshot?: {history?: string}}[]) {
					const data = v.type === 'output' ? v.data : v.type === 'snapshot' || v.type === 'restarted' ? v.snapshot?.history : v.type === 'exited' ? '\r\n[process exited]\r\n' : undefined;
					if (data) listeners.forEach(fn => fn(data));
				}
			});
			// Failures show up inside the terminal pane itself.
			const report = (what: string) => (e: Error) => listeners.forEach(fn => fn(`\r\n\u001b[31m[t3tui: ${what} failed: ${e.message}]\u001b[0m\r\n`));
			const session: TerminalSession = {
				cwd: opened.cwd,
				write: data => void env.conn!.call('terminal.write', {threadId, terminalId, data}).catch(report('write')),
				resize: (c, r) => void env.conn!.call('terminal.resize', {threadId, terminalId, cols: c, rows: r}).catch(report('resize')),
				onData: fn => {
					listeners.add(fn);
					return () => listeners.delete(fn);
				},
				close: () => {
					cancel();
					void env.conn!.call('terminal.close', {threadId, terminalId}).catch(report('close'));
				},
			};
			return session;
		},
	};
	return backend;
};
