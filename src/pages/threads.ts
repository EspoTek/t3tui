// What the page writer reads of this machine's threads, from T3's own database,
// read-only: which of them have a turn that has ended and no page for it yet, and what
// was said in one. T3's server would send a thread whole, which runs to 16 MB, for the
// few messages needed here. These are T3's private tables, so a new T3 can move them;
// the writer then stops and says so (writer.ts).
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {LogCall} from './work.ts';
import {entryOf, isYours, type DeskItem, type DeskMessage} from '../desk/desk.ts';

const P = 'orchestration_v2_projection_';
export const openRecord = (): DatabaseSync => {
	const file = join(process.env['T3CODE_HOME'] ?? join(homedir(), '.t3'), 'userdata', 'statev2.sqlite');
	if (!existsSync(file)) throw new Error(`no T3 database at ${file}`);
	return new DatabaseSync(file, {readOnly: true, timeout: 5000});
};

// A thread and the last turn in it. `ended` is null while that goes on, and when it was
// stopped or failed, which leaves nothing to write a page from. `byYou`: you started that
// turn, and may be waiting for what it says.
export type Last = {thread: string; title: string; run: string; ended: number | null; byYou: boolean};
type Row = {thread: string; title: string; run: string; status: string; ended: string | null; author: string | null};
// Every thread that isn't put away, with its last turn. A thread one agent started to work for another is that agent's to read, and a side
// chat is yours to read as it comes. A task delegated from another machine is in your
// thread list once you have written in it (`listed` in backend.ts).
export const lastTurns = (db: DatabaseSync): Last[] =>
	(
		db
			.prepare(
				`SELECT t.thread_id AS thread, t.title AS title, r.run_id AS run, r.status AS status, r.completed_at AS ended,
				 (SELECT json_extract(m.payload_json, '$.createdBy') FROM ${P}messages m WHERE m.message_id = json_extract(r.payload_json, '$.userMessageId')) AS author
				 FROM ${P}threads t JOIN ${P}runs r ON r.thread_id = t.thread_id
				 AND r.ordinal = (SELECT max(ordinal) FROM ${P}runs WHERE thread_id = t.thread_id AND status NOT IN ('rolled_back', 'cancelled'))
				 WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
				 AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'
				 AND (json_extract(t.payload_json, '$.settledAt') IS NULL OR json_extract(t.payload_json, '$.settledOverride') IS 'active')
				 AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
				 AND json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1
				 AND (json_extract(t.payload_json, '$.delegatedFrom') IS NULL OR EXISTS (SELECT 1 FROM ${P}messages m WHERE m.thread_id = t.thread_id AND m.role = 'user' AND json_extract(m.payload_json, '$.createdBy') = 'user'))`,
			)
			.all() as Row[]
	).map(r => ({thread: r.thread, title: r.title, run: r.run, ended: r.status === 'completed' && r.ended !== null ? Date.parse(r.ended) : null, byYou: r.author === 'user'}));
// Whether T3 still has a thread, for the pages of ones that are gone.
export const threadsLeft = (db: DatabaseSync): Set<string> => new Set((db.prepare(`SELECT thread_id AS id FROM ${P}threads WHERE deleted_at IS NULL`).all() as {id: string}[]).map(r => r.id));

// A turn as it was said. `by` is who began it, and `said` what came between: what you or
// another agent wrote meanwhile, what the agent noted and told you as it went, what it
// asked, and what you answered.
export type Voice = 'you' | 'other' | 'agent' | 'news' | 'ask' | 'answered' | 'withdrew';
export type Told = {who: Voice; at: number; text: string};
// `nr` is which turn of the thread it is, from 1, and `logged` what the agent put in the
// log itself.
export type SaidTurn = {run: string; nr: number; start: number; end: number; said: Told[]; reply: string; logged: LogCall[]};
type Run = {id: string; status: string; requestedAt: string; completedAt: string | null};
type Asked = {id: string; question: string};
const rows = <T>(db: DatabaseSync, sql: string, ...with_: string[]): T[] => (db.prepare(sql).all(...with_) as {payload: string}[]).map(r => JSON.parse(r.payload) as T);

const endOf = (r: Run) => Date.parse(r.completedAt ?? r.requestedAt);
const runsUpTo = (db: DatabaseSync, thread: string, run: string): Run[] => {
	const runs = rows<Run>(db, `SELECT payload_json AS payload FROM ${P}runs WHERE thread_id = ? AND status NOT IN ('rolled_back', 'cancelled', 'queued') ORDER BY ordinal`, thread);
	const last = runs.findIndex(r => r.id === run);
	if (last === -1) throw new Error(`T3 no longer has the turn ${run}`);
	return runs.slice(0, last + 1);
};
// When each turn up to and with `run` ended, oldest first, without what was said in it.
export const endsUpTo = (db: DatabaseSync, thread: string, run: string): {run: string; end: number}[] => runsUpTo(db, thread, run).map(r => ({run: r.id, end: endOf(r)}));

