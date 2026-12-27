import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {deskOf, entryOf, isYours, toldIn, type Desk, type DeskItem, type DeskMessage, type DeskRun, type Told, type Turn} from './desk.ts';

// The desk of a thread on this machine, for the agents' tools: they answer
// each call with what is still open, so an agent never has to remember it from
// far back in a long conversation, or from before it was compacted. It is read
// from T3's own database, read-only, and put together by the function t3tui
// draws it with. T3's server would send the whole thread, which runs to 16 MB,
// for the few calls and messages needed here.
//
// These are T3's private tables, so a new T3 can move them. The tools then say
// that they can't read it (server.ts); what an agent tells you still arrives,
// since that is in the call itself.
const file = () => join(process.env['T3CODE_HOME'] ?? join(homedir(), '.t3'), 'userdata', 'statev2.sqlite');
const open = (): DatabaseSync => {
	if (!existsSync(file())) throw new Error(`no T3 database at ${file()}`);
	return new DatabaseSync(file(), {readOnly: true, timeout: 2000});
};
const rows = <T>(db: DatabaseSync, sql: string, threadId: string): T[] => (db.prepare(sql).all(threadId) as {payload: string}[]).map(r => JSON.parse(r.payload) as T);

// The thread as an agent's tools need it. `forAnother`: another agent started it
// to work for it, and reads what it says; you don't, and nobody would see its
// questions. `before`: it was forked from another, whose lists you still see on
// its desk but which aren't in this record. `saidNeeds`: the agent has said in the
// turn it is in what it needs from you. `asked`: your last message has a question
// mark in it. `answer` is what the agent has answered to it so far, and `dismissed`
// what that message says you took off the list unanswered. `turn` is the one it is in,
// or null before there is anything in it.
export type ThreadDesk = {desk: Desk; forAnother: boolean; before: boolean; saidNeeds: boolean; asked: boolean; answer: string | null; turn: Turn | null; dismissed: Told['dismissed']};
type ThreadRecord = {lineage?: {relationshipToParent?: string | null}; delegatedFrom?: unknown};
type Run = DeskRun & {userMessageId?: string | null};

export const readThread = (threadId: string): ThreadDesk => {
	const db = open();
	try {
		const [thread] = rows<ThreadRecord>(db, 'SELECT payload_json AS payload FROM orchestration_v2_projection_threads WHERE thread_id = ?', threadId);
		if (!thread) throw new Error(`T3 has no thread ${threadId}`);
		const runs = rows<Run>(db, 'SELECT payload_json AS payload FROM orchestration_v2_projection_runs WHERE thread_id = ? ORDER BY ordinal', threadId);
		const items = rows<DeskItem>(db, `SELECT payload_json AS payload FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND (type = 'user_message' OR (type = 'dynamic_tool' AND json_extract(payload_json, '$.toolName') LIKE '%t3tui%')) ORDER BY ordinal, turn_item_id`, threadId);
		const messages = rows<DeskMessage>(db, `SELECT payload_json AS payload FROM orchestration_v2_projection_messages WHERE thread_id = ? AND role = 'user' ORDER BY created_at`, threadId);
		// T3 keeps what a rewind took back, and messages of yours that are still in
		// the queue or were taken out of it, and leaves both out of the thread.
		const status = new Map(runs.map(r => [r.id, r.status]));
		const inThread = (it: DeskItem) => {
			const run = status.get(String(it['runId']));
			return run !== 'rolled_back' && !(it.type === 'user_message' && it['inputIntent'] === 'queued_turn' && (run === 'queued' || run === 'cancelled'));
		};
		// The turn it is in, with nothing of what waits behind that.
		const turn = runs.findLast(r => r.status !== 'queued' && r.status !== 'cancelled' && r.status !== 'rolled_back');
		const record = new Map(messages.map(m => [m.id, m]));
		const last = items.filter(inThread).findLast(it => it.type === 'user_message' && it.status !== 'cancelled' && isYours(it, record.get(String(it['messageId']))));
		const desk = deskOf({items: items.filter(inThread).map(item => ({item, own: true})), runs, messages});
		return {
			desk,
			turn: desk.turns.find(t => t.id === turn?.id) ?? null,
			answer: desk.turns.slice(desk.since).findLast(t => t.answered)?.line ?? null,
			dismissed: toldIn(record.get(String(last?.['messageId']))).dismissed,
			forAnother: thread.lineage?.relationshipToParent === 'subagent' || !!thread.delegatedFrom,
			before: thread.lineage?.relationshipToParent === 'fork',
			asked: String(last?.['text'] ?? '').includes('?'),
			saidNeeds: items.some(it => it['runId'] === turn?.id && entryOf(it)?.type === 'handover'),
		};
	} finally {
		db.close();
	}
};
