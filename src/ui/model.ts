import type {Answer, Desk, Need} from '../desk/desk.ts';

// What the UI draws. A data source (the T3 client, or the fake one the mockups
// use) turns its own data into these shapes; components never see T3's types.

export type Provider = 'claude' | 'codex' | 'agy' | 'other';

// `environmentId` is the id T3 knows the machine by, the same from whichever
// machine t3tui runs on (`id` is 'local' for this one); null for this machine
// until its server has said who it is. `connecting`: t3tui is connecting to it
// now. `listed`: its projects and threads have arrived since t3tui started
// (they stay through a reconnect).
export type Machine = {id: string; environmentId: string | null; name: string; local: boolean; online: boolean; connecting: boolean; listed: boolean};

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
	// Provider instances switched off for just this project.
	disabledProviders?: string[];
};

// The message T3 Code's client sends with a stopped run it carries on. T3
// records the turn as "Resumed thread", and the agent picks the turn up in
// its own session or, when it can't, is sent these words. After a turn that
// failed, or a compaction, they go as an ordinary message.
export const CONTINUE_TEXT = 'Continue where you left off.';

export type Msg =
	| {kind: 'user'; id: string; text: string; at: number}
	// A message of yours that is waiting for the running turn to end.
	| {kind: 'queued'; id: string; text: string}
	| {kind: 'assistant'; id: string; text: string}
	// What the agent told you with one of t3tui's own tools (src/desk), as it
	// did: a message, a question, its lists or a result.
	| {kind: 'said'; id: string; what: 'news' | 'question' | 'action' | 'withdrawn' | 'log'; text: string; detail: string | null}
	// `full` names the item whose whole output T3 left out of the
	// conversation, which the expanded view (ctrl+o) reads (see ToolOutput).
	| {kind: 'tool'; id: string; name: string; arg: string; status: 'ok' | 'err' | 'run'; out: string[]; full: OutputRef | null}
	| {kind: 'diff'; id: string; file: string; added: number | null; removed: number | null; created: boolean; lines: {n: number; s: ' ' | '+' | '-'; t: string}[]}
	| {kind: 'error'; id: string; text: string}
	// The end of a run: how long the agent took, and when it finished.
	| {kind: 'turn'; id: string; seconds: number; at: number}
	| {kind: 'interrupted'; id: string}
	// Something that happened in the thread, in one bulleted line with any
	// details under it: a notice from T3, a request you answered, a compaction.
	| {kind: 'event'; id: string; tone: 'muted' | 'ok' | 'warn' | 'err'; title: string; lines: string[]}
	// The agent's reasoning, shown only with tool output expanded (ctrl+o), as
	// Claude Code shows it only in its transcript view.
	| {kind: 'thinking'; id: string; text: string}
	// A plan the agent proposed in plan mode, in a box.
	| {kind: 'plan'; id: string; markdown: string}
	| {kind: 'todo'; id: string; steps: {text: string; status: 'pending' | 'running' | 'completed'}[]; explanation: string}
	// Something a click opens on this Mac: a page the agent rendered, an image,
	// an attached file. `target` is a link (see links.ts).
	| {kind: 'open'; id: string; what: 'page' | 'image' | 'file' | 'app' | 'link'; title: string; target: string};

// A file T3 keeps for a thread that isn't a file in its folder: something
// attached to a message or a page a tool rendered (`attachment`), or an image
// a tool returned (`tool-image`, the item's index-th). `name` is the file name
// to save it under.
export type Asset =
	| {kind: 'attachment'; attachmentId: string; name: string; mimeType: string}
	| {kind: 'tool-image'; threadId: string; itemId: string; index: number; name: string};

// A thread a link in the conversation names: the id T3 knows its machine by,
// and the thread's own id there.
export type ThreadLink = {environmentId: string; threadId: string};

