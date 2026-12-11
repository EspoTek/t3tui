// Esc Esc goes back to the checkpoint T3 Code's own "Edit from here" button
// would: the one taken as the run before the message's run finished, or the
// thread's starting one for its first message, and it asks for the files back
// only from a checkpoint that saved them. The shapes are T3 0.1.15's own
// (status `ready`/`missing`, appRunOrdinal null on the starting checkpoint);
// the ids are made up.
import {rewindPoint, type Projection} from '../src/t3/backend.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};

type Thread = Pick<Projection, 'runs' | 'checkpoints' | 'checkpointScopes'>;
const SCOPE = 'scope-root';
const run = (ordinal: number, status = 'completed') => ({id: `run-${ordinal}`, ordinal, userMessageId: `message-${ordinal}`, status, startedAt: 'x', completedAt: 'x'}) as Projection['runs'][number];
const checkpoint = (ordinal: number, runOrdinal: number | null, status: string, scopeId = SCOPE) => ({
	id: `${scopeId}:checkpoint-${ordinal}`,
	scopeId,
	runId: runOrdinal === null ? null : `run-${runOrdinal}`,
	ordinalWithinScope: ordinal,
	appRunOrdinal: runOrdinal,
	status,
});
// A thread of three runs: a starting checkpoint, then one as each run ended.
const thread = (status: string): Thread => ({
	runs: [run(3), run(1), run(2)],
	checkpoints: [checkpoint(0, null, status), checkpoint(1, 1, status), checkpoint(2, 2, status), checkpoint(3, 3, status)],
	checkpointScopes: [{id: SCOPE}],
});
const point = (t: Thread, message: string, worktree: boolean) => {
	try {
		const {checkpoint, restoreFiles} = rewindPoint(t, message, worktree);
		return {id: checkpoint.id, restoreFiles};
	} catch (e) {
		return {error: (e as Error).message};
	}
};
const is = (name: string, got: object, want: object) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const git = thread('ready');
is('the first message goes back to the thread as it started', point(git, 'message-1', true), {id: `${SCOPE}:checkpoint-0`, restoreFiles: true});
is('a later message goes back to where the run before it ended', point(git, 'message-3', true), {id: `${SCOPE}:checkpoint-2`, restoreFiles: true});
is('in a shared project folder only the conversation goes back', point(git, 'message-2', false), {id: `${SCOPE}:checkpoint-1`, restoreFiles: false});

// A scratch thread has a worktree path but no git repository, so T3 saved no files.
const scratch = thread('missing');
is('a scratch thread rewinds its conversation and asks for no files', point(scratch, 'message-3', true), {id: `${SCOPE}:checkpoint-2`, restoreFiles: false});
is('a scratch thread rewinds to its first message too', point(scratch, 'message-1', true), {id: `${SCOPE}:checkpoint-0`, restoreFiles: false});

// After an earlier rewind to the first message T3 drops runs 1 and 2 and
// numbers the next run 3: the starting checkpoint still comes before it.
is('the first run left after a rewind goes back to the start', point({...scratch, runs: [run(3)], checkpoints: [checkpoint(0, null, 'missing'), checkpoint(3, 3, 'missing')]}, 'message-3', true), {id: `${SCOPE}:checkpoint-0`, restoreFiles: false});

// T3 keeps a run a rewind took back, marked rolled_back, and its checkpoint.
is(
	'a run taken back by an earlier rewind is not the run before',
	point({...scratch, runs: [run(1), run(2, 'rolled_back'), run(3)], checkpoints: [checkpoint(0, null, 'missing'), checkpoint(1, 1, 'missing'), checkpoint(2, 2, 'missing'), checkpoint(3, 3, 'missing')]}, 'message-3', true),
	{id: `${SCOPE}:checkpoint-1`, restoreFiles: false},
);

// A failed run leaves a checkpoint with no run, so T3 offers no rewind to the message after it.
is(
	'a message after a run that left no checkpoint is refused',
	point({...git, runs: [run(1, 'failed'), run(2)], checkpoints: [checkpoint(0, null, 'ready'), checkpoint(1, null, 'ready'), checkpoint(2, 2, 'ready')]}, 'message-2', true),
	{error: 'T3 has no checkpoint from before that message, so it cannot be rewound'},
);
is('a stale checkpoint is never gone back to', point({...git, checkpoints: git.checkpoints.map(c => (c.appRunOrdinal === 2 ? {...c, status: 'stale'} : c))}, 'message-3', true), {
	error: 'T3 has no checkpoint from before that message, so it cannot be rewound',
});
// A task folder's other repositories have checkpoints of their own, numbered the same way.
const repo = 'scope-repo';
is(
	"another repository's checkpoint is passed over",
	point({...git, checkpoints: [...git.checkpoints, checkpoint(2, 2, 'ready', repo)], checkpointScopes: [{id: SCOPE}, {id: repo, repositoryPath: '/repo'}]}, 'message-3', true),
	{id: `${SCOPE}:checkpoint-2`, restoreFiles: true},
);
is('a message no run started from is refused', point(git, 'message-9', true), {error: 'No run started from that message, so there is nothing to rewind'});

if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
