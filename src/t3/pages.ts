import {FOLDER, fileOf, INDEX, BEAT_MS, type Index, type Listed, type Stored} from '../pages/store.ts';
import {RpcError, type RpcConnection} from './rpc.ts';

// The pages of the threads t3tui shows, as each machine's writer keeps them (src/pages),
// read through that machine's T3 over the connection there is anyway. T3 doesn't say when
// a file changes, so the index of a machine's pages is read every couple of seconds, which
// takes it a millisecond, and a page itself only when that says there is a newer one.
const LOOK_MS = 2000;
// A machine with nothing that writes pages is asked less often whether it has any now.
const LOOK_AGAIN_MS = 20_000;
// The clocks of two machines differ a little.
const SILENT_MS = 6 * BEAT_MS;

type FileRead = {contents: string; truncated: boolean};
type Machine = {conn: RpcConnection; folder: string | null; index: Index | null; at: number; timer: NodeJS.Timeout | null; asked: Map<string, Promise<void>>};
export type Pages = {
	// Follows a machine's pages from when it is connected, and stops when it isn't.
	follow: (machineId: string, conn: RpcConnection | null) => void;
	pageOf: (threadId: string) => Stored | null;
	listed: (machineId: string, threadId: string) => Listed | null;
	// Whether anything writes pages on a machine: null while that isn't known.
	writer: (machineId: string) => 'on' | 'stopped' | 'none' | null;
	// Asks for the page of a thread that isn't in the index, such as a settled one.
	want: (machineId: string, threadId: string) => void;
};

export const createPages = (changed: (threads: string[]) => void, report: (e: Error) => void): Pages => {
	const machines = new Map<string, Machine>();
	const pages = new Map<string, Stored | null>();
	// Null for a file that isn't there. T3 says of any it can't read only that it couldn't.
	const read = async <T>(m: Machine, name: string): Promise<T | null> => {
		try {
			const {contents} = await m.conn.call<FileRead>('projects.readFile', {cwd: m.folder, relativePath: name});
			return JSON.parse(contents) as T;
		} catch (e) {
			if (!(e instanceof RpcError)) throw e;
			const {entries} = await m.conn.call<{entries: unknown[]}>('filesystem.getMetadata', {paths: [`${m.folder}/${name}`]});
			if (entries[0] === null) return null;
			throw e;
		}
	};
	const fetchPage = (m: Machine, threadId: string): Promise<void> => {
		const under = m.asked.get(threadId);
		if (under) return under;
		const asked = read<Stored>(m, fileOf(threadId))
			.then(page => {
				const before = pages.get(threadId);
				pages.set(threadId, page);
				if (before?.at !== page?.at) changed([threadId]);
			})
			.finally(() => m.asked.delete(threadId));
		m.asked.set(threadId, asked);
		return asked;
	};
	const look = async (id: string, m: Machine) => {
		m.folder ??= `${(await m.conn.call<{parentPath: string}>('filesystem.browse', {partialPath: '~/'})).parentPath.replace(/\/$/, '')}/${FOLDER}`;
		const index = await read<Index>(m, INDEX);
		if (machines.get(id) !== m) return;
		const before = m.index;
		const first = m.at === 0;
		m.index = index;
		m.at = Date.now();
		const now = index?.threads ?? {};
		const stale = Object.keys(now).filter(t => now[t]!.page && pages.get(t)?.at !== now[t]!.page!.at);
		await Promise.all(stale.map(t => fetchPage(m, t)));
		const moved = [...new Set([...Object.keys(now), ...Object.keys(before?.threads ?? {})])].filter(t => JSON.stringify(now[t]) !== JSON.stringify(before?.threads[t]));
		if (moved.length || first || !!before !== !!index) changed(moved);
	};
	const next = (id: string, m: Machine) => {
		look(id, m)
			.catch((e: Error) => {
				// A connection that has gone comes back as another one (follow).
				if (machines.get(id) === m && e instanceof RpcError) report(e);
			})
			.finally(() => {
				if (machines.get(id) !== m) return;
				m.timer = setTimeout(() => next(id, m), m.index ? LOOK_MS : LOOK_AGAIN_MS);
				m.timer.unref();
			});
	};
	const stop = (id: string) => {
		const m = machines.get(id);
		if (m?.timer) clearTimeout(m.timer);
		machines.delete(id);
	};
	return {
		follow: (id, conn) => {
			const m = machines.get(id);
			if (m?.conn === conn) return;
			stop(id);
			if (!conn) return;
			const now: Machine = {conn, folder: null, index: m?.index ?? null, at: 0, timer: null, asked: new Map()};
			machines.set(id, now);
			next(id, now);
		},
		pageOf: threadId => pages.get(threadId) ?? null,
		listed: (id, threadId) => machines.get(id)?.index?.threads[threadId] ?? null,
		writer: id => {
			const m = machines.get(id);
			if (!m || m.at === 0) return null;
			return !m.index ? 'none' : m.at - m.index.at > SILENT_MS ? 'stopped' : 'on';
		},
		want: (id, threadId) => {
			const m = machines.get(id);
			if (!m || m.folder === null || pages.has(threadId) || m.asked.has(threadId)) return;
			fetchPage(m, threadId).catch((e: Error) => {
				if (machines.get(id) === m && e instanceof RpcError) report(e);
			});
		},
	};
};