// A tool's whole output, read from T3 when the expanded view shows the tool:
// `revision` changes when the item does, so a finished item is read again.
export type OutputRef = {threadId: string; itemId: string; revision: string};
export const outputKey = (r: OutputRef) => `${r.threadId}\u0000${r.itemId}\u0000${r.revision}`;
export type ToolOutput = {state: 'loading'} | {state: 'ok'; lines: string[]; images: {mimeType: string}[]} | {state: 'error'; message: string};

// Who is asked: the thread itself (`from` is null), or something beside it
// that T3 can't ask anywhere else, which `from` names as the prompt says it:
// a subagent of the thread, or the side chat /btw asked. Answers go to `threadId`.
type Asked = {threadId: string; from: string | null};

export type ApprovalDecision = 'accept' | 'acceptForSession' | 'acceptAlways' | 'decline' | 'cancel';
// `label` is null for T3's own choices, which t3tui words itself. `feedback`:
// a decline can carry a message for the agent. `live` is false once the
// agent's session has gone, when T3 can no longer pass on an answer.
export type Approval = Asked & {
	kind: 'approval';
	requestId: string;
	requestKind: string;
	prompt: string;
	reason: string;
	options: {decision: ApprovalDecision; label: string | null; warning: string | null}[];
	feedback: boolean;
	live: boolean;
	// Why T3 asks in full-access mode, when that is why.
	whyAsked: string | null;
};
// An option is answered by `value` (its own value, or its label); `preview`
// is shown beside the options while it is highlighted.
// One with `run` does something here and answers nothing.
export type QuestionOption = {label: string; description: string; value: string; preview: string | null; run?: () => void};
// `about` is what you need to know to answer, in Markdown, and `typeFirst` that
// you start in the line you type in, and not on the first option. `leave` is one
// more thing to choose, after that line, which answers nothing.
export type QuestionItem = {id: string; header: string; question: string; about?: string | null; options: QuestionOption[]; multiSelect: boolean; allowCustom: boolean; typeFirst?: boolean; leave?: {label: string; description: string; run: () => void}; initialAnswer: string | null; required: boolean | null};
// One request can hold several questions; they are answered together.
// `dismissible`: T3 lets you dismiss it rather than answer (an agent that
// asked and kept working); otherwise Esc interrupts the agent. `ask` is set
// for what the agent put under NEEDS YOU (src/desk), one for each item, and not
// for T3's own: it waits for as long as it takes, so Esc only puts it away, you
// can answer some and leave the rest, and your answers go as one message.
export type Question = Asked & {kind: 'question'; requestId: string; items: QuestionItem[]; live: boolean; dismissible: boolean; ask?: Need[]};
// T3 asking you for a secret (an API token, a password) on the agent's
// behalf. What you type goes to T3, which keeps it out of the conversation
// and gives it to the agent's commands. A request with no fields of its own
// asks for one value (`single`).
export type SecretField = {name: string; label: string; placeholder: string; secret: boolean};
export type SecretRequest = Asked & {kind: 'secret'; itemId: string; label: string; reason: string; url: string | null; fields: SecretField[]; single: boolean};
// An agent asking for its machine to be linked to another, so it can work
// there. It names a machine (`environmentId`), an address (`url`) or a word
// for one (`hint`), or none of them.
export type LinkRequest = Asked & {kind: 'link'; itemId: string; reason: string; url: string | null; environmentId: string | null; hint: string | null; requestedAccess: string | null};
// A machine a link request could link to. `linked`: the thread's machine
// already links to it. `connected`: t3tui can get a pairing code there itself.
export type LinkCandidate = {environmentId: string; label: string; linked: boolean; connected: boolean; urls: string[]};
export type LinkAnswer =
	| {type: 'decline'}
	| {type: 'use-existing'; environmentId: string}
	// `pairingCode` null: t3tui gets one from the machine itself.
	| {type: 'link'; environmentId: string | null; label: string | null; urls: string[]; access: string; pairingCode: string | null};
