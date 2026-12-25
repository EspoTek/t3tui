// /continue carries on the turn that was stopped by T3 Code's own rule for its
// "Resume thread" button: the run that ran last, when it was interrupted, and
// only when its agent can pick the turn up again or the message behind it
// never reached the agent. Queued messages T3 held back are released with it.
// A turn that failed carries on with an ordinary message instead, when the
// agent heard the one behind it.
import {toContinue, type Continuation, type Projection} from '../src/t3/backend.ts';

let failures = 0;
const eq = (name: string, got: Continuation, want: Continuation) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

type Run = Projection['runs'][number];
const at = (minute: number) => `2026-12-08T05:${String(minute).padStart(2, '0')}:00.000Z`;
// A run that started at `start` and ended at `end` (null while it runs).
const run = (ordinal: number, status: string, start: number | null, end: number | null, more: Partial<Run> = {}): Run => ({
	id: `run-${ordinal}`,
	ordinal,
	userMessageId: `message-${ordinal}`,
	status,
	startedAt: start === null ? null : at(start),
	completedAt: end === null ? null : at(end),
	providerInstanceId: 'claudeAgent',
	providerThreadId: 'conversation',
	...more,
});
// The attempt T3 made at each run, and the turn each one became on the agent.
const reachedAgent = (runs: Run[]) => ({
	attempts: runs.map(r => ({id: `${r.id}-attempt-1`, runId: r.id, attemptOrdinal: 1, reason: 'initial'})),
	providerTurns: runs.map((r, i) => ({providerThreadId: 'conversation', runAttemptId: `${r.id}-attempt-1`, ordinal: i + 1})),
});
const thread = (runs: Run[], nativeResume: boolean | undefined, reached: Run[] = runs.filter(r => r.startedAt !== null)) =>
	({
		runs,
		...reachedAgent(reached),
		providerThreads: [{id: 'conversation', providerSessionId: 'session'}],
		providerSessions: [{id: 'session', providerInstanceId: 'claudeAgent', capabilities: {turns: nativeResume === undefined ? {} : {supportsNativeResume: nativeResume}}}],
	}) as unknown as Projection;

const nothing: Continuation = {stopped: null, resumable: false, failed: null, heldQueue: false};
const carriesOn = (id: string, heldQueue = false): Continuation => ({stopped: id, resumable: true, failed: null, heldQueue});

eq('a turn interrupted on Claude carries on', toContinue(thread([run(1, 'completed', 0, 1), run(2, 'interrupted', 2, 3)], true)), carriesOn('run-2'));
eq('so does one whose session says nothing about resuming, as T3 reads it', toContinue(thread([run(1, 'interrupted', 0, 1)], undefined)), carriesOn('run-1'));
eq('a finished turn has nothing to carry on', toContinue(thread([run(1, 'interrupted', 0, 1), run(2, 'completed', 2, 3)], true)), nothing);
// As when Claude's sign-in had expired: T3 0.1.17 records the failed run with
// a provider turn, and Claude's session holds the message.
eq('a failed turn the agent heard carries on with a message', toContinue(thread([run(1, 'failed', 0, 1)], true)), {...nothing, failed: 'heard'});
eq('on an agent that can\'t resume a stopped turn as well', toContinue(thread([run(1, 'failed', 0, 1)], false)), {...nothing, failed: 'heard'});
eq('a failed turn whose message never reached the agent does not', toContinue(thread([run(1, 'failed', 0, 1)], true, [])), {...nothing, failed: 'unheard'});
eq('nor does an earlier failure count once a later turn finished', toContinue(thread([run(1, 'failed', 0, 1), run(2, 'completed', 2, 3)], true)), nothing);
eq('nor a thread still at work after being stopped earlier', toContinue(thread([run(1, 'interrupted', 0, 1), run(2, 'running', 2, null)], true)), nothing);
eq('a queued message has not run, so the stopped turn is still the last', toContinue(thread([run(1, 'interrupted', 0, 1), run(2, 'queued', null, null)], true)), carriesOn('run-1'));
eq('nor has one cancelled before it started', toContinue(thread([run(1, 'interrupted', 0, 1), run(2, 'cancelled', null, 2)], true)), carriesOn('run-1'));
eq('the turn that finished last counts, whatever its order', toContinue(thread([run(1, 'completed', 0, 5), run(2, 'interrupted', 1, 2)], true)), nothing);
eq('of two that finished together, the later one counts', toContinue(thread([run(1, 'completed', 0, 3), run(2, 'interrupted', 1, 3)], true)), carriesOn('run-2'));
eq(
	'queued messages T3 holds back go with it',
	toContinue(thread([run(1, 'interrupted', 0, 1), run(2, 'queued', null, null, {queueHeld: true})], true)),
	carriesOn('run-1', true),
);
eq(
	'and are released on their own when there is no turn to carry on',
	toContinue(thread([run(1, 'completed', 0, 1), run(2, 'queued', null, null, {queueHeld: true})], true)),
	{...nothing, heldQueue: true},
);

// Antigravity's sessions can't pick up a stopped turn.
const stoppedOnAgy = run(1, 'interrupted', 0, 1);
eq('an agent that can\'t resume leaves a turn it heard stopped', toContinue(thread([stoppedOnAgy], false)), {...nothing, stopped: 'run-1'});
eq('but T3 sends again a message that never reached it', toContinue(thread([stoppedOnAgy], false, [])), carriesOn('run-1'));
eq(
	'or one that reached it only before a steer restarted the run',
	toContinue({
		...thread([stoppedOnAgy], false),
		attempts: [
			{id: 'run-1-attempt-1', runId: 'run-1', attemptOrdinal: 1, reason: 'initial'},
			{id: 'run-1-attempt-2', runId: 'run-1', attemptOrdinal: 2, reason: 'steering_restart'},
		],
	}),
	carriesOn('run-1'),
);
const continued = run(2, 'interrupted', 2, 3, {manualContinuationOfRunId: 'run-1'});
eq(
	'a continuation stopped before it reached the agent goes back to the turn it carried on, which the agent heard',
	toContinue(thread([run(1, 'interrupted', 0, 1), continued], false, [run(1, 'interrupted', 0, 1)])),
	{...nothing, stopped: 'run-2'},
);
eq('and to its message, when that never reached the agent either', toContinue(thread([run(1, 'interrupted', 0, 1), continued], false, [])), carriesOn('run-2'));
eq(
	'a message the agent dropped never reached it',
	toContinue({...thread([stoppedOnAgy], false), providerTurns: [{providerThreadId: 'conversation', runAttemptId: 'run-1-attempt-1', promptDropped: true, ordinal: 1}]} as Projection),
	carriesOn('run-1'),
);
eq(
	'without its conversation, the run is matched to the newest session of its agent',
	toContinue({
		...thread([stoppedOnAgy], true),
		providerThreads: [],
		providerSessions: [
			{id: 'old', providerInstanceId: 'claudeAgent', capabilities: {turns: {supportsNativeResume: true}}},
			{id: 'new', providerInstanceId: 'claudeAgent', capabilities: {turns: {supportsNativeResume: false}}},
		],
	} as Projection),
	{...nothing, stopped: 'run-1'},
);

process.exit(failures ? 1 : 0);
