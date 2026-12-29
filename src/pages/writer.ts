// `t3tui pages run`: writes the pages of this machine's threads, for as long as the
// machine runs (service.ts). It looks at T3's record every couple of seconds, and when an
// agent's turn has ended it has the page written afresh (write.ts) and keeps it where
// every t3tui finds it (store.ts). It only ever reads what T3 has.
import {watchFile} from 'node:fs';
import type {DatabaseSync} from 'node:sqlite';
import {inputFor, TURNS} from './brief.ts';
import {logAfter, logWithCalls, newTurns, NO_LOG} from './work.ts';
import {BEAT_MS, dropPagesBut, listedFor, storedIndex, storedPage, storeIndex, storePage, type Index, type Listed, type Stored} from './store.ts';
import {endsUpTo, lastTurns, launchedFrom, openRecord, threadsLeft, turnsUpTo, type Last} from './threads.ts';
import {writePage, type Given} from './write.ts';

const LOOK_MS = 2000;
// A page nobody waits for is written once the thread has been quiet for this long: agents
// that work together wake each other in bursts, and only what stands at the end counts.
const QUIET_MS = 45_000;
const AT_ONCE = 3;
const CLEAN_EVERY = 1800;
// After a failure, such as a usage limit, a thread's page is tried again after this long,
// and longer each time.
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];

type Tried = {run: string; times: number; next: number};

// What is to be written now, those you wait for first and then the newest.
export const due = (last: Last[], threads: Index['threads'], tried: ReadonlyMap<string, Tried>, busy: ReadonlySet<string>, now: number): Last[] =>
	last
		.filter((l): l is Last & {ended: number} => {
			const t = tried.get(l.thread);
			return l.ended !== null && !busy.has(l.thread) && threads[l.thread]?.page?.run !== l.run && (l.byYou || now - l.ended >= QUIET_MS) && !(t?.run === l.run && now < t.next);
		})
		.sort((a, b) => Number(b.byYou) - Number(a.byYou) || b.ended - a.ended);

// What a page is written from. One from a turn that was taken back since is of another
// conversation, while the log keeps what came of the turns that are left. One from before
// there were logs is gone on from like any other: what it has for you to do can be from
// long ago. The thread is then read from its start all the same, for the log.
export const givenFor = (db: DatabaseSync, l: Last, stored: Stored | null, now: number): Given => {
	const ends = endsUpTo(db, l.thread, l.run);
	// The turn it is written for is new in any case, also when those after it are gone.
	const before = stored?.log ? logAfter(stored.log, ends.slice(0, -1)) : NO_LOG;
	const turns = turnsUpTo(db, l.thread, l.run, TURNS);
	const log = logWithCalls(before, newTurns(before, turns).flatMap(t => t.logged));
	const {text, first} = inputFor(l.title, turns, stored && ends.some(e => e.run === stored.run) ? stored.page : null, log, launchedFrom(db, l.thread), now);
	return {input: text, turns: turns.filter(t => t.nr >= first), log, unread: ends.slice(0, first - 1).filter(e => e.end > log.upTo).length};
};

const alive = (pid: number): boolean => {
	try {
		return process.kill(pid, 0);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
		throw e;
	}
};

// `bundle` is the file this runs from, or null in a checkout.
export const runWriter = async (findClaude: () => string, bundle: string | null, say: (line: string) => void): Promise<void> => {
	const db = openRecord();
	const claude = findClaude();
	const stop = new AbortController();
	const busy = new Set<string>();
	const tried = new Map<string, Tried>();
	const before = storedIndex();
	if (before && Date.now() - before.at < 2 * BEAT_MS && alive(before.pid)) throw new Error(`another one is writing them already (process ${before.pid})`);
	const index: Index = {version: 1, at: 0, pid: process.pid, threads: {}};
	let kept = '';
	// Written when something in it has changed, and otherwise as a sign of life.
	const keep = (now = Date.now()) => {
		const said = JSON.stringify(index.threads);
		if (said === kept && now - index.at < BEAT_MS) return;
		kept = said;
		index.at = now;
		storeIndex(index);
	};
	// One that comes back from being put away has the page it had.
	const entryFor = (thread: string): Listed => {
		const page = storedPage(thread);
		return page ? listedFor(page) : {page: null, writing: null, problem: null};
	};

	const write = async (l: Last) => {
		const started = Date.now();
		const entry = index.threads[l.thread]!;
		busy.add(l.thread);
		entry.writing = l.run;
		try {
			const {page, log} = await writePage(claude, l, givenFor(db, l, storedPage(l.thread), started), stop.signal);
			const at = Date.now();
			const stored = {thread: l.thread, run: l.run, at, seconds: Math.round((at - started) / 1000), page, log};
			storePage(stored);
			Object.assign(entry, listedFor(stored));
			tried.delete(l.thread);
			say(`${l.title}: page written in ${stored.seconds} s`);
		} catch (e) {
			if (stop.signal.aborted) return;
			const times = (tried.get(l.thread)?.run === l.run ? tried.get(l.thread)!.times : 0) + 1;
			tried.set(l.thread, {run: l.run, times, next: Date.now() + RETRY_MS[Math.min(times, RETRY_MS.length) - 1]!});
			entry.problem = {run: l.run, text: (e as Error).message};
			say(`${l.title}: no page: ${(e as Error).message}`);
		} finally {
			busy.delete(l.thread);
			entry.writing = null;
			keep();
		}
	};

	// An update of t3tui puts another program in this one's place. It ends when what it is
	// writing is done, and the service starts the new one.
	let ending = false;
	if (bundle !== null) watchFile(bundle, {interval: 5000, persistent: false}, now => (ending ||= now.ino !== 0));
	for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => (stop.abort(), (ending = true)));

	say(`writing pages with ${claude}`);
	for (let round = 0; ; round++) {
		if (ending && !busy.size) break;
		if (!ending) {
			if (round % CLEAN_EVERY === 0) dropPagesBut(threadsLeft(db));
			const now = Date.now();
			const last = lastTurns(db);
			const open = new Set(last.map(l => l.thread));
			for (const id of Object.keys(index.threads)) if (!open.has(id)) delete index.threads[id];
			for (const id of open) index.threads[id] ??= entryFor(id);
			for (const l of due(last, index.threads, tried, busy, now).slice(0, AT_ONCE - busy.size)) void write(l);
			keep(now);
		}
		await new Promise(done => setTimeout(done, LOOK_MS));
	}
	db.close();
};