// A report for the T3 team an agent wrote when you asked it to; T3 sends it
// only once you approve it.
export type FeedbackRequest = Asked & {
	kind: 'feedback';
	itemId: string;
	report: {kind: string; subject: string; expected: string; actual: string; workaround: string; turns: number | null};
	// The report can carry the conversation's text instead of its outline.
	canIncludeConversation: boolean;
};
// A message a guest watching the thread through T3 Connect suggested; it
// reaches the agent only if you send it.
export type GuestMessage = Asked & {kind: 'guest'; messageId: string; guest: string | null; text: string};
// A plan the agent proposed in plan mode, waiting for you to say whether it
// should be carried out.
export type PlanReady = Asked & {kind: 'plan'; planId: string; markdown: string};
export type PendingRequest = Approval | Question | SecretRequest | LinkRequest | FeedbackRequest | GuestMessage | PlanReady;

export type PullRequest = {
	number: number;
	state: 'open' | 'merged' | 'draft' | 'closed';
	checks: 'pass' | 'fail' | 'pending' | 'none' | 'error';
	passed: number;
	total: number;
	review: 'approved' | 'changes' | 'waiting' | null;
};

export type Status = 'attention' | 'working' | 'settled';
// `plan`: the agent proposed a plan in plan mode and waits for your answer.
// `guest`: a guest suggested a message.
export type AttentionReason = 'approval' | 'question' | 'plan' | 'guest' | 'finished' | 'error' | 'new';

// How a thread that has stopped stands, which its page opens with: whether you can put it
// away now, how much of it is yours to do, or when it will be done by itself. `writing`:
// the turn has just ended, and its page comes in a moment.
export type Standing = {look: 'ready'} | {look: 'yours'; count: number} | {look: 'later'; until: string | null} | {look: 'writing'};
// The time a thread that is kicked with no time to come back is kicked until. It is T3's
// own (what its Snooze menu calls Indefinitely), so each shows what the other did.
export const KICKED_FOR_GOOD = Date.parse('9999-12-31T23:59:59.000Z');
export type Thread = {
	id: string;
	machineId: string;
	machineName: string;
	projectId: string;
	projectName: string;
	title: string;
	provider: Provider;
	// The model's name, and its id ("claude-fable-5-2", T3's slug), which
	// says which usage windows count it.
	model: string;
	modelId: string;
	effort: string | null;
	// T3's runtime mode (auto, approval-required, auto-accept-edits or
	// full-access), or 'plan' while T3's plan interaction mode is on.
	mode: string;
	// A mode you chose that T3 can't switch the thread to while its Claude
	// session is at work (a turn, a question or approval it waits on, subagents
	// or background tasks); t3tui sends it to T3 once the thread has stopped
	// working. Until then the agent works in `mode`. Null when none waits.
	modeNext: string | null;
	providerInstanceId: string;
	// The run in progress, or the last one: names the spinner's verb.
	runId: string | null;
	status: Status;
	reason: AttentionReason | null;
	// How many things wait on you in it: what its agent says does, to answer or to do
	// (src/desk), and secrets T3 asks for. A thread at work with any is in Needs
	// attention all the same (sectionOf), and its status stays 'working'.
	needs: number;
	// What its page says of it (src/pages), or null when it has none, while its agent is
	// at work, and once it is settled.
	stands: Standing | null;
	// When it comes back from Kicked by itself, KICKED_FOR_GOOD for one that doesn't, and
	// null for a thread that isn't kicked. Kicked is T3's snooze.
	kickedUntil: number | null;
	updatedAt: number;
	// When you last wrote in the thread, or null if you never have. T3 also
	// moves updatedAt for changes that aren't yours.
	lastWroteAt: number | null;
	startedAt: number | null;
	branch: string | null;
	worktree: string | null;
	cwd: string;
	pr: PullRequest | null;
};

// Whether a thread's work is finished, by its page. When it isn't, `why` is what is still
// open; `known` is false when there is no page for its last turn to tell by, and `why` says
// so.
export type FinishedCheck = {finished: true} | {finished: false; known: boolean; why: string};

