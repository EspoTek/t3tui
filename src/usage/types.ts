// The usage report behind the Usage view (⌘U): what every machine's coding
// agents spent, read through one machine, the reader.
//
// Where the figures come from:
// - The reader is the machine t3tui runs on when that runs T3, otherwise the
//   first linked T3 machine that is up; the backend picks it. It reads the
//   list of sources from its own ~/.config/t3tui/usage-sources.json (see
//   SourceConfig), which is the same file on every machine, so the machine
//   names and ssh routes stay out of this public repo. A source the reader
//   can't reach is a failed source.
// - A `ccusage` source is a machine whose agent logs ccusage reads (Claude
//   Code, Codex, Antigravity, Hermes, ...). It becomes one Entity.
// - A `chad_llm` source is a server whose apps call models through chad_llm,
//   which records per-minute token totals per app (`python -m chad_llm.usage`).
//   It becomes one Entity per app. Its tokens are priced here from LiteLLM's
//   price list, the list ccusage prices with.
// - An `agy-limits` entry names the machine Antigravity's limits are read
//   on with `agy -p /usage` (RelayLimit), since T3 doesn't report them: a
//   machine where agy is signed in in a way an ssh session can use (not a
//   Mac, whose keychain an ssh session can't open). There is at most one.
// - The other accounts' limits (used %, reset time) come live from T3
//   (Snapshot.usage). The report splits each window's API-equivalent $ by
//   machine and model.
//
// Dollars are API-equivalent: what the tokens would cost at list price.
// Subscriptions aren't billed; only `billed` agents are real money.

// One entry of ~/.config/t3tui/usage-sources.json, as the reader reads it:
//   {"sources": [{"name": "mbp", "host": "my-macbook", "group": "Workstations", "kind": "ccusage", "ssh": ["mbp"]}, ...]}
// `ssh` is the argument list for `ssh` run ON THE READER (host alias, -J,
// -p, -o options, user@host): the reader's own ssh config and keys do the
// work. `host` is the machine's short name as `hostname -s` prints it: the
// entry whose host is the reader's own (compared without case) runs on the
// reader directly and its `ssh` isn't used there, since a machine often
// can't ssh to itself.
export type SourceKind = 'ccusage' | 'chad_llm' | 'agy-limits';
export type SourceConfig = {name: string; host: string; group: string; kind: SourceKind; ssh: string[]};

// What one agent spent on one model. `agent` is ccusage's agent id (claude,
// codex, antigravity, hermes, opencode, ...) or, for chad_llm, its transport
// (codex, claude-cli, anthropic-api, openrouter). `usd` is null when no price
// is known for the model: the tokens are real, the $ is unknown, never 0.
export type ModelSpend = {agent: string; model: string; usd: number | null; tokens: number};

export type Entity = {
	id: string; // unique across the report: the source name, or `${source}/${app}`
	label: string; // what the view shows: the machine name, or the app name
	group: string; // from the source config (e.g. Workstations, Hermes, Prod, Other)
	source: string; // the SourceConfig name it came from
	// The first day (YYYY-MM-DD in the report's time zone) with any record.
	// Days before it are unknown and must not be shown as $0. null = no record at all.
	historyFrom: string | null;
	// Day (YYYY-MM-DD in the report's tz) -> spend on that day. A day missing
	// on/after historyFrom spent nothing.
	daily: Record<string, ModelSpend[]>;
};

// A usage window as T3 reports it, with its start worked out from its length.
export type WindowRef = {
	account: 'claude' | 'codex' | 'agy';
	label: string; // e.g. '7d', '5h'
	// A per-model window counts only those models' use: 'Fable' keeps models
	// whose name contains "fable"; Antigravity's 'Gemini' keeps "gemini" and
	// its 'Claude and GPT' keeps "claude" or "gpt" (the words around " and ").
	model: string | null;
	start: number; // ms
	resetsAt: number; // ms
	usedPct: number;
};

// One window's API-equivalent spend, split by entity. Each ccusage source is
// read from the whole hour nearest the window's start (ccusage groups by day
// in a time zone, and whole-hour zones are what exist), so `countedFrom` can
// differ from window.start by up to 30 minutes; chad_llm sources are cut at
// the exact minute. `byEntity` holds every agent and model; the view keeps
// the agents that draw on the window's account and, for a per-model window,
// only that model.
export type WindowSplit = {
	window: WindowRef;
	countedFrom: Record<string, number>; // source name -> ms its figures start at
	byEntity: Record<string, ModelSpend[]>; // entity id -> spend since countedFrom
};

export type SourceStatus =
	| {name: string; kind: SourceKind; group: string; ok: true; entities: string[]; seconds: number; note: string | null; folderProblems: FolderProblem[]}
	| {name: string; kind: SourceKind; group: string; ok: false; error: string; seconds: number};

// An Antigravity limit as `agy -p /usage` gives it, read through the reader,
// on the machine the agy-limits entry names (T3 doesn't report
// Antigravity's). agy prints one tab-separated line per window, e.g.
//   Gemini Models\tWeekly Limit Remaining\t15%\t2026-12-13T03:11:18Z
//   Claude and GPT models\tFive Hour Limit Remaining\t100%\t
// `model` is the model group ('Gemini', 'Claude and GPT'); resetsAt is null
// for a window nothing has used yet (agy gives no reset time for one, and
// then reports 100% remaining). Read once per report, so it is as fresh as
// the report, not live like T3's.
export type RelayLimit = {account: 'agy'; label: '7d' | '5h'; model: string; usedPct: number; resetsAt: number | null};

