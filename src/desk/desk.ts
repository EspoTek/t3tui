import {createHash} from 'node:crypto';
import {deskTool} from './tools/index.ts';
import type {Body, Correction, Entry, NeedItem} from './tools/tool.ts';
import {CONTINUE_TEXT} from '../ui/model.ts';
import {headline, lastSentence, plain} from './words.ts';

// What a thread has for you, as an inbox: each turn of its agent is one message
// to you, which holds its reply, what it told you on the way, the results it filed
// and what it asked. Above them is what still waits on you, and below what is left
// to do and what hasn't been tested. All of it is worked out from T3's record of
// the thread, by the one function below, each time that record changes. Nothing is
// kept anywhere else, so a rewind, a fork or a move to another machine needs no
// care, and the agents' tools (server.ts) read back exactly what you see.
//
// A reply is a message whatever its agent did with the tools (tools/), so a thread
// whose agent has none, or forgets them, has its inbox all the same. The tools are
// for what a reply can't do: tell you something while the work goes on, say what
// waits on you, and keep a table up to date. No other model reads or sums up what
// an agent writes.
//
// What an agent tells you while it works is a guess at what will matter. When it
// hands a turn over it says, with hindsight, what still does, and that takes the
// place of the rest.

export type NoteKind =
	// Told with the tools.
	| 'found' | 'did' | 'decided' | 'problem'
	// What is true instead of something it told you before.
	| 'correction'
	// A run that failed.
	| 'failed'
	// A message it sent you with T3's own tool for that, and a page it made.
	| 'sent' | 'page';
// Something it told you in a turn, on one line. `place` is the T3 item it is from:
// where it is in the conversation. `detail` is Markdown, and null when `text` says
// it all. `link` is what a page opens by.
// `takenBack`: its agent has since said that it isn't true, and what is, if it said.
export type Note = {id: string; kind: NoteKind; at: number; text: string; detail: string | null; place: string; takenBack: TakenBack; link?: string};
export type TakenBack = {now: string | null} | null;
// Something that waits on you. `turn`, `place` and `at` are where and when the
// agent first put it in these words, and `key` tells it from anything else on any
// desk.
export type Need = NeedItem & {key: string; turn: string; place: string; at: number};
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
// Something the agent made to be looked at, as it is now. `turn` is the one it last
// changed in. `up`: it is still right and useful, as its agent said when it last
// handed over. `before` is the rows of a table as they were before the last change to
// them, when its columns are still the same ones; null for one that hasn't changed.
export type Result = {id: string; turn: string; place: string; at: number; title: string; takeaway: string | null; body: Body; up: boolean; before: string[][] | null};
// When the agent expects to finish, and when it first said it would, since you
// last wrote to it. `over`: the run it was said in has ended, so once it is past
// it says nothing about the next.
export type Eta = {finish: number; first: number; at: number; over: boolean};
// One turn of the agent, as the message it is to you.
export type Turn = {
	// T3's run.
	id: string;
	// When it was last heard from in it.
	at: number;
	// What you wrote in it, in plain words, and when you last did; null when the agent
	// went on by itself, as it does when something it left running has finished.
	yours: {text: string; at: number; place: string} | null;
	// What it comes to, for a line of the list: the answer the agent gave with its
	// tool, or else the first sentence of its reply. Null until there is either.
	line: string | null;
	// Whether that is the agent's own answer.
	answered: boolean;
	// Whether its agent has taken that back since, as of a note.
	takenBack: TakenBack;
	// The reply that ended it, whole. Null while it goes on, and when it was stopped
	// or failed.
	reply: {text: string; at: number; place: string} | null;
	going: boolean;
	// Oldest first.
	notes: Note[];
	// Those that last changed in it.
	results: Result[];
	// What it asked that you have answered.
	asked: {question: string; answer: string}[];
};
export type Desk = {
	// Oldest first. Only the ones with something in them for you.
	turns: Turn[];
	// Where in `turns` your last message is: from there on it is news.
	since: number;
	needs: Need[];
	// What waited on you when you last wrote something of your own, and its agent
	// hasn't listed again since. What you wrote may well have settled it, and only
	// the agent can tell, so it no longer counts as waiting.
	passed: Need[];
	// T3's own cards that wait for a secret from you, oldest first: listed and
	// counted with what needs you, though the agent never put them there.
	secrets: Secret[];
	// Whether that list is the agent's word on its latest turn. `unsaid`: it ended
	// that turn without saying. `off`: there is nothing to say yet, or an empty list
	// would be no news (the thread is settled, or T3 itself waits on you in it).
	needsAre: 'said' | 'unsaid' | 'off';
	todo: Todo[];
	untested: string[];
	// All the agent has shown you. The one that changed last comes first.
	results: Result[];
	eta: Eta | null;
	// The last thing the agent wrote in the run that is going now, until there is
	// news as new as that.
	now: {text: string; at: number; place: string} | null;
};
export const EMPTY: Desk = {turns: [], since: 0, needs: [], passed: [], secrets: [], needsAre: 'off', todo: [], untested: [], results: [], eta: null, now: null};
// Its latest message with a reply in it, or an answer.
export const latestOf = (d: Pick<Desk, 'turns'>): Turn | null => d.turns.findLast(t => t.line !== null) ?? null;
// When you last wrote in the thread, or 0.
export const wroteAt = (d: Pick<Desk, 'turns'>): number => d.turns.findLast(t => t.yours !== null)?.yours?.at ?? 0;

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
// with a message. What you dismissed since the message before goes in it too, so
// that the agent hears of it without a turn of its own.
export type Answer = {key: string; text: string};
export type Told = {answers: Answer[]; dismissed: {id: string; text: string}[]};
export const toldIn = (m: DeskMessage | undefined): Told => {
	const payload = m?.context?.records?.find(r => r.kind === 't3tui')?.payload as Partial<Told> | undefined;
	return {answers: payload?.answers ?? [], dismissed: payload?.dismissed ?? []};
};