// A message waiting behind the turn that is running: T3 holds it and sends it
// when that turn ends. `id` is the message's own id, `at` when you sent it, and
// `answers` the question of your desk it is the answer to, if it is one.
export type QueuedMessage = {id: string; text: string; at: number; answers: Answer[]};

// Loaded for the thread on screen only. `context` is how many tokens of its
// context window the agent has used, and the window's size where T3 knows it;
// null until the agent has reported its use.
// `requests` are what T3 waits on you for, oldest first; the first one takes
// the place of the input.
export type ThreadDetail = {
	messages: Msg[];
	requests: PendingRequest[];
	// Something about the thread t3tui couldn't read, said above the input.
	problem: string | null;
	queued: QueuedMessage[];
	context: {used: number; max: number | null} | null;
	// What the thread has for you (see src/desk): its page, and what has happened since.
	desk: Desk;
	// Why it has no page for its last turn, when writing it failed, or none at all.
	noPage: string | null;
};

// A side chat /btw asked, as T3 Code's own /btw (or /side) makes one: a fork
// of the thread `parentId` that has its whole conversation and answers beside
// it while it carries on. `messages` are the side chat's own, without the
// conversation it was forked with, and null until they arrive. `requests` are
// what it waits on you for, `problem` why it may be out of date, and
// `working` whether its agent is still at it.
export type Aside = {threadId: string; parentId: string; messages: Msg[] | null; requests: PendingRequest[]; problem: string | null; working: boolean};

// `label` is '5h' or '7d' for a window of that length, otherwise T3's own.
// `model` names the models a window is for, one name ("Fable") or a group
// ("Claude and GPT", Antigravity's), or is null for a window that counts
// every model of its agent.
export type UsageWindow = {label: string; usedPct: number; resetsAt: number | null; model: string | null};
export type Usage = {provider: Provider; label: string; windows: UsageWindow[]}[];
// A window's name as the statusline and model picker show it: "5h", "7d Fable".
export const windowName = (w: UsageWindow) => (w.model === null ? w.label : `${w.label} ${w.model}`);
// Whether a window counts a model, by its id. A group's names are the
// words around " and "; a model is counted when its name contains any of
// them, in any case.
export const modelWords = (model: string) => model.toLowerCase().split(' and ').map(w => w.trim()).filter(Boolean);
export const counts = (w: {model: string | null}, modelId: string) => w.model === null || modelWords(w.model).some(word => modelId.toLowerCase().includes(word));

export type ModelChoice = {provider: Provider; providerInstanceId: string; id: string; name: string; efforts: string[]; effortOption: string | null};
// A model as T3 offers it now, with the short names T3 gives it (Claude
// Opus's `opus`), which /model takes. A draft keeps only the ModelChoice.
// `legacy`: an older model T3's manifest still offers (Claude Opus 4.8 once
// Opus 5.5 is out), which the model dialog keeps folded away as T3's own
// picker does, and which /model picks only when no current model fits as well.
// A blocked model stays in the manual picker and can be saved for later.
export type ModelOffer = ModelChoice & {aliases: string[]; legacy: boolean; blocked?: 'signedOut' | 'unavailable' | 'quota'};
// An agent T3 has installed and switched on that offers no models yet, with
// what T3 says about it. Antigravity is one until agy has been asked for its
// models on that machine (a thread on it, or a refresh of the model list).
export type ModellessAgent = {provider: Provider; providerInstanceId: string; message: string | null};

