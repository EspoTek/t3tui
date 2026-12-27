import {deskTool} from './tools/index.ts';
import {oneMoney} from './money.ts';
import type {Entry, Measure, NeedItem} from './tools/tool.ts';
import {lastSentence, plain, tablesIn, type Table} from './words.ts';

// What a thread has put on your desk: the answer to what you last asked, what it
// needs from you, its news, what is left to do, what hasn't been tested, and its
// results. All of it is worked out
// from T3's record of the thread, by the one function below, each time that
// record changes. Nothing is kept anywhere else, so a rewind, a fork or a move
// to another machine needs no care, and the agents' tools (server.ts) read back
// exactly what you see.
//
// The agent running the thread puts it there with its tools (tools/), and nothing
// is read out of what it writes, except that a table in a reply is a result. So
// what it hasn't said isn't known, and the desk says that rather than nothing.

export type NewsKind =
	// Told with the tools.
	| 'found' | 'did' | 'decided' | 'problem' | 'result'
	// A run that failed.
	| 'failed'
	// A message it sent you with T3's own tool for that, and a page it made.
	| 'sent' | 'page'
	// A question with what you answered.
	| 'answer';
// `place` is the T3 item it is from: where it is in the conversation. `detail`
// is Markdown, and null when `text` says it all. For an answer, `text` is the
// question and `detail` what you said. `link` is what a page opens by.
export type News = {id: string; kind: NewsKind; at: number; text: string; detail: string | null; place: string; link?: string};
// The kinds that are counted as news, here and in the thread list: all but
// what you said yourself.
export const COUNTED = new Set<NewsKind>(['found', 'did', 'decided', 'problem', 'result', 'failed', 'sent', 'page']);
// Something that waits on you. `place` and `at` are where and when the agent first
// put it in these words, and `key` tells it from anything else on any desk.
export type Need = NeedItem & {key: string; place: string; at: number};
// Something to do away from this screen, for when you get to it: nothing to answer,
// and no command to run here.
export const isErrand = (n: Need) => n.kind === 'action' && n.command === null;
// A password, token or code that T3 asks you for on the agent's behalf (its
// request_secret card), while it waits. What you type goes into the prompt that
// takes the input's place, straight to T3, and never comes here. `key` is the
// card's turn item, which the prompt answers it by.
export type Secret = {key: string; label: string; reason: string; place: string; at: number};
// Whether a turn item is such a card, still waiting for you.
export const isPendingSecret = (it: {type: string; [k: string]: unknown}): boolean => it.type === 'secret_request' && it['secretStatus'] === 'pending';
export type Todo = {text: string; state: 'open' | 'doing' | 'done'};
// `before` is the rows as they were before the last change to them, when the
// columns are still the same ones; null for a result that hasn't changed.
export type Result = {id: string; place: string; at: number; title: string | null; takeaway: string | null; columns: string[]; rows: string[][]; measure: Measure | null; before: string[][] | null};
// When the agent expects to finish, and when it first said it would, since you
// last wrote to it. `over`: the run it was said in has ended, so once it is past
// it says nothing about the next.
export type Eta = {finish: number; first: number; at: number; over: boolean};
// The agent's direct answer to your last message, `asked` in its first line, until
// you write the next. `reply` is the reply that ended that turn, by its place, or
// null while the turn goes on. `filed`: it filed a result in it as well.
export type Reply = {text: string; asked: string | null; at: number; place: string; reply: string | null; filed: boolean};
export type Desk = {
	answer: Reply | null;
	// Oldest first.
	news: News[];
	needs: Need[];
	// T3's own cards that wait for a secret from you, oldest first: listed and
	// counted with what needs you, though the agent never put them there.
	secrets: Secret[];
	// Whether that list is the agent's word on its latest turn. `unsaid`: it ended
	// that turn without saying. `off`: there is nothing to say yet, or an empty list
	// would be no news (the thread is settled, or T3 itself waits on you in it).
	needsAre: 'said' | 'unsaid' | 'off';
	// Its latest reply, by its place. Null when it hasn't replied yet.
	reply: string | null;
	todo: Todo[];
	untested: string[];
	// The one that changed last comes first.
	results: Result[];
	eta: Eta | null;
	// The last thing the agent wrote in the run that is going now, until there is
	// news as new as that.
	now: {text: string; at: number; place: string} | null;
};
export const EMPTY: Desk = {answer: null, news: [], needs: [], secrets: [], needsAre: 'off', reply: null, todo: [], untested: [], results: [], eta: null, now: null};

