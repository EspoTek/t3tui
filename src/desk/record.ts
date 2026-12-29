import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// What the agents' tools look up of their thread in T3's own database, read-only. These are T3's private tables, so a new T3 can move them; the tools then
// say that they couldn't look (offer.ts), and what an agent tells you still arrives,
// since that is in the call itself.
const file = () => join(process.env['T3CODE_HOME'] ?? join(homedir(), '.t3'), 'userdata', 'statev2.sqlite');
type ThreadRecord = {lineage?: {relationshipToParent?: string | null}; delegatedFrom?: unknown};

const read = <T>(from: (db: DatabaseSync) => T): T => {
	if (!existsSync(file())) throw new Error(`no T3 database at ${file()}`);
	const db = new DatabaseSync(file(), {readOnly: true, timeout: 2000});
	try {
		return from(db);
	} finally {
		db.close();
	}
};

// Whether another agent started a thread to work for it: then that agent reads what it
// says, and you don't.
export const worksForAnother = (threadId: string): boolean =>
	read(db => {
		const row = db.prepare('SELECT payload_json AS payload FROM orchestration_v2_projection_threads WHERE thread_id = ?').get(threadId) as {payload: string} | undefined;
		if (!row) throw new Error(`T3 has no thread ${threadId}`);
		const thread = JSON.parse(row.payload) as ThreadRecord;
		return thread.lineage?.relationshipToParent === 'subagent' || !!thread.delegatedFrom;
	});

// Its agent's calls to these tools, oldest first.
export const deskCalls = (threadId: string): {toolName: string; input: unknown}[] =>
	read(db =>
		(
			db
				.prepare("SELECT payload_json AS payload FROM orchestration_v2_projection_turn_items WHERE thread_id = ? AND type = 'dynamic_tool' AND json_extract(payload_json, '$.toolName') LIKE '%t3tui%' ORDER BY ordinal, turn_item_id")
				.all(threadId) as {payload: string}[]
		).map(r => JSON.parse(r.payload) as {toolName: string; input: unknown}),
	);