// An agent's sign-in on a machine, as that machine's T3 last checked it (the
// Logins view, ⌘L). `unknown` is T3's own word for not having found out.
// `account` is T3's name for it ("Claude Max Subscription"), where T3 says
// (the address signed in is left out, as T3's own page hides it until
// asked). `message` is what T3 says about
// an agent that is signed out. `canSignIn`/`canSignOut` follow T3's own
// settings page: whether it offers to sign in from its window, and to sign out.
// `end` is when the sign-in runs out, or why that couldn't be read; null when
// nothing says: an agent or a sign-in that gives no end, or one not read yet.
export type LoginEnd = {at: number} | {error: string};
export type Login = {
	provider: Provider;
	providerInstanceId: string;
	name: string;
	status: 'authenticated' | 'unauthenticated' | 'unknown';
	account: string | null;
	message: string | null;
	end: LoginEnd | null;
	canSignIn: boolean;
	canSignOut: boolean;
};
// A sign-in under way for an agent on a machine, as its T3 reports it. `step`
// is what it waits on you for while `phase` is waiting: a page to open,
// where `pasteCode` says the page ends with a code (or address) to paste
// back; a code to enter on a page; fields to fill in, beside a page to open
// when `url` is set (Antigravity's code from its Google sign-in page), where
// a `secret` field is hidden as it is typed; or a step only T3's own window
// can show.
export type SignInField = {name: string; label: string; secret: boolean};
export type SignInStep =
	| {kind: 'browser'; id: string; url: string; consent: boolean; pasteCode: boolean}
	| {kind: 'deviceCode'; id: string; url: string; userCode: string}
	| {kind: 'form'; id: string; url: string | null; fields: SignInField[]}
	| {kind: 'elsewhere'; id: string};
export type SignIn = {
	phase: 'idle' | 'starting' | 'waiting' | 'verifying' | 'succeeded' | 'failed' | 'cancelled';
	flowId: string | null;
	message: string | null;
	step: SignInStep | null;
};

// A git repo one folder down in a machine's ~/git that T3 has no project for
// yet. Choosing it in the project list makes it a T3 project. `path` is for
// display; `root` is the folder as its own machine names it.
export type FoundRepo = {machineId: string; name: string; path: string; root: string};
// What t3tui found the last time it looked in a machine's ~/git.
export type RepoScan = {state: 'done'; repos: FoundRepo[]} | {state: 'error'; message: string};

// A clone T3 is making: the repo as GitHub names it, git's stage
// (connecting, counting, receiving, resolving or checkout; null before git
// has started) and how far through it is, where git says.
export type CloneProgress = {repository: string; stage: string | null; percent: number | null};

// A machine a thread can be moved to with T3's own move (T3 0.1.15 and
// newer), with what moving there does: the thread joins the project there that
// has its repository, or one of several such projects. With none, t3tui first
// makes the repo a T3 project there: the folder of that name in its ~/git
// (`add`), or else a clone of it (`clone`). `blocked` says why it can't go there.
export type MoveTarget = {name: string} & (
	| {kind: 'into'; machineId: string; projectId: string; projectName: string}
	| {kind: 'pick'; machineId: string; choices: {projectId: string; projectName: string}[]}
	| {kind: 'add'; machineId: string; repo: FoundRepo; repository: string}
	| {kind: 'clone'; machineId: string; repository: string}
	| {kind: 'blocked'; why: string}
);
// Where a move goes: a project on the machine, a folder in its ~/git to make
// a project of first, or a repo (owner/name on GitHub) to clone there first.
export type MovePlan = {machineId: string; projectId: string} | {machineId: string; add: FoundRepo; repository: string} | {machineId: string; clone: string};
// How far a move has got: cloning the repo on the other machine (when the
// plan says to), copying the thread's work and session across, then T3's
// record of the thread.
export type MoveProgress = {stage: 'cloning'; clone: CloneProgress} | {stage: 'copying'} | {stage: 'recording'};

// A new thread is created by its first message, so nothing empty is left behind.
export type NewThread = {projectId: string; model: ModelChoice; effort: string | null; worktree: boolean; mode: string; text: string; images: PastedImage[]};

// An image pasted into the input with Ctrl+V. Its label stands in for it in
// the text (see editor.ts), and the image goes with the message as an attachment.
export type PastedImage = {label: string; name: string; mimeType: string; data: Buffer};