// T3's records, as far as the desk reads them.
export type DeskItem = {id: string; type: string; status: string; startedAt: string | null; updatedAt: string; [k: string]: unknown};
export type DeskRun = {id: string; status: string};
export type DeskMessage = {id: string; createdAt?: string; createdBy?: string; context?: {records?: {kind: string; payload?: unknown}[]}; delegatedCompletion?: unknown; notification?: unknown};
export type DeskRecord = {
	// `own`: the thread's own, and not one a fork was made with. What the thread
	// it was forked from is waiting for is answered there.
	items: {item: DeskItem; own: boolean}[];
	runs: DeskRun[];
	messages: DeskMessage[];
	// How a question T3 asked on the agent's behalf was answered; null while it
	// waits, or when it never was.
	answered?: (item: DeskItem) => {question: string; answer: string}[] | null;
	// What one of T3's own tools gave you: a message, or a page you can open.
	gave?: (item: DeskItem) => {kind: 'sent' | 'page'; text: string; detail: string | null; link?: string} | null;
};

// Your answers go to the agent as a message, with a record of which needs they are
// to beside the machine it was sent from (sent-from.ts), in the context T3 keeps
// with a message.
export type Answer = {key: string; text: string};
export const answersOf = (m: DeskMessage | undefined): Answer[] => {
	const payload = m?.context?.records?.find(r => r.kind === 't3tui')?.payload as {answers?: Answer[]} | undefined;
	return payload?.answers ?? [];
};

// Whether you wrote a message yourself: T3's own follow-ups and another agent's
// messages are user messages too.
export const isYours = (it: DeskItem, m: DeskMessage | undefined): boolean => (it['createdBy'] ?? m?.createdBy ?? 'user') === 'user' && m?.delegatedCompletion === undefined && m?.notification === undefined;

const RUNNING = new Set(['preparing', 'starting', 'running', 'waiting']);
const time = (it: DeskItem) => Date.parse(it.startedAt ?? it.updatedAt);
const same = (a: string[][], b: string[][]) => a.length === b.length && a.every((r, i) => r.length === b[i]!.length && r.every((x, j) => x === b[i]![j]));

// What each item comes to is remembered against the item, which T3's records
// keep the same object for until it changes (see `kept` in backend.ts).
const entries = new WeakMap<DeskItem, Entry | null>();
export const entryOf = (it: DeskItem): Entry | null => {
	if (it.type !== 'dynamic_tool') return null;
	let entry = entries.get(it);
	if (entry === undefined) {
		// A subagent's calls are its own business, and a refused or failed one
		// never reached you. One still running counts: an agent that calls several
		// tools at once has them all marked so until the slowest ends.
		const theirs = it['parentItemId'] == null && it.status !== 'failed' && it.status !== 'cancelled';
		entry = (theirs && deskTool(String(it['toolName'] ?? ''))?.entry(it['input'])) || null;
		entries.set(it, entry);
	}
	return entry;
};
type Written = {lately: string; tables: Table[]};
const written = new WeakMap<DeskItem, Written>();
const read = (it: DeskItem): Written => {
	let w = written.get(it);
	if (!w) {
		const text = String(it['text'] ?? '');
		written.set(it, (w = {lately: lastSentence(text), tables: text.includes('|') ? tablesIn(text).filter(t => t.columns.length > 1 && t.rows.length > 0) : []}));
	}
	return w;
};

