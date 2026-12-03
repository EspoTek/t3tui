import {createContext, useContext, useEffect, useRef, useState} from 'react';
import type {Key} from 'ink';

// One Ink useInput lives in the harness. It hands every key that isn't a
// harness command to a single handler: the one with the highest priority,
// and among equals the most recently registered. Priorities matter because
// React runs a child's effects before its parent's, so a popup that is open
// from the first render would otherwise register underneath its workspace.
//   0 workspace / scene   5 inline prompt or focused terminal   10 popup

export type Handler = (input: string, key: Key) => void;

type Bus = {register: (h: Handler, priority: number) => () => void};

export const KeyBusContext = createContext<Bus | null>(null);

export const createBus = () => {
	const entries: {h: Handler; priority: number; seq: number}[] = [];
	let seq = 0;
	const bus: Bus = {
		register: (h, priority) => {
			const entry = {h, priority, seq: seq++};
			entries.push(entry);
			return () => {
				const i = entries.indexOf(entry);
				if (i !== -1) entries.splice(i, 1);
			};
		},
	};
	const dispatch: Handler = (input, key) => {
		let top: (typeof entries)[number] | undefined;
		for (const e of entries) if (!top || e.priority > top.priority || (e.priority === top.priority && e.seq > top.seq)) top = e;
		top?.h(input, key);
	};
	return {bus, dispatch};
};

export const useKeys = (handler: Handler, priority = 0, active = true) => {
	const bus = useContext(KeyBusContext);
	if (!bus) throw new Error('useKeys used outside the key bus provider');
	const ref = useRef(handler);
	ref.current = handler;
	useEffect(() => {
		if (!active) return;
		return bus.register((i, k) => ref.current(i, k), priority);
	}, [bus, active, priority]);
};

// A ticking counter for spinners and fake progress. Only runs while mounted.
export const useTick = (ms: number, running = true) => {
	const [n, setN] = useState(0);
	useEffect(() => {
		if (!running) return;
		const id = setInterval(() => setN(x => x + 1), ms);
		return () => clearInterval(id);
	}, [ms, running]);
	return n;
};

export const isCtrl = (input: string, key: Key, letter: string) => key.ctrl && input.toLowerCase() === letter;