// A slash command the thread's agent offers itself (its built-ins and skills),
// as T3 reports them. t3tui sends these to the agent as the message text.
export type AgentCommand = {name: string; description: string; hint: string | null};
export type NewProject = {machineId: string; name: string; privateRepo: boolean};

export type SearchHit = {threadId: string; before: string; match: string; after: string};

// A thread's shell, or a terminal of its own that runs one command (Claude
// Code's /feedback, an editor) and is opened afresh for each, both on the
// thread's machine; or `client`, a shell on the machine t3tui runs on (⌘⇧T).
export type TerminalKind = 'shell' | 'command' | 'client';
export type TerminalSession = {
	// The folder T3 opened the shell in.
	cwd: string;
	write: (data: string) => void;
	resize: (cols: number, rows: number) => void;
	onData: (fn: (data: string) => void) => () => void;
	close: () => void;
};

export type Snapshot = {
	connection: {state: 'connecting' | 'ready' | 'error'; detail: string | null};
	machines: Machine[];
	// T3 has said who this machine is and which machines it is linked to;
	// until then `machines` holds this one alone.
	machinesListed: boolean;
	projects: Project[];
	threads: Thread[];
	details: Record<string, ThreadDetail>;
	// The side chat /btw asked that t3tui follows (see followAside), or null.
	aside: Aside | null;
	usage: Usage;
	// The models each machine's T3 offers, by machine id. A machine is missing
	// until its config has arrived.
	models: Readonly<Record<string, ModelOffer[]>>;
	// The agents each machine's T3 offers no models for yet, by machine id,
	// missing as `models` is.
	modelless: Readonly<Record<string, ModellessAgent[]>>;
	// The sign-ins of the agents t3tui starts threads with, by machine id. A
	// machine is missing while t3tui isn't connected to it, since what its T3
	// said before then may no longer be so, and until its config has arrived.
	logins: Readonly<Record<string, Login[]>>;
	// Tools' whole outputs read so far, by outputKey.
	outputs: ReadonlyMap<string, ToolOutput>;
	// Each machine's ~/git repos that aren't T3 projects, by machine id. A
	// machine is missing until t3tui has finished looking there once.
	repos: Readonly<Record<string, RepoScan>>;
};