// Something you dismissed without answering it (deskStore.ts). It stays away while
// its agent lists it in the same words, and in any words until you next write.
export type Dismissed = {id: string; text: string; at: number};
export const withoutDismissed = (d: Desk, all: Dismissed[]): Desk => {
	const wrote = wroteAt(d);
	const left = (list: Need[]) => list.filter(n => !all.some(x => x.id === n.id && (x.text === n.text || wrote < x.at)));
	const [needs, passed] = [left(d.needs), left(d.passed)];
	return needs.length === d.needs.length && passed.length === d.passed.length ? d : {...d, needs, passed};
};

// Whether you wrote a message yourself: T3's own follow-ups and another agent's
// messages are user messages too.
export const isYours = (it: DeskItem, m: DeskMessage | undefined): boolean => (it['createdBy'] ?? m?.createdBy ?? 'user') === 'user' && m?.delegatedCompletion === undefined && m?.notification === undefined;

// A command to the agent's program, or t3tui's own word for picking a turn up again:
// a message from you with nothing in it for the agent, so it settles nothing.
export const saysNothing = (text: string): boolean => text.trim() === CONTINUE_TEXT || /^\/[\w:-]+$/.test(text.trim());

const RUNNING = new Set(['preparing', 'starting', 'running', 'waiting']);
const time = (it: DeskItem) => Date.parse(it.startedAt ?? it.updatedAt);
const same = (a: string[][], b: string[][]) => a.length === b.length && a.every((r, i) => r.length === b[i]!.length && r.every((x, j) => x === b[i]![j]));

// The short code an agent names something it told you by, to take it back or replace
// it. It is worked out from where that is in T3's record, so that the tools, which read
// less of the record, come to the same one.
export const codeOf = (id: string): string => createHash('sha1').update(id).digest('hex').slice(0, 4);
export const answerCode = (t: Pick<Turn, 'id'>): string => codeOf(`${t.id}:answer`);
// Whether that is what an agent means: by its code, or by how it begins, which is how
// Codex names it.
const BEGINS = 12;
export const means = (of: string, code: string, line: string): boolean => of === code || (of.length >= BEGINS && line.toLowerCase().startsWith(of.replace(/[…. ]+$/, '')));

// What each item comes to is remembered against the item, which T3's records
// keep the same object for until it changes (see `kept` in backend.ts).
const entries = new WeakMap<DeskItem, Entry | null>();
export const entryOf = (it: DeskItem): Entry | null => {
	if (it.type !== 'dynamic_tool') return null;
	let entry = entries.get(it);
	if (entry === undefined) {
		// A subagent's calls are its own business. One still running counts: an agent
		// that calls several tools at once has them all marked so until the slowest ends.
		// So does one that failed on its way, since T3 has all that was in it: 37 of 229
		// calls in one afternoon failed because the tools' program had gone (27 Dec 2026).
		// Only one the tools sent back is left out, which is told by asking them again.
		const tool = it['parentItemId'] == null && it.status !== 'cancelled' ? deskTool(String(it['toolName'] ?? '')) : undefined;
		const sentBack = it.status === 'failed' && (tool?.check?.(it['input']) ?? null) !== null;
		entry = (!sentBack && tool?.entry(it['input'])) || null;
		entries.set(it, entry);
	}
	return entry;
};
type Written = {first: string; lately: string};
const written = new WeakMap<DeskItem, Written>();
const read = (it: DeskItem): Written => {
	let w = written.get(it);
	if (!w) {
		const text = String(it['text'] ?? '');
		written.set(it, (w = {first: headline(text), lately: lastSentence(text)}));
	}
	return w;
};

