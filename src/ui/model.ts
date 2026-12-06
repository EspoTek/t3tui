// What the UI draws. A data source (the T3 client, or the fake one the mockups
// use) turns its own data into these shapes; components never see T3's types.

export type Provider = 'claude' | 'codex' | 'agy' | 'other';

export type Machine = {id: string; name: string; local: boolean; online: boolean};

export type Project = {
	id: string;
	machineId: string;
	machineName: string;
	name: string;
	// For display, with the home folder as ~.
	path: string;
	// The folder itself, as its own machine names it.
	root: string;
	repo: string | null;
	lastUsedAt: number;
	// T3's "No project" area for threads that don't belong to a repo.
	scratch: boolean;
};

export type Msg =
	| {kind: 'user'; id: string; text: string; at: number}
	// A message of yours that is waiting for the running turn to end.
	| {kind: 'queued'; id: string; text: string}
	| {kind: 'assistant'; id: string; text: string}
	| {kind: 'tool'; id: string; name: string; arg: string; status: 'ok' | 'err' | 'run'; out: string[]}
	| {kind: 'diff'; id: string; file: string; added: number | null; removed: number | null; created: boolean; lines: {n: number; s: ' ' | '+' | '-'; t: string}[]}
	| {kind: 'error'; id: string; text: string}
	// The end of a run: how long the agent took, and when it finished.
	| {kind: 'turn'; id: string; seconds: number; at: number}
	| {kind: 'interrupted'; id: string};

export type Approval = {requestId: string; command: string; cwd: string; reason: string; tool: string};
export type QuestionItem = {id: string; header: string; question: string; options: {label: string; description: string; value: unknown}[]; allowCustom: boolean};
// One request can hold several questions; they are answered together.
export type Question = {requestId: string; items: QuestionItem[]};
// T3 asking you for a secret (an API token, a password) on the agent's
// behalf. What you type goes to T3, which keeps it out of the conversation
// and gives it to the agent's commands. A request with no fields of its own
// asks for one value (`single`).
export type SecretField = {name: string; label: string; placeholder: string; secret: boolean};
export type SecretRequest = {itemId: string; label: string; reason: string; url: string | null; fields: SecretField[]; single: boolean};

export type PullRequest = {
	number: number;
	state: 'open' | 'merged' | 'draft' | 'closed';
	checks: 'pass' | 'fail' | 'pending' | 'none' | 'error';
	passed: number;
	total: number;
	review: 'approved' | 'changes' | 'waiting' | null;
};

export type Status = 'attention' | 'working' | 'settled';
export type AttentionReason = 'approval' | 'question' | 'finished' | 'error' | 'new';

export type Thread = {
	id: string;
	machineId: string;
	machineName: string;
	projectId: string;
	projectName: string;
	title: string;
	provider: Provider;
	model: string;
	effort: string | null;
	// T3's runtime mode (auto, approval-required, auto-accept-edits or
	// full-access), or 'plan' while T3's plan interaction mode is on.
	mode: string;
	providerInstanceId: string;
	// The run in progress, or the last one: names the spinner's verb.
	runId: string | null;
	status: Status;
	reason: AttentionReason | null;
	shelved: boolean;
	updatedAt: number;
	startedAt: number | null;
	branch: string | null;
	worktree: string | null;
	cwd: string;
	pr: PullRequest | null;
};

// A message waiting behind the turn that is running: T3 holds it and sends it
// when that turn ends. `id` is the message's own id.
export type QueuedMessage = {id: string; text: string};

// Loaded for the thread on screen only. `context` is how many tokens of its
// context window the agent has used, and the window's size where T3 knows it;
// null until the agent has reported its use.
export type ThreadDetail = {
	messages: Msg[];
	approval: Approval | null;
	question: Question | null;
	secret: SecretRequest | null;
	queued: QueuedMessage[];
	context: {used: number; max: number | null} | null;
};

// `model` names the model family a window is for ("Fable"), or is null for a
// window that counts every model.
export type UsageWindow = {label: string; usedPct: number; resetsAt: number | null; model: string | null};
export type Usage = {provider: Provider; label: string; windows: UsageWindow[]}[];

export type ModelChoice = {provider: Provider; providerInstanceId: string; id: string; name: string; efforts: string[]; effortOption: string | null};

export type ImportPlan = {
	machineId: string;
	machineName: string;
	// `abs` paths are what T3 is given; `path`/`parent` are for display.
	add: {name: string; path: string; abs: string}[];
	attach: {path: string; abs: string; parent: string; parentAbs: string | null}[];
	skipped: {name: string; why: string}[];
	known: number;
}[];