// Everything the UI can ask for. Actions reject with an Error on failure, and
// the UI shows the message; nothing is retried or swallowed.
export type Backend = {
	snapshot: () => Snapshot;
	subscribe: (onChange: () => void) => () => void;
	openThread: (threadId: string) => void;
	// The thread a T3 thread link names, by the id the snapshot lists it
	// under once it is open. Throws, saying why, for a thread t3tui can't open.
	threadOfLink: (link: ThreadLink) => string;
	// Shows at once: in the conversation, or in the thread's queue while a turn
	// is running, with the images pasted into it attached. Rejects if T3
	// refuses it, and the message is taken back out.
	send: (threadId: string, text: string, images: PastedImage[]) => Promise<void>;
	// As send, but behind everything running and queued, where send may have the
	// message read by a turn that is still running.
	sendLast: (threadId: string, text: string, images: PastedImage[]) => Promise<void>;
	// Takes every queued message back out of T3's queue, so none of them is sent.
	cancelQueued: (threadId: string) => Promise<void>;
	// Each request is answered the way T3's own client answers it. `feedback`
	// goes with a decline, where the request takes it.
	answerApproval: (request: Approval, decision: ApprovalDecision, feedback: string | null) => Promise<void>;
	// An answer for every question, by its id: an option's value, the values
	// chosen for a multi-select question, or the text typed for it.
	answerQuestion: (request: Question, answers: Record<string, string | string[]>) => Promise<void>;
	dismissQuestion: (request: Question) => Promise<void>;
	// Takes something an agent needs from you off its list, unanswered. The agent
	// is told with your next message, so it costs no turn.
	dismissNeeds: (threadId: string, needs: Need[]) => void;
	// The values for a secret request by field name, or null to decline it.
	answerSecret: (request: SecretRequest, values: Record<string, string> | null) => Promise<void>;
	// The machines a link request could link, best match first.
	linkCandidates: (request: LinkRequest) => Promise<LinkCandidate[]>;
	answerLink: (request: LinkRequest, answer: LinkAnswer) => Promise<void>;
	answerFeedback: (request: FeedbackRequest, send: boolean, includeConversation: boolean) => Promise<void>;
	answerGuest: (request: GuestMessage, send: boolean) => Promise<void>;
	// Leaves plan mode and asks the agent to carry the plan out.
	implementPlan: (request: PlanReady) => Promise<void>;
	// Starts reading these tools' whole outputs, each once; what is read, or
	// why it couldn't be, shows in the snapshot's outputs.
	readOutputs: (refs: OutputRef[]) => void;
	// Something an `open` line points at, fetched through T3 into a fresh
	// folder on this Mac (see fetched.ts).
	fetchAsset: (threadId: string, asset: Asset) => Promise<{path: string; copiedFrom: string | null}>;
	interrupt: (threadId: string) => Promise<void>;
	// Kicks the thread until then (KICKED_FOR_GOOD: until you bring it back), or brings it
	// back, with null.
	setKicked: (threadId: string, until: number | null) => Promise<void>;
	setModel: (threadId: string, model: ModelChoice, effort: string | null) => Promise<void>;
	// Rolls the conversation back to just before this message, and the files
	// too where T3 saved them; resolves to the message's text and whether the
	// files went back.
	rewind: (threadId: string, userMessageId: string) => Promise<{text: string; restoredFiles: boolean}>;
	settle: (threadId: string) => Promise<void>;
	unsettle: (threadId: string) => Promise<void>;
	checkFinished: (threadId: string) => FinishedCheck;
	rename: (threadId: string, title: string) => Promise<void>;
	// 'plan' turns on T3's plan interaction mode; any other value is a runtime mode.
	// A mode T3 can't switch to yet waits (see Thread.modeNext), and the
	// promise settles once it has been sent.
	setMode: (threadId: string, mode: string) => Promise<void>;
	// What T3's own model picker asks for as it opens: T3 fetches its list of
	// models again when its copy is a few minutes old, and checks its agents
	// again if the list changed. Resolves once the machine's config is read again.
	refreshModelCatalog: (machineId: string) => Promise<void>;
	// Each agent on the machine that t3tui starts threads on finds out its
	// models again, as T3's "Refresh provider status" does (for Antigravity it
	// starts agy, which takes a few seconds). Rejects naming every agent that
	// failed, with T3's reason; the others' lists are read in either case.
	refreshModels: (machineId: string) => Promise<void>;
	// The machine to read usage on (the Usage view): this one when its T3 is
	// up, else the first linked machine that is up, in T3's order of links.
	// Throws when none is up.
	usageReader: () => {label: string; ssh: string | null};
	// Ask T3 to check just its usage limits. Only an explicit refresh bypasses provider caches.
	refreshUsage: (fresh: boolean) => Promise<Usage>;
	// Signing an agent on a machine in or out, through that machine's T3 as
	// its settings page does, except that Claude is signed in without ending
	// what its threads are doing. followSignIn hands each state of the agent's
	// sign-in to onState until stopped.
	// signOut resolves once T3 has checked the agent again, so `logins` shows
	// it signed out; after a sign-in succeeds, checkLogin does the same.
	followSignIn: (machineId: string, providerInstanceId: string, onState: (s: SignIn) => void) => () => void;
	// Resolves to the new sign-in's id, which its states carry.
	startSignIn: (machineId: string, providerInstanceId: string) => Promise<string>;
	// Agrees to open the page, for a step whose page asks for that first.
	acceptSignIn: (machineId: string, providerInstanceId: string, flowId: string, stepId: string) => Promise<void>;
	// A form step's fields, filled in: {field name: value}.
	fillSignIn: (machineId: string, providerInstanceId: string, flowId: string, stepId: string, values: Record<string, string>) => Promise<void>;
	// The code (or address) the sign-in page ended with.
	finishSignIn: (machineId: string, providerInstanceId: string, flowId: string, code: string) => Promise<void>;
	cancelSignIn: (machineId: string, providerInstanceId: string, flowId: string) => Promise<void>;
	// Has the machine's T3 check the agent's sign-in again now, rather than at
	// its next look, and reads what it found.
	checkLogin: (machineId: string, providerInstanceId: string) => Promise<void>;
	signOut: (machineId: string, providerInstanceId: string) => Promise<void>;
	// The slash commands the agent on this machine offers in this folder.
	agentCommands: (machineId: string, providerInstanceId: string, cwd: string) => AgentCommand[];
	// Stops the running turn and every task the thread delegated.
	stop: (threadId: string) => Promise<void>;
	// Carries on a turn that was stopped, from where it was cut off, as T3
	// Code's "Resume thread" does, or one that failed, with a message. Rejects,
	// saying why, when there is nothing to carry on.
	continueThread: (threadId: string) => Promise<void>;
	// The Claude Code session behind a Claude thread, and the folder it runs in.
	claudeSession: (threadId: string) => Promise<{sessionId: string; cwd: string}>;
	// A new thread that continues from this one's latest stable point; resolves to its id.
	fork: (threadId: string) => Promise<string>;
	// /btw: a side chat forked from the thread, asked `question` while the
	// thread carries on. Resolves to the side chat's id once T3 has the
	// question. Rejects, saying why, when the thread can't have one (its
	// machine's T3 has no side chats, or it is a subagent's thread).
	askAside: (threadId: string, question: string) => Promise<string>;
	// Follows a side chat askAside made, as the snapshot's `aside`, until it
	// is called again with another or with null.
	followAside: (aside: {threadId: string; parentId: string} | null) => void;
	// The machines T3 can move the thread to from its own, as T3 sees them.
	// Rejects, saying why, when the thread's machine can't move threads at all.
	moveTargets: (threadId: string) => Promise<MoveTarget[]>;
	// Moves the thread with T3's own move, cloning its repo on the other
	// machine first when the plan says so, then archives the original.
	// Resolves to the thread's id on the machine it moved to. `onProgress` sees
	// how far it has got.
	moveThread: (threadId: string, plan: MovePlan, onProgress: (p: MoveProgress) => void) => Promise<string>;
	createThread: (t: NewThread) => Promise<string>;
	createProject: (p: NewProject) => Promise<Project>;
	// Looks in the machine's ~/git again; what it finds shows in the
	// snapshot's `repos`. t3tui also looks each time it connects to a machine.
	findRepos: (machineId: string) => void;
	// Makes a repo found in ~/git a T3 project.
	addRepo: (repo: FoundRepo) => Promise<Project>;
	// Clones a GitHub repo (owner/name, a name of your own, or its address)
	// into ~/git on the machine and makes it a T3 project, once the clone has
	// finished. `onProgress` sees how far the clone has got.
	cloneRepo: (machineId: string, repository: string, onProgress: (p: CloneProgress) => void) => Promise<Project>;
	// The machine's "No project" scratch folder, which T3 makes the first time
	// it is asked for.
	ensureScratch: (machineId: string) => Promise<Project>;
	// Searches the messages of every connected machine's threads.
	search: (query: string) => Promise<SearchHit[]>;
	// A file an agent linked to, as a path on this Mac that can be opened: the
	// file itself for a thread on this machine, otherwise a copy fetched through
	// T3 from the machine the thread is on (`copiedFrom` names it).
	localFile: (threadId: string, path: string) => Promise<{path: string; copiedFrom: string | null}>;
	openTerminal: (threadId: string, kind: TerminalKind, cols: number, rows: number) => Promise<TerminalSession>;
};
