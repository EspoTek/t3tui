import {createContext, useContext, useSyncExternalStore} from 'react';
import type {Backend, Snapshot} from './model.ts';

export const BackendContext = createContext<Backend | null>(null);

export const useBackend = (): Backend => {
	const backend = useContext(BackendContext);
	if (!backend) throw new Error('useBackend used outside a BackendContext provider');
	return backend;
};

export const useSnapshot = (): Snapshot => {
	const backend = useBackend();
	return useSyncExternalStore(backend.subscribe, backend.snapshot);
};

// "now", "4m", "3h", "2d", "1w" from a timestamp.
export const ago = (ms: number, now = Date.now()): string => {
	const min = Math.floor((now - ms) / 60_000);
	if (min < 1) return 'now';
	if (min < 60) return `${min}m`;
	if (min < 60 * 24) return `${Math.floor(min / 60)}h`;
	if (min < 60 * 24 * 7) return `${Math.floor(min / (60 * 24))}d`;
	return `${Math.floor(min / (60 * 24 * 7))}w`;
};

export const elapsed = (startedAt: number | null, now = Date.now()): string => {
	if (startedAt === null) return '';
	const sec = Math.max(0, Math.floor((now - startedAt) / 1000));
	return sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
};