// A new thread is created by its first message, so nothing empty is left behind.
export type ImportResult = {added: number; attached: number; problems: string[]};

export type NewThread = {projectId: string; model: ModelChoice; effort: string | null; worktree: boolean; mode: string; text: string};

// A slash command the thread's agent offers itself (its built-ins and skills),
// as T3 reports them. t3tui sends these to the agent as the message text.
export type AgentCommand = {name: string; description: string; hint: string | null};
export type NewProject = {machineId: string; name: string; privateRepo: boolean};

export type SearchHit = {threadId: string; before: string; match: string; after: string};

// A thread's own shell, or the terminal /feedback runs Claude Code's form in.
export type TerminalKind = 'shell' | 'feedback';
export type TerminalSession = {
	write: (data: string) => void;
	resize: (cols: number, rows: number) => void;
	onData: (fn: (data: string) => void) => () => void;
	close: () => void;
};

export type Snapshot = {
	connection: {state: 'connecting' | 'ready' | 'error'; detail: string | null};
	machines: Machine[];
	projects: Project[];
	threads: Thread[];
	details: Record<string, ThreadDetail>;
	usage: Usage;
	models: ModelChoice[];
};

// Everything the UI can ask for. Actions reject with an Error on failure, and
// the UI shows the message; nothing is retried or swallowed.
export type Backend = {
	snapshot: () => Snapshot;
	subscribe: (onChange: () => void) => () => void;
	openThread: (threadId: string) => void;
	// Shows at once: in the conversation, or in the thread's queue while a turn
	// is running. Rejects if T3 refuses it, and the message is taken back out.
	send: (threadId: string, text: string) => Promise<void>;
	// Takes every queued message back out of T3's queue, so none of them is sent.
	cancelQueued: (threadId: string) => Promise<void>;
	answerApproval: (threadId: string, requestId: string, decision: 'accept' | 'acceptForProject' | 'decline') => Promise<void>;
	answerQuestion: (threadId: string, requestId: string, answers: Record<string, unknown>) => Promise<void>;
	// The values for a secret request by field name, or null to decline it.
	answerSecret: (threadId: string, request: SecretRequest, values: Record<string, string> | null) => Promise<void>;
	interrupt: (threadId: string) => Promise<void>;
	setShelved: (threadId: string, shelved: boolean) => Promise<void>;
	setModel: (threadId: string, model: ModelChoice, effort: string | null) => Promise<void>;
	// Rolls files and conversation back to just before this message; resolves to its text.
	rewind: (threadId: string, userMessageId: string) => Promise<string>;
	settle: (threadId: string) => Promise<void>;
	unsettle: (threadId: string) => Promise<void>;
	rename: (threadId: string, title: string) => Promise<void>;
	// 'plan' turns on T3's plan interaction mode; any other value is a runtime mode.
	setMode: (threadId: string, mode: string) => Promise<void>;
	// The slash commands the agent on this machine offers in this folder.
	agentCommands: (machineId: string, providerInstanceId: string, cwd: string) => AgentCommand[];
	// Stops the running turn and every task the thread delegated.
	stop: (threadId: string) => Promise<void>;
	// The Claude Code session behind a Claude thread, and the folder it runs in.
	claudeSession: (threadId: string) => Promise<{sessionId: string; cwd: string}>;
	// A new thread that continues from this one's latest stable point; resolves to its id.
	fork: (threadId: string) => Promise<string>;
	createThread: (t: NewThread) => Promise<string>;
	createProject: (p: NewProject) => Promise<Project>;
	// The machine's "No project" scratch folder, which T3 makes the first time
	// it is asked for.
	ensureScratch: (machineId: string) => Promise<Project>;
	// Searches the messages of every connected machine's threads.
	search: (query: string) => Promise<SearchHit[]>;
	// A file an agent linked to, as a path on this Mac that can be opened: the
	// file itself for a thread on this machine, otherwise a copy fetched through
	// T3 from the machine the thread is on (`copiedFrom` names it).
	localFile: (threadId: string, path: string) => Promise<{path: string; copiedFrom: string | null}>;
	planImport: () => Promise<ImportPlan>;
	applyImport: (plan: ImportPlan) => Promise<ImportResult>;
	openTerminal: (threadId: string, kind: TerminalKind, cols: number, rows: number) => Promise<TerminalSession>;
};
