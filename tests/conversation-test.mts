// Which agent conversation t3tui reads for a thread. T3 sends a thread's
// subagents' conversations along with its own, and each counts the runs of its
// own thread, so a subagent sent back to work often enough has the higher run
// number. The statusline and a move read the conversation the thread is on, and
// /feedback the last one the thread itself had with Claude.
import {claudeConversationOf, contextOf, conversationOf, type Projection} from '../src/t3/backend.ts';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

type Conversation = Projection['providerThreads'][number];
const conversation = (id: string, appThreadId: string, driver: string, lastRunOrdinal: number | null, usedTokens: number | null = null, maxTokens = 1_000_000): Conversation => ({
	id,
	appThreadId,
	driver,
	providerSessionId: `${id}-session`,
	lastRunOrdinal,
	nativeThreadRef: {nativeId: `${id}-native`},
	contextUsage: usedTokens === null ? null : ({usedTokens, maxTokens} as Conversation['contextUsage']),
	updatedAt: '2026-12-22T07:58:13.395Z',
});
const turn = (providerThreadId: string, ordinal: number, usedTokens: number | null, updatedAt = ''): Projection['providerTurns'][number] => ({
	providerThreadId,
	runAttemptId: `attempt-${ordinal}`,
	ordinal,
	tokenUsage: usedTokens === null ? null : {usedTokens, maxTokens: 1_000_000, updatedAt},
});
const thread = (active: string | null, providerThreads: Conversation[], providerTurns: Projection['providerTurns'] = []) => ({
	thread: {id: 'thread', activeProviderThreadId: active},
	providerThreads,
	providerTurns,
	visibleTurnItems: [],
});

// The records of a real thread, 22 December 2026: Claude ran out of context on
// its fourth run while the statusline said 218k, which was a Neon subagent's
// figure after its fifth. Neon reports none on its turns.
const subagents = [
	conversation('astra', 'child-1', 'codex', 3, 47_130, 828_400),
	conversation('opus', 'child-2', 'claudeAgent', 1),
	conversation('neon', 'child-3', 'antigravity', 5, 218_772, 1_048_576),
];
const turns = [
	turn('main', 1, 894_315, '2026-12-22T07:06:46.369Z'),
	turn('main', 2, 896_330, '2026-12-22T07:07:33.310Z'),
	turn('main', 3, 973_270, '2026-12-22T07:53:53.949Z'),
	turn('main', 4, null),
];
const outrun = thread('main', [conversation('main', 'thread', 'claudeAgent', 4, 973_270), ...subagents], turns);
eq('a subagent with more runs than its thread does not give the context', contextOf(outrun), {used: 973_270, max: 1_000_000});
eq('nor is it the conversation a move carries', conversationOf(outrun)?.id, 'main');
eq('nor when T3 lists it first', contextOf({...outrun, providerThreads: [...outrun.providerThreads].reverse()}), {used: 973_270, max: 1_000_000});
eq("without a turn that reported, the conversation's own figure stands", contextOf({...outrun, providerTurns: []}), {used: 973_270, max: 1_000_000});

const silent = thread('main', [conversation('main', 'thread', 'claudeAgent', 1), ...subagents]);
eq("a thread whose agent has reported nothing shows nothing, whatever its subagents' say", contextOf(silent), null);

const unstarted = thread(null, []);
eq('a thread with no conversation yet has no context', contextOf(unstarted), null);
eq('and none to move', conversationOf(unstarted), undefined);

const claudeSubagent = conversation('opus', 'child', 'claudeAgent', 9);
eq("/feedback takes the thread's own Claude session over a Claude subagent's", claudeConversationOf(thread('main', [claudeSubagent, conversation('main', 'thread', 'claudeAgent', 4)]))?.id, 'main');
const handedOver = thread('codex', [conversation('first', 'thread', 'claudeAgent', 2), conversation('second', 'thread', 'claudeAgent', 5), conversation('codex', 'thread', 'codex', 7), claudeSubagent]);
eq('on a thread since handed to another agent, it takes the last one Claude had', claudeConversationOf(handedOver)?.id, 'second');
eq('while a move carries the agent the thread is on', conversationOf(handedOver)?.id, 'codex');
eq("a thread that only a subagent ran Claude in has no Claude session of its own", claudeConversationOf(thread('codex', [conversation('codex', 'thread', 'codex', 1), claudeSubagent])), undefined);

process.exit(failures ? 1 : 0);