// The turns up to and with `run`, oldest first; at most `most` of them.
export const turnsUpTo = (db: DatabaseSync, thread: string, run: string, most: number): SaidTurn[] => {
	const runs = runsUpTo(db, thread, run);
	const from = Math.max(0, runs.length - most);
	const messages = new Map(rows<DeskMessage>(db, `SELECT payload_json AS payload FROM ${P}messages WHERE thread_id = ? AND role = 'user'`, thread).map(m => [m.id, m]));
	return runs.slice(from).map((r, i) => {
		const items = rows<DeskItem>(
			db,
			`SELECT payload_json AS payload FROM ${P}turn_items WHERE run_id = ? AND thread_id = ? AND (type IN ('user_message', 'assistant_message', 'user_input_request')
			 OR (type = 'dynamic_tool' AND (json_extract(payload_json, '$.toolName') LIKE '%t3tui%' OR json_extract(payload_json, '$.toolName') LIKE '%send_to_user'))) ORDER BY ordinal, turn_item_id`,
			r.id,
			thread,
		).filter(it => it['parentItemId'] == null && it.status !== 'cancelled');
		const reply = items.findLast(it => it.type === 'assistant_message' && String(it['text'] ?? '').trim());
		const asked = new Map(items.flatMap((it): [string, string][] => {
			const entry = entryOf(it);
			return entry?.type === 'ask' ? [[entry.need.id, entry.need.text]] : [];
		}));
		const said = items.flatMap((it): Told[] => {
			if (it === reply) return [];
			const at = Date.parse(it.startedAt ?? it.updatedAt);
			const text = String(it['text'] ?? '').trim();
			if (it.type === 'user_message') return text ? [{who: isYours(it, messages.get(String(it['messageId']))) ? 'you' : 'other', at, text}] : [];
			if (it.type === 'assistant_message') return text ? [{who: 'agent', at, text}] : [];
			if (it.type === 'user_input_request') {
				const given = (it['questionAnswer'] as {answers?: Record<string, unknown>} | undefined)?.answers ?? {};
				return ((it['questions'] ?? []) as Asked[]).flatMap((q): Told[] => [{who: 'ask', at, text: q.question}, ...(q.id in given ? [{who: 'answered' as const, at, text: [given[q.id]].flat().join(', ')}] : [])]);
			}
			const message = (it['input'] as {message?: unknown} | null)?.message;
			if (/send_to_user$/.test(String(it['toolName']))) return typeof message === 'string' ? [{who: 'news', at, text: message}] : [];
			const entry = entryOf(it);
			if (entry?.type === 'withdraw') return [{who: 'withdrew', at, text: `${asked.get(entry.id) ?? entry.id}: ${entry.because}`}];
			if (entry?.type === 'news') return [{who: 'news', at, text: entry.text}];
			if (entry?.type === 'ask') return [{who: 'ask', at, text: [entry.need.text, entry.need.why, ...entry.need.options.map(o => `- ${o.label}${o.detail ? `: ${o.detail}` : ''}`)].filter(Boolean).join('\n')}];
			return [];
		});
		const logged = items.flatMap((it): LogCall[] => {
			const entry = entryOf(it);
			return entry?.type === 'jobs' || entry?.type === 'tries' ? [{run: r.id, at: Date.parse(it.startedAt ?? it.updatedAt), ...entry}] : [];
		});
		return {run: r.id, nr: from + i + 1, start: Date.parse(r.requestedAt), end: endOf(r), said, reply: String(reply?.['text'] ?? '').trim(), logged};
	});
};

// The threads that were launched from a thread, with what you wrote in each, oldest first.
// Each has a page of its own and asks you there what it needs to know. The agent that
// launched them hears from T3 when the first turn of one ends and never after that, so it
// doesn't know what you answered. One on another machine is in that machine's record and
// not here.
export type Launched = {title: string; said: Told[]};
const LAUNCHED_TURNS = 20;
export const launchedFrom = (db: DatabaseSync, thread: string): Launched[] =>
	(
		db
			.prepare(
				`SELECT t.thread_id AS id, t.title AS title, r.run_id AS run FROM ${P}threads t JOIN ${P}runs r ON r.thread_id = t.thread_id
				 AND r.ordinal = (SELECT max(ordinal) FROM ${P}runs WHERE thread_id = t.thread_id AND status NOT IN ('rolled_back', 'cancelled', 'queued'))
				 WHERE t.deleted_at IS NULL AND json_extract(t.payload_json, '$.launchedFrom.threadId') = ?`,
			)
			.all(thread) as {id: string; title: string; run: string}[]
	).map(t => ({
		title: t.title,
		said: turnsUpTo(db, t.id, t.run, LAUNCHED_TURNS).flatMap(turn => turn.said.filter((x, i, all) => x.who === 'you' || x.who === 'answered' || (x.who === 'ask' && all[i + 1]?.who === 'answered'))),
	}));
