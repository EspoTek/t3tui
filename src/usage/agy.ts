// Antigravity's limits, which T3 doesn't report, read through the reader, on
// the machine the agy-limits entry names, with agy's own /usage command (a
// slash command, so it makes no model request). Its
// JSON output carries each limit as fields (window, remaining_fraction,
// reset_time) beside the tab-separated text it prints without
// --output-format, so the fields are read rather than the text.
import {asObject, list, parseJson, text} from './json.ts';
import type {RelayLimit, WindowRef} from './types.ts';

export const AGY_USAGE = 'agy -p /usage --print-timeout 60s --output-format json';

const LABELS: Record<string, RelayLimit['label']> = {weekly: '7d', '5h': '5h'};
const LENGTH: Record<RelayLimit['label'], number> = {'7d': 7 * 24 * 3_600_000, '5h': 5 * 3_600_000};

// agy names a group "Gemini Models" or "Claude and GPT models"; the limit's
// model is the group without that word.
const groupModel = (name: string): string => {
	const m = /^(.+) [Mm]odels$/.exec(name);
	if (!m) throw new Error(`agy's usage group "${name}" isn't named "<models> Models"`);
	return m[1]!;
};

export const parseAgyUsage = (stdout: string): RelayLimit[] => {
	const root = asObject(parseJson(stdout, "agy's /usage output"), "agy's /usage output");
	const status = text(root, 'status', "agy's /usage output");
	if (status !== 'SUCCESS') throw new Error(`agy's /usage ended with status ${status}`);
	const command = asObject(root['command'], "agy's /usage command");
	if (text(command, 'name', "agy's /usage command") !== 'usage') throw new Error(`agy answered /usage with the command "${String(command['name'])}"`);
	const data = asObject(command['data'], "agy's /usage data");
	const limits: RelayLimit[] = [];
	for (const [i, g] of list(data, 'groups', "agy's /usage data").entries()) {
		const group = asObject(g, `agy's usage group ${i + 1}`);
		const model = groupModel(text(group, 'name', `agy's usage group ${i + 1}`));
		for (const [j, b] of list(group, 'buckets', `agy's ${model} group`).entries()) {
			const what = `agy's ${model} limit ${j + 1}`;
			const bucket = asObject(b, what);
			const window = text(bucket, 'window', what);
			const label = LABELS[window];
			if (!label) throw new Error(`${what} has window "${window}", not one of ${Object.keys(LABELS).join(', ')}`);
			const remaining = bucket['remaining_fraction'];
			if (typeof remaining !== 'number' || !(remaining >= 0 && remaining <= 1)) throw new Error(`agy's ${model} ${label} limit needs remaining_fraction from 0 to 1, not ${JSON.stringify(remaining)}`);
			// A window nothing has used yet has no reset time, and all of it left.
			let resetsAt: number | null = null;
			if ('reset_time' in bucket) {
				const reset = text(bucket, 'reset_time', `agy's ${model} ${label} limit`);
				resetsAt = Date.parse(reset);
				if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(reset) || !(resetsAt > 0)) throw new Error(`agy's ${model} ${label} limit has reset_time "${reset}", not a time in UTC`);
			} else if (remaining !== 1) throw new Error(`agy's ${model} ${label} limit has ${Math.round(remaining * 100)}% left but no reset time`);
			if (limits.some(l => l.model === model && l.label === label)) throw new Error(`agy lists the ${model} ${label} limit twice`);
			limits.push({account: 'agy', label, model, usedPct: (1 - remaining) * 100, resetsAt});
		}
	}
	if (!limits.length) throw new Error("agy's /usage listed no limits");
	return limits;
};

// The windows of the limits that have started, to be split like T3's.
export const agyWindows = (limits: RelayLimit[]): WindowRef[] =>
	limits.flatMap(l => (l.resetsAt === null ? [] : [{account: 'agy' as const, label: l.label, model: l.model, start: l.resetsAt - LENGTH[l.label], resetsAt: l.resetsAt, usedPct: l.usedPct}]));
