// A ccusage source: ccusage reads the agents' own logs on the machine and
// prices them (https://github.com/ccusage/ccusage). Its version is pinned so
// that its JSON keeps the shape parsed here, and its telemetry is turned off.
import {shellQuote} from './shell.ts';
import {DATE, asObject, count, dollars, list, text} from './json.ts';
import {addSpend} from './spend.ts';
import type {ModelSpend} from './types.ts';

export const CCUSAGE = 'ccusage@20.1.3';
export const CCUSAGE_ENV = 'CCUSAGE_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1';

// Every agent's daily totals since `since` (YYYYMMDD), days cut in `tz`. Priced
// from the live list, since the one inside a ccusage release has no price for
// a model that came out after it.
export const ccusageCommand = (tz: string, since: string): string => `${CCUSAGE_ENV} npx -y ${CCUSAGE} daily --json --by-agent --no-offline -z ${shellQuote(tz)} --since ${since}`;

export type CcusageDays = {
	daily: Record<string, ModelSpend[]>; // day (YYYY-MM-DD) -> spend
	unpriced: string[]; // models ccusage had no price for
};

const firstLines = (s: string, n: number) =>
	s
		.split('\n')
		.map(l => l.trimEnd())
		.filter(Boolean)
		.slice(0, n)
		.join('\n');

// ccusage's `daily --json --by-agent` output. npx may print notices on
// stderr, so only stdout is read; when it isn't JSON, stderr says why.
export const parseCcusage = (stdout: string, stderr: string): CcusageDays => {
	let raw: unknown;
	try {
		raw = JSON.parse(stdout);
	} catch {
		throw new Error(`ccusage printed no JSON: ${firstLines(stderr, 5) || firstLines(stdout, 3) || 'it printed nothing'}`);
	}
	return ccusageDays(raw);
};

// The same output, already read as JSON.
export const ccusageDays = (raw: unknown): CcusageDays => {
	const root = asObject(raw, "ccusage's output");
	const totals = asObject(root['totals'], "ccusage's totals");
	// ccusage adds unpricedModels to the totals only when a model had no price.
	const unpricedRaw = 'unpricedModels' in totals ? list(totals, 'unpricedModels', "ccusage's totals") : [];
	if (!unpricedRaw.every(m => typeof m === 'string' && m)) throw new Error(`ccusage's unpricedModels should be model names, not ${JSON.stringify(unpricedRaw).slice(0, 80)}`);
	const unpriced = unpricedRaw as string[];
	const daily: Record<string, ModelSpend[]> = {};
	for (const [i, d] of list(root, 'daily', "ccusage's output").entries()) {
		const day = asObject(d, `ccusage's day ${i + 1}`);
		const period = text(day, 'period', `ccusage's day ${i + 1}`);
		if (!DATE.test(period)) throw new Error(`ccusage's day ${i + 1} has period "${period}", not a date (YYYY-MM-DD)`);
		const spend = (daily[period] ??= []);
		for (const a of list(day, 'agents', `ccusage's ${period}`)) {
			const agentEntry = asObject(a, `an agent on ccusage's ${period}`);
			const agent = text(agentEntry, 'agent', `an agent on ccusage's ${period}`);
			for (const b of list(agentEntry, 'modelBreakdowns', `${agent} on ccusage's ${period}`)) {
				const what = `a model of ${agent} on ccusage's ${period}`;
				const m = asObject(b, what);
				const model = text(m, 'modelName', what);
				const tokens = ['inputTokens', 'outputTokens', 'cacheCreationTokens', 'cacheReadTokens'].reduce((n, k) => n + count(m, k, `${model} of ${agent} on ccusage's ${period}`), 0);
				const cost = dollars(m, 'cost', `${model} of ${agent} on ccusage's ${period}`);
				// ccusage counts an unpriced model's cost as 0; here it is unknown.
				addSpend(spend, {agent, model, usd: unpriced.includes(model) ? null : cost, tokens});
			}
		}
	}
	return {daily, unpriced};
};