// One folder agents ran in, on one source, and what it is a folder of. Only
// facts read on the source itself: the view groups folders into projects.
export type FolderInfo = {
	path: string | null; // the real working folder, with the home folder as ~; null when no log says it
	// Claude Code's own name for the folder ('/', '.' and '_' are all '-' in
	// it), only when that is all that is known of it (path null).
	logName: string | null;
	// origin's `owner/repo`, lower-cased, when the folder is (or the session's
	// log says it was) in a git repo with one; null when there is none or the
	// folder is gone.
	remote: string | null;
	// The repo's name when the folder is a T3 worktree
	// (~/.t3/worktrees/<repo>/<name>), else the top of its git checkout, else
	// null: a folder that is in no repo.
	repo: string | null;
	// The last part of ~/.t3/scratch/<date>-<words>-<id>: a T3 thread with no project.
	scratch: string | null;
};

// Spend by working folder. Claude Code, Codex and Antigravity record the
// folder of every session; other agents' use is in no FolderSpend. Keyed and
// cut exactly as the entity's `daily` and the windows' `byEntity` are, so
// the two can be compared, as the collector does on every read. A chad_llm
// app has none: the app is its project.
export type FolderSpend = {
	entity: string; // Entity.id
	folder: FolderInfo | null; // null for sessions whose logs name no folder
	daily: Record<string, ModelSpend[]>; // as Entity.daily
	// Index in UsageReport.windows -> spend since its countedFrom, by the agent
	// that draws on the window's account. A window that isn't here had none.
	windows: Record<number, ModelSpend[]>;
};

// Agents whose spend on a source couldn't be split by folder though the
// source's totals read fine, and why: the helper failed there (every agent
// that records folders), or an agent's folders don't add up to its total.
// Their use is in the entity's figures and in no FolderSpend.
export type FolderProblem = {agents: string[]; error: string};

export type UsageReport = {
	readAt: number; // ms, when the limits were collected and the source reads began
	tz: string; // IANA zone the days are cut in
	days: string[]; // every day of the report, oldest first, today last
	entities: Entity[];
	windows: WindowSplit[];
	sources: SourceStatus[];
	pending: string[]; // spend sources still being read, empty on the completed report
	unpricedModels: string[]; // models with tokens but no known price
	// Antigravity's limits, read through the reader, on the machine the
	// agy-limits entry names. Their windows (those with a reset time) are
	// split like T3's: they are in `windows` too.
	relayLimits: RelayLimit[];
	folders: FolderSpend[];
	// Whether relayLimits holds Antigravity's limits: 'read' it does; 'failed'
	// the agy-limits entry's read failed (its SourceStatus has the error);
	// 'not set up' the sources file has no agy-limits entry. relayLimits is
	// empty unless 'read'.
	agyLimits: 'read' | 'failed' | 'not set up';
};

// Progress while a report is read (several seconds over ssh): the view shows
// each source's state as it changes.
export type SourceProgress = {
	name: string;
	state: 'waiting' | 'reading' | 'done' | 'failed';
	detail: string | null;
	// Available on success, so the first screen needn't wait for slower machines.
	relayLimits?: RelayLimit[];
};

// The agents and what each one draws on. `account` is the subscription whose
// limits it uses, 'by model' for one signed in to several (Hermes: see
// accountOf), or null for none, or none known. `billed` marks real money.
type AgentInfo = {label: string; account: WindowRef['account'] | 'by model' | null; billed: boolean};
export const AGENTS: Record<string, AgentInfo> = {
	claude: {label: 'Claude Code', account: 'claude', billed: false},
	'claude-cli': {label: 'Claude (chad_llm)', account: 'claude', billed: false},
	codex: {label: 'Codex', account: 'codex', billed: false},
	antigravity: {label: 'Antigravity', account: 'agy', billed: false},
	hermes: {label: 'Hermes', account: 'by model', billed: false},
	opencode: {label: 'OpenCode', account: null, billed: false},
	'anthropic-api': {label: 'Anthropic API', account: null, billed: true},
	openrouter: {label: 'OpenRouter', account: null, billed: true},
};
// The agents that record the folder of every session, so that their use can be
// split by project. Any other agent's has no folder.
export const FOLDER_AGENTS = ['claude', 'codex', 'antigravity'];
// An agent not in the table above (ccusage knows ~25) has no account and isn't
// billed; it is shown by its own id.
export const agentInfo = (agent: string): AgentInfo => AGENTS[agent] ?? {label: agent, account: null, billed: false};

// The subscription that use of a model by an agent counts toward, or null.
// Hermes runs GPT models on the Codex subscription and Claude models on the
// Claude one, which it can name by family alone ("opus").
export const accountOf = ({agent, model}: {agent: string; model: string}): WindowRef['account'] | null => {
	const {account} = agentInfo(agent);
	if (account !== 'by model') return account;
	if (/^gpt-/i.test(model)) return 'codex';
	return /^(claude-|(opus|sonnet|haiku|fable)\b)/i.test(model) ? 'claude' : null;
};