export const deskOf = ({items, runs, messages, answered = () => null, gave = () => null}: DeskRecord): Desk => {
	const messageById = new Map(messages.map(m => [m.id, m]));
	const statusOf = new Map(runs.map(r => [r.id, r.status]));
	// In T3's order, which is that of the first thing in each.
	const turns = new Map<string, Turn>();
	const turnOf = (id: string): Turn => turns.get(id)!;
	for (const {item} of items) {
		const id = String(item['runId']);
		if (!turns.has(id)) turns.set(id, {id, at: 0, yours: null, line: null, answered: false, takenBack: null, reply: null, going: RUNNING.has(statusOf.get(id) ?? ''), notes: [], results: [], asked: []});
	}
	// What each run wrote last, and which said what they need.
	const last = new Map<string, DeskItem>();
	const said = new Set<string>();
	// What each handed over that you should still know.
	const known = new Map<string, Note[]>();
	const corrections = new Map<string, (Correction & {id: string; at: number})[]>();
	let yours: Turn | null = null;
	let needs: Need[] = [];
	let passed: Need[] = [];
	const secrets: Secret[] = [];
	const results = new Map<string, Result>();
	let todo: Todo[] = [];
	let untested: string[] = [];
	let eta = null as Eta | null;

	for (const {item: it, own} of items) {
		const at = time(it);
		const run = String(it['runId']);
		const turn = turnOf(run);
		// Told twice in a turn, as when a call failed and was made again: once, the
		// way it was told last. A page made again takes the place of the one before.
		const add = (note: Omit<Note, 'takenBack'>) => (turn.notes = [...turn.notes.filter(n => n.text !== note.text || n.kind !== note.kind), {...note, takenBack: null}]);
		if (it.type === 'user_message') {
			const m = messageById.get(String(it['messageId']));
			// The answer to a question T3 asked is with that question.
			if (String(it['messageId']).startsWith('async-answer:') || !isYours(it, m)) continue;
			eta = null;
			// One T3 couldn't get to the agent before the turn was stopped answers
			// nothing, and T3 says so in the thread.
			if (it.status === 'cancelled' || saysNothing(String(it['text'] ?? ''))) continue;
			const {answers} = toldIn(m);
			yours = turn;
			const wrote = answers.length ? answers.map(a => plain(a.text)).join(' · ') : plain(String(it['text'] ?? ''));
			turn.yours = {text: turn.yours ? `${turn.yours.text} · ${wrote}` : wrote, at, place: it.id};
			// Answers are to what they name, and leave the rest waiting. Anything else you
			// write may be about any of it, or mean you have moved on.
			if (!answers.length) {
				passed = [...passed, ...needs];
				needs = [];
			}
			for (const given of answers) {
				const need = [...needs, ...passed].find(x => x.key === given.key);
				if (!need) continue;
				needs = needs.filter(x => x !== need);
				passed = passed.filter(x => x !== need);
				turnOf(need.turn).asked.push({question: need.text, answer: given.text});
			}
			continue;
		}
		if (it.type === 'assistant_message') {
			if (String(it['text'] ?? '').trim()) last.set(run, it);
			continue;
		}
		if (it.type === 'user_input_request') {
			turn.asked.push(...(answered(it) ?? []));
			continue;
		}
		if (isPendingSecret(it)) {
			// One a fork was made with is answered in the thread that asked.
			if (own) secrets.push({key: it.id, label: String(it['label']), reason: String(it['reason']), place: it.id, at});
			continue;
		}
		if (it.type === 'error' && it.status === 'failed') {
			const text = String((it['failure'] as {message?: string} | undefined)?.message ?? '');
			if (text) add({id: it.id, kind: 'failed', at, text, detail: null, place: it.id});
			continue;
		}
		const given = gave(it);
		if (given) {
			add({id: it.id, at, place: it.id, ...given});
			continue;
		}
		const entry = entryOf(it);
		if (!entry) continue;
		switch (entry.type) {
			case 'handover': {
				said.add(run);
				// What it doesn't name of what it showed before is over.
				if (entry.keep !== null) for (const [id, r] of results) if (r.turn !== run) results.set(id, {...r, up: entry.keep.includes(id)});
				if (entry.untested !== null) untested = entry.untested;
				if (entry.ahead !== null) todo = entry.ahead.map(text => ({text, state: 'open'}));
				if (entry.know !== null) {
					eta = null;
					known.set(run, entry.know.map((x, n) => ({id: `${it.id}:know:${n}`, kind: x.kind, at, text: x.text, detail: x.detail, place: it.id, takenBack: null})));
				}
				corrections.set(run, entry.corrections.map(x => ({...x, id: it.id, at})));
				if (!own) break;
				if (entry.answer !== null) Object.assign(turn, {line: plain(entry.answer), answered: true});
				// One that stays in the same words is the same one, asked when it first was;
				// what you answered and the agent still lists is asked again.
				const before = [...needs, ...passed];
				needs = entry.needs.map((x, n) => ({...(before.find(o => o.id === x.id && o.text === x.text) ?? {key: `${it.id}:${n}`, turn: run, place: placeOf(it.id, n), at}), ...x}));
				passed = [];
				break;
			}
			case 'ask':
				if (!own) break;
				// First, since it is what holds the work up.
				needs = [{...entry.need, key: `${it.id}:0`, turn: run, place: it.id, at}, ...needs.filter(n => n.id !== entry.need.id)];
				passed = passed.filter(n => n.id !== entry.need.id);
				break;
			case 'news':
				if (entry.insteadOf !== null) turn.notes = turn.notes.filter(n => !means(entry.insteadOf!, codeOf(n.id), n.text));
				for (const [n, x] of entry.items.entries()) add({id: placeOf(it.id, n), kind: x.kind, at, text: x.text, detail: x.detail, place: placeOf(it.id, n)});
				break;
			case 'lists':
				if (entry.todo) todo = entry.todo;
				if (entry.untested) untested = entry.untested;
				if (entry.minutesLeft !== null) eta = entry.minutesLeft === 0 ? null : {finish: at + entry.minutesLeft * 60_000, first: eta?.first ?? at + entry.minutesLeft * 60_000, at, over: !turn.going};
				break;
			case 'show': {
				const old = results.get(entry.id);
				const [was, is] = [old?.body, entry.body];
				const before = was?.form !== 'table' || is.form !== 'table' || was.columns.join('\n') !== is.columns.join('\n') ? null : same(was.rows, is.rows) ? old!.before : was.rows;
				const {type: _, ...shown} = entry;
				// Taken out first, so that the one that changed last is the last one in.
				results.delete(entry.id);
				results.set(entry.id, {...shown, turn: run, place: it.id, at, up: true, before});
			}
		}
	}

	for (const [id, it] of last) {
		// A fork has what it was made with, but not the runs, which had ended.
		if ((statusOf.get(id) ?? 'completed') !== 'completed') continue;
		const t = turnOf(id);
		t.reply = {text: String(it['text']), at: time(it), place: it.id};
		t.line ??= read(it).first || null;
	}
	for (const r of results.values()) turnOf(r.turn).results.push(r);
	// Once a turn is over, what it handed over takes the place of what its agent said
	// on the way. What T3 itself has of it, a failure or a message it sent you, stays.
	const TOLD = new Set<NoteKind>(['found', 'did', 'decided', 'problem']);
	for (const [id, know] of known) {
		const t = turnOf(id);
		if (!t.going) t.notes = [...t.notes.filter(n => !TOLD.has(n.kind)), ...know];
	}
	// What was taken back says so where it was said, and what is true is news.
	for (const [id, list] of corrections)
		for (const [n, {of, now, id: item, at}] of list.entries()) {
			const about = [...turns.values()].filter(t => t.id !== id);
			const turn = about.findLast(t => t.line !== null && means(of, answerCode(t), t.line));
			const note = about.flatMap(t => t.notes).findLast(x => means(of, codeOf(x.id), x.text));
			if (turn) turn.takenBack = {now};
			if (note) note.takenBack = {now};
			const was = turn?.line ?? note?.text;
			// One that names nothing it told you is still something it wants you to know.
			if (now !== null) turnOf(id).notes.push({id: `${item}:correction:${n}`, kind: 'correction', at, text: now, detail: was === undefined ? null : `Before: ~~${was}~~`, place: item, takenBack: null});
		}
	for (const t of turns.values()) t.at = t.reply?.at ?? Math.max(t.yours?.at ?? 0, ...t.notes.map(n => n.at), ...t.results.map(r => r.at));
	const all = [...turns.values()].filter(t => t.yours || t.line !== null || t.notes.length || t.results.length || t.asked.length);
	const going = runs.filter(r => RUNNING.has(r.status)).map(r => last.get(r.id)).filter(it => it !== undefined).at(-1);
	const newest = Math.max(0, ...all.flatMap(t => t.notes.map(n => n.at)));
	// The turn that counts is the last one that ended in a reply, or one since that
	// has said it already.
	const told = runs.filter(r => said.has(r.id) || (r.status === 'completed' && last.has(r.id))).at(-1);
	return {
		turns: all,
		since: yours ? all.indexOf(yours) : 0,
		needs,
		passed,
		secrets,
		needsAre: told === undefined ? 'off' : said.has(told.id) ? 'said' : 'unsaid',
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
