// The T3 data source: one WebSocket connection per T3 server, mapped into the
// view model the UI draws. Every write is a T3 orchestration command.
//
// Tonight only this machine's server is connected. The other machines are
// listed from this server's linked environments and shown as not connected:
// T3's MCP forwarding can't approve requests, set tags or open terminals on
// them, so they need direct connections with a token for each machine.

import {execFile, execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, relative, resolve} from 'node:path';
import {promisify} from 'node:util';
import {RpcConnection, type ConnectionState} from './rpc.ts';
import type {
	Approval,
	Backend,
	ImportPlan,
	ImportResult,
	Machine,
	ModelChoice,
	Msg,
	NewProject,
	Project,
	Provider,
	PullRequest,
	Question,
	SearchHit,
	Snapshot,
	TerminalSession,
	Thread,
	ThreadDetail,
	Usage,
} from '../ui/model.ts';

const run = promisify(execFile);
const SHELVED_TAG = 'shelved';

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
	latestRunId: string | null;
	latestRunStartedAt?: string | null;
	pendingRuntimeRequest: {id: string; kind: string} | null;
	lastError: unknown;
	linkedPullRequest?: {projectId: string; repository: string; number: number} | null;
	pullRequests?: {number?: number; repository?: string; snapshot?: {state?: string; isDraft?: boolean}}[];
	tags?: string[];
	settledOverride: 'settled' | 'active' | null;
	settledAt: string | null;
	archivedAt: string | null;
	deletedAt?: string | null;
	updatedAt: string;
	lineage?: {parentThreadId: string | null; relationshipToParent: 'fork' | 'subagent' | null};
};
type ShellProject = {id: string; title: string; workspaceRoot: string; archivedAt?: string | null; updatedAt: string; trackedFolders?: {path: string; name: string; discovered?: boolean}[]};
type ShellItem =
	| {kind: 'snapshot'; snapshot: {threads: ShellThread[]; projects: ShellProject[]}}
	| {kind: 'synchronized'}
	| {kind: 'snapshot-required'}
	| {kind: 'project.updated'; project: ShellProject}
	| {kind: 'project.removed'; projectId: string}
	| {kind: 'thread.updated'; location: 'active' | 'archive'; thread: ShellThread}
	| {kind: 'thread.removed'; threadId: string};
type TurnItem = {id: string; type: string; status: string; ordinal: number; title: string | null; startedAt: string | null; [k: string]: unknown};
type Run = {id: string; ordinal: number; userMessageId: string | null; status: string; startedAt: string | null; completedAt: string | null};
type Projection = {
	thread: ShellThread;
	runs: Run[];
	checkpoints: {id: string; scopeId: string; runId: string | null; ordinalWithinScope: number}[];
	runtimeRequests: {id: string; status: string}[];
	visibleTurnItems: {item: TurnItem}[];
	// The agent conversations behind the thread; one handed between agents has
	// several. For Claude, nativeId is the Claude Code session id.
	providerThreads: {driver: string; lastRunOrdinal: number; nativeThreadRef: {nativeId: string} | null}[];
};
type ServerProvider = {
	instanceId: string;
	driver: string;
	displayName?: string;
	enabled?: boolean;
	models?: {slug: string; name: string; isLegacy?: boolean}[];
	usageLimits?: {windows?: {label: string; kind: string; usedPercent: number; resetsAt?: string}[]};
	// The agent's own slash commands (built-ins and skills); a workspace
	// snapshot holds the ones it offers in a particular folder.
	slashCommands?: SlashCommandInfo[];
	workspaceSnapshots?: {cwd: string; slashCommands: SlashCommandInfo[]}[];
};
type SlashCommandInfo = {name: string; description?: string; input?: {hint?: string}};
type ServerConfig = {providers: ServerProvider[]; scratchWorkspaceRoot?: string; newProjectsRoot?: string};
type PeerLink = {environmentId: string; label: string; urls: string[]; status: string};

// ---- mapping ---------------------------------------------------------------

const WORKING = new Set(['preparing', 'queued', 'starting', 'running', 'waiting']);
const providerOf = (driverOrInstance: string): Provider =>
	driverOrInstance.startsWith('claude') ? 'claude' : driverOrInstance.startsWith('codex') ? 'codex' : driverOrInstance.startsWith('antigravity') ? 'agy' : 'other';