export const deskOf = ({items, runs, messages, answered = () => null, gave = () => null}: DeskRecord): Desk => {
	const messageById = new Map(messages.map(m => [m.id, m]));
	const statusOf = new Map(runs.map(r => [r.id, r.status]));
	// What each run wrote last, and which runs filed results or said what they need
	// themselves.
	const last = new Map<string, DeskItem>();
	const filed = new Set<string>();
	const said = new Set<string>();
	for (const {item: it} of items) {
		const run = String(it['runId']);
		if (it.type === 'assistant_message' && String(it['text'] ?? '').trim()) last.set(run, it);
		const type = entryOf(it)?.type;
		if (type === 'result') filed.add(run);
		if (type === 'needs') said.add(run);
	}

	const news: News[] = [];
	let needs: Need[] = [];
	const secrets: Secret[] = [];
	let asked: string | null = null;
	let answer = null as Reply | null;
	const results = new Map<string, Result>();
	let todo: Todo[] = [];
	let untested: string[] = [];
	let eta = null as Eta | null;
	const file = (key: string, r: Omit<Result, 'before'>) => {
		const old = results.get(key);
		const before = !old || old.columns.join('\n') !== r.columns.join('\n') ? null : same(old.rows, r.rows) ? old.before : old.rows;
		// Taken out first, so that the one that changed last is the last one in.
		results.delete(key);
		results.set(key, {...r, before});
	};

	for (const {item: it, own} of items) {
		const at = time(it);
		const run = String(it['runId']);
		// A fork has what it was made with, but not the runs, which had ended.
		const status = statusOf.get(run) ?? (own ? undefined : 'completed');
		const add = (kind: NewsKind, text: string, detail: string | null) => text && news.push({id: it.id, kind, at, text, detail, place: it.id});
		if (it.type === 'user_message') {
			const m = messageById.get(String(it['messageId']));
			// The answer to a question T3 asked is with that question.
			if (String(it['messageId']).startsWith('async-answer:') || !isYours(it, m)) continue;
			eta = null;
			// One T3 couldn't get to the agent before the turn was stopped answers
			// nothing, and T3 says so in the thread.
			if (it.status === 'cancelled') continue;
			asked = plain(String(it['text'] ?? '')) || null;
			answer = null;
			for (const [n, given] of answersOf(m).entries()) {
				const need = needs.find(x => x.key === given.key);
				if (!need) continue;
				needs = needs.filter(x => x !== need);
				news.push({id: `${it.id}:${n}`, kind: 'answer', at, text: need.text, detail: given.text, place: it.id});
			}
			continue;
		}
		if (it.type === 'assistant_message') {
			const {tables} = read(it);
			// An agent that filed its results repeats them in its reply.
			if (!filed.has(run)) tables.forEach((t, n) => {
				// One with the name and the columns of an earlier one is that one, newer.
				const key = t.title === null || tables.some((o, i) => i < n && o.title === t.title) ? `reply:${it.id}:${n}` : `reply:${t.title.toLowerCase()}\n${t.columns.join('\n')}`;
				file(key, {id: key, place: it.id, at, title: t.title, takeaway: null, columns: t.columns.map(oneMoney), rows: t.rows.map(r => r.map(oneMoney)), measure: null});
			});
			continue;
		}
		if (it.type === 'user_input_request') {
			for (const [n, a] of (answered(it) ?? []).entries()) news.push({id: `${it.id}:${n}`, kind: 'answer', at, text: a.question, detail: a.answer, place: it.id});
			continue;
		}
		if (isPendingSecret(it)) {
			// One a fork was made with is answered in the thread that asked.
			if (own) secrets.push({key: it.id, label: String(it['label']), reason: String(it['reason']), place: it.id, at});
			continue;
		}
		if (it.type === 'error' && it.status === 'failed') {
			add('failed', String((it['failure'] as {message?: string} | undefined)?.message ?? ''), null);
			continue;
		}
		const given = gave(it);
		if (given) {
			// A page made again takes the place of the one before.
			const old = given.kind === 'page' ? news.findIndex(x => x.kind === 'page' && x.text === given.text) : -1;
			if (old !== -1) news.splice(old, 1);
			news.push({id: it.id, at, place: it.id, ...given});
			continue;
		}
		const entry = entryOf(it);
		if (!entry) continue;
		switch (entry.type) {
			case 'needs':
				// One that stays in the same words is the same one, asked when it first was;
				// what you answered and the agent still lists is asked again.
				if (!own) break;
				if (entry.answer !== null) answer = {text: entry.answer, asked, at, place: it.id, reply: status === 'completed' ? (last.get(run)?.id ?? null) : null, filed: filed.has(run)};
				needs = entry.items.map((x, n) => needs.find(o => o.id === x.id && o.text === x.text) ?? {...x, key: `${it.id}:${n}`, place: placeOf(it.id, n), at}).map((o, n) => ({...o, ...entry.items[n]!}));
				break;
			case 'news':
				for (const [n, x] of entry.items.entries()) news.push({id: placeOf(it.id, n), kind: x.kind, at, text: x.text, detail: x.detail, place: placeOf(it.id, n)});
				break;
			case 'lists':
				if (entry.todo) todo = entry.todo;
				if (entry.untested) untested = entry.untested;
				if (entry.minutesLeft !== null) eta = entry.minutesLeft === 0 ? null : {finish: at + entry.minutesLeft * 60_000, first: eta?.first ?? at + entry.minutesLeft * 60_000, at, over: !RUNNING.has(status ?? '')};
				break;
			case 'result': {
				file(`tool:${entry.id}`, {...entry, id: `tool:${entry.id}`, place: it.id, at});
				// One line for a result, at the place it last changed.
				const line = news.findIndex(x => x.kind === 'result' && x.id === `tool:${entry.id}`);
				if (line !== -1) news.splice(line, 1);
				news.push({id: `tool:${entry.id}`, kind: 'result', at, text: entry.takeaway ?? entry.title, detail: null, place: it.id});
			}
		}
	}
	const going = runs.filter(r => RUNNING.has(r.status)).map(r => last.get(r.id)).filter(it => it !== undefined).at(-1);
	const newest = news.reduce((t, x) => Math.max(t, x.at), 0);
	// The turn that counts is the last one that ended in a reply, or one since that
	// has said it already.
	const turn = runs.filter(r => said.has(r.id) || (r.status === 'completed' && last.has(r.id))).at(-1);
	const reply = runs.filter(r => r.status === 'completed').map(r => last.get(r.id)).filter(it => it !== undefined).at(-1);
	return {
		answer,
		news,
		needs,
		secrets,
		needsAre: turn === undefined ? 'off' : said.has(turn.id) ? 'said' : 'unsaid',
		reply: reply?.id ?? null,
		todo,
		untested,
		results: [...results.values()].reverse(),
		eta,
		now: going && time(going) > newest ? {text: read(going).lately, at: time(going), place: going.id} : null,
	};
};
// Where in the conversation the nth thing of a call is: a call puts one line there
// for each (backend.ts).
export const placeOf = (item: string, n: number): string => (n === 0 ? item : `${item}:${n}`);
