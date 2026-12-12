import type {ModelSpend} from './types.ts';

// Adds one agent's spend on one model into a list, merging it with the same
// agent and model already there. An unknown $ (null) makes the sum unknown.
export const addSpend = (into: ModelSpend[], s: ModelSpend): void => {
	const same = into.find(e => e.agent === s.agent && e.model === s.model);
	if (!same) {
		into.push({...s});
		return;
	}
	same.tokens += s.tokens;
	same.usd = same.usd === null || s.usd === null ? null : same.usd + s.usd;
};

// Every day's spend added up, per agent and model.
export const sumDays = (daily: Record<string, ModelSpend[]>): ModelSpend[] => {
	const total: ModelSpend[] = [];
	for (const day of Object.values(daily)) for (const s of day) addSpend(total, s);
	return total;
};