// Each driver names its reasoning option differently.
const EFFORTS: Record<string, {option: string; values: string[]}> = {
	claudeAgent: {option: 'effort', values: ['low', 'medium', 'high', 'xhigh', 'max']},
	codex: {option: 'reasoningEffort', values: ['low', 'medium', 'high', 'xhigh']},
	antigravity: {option: 'thought_level', values: ['low', 'medium', 'high', 'xhigh']},
};
const effortOf = (sel: ModelSelection): string | null => {
	const opt = sel.options?.find(o => o.id === 'effort' || o.id === 'thought_level' || o.id === 'reasoningEffort');
	return typeof opt?.value === 'string' ? opt.value : null;
};
// "Chris’s Mac mini" → "Mac mini": the owner's name is the same on every machine.
const shortLabel = (label: string) => label.replace(/^\S+[’']s\s+/, '');
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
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

// A run that has finished ends with a line saying how long it took, as Claude
// Code ends each turn.
type DiffLine = {n: number; s: ' ' | '+' | '-'; t: string};
const FINISHED_RUN = new Set(['completed', 'failed']);

const toMessages = (items: TurnItem[], cwd: string, runs: Run[]): Msg[] => {
	const out: Msg[] = [];
	const endRun = (runId: unknown) => {
		const r = runs.find(x => x.id === runId);
		if (!r || !FINISHED_RUN.has(r.status) || !r.startedAt || !r.completedAt) return;
		out.push({kind: 'turn', id: `turn-${r.id}`, seconds: Math.max(1, Math.round((time(r.completedAt) - time(r.startedAt)) / 1000)), at: time(r.completedAt)});
	};
	items.forEach((it, i) => {
		switch (it.type) {
			case 'user_message':
				out.push({kind: 'user', id: it.id, text: String(it['text'] ?? ''), at: time(it.startedAt)});
				break;
			case 'assistant_message':
				if (String(it['text'] ?? '').trim()) out.push({kind: 'assistant', id: it.id, text: String(it['text'])});
				break;
			case 'command_execution': {
				// T3's own "Preparing workspace" step isn't something the agent did.
				if (it['input'] === 'Preparing workspace') break;
				const failed = it['outputIndicatesFailure'] === true || (typeof it['exitCode'] === 'number' && it['exitCode'] !== 0);
				out.push({
					kind: 'tool',
					id: it.id,
					name: 'Bash',
					arg: toolArg(it['input']),
					status: failed && it.status === 'completed' ? 'err' : itemStatus(it),
					out: lines(it['output']).length ? lines(it['output']) : typeof it['exitCode'] === 'number' && it['exitCode'] !== 0 ? [`exit ${it['exitCode']}`] : [],
				});
				break;
			}
			case 'dynamic_tool':
			case 'file_search':
			case 'web_search':
				out.push({
					kind: 'tool',
					id: it.id,
					name: String(it['toolName'] ?? (it.type === 'web_search' ? 'WebSearch' : 'Search')),
					arg: toolArg(it['input'] ?? it['pattern'] ?? (it['patterns'] as string[] | undefined)?.[0] ?? it.title),
					status: itemStatus(it),
					out: lines(typeof it['output'] === 'string' ? it['output'] : ''),
				});
				break;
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
				out.push({
					kind: 'diff',
					id: it.id,
					file: file.startsWith('/') ? relative(cwd, file) || file : file,
					added: typeof add === 'number' ? add : null,
					removed: typeof del === 'number' ? del : null,
					created: newStr !== null && !oldStr,
					lines: diff,
				});
				break;
			}
			case 'subagent':
				out.push({kind: 'tool', id: it.id, name: 'Agent', arg: toolArg(it['prompt']), status: itemStatus(it), out: lines(it['result'])});
				break;
			case 'run_interrupt_result':
				out.push({kind: 'interrupted', id: it.id});
				break;
			case 'error': {
				const f = it['failure'] as {message?: string} | undefined;
				out.push({kind: 'error', id: it.id, text: f?.message ?? JSON.stringify(f)});
				break;
			}
			default:
				// reasoning, checkpoints, notices, plans and requests are not transcript lines.
				break;
		}
		// The last item of a finished run is followed by its duration.
		const next = items[i + 1];
		if (it['runId'] && (!next || next['runId'] !== it['runId'])) endRun(it['runId']);
	});
	return out;
};


const pendingRequests = (p: Projection): {approval: Approval | null; question: Question | null} => {
	const pending = new Set(p.runtimeRequests.filter(r => r.status === 'pending').map(r => r.id));
	let approval: Approval | null = null;
	let question: Question | null = null;
	for (const {item: it} of p.visibleTurnItems) {
		const requestId = it['requestId'];
		if (typeof requestId !== 'string' || !pending.has(requestId)) continue;
		if (it.type === 'approval_request') {
			approval = {
				requestId,
				command: String(it['prompt'] ?? it.title ?? it['requestKind']),
				reason: String(it['reason'] ?? ''),
				cwd: p.thread.worktreePath ?? '',
				tool: String(it['requestKind'] ?? 'this'),
			};
		}
		if (it.type === 'user_input_request') {
			const qs = (it['questions'] ?? []) as {id: string; header?: string; question: string; options?: {label: string; description?: string; value?: unknown}[]; allowCustomAnswer?: boolean}[];
			question = {
				requestId,
				items: qs.map(q => ({
					id: q.id,
					header: q.header ?? '',
					question: q.question,
					options: (q.options ?? []).map(o => ({label: o.label, description: o.description ?? '', value: o.value ?? o.label})),
					allowCustom: q.allowCustomAnswer ?? true,
				})),
			};
		}
	}
	return {approval, question};
};

// ---- environments -----------------------------------------------------------

type Env = {
	id: string;
	label: string;
	local: boolean;
	conn: RpcConnection | null;
	state: ConnectionState;
	projects: Map<string, ShellProject>;
	threads: Map<string, ShellThread>;
	config: ServerConfig | null;
};

// T3CODE_HOME picks a different T3 data directory, as it does for the t3 CLI
// (used to test against a separate server that can't touch real threads).
const T3_HOME = process.env['T3CODE_HOME'] ?? join(homedir(), '.t3');
// Where projects live on this machine: new ones are made here and the import
// looks here. T3TUI_GIT_ROOT overrides it for tests.
const GIT_ROOT = process.env['T3TUI_GIT_ROOT'] ?? join(homedir(), 'git');

export const runtimeOrigin = (): string => {
	const file = join(T3_HOME, 'userdata', 'server-runtime.json');
	if (!existsSync(file)) throw new Error(`No T3 server is running on this machine (${file} is missing). Open T3 Code or run \`t3 serve\`.`);
	return (JSON.parse(readFileSync(file, 'utf8')) as {origin: string}).origin;
};

// A bearer token for this machine's server, minted from the local T3 state
// the same way T3's own CLI does it.
export const localToken = (): string => execFileSync('t3', ['auth', 'session', 'issue', '--token-only', '--ttl', '1d', '--label', 't3tui'], {encoding: 'utf8'}).trim();

// Tokens for the other machines, minted there by `t3tui link` and kept in a
// file only you can read: {environmentId: {label, url, token}}.
export const TOKENS_FILE = join(homedir(), '.config', 't3tui', 'tokens.json');
export type SavedToken = {label: string; url: string; token: string};
export const readTokens = (): Record<string, SavedToken> => (existsSync(TOKENS_FILE) ? (JSON.parse(readFileSync(TOKENS_FILE, 'utf8')) as Record<string, SavedToken>) : {});

export const createT3Backend = (): Backend => {
	const listeners = new Set<() => void>();
	const envs = new Map<string, Env>();
	const projections = new Map<string, Projection>();
	const prChecks = new Map<string, {passed: number; total: number; checks: PullRequest['checks']}>();
	let cached: Snapshot | null = null;
	let connection: Snapshot['connection'] = {state: 'connecting', detail: null};
	let openThreadStream: (() => void) | null = null;
	let openThreadId: string | null = null;

	const changed = () => {
		cached = null;
		listeners.forEach(fn => fn());
	};

	// One live connection per machine: its threads and projects stream in,
	// and its config (providers, usage) is refreshed every minute.
	const attach = (env: Env, base: () => string, token: string) => {
		const conn = new RpcConnection(
			env.label,
			async () => {
				const origin = base();
				const res = await fetch(`${origin}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${token}`}});
				if (res.status === 401) throw new Error(`${env.label} rejected t3tui's token (expired or revoked); run \`t3tui link\``);
				if (!res.ok) throw new Error(`${env.label} refused a connection ticket (HTTP ${res.status})`);
				const {ticket} = (await res.json()) as {ticket: string};
				return `${origin.replace(/^http/, 'ws')}/ws?orchestrationProtocol=2&clientSurface=cli&wsTicket=${encodeURIComponent(ticket)}`;
			},
			state => {
				env.state = state;
				if (env.local) connection = state;
				changed();
			},
		);
		env.conn = conn;
		// A snapshot arrives in parts. Parts of a fresh one (first connect, or
		// after a reconnect) are collected and swapped in on "synchronized";
		// any later part only adds or updates (a part can hold a single project).
		let fresh: {threads: Map<string, ShellThread>; projects: Map<string, ShellProject>} | null = null;
		const onStart = () => {
			fresh = {threads: new Map(), projects: new Map()};
		};
		conn.stream('orchestration.subscribeShell', {requestCompletionMarker: true}, values => {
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
				} else if (v.kind === 'thread.updated') {
					if (v.location === 'archive') env.threads.delete(v.thread.id);
					else env.threads.set(v.thread.id, v.thread);
				} else if (v.kind === 'thread.removed') env.threads.delete(v.threadId);
				else if (v.kind === 'project.updated') env.projects.set(v.project.id, v.project);
				else if (v.kind === 'project.removed') env.projects.delete(v.projectId);
			}
			changed();
		}, undefined, onStart);
		const refreshConfig = () =>
			conn.call<ServerConfig>('server.getConfig', {}).then(
				config => {
					env.config = config;
					changed();
				},
				(e: Error) => {
					env.state = {state: 'error', detail: `server.getConfig: ${e.message}`};
					if (env.local) connection = env.state;
					changed();
				},
			);
		void refreshConfig();
		setInterval(() => void refreshConfig(), 60_000).unref();
	};

	const origin = runtimeOrigin();
	const local: Env = {id: 'local', label: 'this machine', local: true, conn: null, state: {state: 'connecting', detail: null}, projects: new Map(), threads: new Map(), config: null};
	envs.set(local.id, local);
	attach(local, runtimeOrigin, localToken());
	const conn = local.conn!;

	// Who this machine is, and the other machines it's linked to. A linked
	// machine with a t3tui token (from `t3tui link`) gets its own connection.
	void (async () => {
		const descriptor = (await (await fetch(`${origin}/.well-known/t3/environment`)).json()) as {environmentId: string; label: string};
		local.label = shortLabel(descriptor.label);
		const tokens = readTokens();
		const {links} = await conn.call<{links: PeerLink[]}>('peerLinks.list', {});
		for (const l of links) {
			const env: Env = {
				id: l.environmentId,
				label: shortLabel(l.label),
				local: false,
				conn: null,
				state: {state: 'error', detail: 'not connected: run `t3tui link` to give t3tui a token there'},
				projects: new Map(),
				threads: new Map(),
				config: null,
			};
			envs.set(env.id, env);
			const saved = tokens[l.environmentId];
			const url = l.urls[0];
			if (saved && url) attach(env, () => url, saved.token);
		}
		changed();
	})().catch((e: Error) => {
		connection = {state: 'error', detail: e.message};
		changed();
	});

	// ---- view model ----

	const models = (): ModelChoice[] =>
		(local.config?.providers ?? [])
			.filter(p => p.enabled !== false && (p.models ?? []).length && EFFORTS[p.driver])
			.flatMap(p =>
				(p.models ?? [])
					.filter(m => !m.isLegacy)
					.map(m => ({
						provider: providerOf(p.driver),
						providerInstanceId: p.instanceId,
						id: m.slug,
						name: m.name,
						efforts: EFFORTS[p.driver]!.values,
						effortOption: EFFORTS[p.driver]!.option,
					})),
			);

	const modelName = (env: Env, sel: ModelSelection) => {
		const p = (env.config ?? local.config)?.providers.find(x => x.instanceId === sel.instanceId);
		return p?.models?.find(m => m.slug === sel.model)?.name ?? sel.model;
	};

	const toThread = (env: Env, t: ShellThread): Thread | null => {
		// A sub-agent's thread belongs to its parent; a fork is a thread of its own.
		if (t.archivedAt || t.deletedAt || t.lineage?.relationshipToParent === 'subagent') return null;
		const project = env.projects.get(t.projectId);
		if (!project || project.archivedAt) return null;
		const scratch = project.workspaceRoot === env.config?.scratchWorkspaceRoot;
		const pending = t.pendingRuntimeRequest;
		const working = WORKING.has(t.status) && !pending;
		const settled = t.settledOverride === 'settled' || (t.settledAt !== null && t.settledOverride !== 'active');
		const status: Thread['status'] = pending ? 'attention' : working ? 'working' : settled ? 'settled' : 'attention';
		const reason: Thread['reason'] = pending
			? pending.kind.includes('input') || pending.kind.includes('question')
				? 'question'
				: 'approval'
			: status !== 'attention'
				? null
				: t.lastError || t.status === 'failed'
					? 'error'
					: !t.latestRunId
						? 'new'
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
			effort: effortOf(t.modelSelection),
			mode: t.interactionMode === 'plan' ? 'plan' : t.runtimeMode,
			providerInstanceId: t.modelSelection.instanceId,
			runId: t.activeRunId ?? t.latestRunId,
			status,
			reason,
			shelved: (t.tags ?? []).includes(SHELVED_TAG),
			updatedAt: time(t.updatedAt),
			startedAt: working ? time(t.latestRunStartedAt) || time(t.updatedAt) : null,
			branch: t.branch,
			worktree: t.worktreePath,
			cwd: t.worktreePath ?? project.workspaceRoot,
			pr,
			ctxUsed: null,
			ctxMax: null,
		};
	};

	const build = (): Snapshot => {
		const machines: Machine[] = [...envs.values()].map(e => ({id: e.id, name: e.label, local: e.local, online: e.state.state === 'ready'}));
		const projects: Project[] = [...envs.values()].flatMap(e =>
			[...e.projects.values()]
				.filter(p => !p.archivedAt)
				.map(p => {
					const scratch = p.workspaceRoot === e.config?.scratchWorkspaceRoot;
					return {
						id: p.id,
						machineId: e.id,
						machineName: e.label,
						name: scratch ? 'No project' : p.title,
						path: p.workspaceRoot.replace(homedir(), '~'),
						repo: null,
						lastUsedAt: time(p.updatedAt),
						scratch,
					};
				}),
		);
		const threads = [...envs.values()].flatMap(e => [...e.threads.values()].map(t => toThread(e, t)).filter((t): t is Thread => t !== null));
		const details: Record<string, ThreadDetail> = {};
		for (const [id, p] of projections) {
			const project = [...envs.values()].map(e => e.projects.get(p.thread.projectId)).find(x => x !== undefined);
			const {approval, question} = pendingRequests(p);
			details[id] = {messages: toMessages(p.visibleTurnItems.map(v => v.item), p.thread.worktreePath ?? project?.workspaceRoot ?? homedir(), p.runs), approval, question};
		}
		const usage: Usage = (local.config?.providers ?? [])
			.filter(p => p.usageLimits?.windows?.length)
			.map(p => {
				let weekly = 0;
				return {
					provider: providerOf(p.driver),
					label: p.displayName ?? p.instanceId,
					windows: p.usageLimits!.windows!.map(w => ({
						// statusline.sh reads a 5-hour and a 7-day window.
						label: w.kind === 'session' ? '5h' : w.kind === 'weekly' && weekly++ === 0 ? '7d' : w.label,
						usedPct: Math.round(w.usedPercent),
						resetsAt: w.resetsAt ? Date.parse(w.resetsAt) : null,
					})),
				};
			});
		return {connection, machines, projects, threads, details, usage, models: models()};
	};

	// ---- helpers ----

	const envOfThread = (threadId: string): Env => {
		for (const e of envs.values()) if (e.threads.has(threadId)) return e;
		throw new Error(`No thread ${threadId} on any connected machine`);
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
	// Anything you send in a thread takes it off the shelf.
	const unshelve = async (threadId: string) => {
		if ((shellThread(threadId).tags ?? []).includes(SHELVED_TAG)) await dispatch(envOfThread(threadId), {type: 'thread.tag.set', threadId, tag: SHELVED_TAG, tagged: false});
	};

	let refetchTimer: NodeJS.Timeout | null = null;
	const refetchOpenThread = () => {
		if (refetchTimer || !openThreadId) return;
		const id = openThreadId;
		refetchTimer = setTimeout(() => {
			refetchTimer = null;
			const env = envOfThread(id);
			env.conn!.call<{projection: Projection} | Projection>('orchestration.getThreadProjection', {threadId: id}).then(
				r => {
					projections.set(id, 'projection' in r ? r.projection : r);
					changed();
				},
				(e: Error) => {
					connection = {state: 'error', detail: e.message};
					changed();
				},
			);
		}, 400);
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

	// The same dry run on another machine, through T3's directory listing. A
	// worktree's .git is a file, which can't be listed as a folder; its parent
	// repo can't be read that way, so it is named only when the import is applied.
	const planRemote = async (env: Env): Promise<ImportPlan[number]> => {
		const browse = (path: string) => env.conn!.call<{entries: {name: string; fullPath: string}[]}>('filesystem.browse', {partialPath: path});
		const known = new Set([...env.projects.values()].map(p => p.workspaceRoot));
		const plan: ImportPlan[number] = {machineId: env.id, machineName: env.label, add: [], attach: [], skipped: [], known: 0};
		const {entries} = await browse('~/git/');
		await Promise.all(
			entries.map(async e => {
				const inside = await browse(`${e.fullPath}/`).catch(() => null);
				if (!inside) return plan.skipped.push({name: e.name, why: 'not a folder'});
				if (!inside.entries.some(x => x.name === '.git')) return plan.skipped.push({name: e.name, why: 'not a git repo'});
				if (known.has(e.fullPath)) return plan.known++;
				const gitDir = await browse(`${e.fullPath}/.git/`).catch(() => null);
				if (gitDir) plan.add.push({name: e.name, path: `~/git/${e.name}`, abs: e.fullPath});
				else plan.attach.push({path: `~/git/${e.name}`, abs: e.fullPath, parent: '(its repo, not visible from here)', parentAbs: null});
			}),
		);
		plan.add.sort((a, b) => a.name.localeCompare(b.name));
		return plan;
	};

	const backend: Backend = {
		snapshot: () => (cached ??= build()),
		subscribe: fn => {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		openThread: threadId => {
			if (openThreadId === threadId) return;
			openThreadStream?.();
			openThreadId = threadId;
			const env = envOfThread(threadId);
			openThreadStream = env.conn!.stream('orchestration.subscribeThread', {threadId, requestCompletionMarker: true}, values => {
				for (const v of values as {kind: string; projection?: Projection}[]) {
					if (v.kind === 'snapshot' && v.projection) {
						projections.set(threadId, v.projection);
						changed();
					} else if (v.kind === 'event') refetchOpenThread();
				}
			});
		},
		send: async (threadId, text) => {
			await unshelve(threadId);
			const t = shellThread(threadId);
			await dispatch(envOfThread(threadId), {
				type: 'message.dispatch',
				createdBy: 'user',
				creationSource: 'web',
				threadId,
				messageId: randomUUID(),
				text,
				attachments: [],
				dispatchMode: WORKING.has(t.status) ? {type: 'queue_after_active'} : {type: 'start_immediately'},
			});
		},
		answerApproval: async (threadId, requestId, decision) => {
			await unshelve(threadId);
			await dispatch(envOfThread(threadId), {
				type: 'runtime-request.respond',
				threadId,
				requestId,
				decision: decision === 'acceptForProject' ? 'acceptForSession' : decision,
			});
		},
		answerQuestion: async (threadId, requestId, answers) => {
			await unshelve(threadId);
			await dispatch(envOfThread(threadId), {type: 'runtime-request.respond', threadId, requestId, answers});
		},
		interrupt: async threadId => {
			const t = shellThread(threadId);
			const runId = t.activeRunId ?? t.latestRunId;
			if (!runId) throw new Error('Nothing is running in this thread');
			await dispatch(envOfThread(threadId), {type: 'run.interrupt', threadId, runId});
		},
		setShelved: (threadId, shelved) => dispatch(envOfThread(threadId), {type: 'thread.tag.set', threadId, tag: SHELVED_TAG, tagged: shelved}),
		setModel: (threadId, model, effort) =>
			dispatch(envOfThread(threadId), {
				type: 'thread.model-selection.set',
				threadId,
				modelSelection: {instanceId: model.providerInstanceId, model: model.id, ...(effort && model.effortOption ? {options: [{id: model.effortOption, value: effort}]} : {})},
			}),
		settle: threadId => dispatch(envOfThread(threadId), {type: 'thread.settle', threadId}),
		unsettle: threadId => dispatch(envOfThread(threadId), {type: 'thread.unsettle', threadId, reason: 'user'}),
		rename: (threadId, title) => dispatch(envOfThread(threadId), {type: 'thread.metadata.update', threadId, title}),
		// Plan is T3's interaction mode, separate from the runtime mode; leaving
		// plan turns it off before the next runtime mode is set.
		setMode: async (threadId, mode) => {
			const env = envOfThread(threadId);
			if (mode === 'plan') return dispatch(env, {type: 'thread.interaction-mode.set', threadId, interactionMode: 'plan'});
			if (shellThread(threadId).interactionMode === 'plan') await dispatch(env, {type: 'thread.interaction-mode.set', threadId, interactionMode: 'default'});
			await dispatch(env, {type: 'thread.runtime-mode.set', threadId, runtimeMode: mode});
		},
		agentCommands: (machineId, providerInstanceId, cwd) => {
			const env = envs.get(machineId);
			if (!env) throw new Error(`agentCommands: no machine ${machineId}`);
			const provider = (env.config ?? local.config)?.providers.find(p => p.instanceId === providerInstanceId);
			if (!provider) return [];
			// T3 keeps a per-folder list (project commands and skills) next to the
			// agent's general one, and its own client uses the folder's when it has it.
			const list = provider.workspaceSnapshots?.find(w => w.cwd === cwd)?.slashCommands ?? provider.slashCommands ?? [];
			return list.map(c => ({name: c.name, description: c.description ?? '', hint: c.input?.hint ?? null}));
		},
		stop: threadId => dispatch(envOfThread(threadId), {type: 'thread.stop', threadId, reason: 'Stopped from t3tui', stopDelegatedTasks: true}),
		claudeSession: async threadId => {
			const env = envOfThread(threadId);
			if (!env.conn) throw new Error(`${env.label} is not connected`);
			const r = await env.conn.call<{projection: Projection} | Projection>('orchestration.getThreadProjection', {threadId});
			const p = 'projection' in r ? r.projection : r;
			// The Claude session the conversation reached last.
			const latest = p.providerThreads.filter(pt => pt.driver === 'claudeAgent' && pt.nativeThreadRef).sort((a, b) => b.lastRunOrdinal - a.lastRunOrdinal)[0];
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
		rewind: async (threadId, userItemId) => {
			const p = projections.get(threadId);
			if (!p) throw new Error('This thread is still loading');
			const item = p.visibleTurnItems.map(v => v.item).find(i => i.id === userItemId);
			if (!item) throw new Error('That message is no longer in the thread');
			const runForMessage = p.runs.find(r => r.userMessageId === item['messageId']);
			if (!runForMessage) throw new Error('No run started from that message, so there is nothing to rewind');
			const earlierRuns = new Set(p.runs.filter(r => r.ordinal < runForMessage.ordinal).map(r => r.id));
			const checkpoint = p.checkpoints.filter(c => c.runId && earlierRuns.has(c.runId)).sort((a, b) => b.ordinalWithinScope - a.ordinalWithinScope)[0];
			if (!checkpoint) throw new Error('T3 has no checkpoint from before that message, so it cannot be rewound');
			// T3 restores files only for a thread in its own worktree; in a shared
			// project folder the conversation goes back and the files stay as they are.
			const restoreFiles = !!shellThread(threadId).worktreePath;
			await dispatch(envOfThread(threadId), {type: 'checkpoint.rollback', threadId, scopeId: checkpoint.scopeId, checkpointId: checkpoint.id, restoreFiles});
			return String(item['text'] ?? '');
		},
		createThread: async t => {
			const env = [...envs.values()].find(e => e.projects.has(t.projectId));
			if (!env?.conn) throw new Error('That project is on a machine that is not connected');
			const project = env.projects.get(t.projectId)!;
			const scratch = project.workspaceRoot === env.config?.scratchWorkspaceRoot;
			const result = await env.conn.call<{threadId: string}>('orchestration.launchThread', {
				commandId: randomUUID(),
				creationSource: 'web',
				projectId: t.projectId,
				title: t.text.split('\n')[0]!.slice(0, 80),
				generateTitle: true,
				modelSelection: {instanceId: t.model.providerInstanceId, model: t.model.id, ...(t.effort && t.model.effortOption ? {options: [{id: t.model.effortOption, value: t.effort}]} : {})},
				runtimeMode: t.mode === 'plan' ? 'auto' : t.mode,
				interactionMode: t.mode === 'plan' ? 'plan' : 'default',
				workspaceStrategy: t.worktree && !scratch ? {type: 'worktree', baseRef: 'HEAD'} : {type: 'root'},
				initialMessage: {messageId: randomUUID(), text: t.text, attachments: []},
			});
			return result.threadId;
		},
		createProject: async (p: NewProject) => {
			if (p.machineId !== local.id) throw new Error('New projects can only be created on this machine until the other machines are connected');
			// T3's own projects.createNew puts projects in ~/.t3/projects; yours live in ~/git.
			const workspaceRoot = join(GIT_ROOT, p.name);
			if (existsSync(workspaceRoot)) throw new Error(`${workspaceRoot.replace(homedir(), '~')} already exists`);
			mkdirSync(workspaceRoot, {recursive: true});
			await run('git', ['init', '-q', '-b', 'master', workspaceRoot]);
			const projectId = randomUUID();
			await conn.call('projects.mutate', {type: 'project.create', commandId: randomUUID(), projectId, title: p.name, workspaceRoot});
			if (p.privateRepo) await run('gh', ['repo', 'create', p.name, '--private', '--source', workspaceRoot, '--remote', 'origin']);
			return {id: projectId, machineId: local.id, machineName: local.label, name: p.name, path: workspaceRoot.replace(homedir(), '~'), repo: null, lastUsedAt: Date.now(), scratch: false};
		},
		search: async query => {
			const {matches} = await conn.call<{matches: {threadId: string; snippet: string}[]}>('orchestration.searchThreads', {query, limit: 30});
			return matches.map((m): SearchHit => {
				const at = m.snippet.toLowerCase().indexOf(query.toLowerCase());
				return at === -1
					? {threadId: m.threadId, before: m.snippet, match: '', after: '', more: 0}
					: {threadId: m.threadId, before: m.snippet.slice(0, at), match: m.snippet.slice(at, at + query.length), after: m.snippet.slice(at + query.length), more: 0};
			});
		},
		// Dry run only: lists what an import would do on this machine.
		planImport: async () => {
			const root = GIT_ROOT;
			const known = new Set([...local.projects.values()].map(p => resolve(p.workspaceRoot)));
			const plan: ImportPlan[number] = {machineId: local.id, machineName: local.label, add: [], attach: [], skipped: [], known: 0};
			for (const name of readdirSync(root).sort()) {
				const path = join(root, name);
				if (!statSync(path).isDirectory()) {
					plan.skipped.push({name, why: 'not a folder'});
					continue;
				}
				const dotGit = join(path, '.git');
				if (!existsSync(dotGit)) {
					plan.skipped.push({name, why: 'not a git repo'});
					continue;
				}
				if (known.has(resolve(path))) {
					plan.known++;
					continue;
				}
				if (statSync(dotGit).isFile()) {
					// A worktree: its .git file points into the parent repo's .git/worktrees.
					const gitdir = /gitdir:\s*(.+)/.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim();
					const parent = gitdir ? resolve(gitdir.replace(/\/\.git\/worktrees\/[^/]+$/, '')) : null;
					plan.attach.push({path: path.replace(homedir(), '~'), abs: path, parent: parent ? parent.replace(homedir(), '~') : '(unknown repo)', parentAbs: parent});
				} else plan.add.push({name, path: path.replace(homedir(), '~'), abs: path});
			}
			const others = await Promise.all([...envs.values()].filter(e => !e.local).map(e => (e.conn && e.state.state === 'ready' ? planRemote(e) : {machineId: e.id, machineName: e.label, add: [], attach: [], skipped: [{name: '~/git', why: 'machine not connected'}], known: 0})));
			return [plan, ...others];
		},
		// Carries out a plan the user has seen: each repo becomes a project, and
		// each worktree is added to its repo's project as a tracked folder.
		applyImport: async plan => {
			const result: ImportResult = {added: 0, attached: 0, problems: []};
			for (const m of plan) {
				const env = envs.get(m.machineId);
				if (!env?.conn || env.state.state !== 'ready') {
					if (m.add.length || m.attach.length) result.problems.push(`${m.machineName}: not connected`);
					continue;
				}
				const created = new Map<string, string>();
				for (const a of m.add) {
					const projectId = randomUUID();
					try {
						await env.conn.call('projects.mutate', {type: 'project.create', commandId: randomUUID(), projectId, title: a.name, workspaceRoot: a.abs});
						created.set(resolve(a.abs), projectId);
						result.added++;
					} catch (e) {
						result.problems.push(`${m.machineName} ${a.name}: ${(e as Error).message}`);
					}
				}
				for (const w of m.attach) {
					const name = w.abs.split('/').pop()!;
					if (!w.parentAbs) {
						result.problems.push(`${m.machineName} ${name}: its repo couldn't be identified, so it wasn't attached`);
						continue;
					}
					const parent = [...env.projects.values()].find(p => resolve(p.workspaceRoot) === resolve(w.parentAbs!));
					const parentId = parent?.id ?? created.get(resolve(w.parentAbs));
					if (!parentId) {
						result.problems.push(`${m.machineName} ${name}: its repo ${w.parent} isn't a T3 project, so it wasn't attached`);
						continue;
					}
					// trackedFolders replaces the whole list; folders T3 discovered itself are its own to keep.
					const kept = (parent?.trackedFolders ?? []).filter(f => !f.discovered).map(f => ({path: f.path, name: f.name}));
					try {
						await env.conn.call('projects.mutate', {type: 'project.update', commandId: randomUUID(), projectId: parentId, trackedFolders: [...kept, {path: w.abs, name}]});
						result.attached++;
					} catch (e) {
						result.problems.push(`${m.machineName} ${name}: ${(e as Error).message}`);
					}
				}
			}
			return result;
		},
		openTerminal: async (threadId, kind, cols, rows) => {
			const env = envOfThread(threadId);
			if (!env.conn) throw new Error(`${env.label} is not connected`);
			const t = shellThread(threadId);
			const cwd = threadFolder(threadId);
			const terminalId = (kind === 'shell' ? `t3tui-${threadId}` : `t3tui-feedback-${threadId}`).slice(0, 128);
			// Feedback starts in a new shell each time; closing one that isn't open is a no-op.
			if (kind === 'feedback') await env.conn.call('terminal.close', {threadId, terminalId});
			await env.conn.call('terminal.open', {threadId, terminalId, cwd, ...(t.worktreePath ? {worktreePath: t.worktreePath} : {}), cols, rows});
			const listeners = new Set<(d: string) => void>();
			const cancel = env.conn.stream('terminal.attach', {threadId, terminalId, cols, rows, restartIfNotRunning: true}, values => {
				for (const v of values as {type: string; data?: string; snapshot?: {history?: string}}[]) {
					const data = v.type === 'output' ? v.data : v.type === 'snapshot' || v.type === 'restarted' ? v.snapshot?.history : v.type === 'exited' ? '\r\n[process exited]\r\n' : undefined;
					if (data) listeners.forEach(fn => fn(data));
				}
			});
			// Failures show up inside the terminal pane itself.
			const report = (what: string) => (e: Error) => listeners.forEach(fn => fn(`\r\n\u001b[31m[t3tui: ${what} failed: ${e.message}]\u001b[0m\r\n`));
			const session: TerminalSession = {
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
