import {CONTINUE_TEXT} from '../ui/model.ts';
import type {PageNeed} from '../pages/page.ts';
import type {Stored} from '../pages/store.ts';
import {logWithCalls, NO_LOG, type LogCall, type ThreadLog} from '../pages/work.ts';
import {deskTool} from './tools/index.ts';
import type {Entry, NeedItem} from './tools/tool.ts';
import {plain} from './words.ts';

// What a thread has for you: its page, which is written between its agent's turns
// (src/pages), and what has happened in it since. The page says what is yours to do;
// what you write takes that up, and what the agent asks or tells you while it works
// comes on top, until the next page takes the place of all of it.
//
// All of it is worked out from T3's record of the thread and the page, by the one
// function below, each time either changes. The page says which turn it was written
// after, so a rewind to before that, or a fork, is without one until the next is written.

// Something it told you since, on one line of Markdown. `place` is the T3 item it is
// from: where it is in the conversation. `link` is what a page it made opens by.
export type News = {id: string; kind: 'news' | 'sent' | 'made' | 'failed'; at: number; text: string; place: string; link?: string};
// Something that waits on you. `key` tells it from anything else in the thread, and stays
// the same while it waits, however often it is put into other words. `place` is where in
// the conversation it was asked, or null for one from the page. `how` is its steps.
export type Need = NeedItem & {key: string; place: string | null; how: string[]};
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
// What the agent has done in the turn it is in, from T3's own record of each step.
export type Steps = {count: number; last: {id: string; text: string}[]};
export type Desk = {
	page: Pick<Stored, 'page' | 'run' | 'at'> | null;
	// What has been done in it, tried and is to be done: as it was written with the page,
	// and what the agent has put there since.
	log: ThreadLog;
	// Whether that is from the last turn: nothing has been started, said or stopped since.
	current: boolean;
	needs: Need[];
	// What waited on you when you last wrote something of your own, and that nothing has
	// asked again since. What you wrote may well have settled it, so it no longer counts
	// as waiting.
	passed: Need[];
	// What the agent has taken back since, with why.
	withdrawn: {key: string; text: string; because: string}[];
	// T3's own cards that wait for a secret from you, oldest first: listed and counted
	// with what needs you, though no page has them.
	secrets: Secret[];
	// Oldest first.
	news: News[];
	// The last thing you wrote, and when.
	yours: {text: string; at: number} | null;
	// The turn that is going on. `byYou`: you started it, or wrote in it.
	going: {run: string; byYou: boolean; steps: Steps} | null;
	// How the last turn ended, when it has and the page is from before it.
	reply: {run: string; text: string; at: number; byYou: boolean} | null;
};
export const EMPTY: Desk = {page: null, log: NO_LOG, current: false, needs: [], passed: [], withdrawn: [], secrets: [], news: [], yours: null, going: null, reply: null};
// When you last wrote in the thread, or 0.
export const wroteAt = (d: Pick<Desk, 'yours'>): number => d.yours?.at ?? 0;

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
	page?: Pick<Stored, 'page' | 'run' | 'at' | 'log'> | null;
	// What one of T3's own tools gave you: a message, or a page you can open.
	gave?: (item: DeskItem) => {kind: 'sent' | 'made'; text: string; link?: string} | null;
	// A step of the agent's in a few words, or null for what is none.
	step?: (item: DeskItem) => string | null;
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
// it is asked in the same words, and in any words until you next write.
export type Dismissed = {id: string; text: string; at: number};
export const isDismissed = (n: {id: string; text: string}, all: Dismissed[], wrote: number): boolean => all.some(x => x.id === n.id && (x.text === n.text || wrote < x.at));
export const withoutDismissed = (d: Desk, all: Dismissed[]): Desk => {
	const left = (list: Need[]) => list.filter(n => !isDismissed(n, all, wroteAt(d)));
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
const LAST_STEPS = 5;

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
// What an agent means by the line that another takes the place of: how it begins.
const BEGINS = 12;
const begins = (line: string, of: string): boolean => of.length >= BEGINS && line.toLowerCase().startsWith(of.toLowerCase().replace(/[…. ]+$/, ''));

// What the page has for you to do, as anything else that waits on you. Its key is the
// name the page gives it, which stays from one page to the next.
export const pageNeedKey = (id: string): string => `page:${id}`;
const needOfPage = (n: PageNeed): Need =>
	n.kind === 'decide'
		? // A page from before the two sides were argued has none.
			{key: pageNeedKey(n.id), id: n.id, kind: 'question', text: n.text, why: n.why, options: n.answers, sides: n.sides ?? null, command: null, how: [], place: null}
		: {key: pageNeedKey(n.id), id: n.id, kind: 'action', text: n.text, why: n.why, options: [], sides: null, command: null, how: n.how, place: null};

export const deskOf = ({items, runs, messages, page = null, gave = () => null, step = () => null}: DeskRecord): Desk => {
	const messageById = new Map(messages.map(m => [m.id, m]));
	// A page from a turn the thread no longer has is of another conversation.
	const at = new Map(runs.map((r, i) => [r.id, i]));
	const from = page ? (at.get(page.run) ?? -1) : -1;
	const mine = page && from !== -1 ? {page: page.page, run: page.run, at: page.at} : null;
	// The runs a fork was made with aren't its own, and come before all that are.
	const since = (it: DeskItem) => (at.get(String(it['runId'])) ?? -1) > from;
	const going = runs.findLast(r => RUNNING.has(r.status)) ?? null;

	let needs: Need[] = mine ? mine.page.yours.map(needOfPage) : [];
	let passed: Need[] = [];
	const withdrawn: Desk['withdrawn'] = [];
	const secrets: Secret[] = [];
	let news: News[] = [];
	let yours: Desk['yours'] = null;
	const logged: LogCall[] = [];
	const wroteIn = new Set<string>();
	const last = new Map<string, DeskItem>();
	const steps: Steps = {count: 0, last: []};

	for (const {item: it, own} of items) {
		const run = String(it['runId']);
		if (it.type === 'user_message') {
			const m = messageById.get(String(it['messageId']));
			// The answer to a question T3 asked is with that question.
			if (String(it['messageId']).startsWith('async-answer:') || !isYours(it, m)) continue;
			// One T3 couldn't get to the agent before the turn was stopped answers
			// nothing, and T3 says so in the thread.
			if (it.status === 'cancelled' || saysNothing(String(it['text'] ?? ''))) continue;
			const {answers} = toldIn(m);
			yours = {text: answers.length ? answers.map(a => plain(a.text)).join(' · ') : plain(String(it['text'] ?? '')), at: time(it)};
			if (!since(it)) continue;
			wroteIn.add(run);
			// Answers are to what they name, and leave the rest waiting. Anything else you
			// write may be about any of it, or mean you have moved on, and so may an answer to
			// something that isn't here: a t3tui from before there were pages names what it
			// asked in another way.
			const keys = new Set(answers.map(a => a.key));
			const named = [...needs, ...passed].some(n => keys.has(n.key));
			const left = needs.filter(n => !keys.has(n.key));
			needs = named ? left : [];
			passed = [...passed.filter(n => !keys.has(n.key)), ...(named ? [] : left)];
			continue;
		}
		if (isPendingSecret(it)) {
			// One a fork was made with is answered in the thread that asked.
			if (own) secrets.push({key: it.id, label: String(it['label']), reason: String(it['reason']), place: it.id, at: time(it)});
			continue;
		}
		if (!since(it)) continue;
		if (it.type === 'assistant_message') {
			if (String(it['text'] ?? '').trim()) last.set(run, it);
			continue;
		}
		if (it.type === 'error' && it.status === 'failed') {
			const text = String((it['failure'] as {message?: string} | undefined)?.message ?? '');
			if (text) news.push({id: it.id, kind: 'failed', at: time(it), text, place: it.id});
			continue;
		}
		const given = gave(it);
		if (given) {
			// A page made again takes the place of the one before.
			news = [...news.filter(n => n.kind !== given.kind || n.text !== given.text), {id: it.id, at: time(it), place: it.id, ...given}];
			continue;
		}
		const entry = entryOf(it);
		if (entry?.type === 'news') {
			news = [...news.filter(n => n.text !== entry.text && !(entry.insteadOf !== null && n.kind === 'news' && begins(n.text, entry.insteadOf))), {id: it.id, kind: 'news', at: time(it), text: entry.text, place: it.id}];
			continue;
		}
		if (entry?.type === 'ask') {
			// First, since it is what holds the work up.
			if (own) needs = [{...entry.need, key: `${it.id}:0`, how: [], place: it.id}, ...needs.filter(n => n.id !== entry.need.id)];
			passed = passed.filter(n => n.id !== entry.need.id);
			continue;
		}
		if (entry?.type === 'withdraw') {
			// What the page asks isn't the agent's to take back, whatever it is called.
			const its = (n: Need) => n.place !== null && n.id === entry.id;
			withdrawn.push(...[...needs, ...passed].filter(its).map(n => ({key: n.key, text: n.text, because: entry.because})));
			needs = needs.filter(n => !its(n));
			passed = passed.filter(n => !its(n));
			continue;
		}
		if (entry) {
			logged.push({run, at: time(it), ...entry});
			continue;
		}
		if (run !== going?.id || it['parentItemId'] != null) continue;
		const text = step(it);
		if (text === null) continue;
		steps.count++;
		steps.last = [{id: it.id, text}, ...steps.last].slice(0, LAST_STEPS);
	}

	// What it told you while it worked is for while it works: it says what still matters
	// in its reply, and the page has that. What waits for the page has its reply until then.
	const ended = runs.findLast((r, i) => i > from && !RUNNING.has(r.status) && r.status !== 'queued' && r.status !== 'cancelled' && r.status !== 'rolled_back') ?? null;
	const reply = ended?.status === 'completed' && !going ? last.get(ended.id) : undefined;
	// Of the turns that failed only the last one counts, and only until the next: a thread
	// can fail many times in a row for the same reason.
	const of = (id: string) => news.filter(n => items.some(({item}) => item.id === n.id && String(item['runId']) === id));
	const failure = ended?.status === 'failed' && !going ? of(ended.id).findLast(n => n.kind === 'failed') : undefined;
	return {
		page: mine,
		log: logWithCalls(mine ? (page!.log ?? NO_LOG) : NO_LOG, logged),
		current: mine !== null && !going && !ended,
		needs,
		passed,
		withdrawn,
		secrets,
		news: going ? of(going.id).filter(n => n.kind !== 'failed') : [...(failure ? [failure] : []), ...news.filter(n => n.kind === 'sent' || n.kind === 'made')],
		yours,
		going: going && {run: going.id, byYou: wroteIn.has(going.id), steps},
		reply: ended && reply ? {run: ended.id, text: String(reply['text']), at: time(reply), byYou: wroteIn.has(ended.id)} : null,
	};
};
