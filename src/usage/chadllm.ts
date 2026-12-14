// A chad_llm source: a server whose apps call models through chad_llm, which
// keeps per-minute token totals per app, transport and model, and prints them
// with `chad_llm.usage` (chad_llm/usage.py). Tokens follow ccusage's split
// (input without the cache, output with reasoning); billed_usd is what
// OpenRouter charged, and is there for openrouter only.
import {shellQuote} from './shell.ts';
import {DATE, asObject, count, dollars, list, parseJson, text} from './json.ts';
import {tokenCost, type PriceList} from './pricing.ts';
import type {ModelSpend} from './types.ts';

// Reads every requested `since` cut in ONE Python invocation via uv, instead
// of starting uv/Python once per window. Uses --no-project and -B so nothing
// is written into the server's chad_llm checkout.
const BATCH_PY = `
import datetime, json, sys, chad_llm.usage as u
tz = sys.argv[1]
sinces = sys.argv[2:]
if not u.db_path().exists():
    out = [{"first_minute": None, "rows": []} for _ in sinces]
else:
    first = u.first_minute()
    out = [{"first_minute": first, "rows": u.read(since=datetime.datetime.fromisoformat(s), bucket="day", tz=tz)} for s in sinces]
json.dump(out, sys.stdout)
`.trim();

export const chadLlmBatchCommand = (sinces: string[], tz: string): string =>
	`cd ~/git/chad_llm && ~/.local/bin/uv run --quiet --no-project python -B -c ${shellQuote(BATCH_PY)} ${[tz, ...sinces].map(shellQuote).join(' ')}`;

const TRANSPORTS = ['codex', 'claude-cli', 'anthropic-api', 'openrouter'];

export type ChadLlmRow = {period: string; app: string; transport: string; model: string; input: number; cacheRead: number; cacheCreation: number; output: number; billedUsd: number | null};

export type ChadLlmUsage = {
	firstMinute: number | null; // ms of the earliest minute recorded; null when nothing has been
	rows: ChadLlmRow[];
};

const MINUTE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z$/;

const parseChadLlmObj = (raw: unknown): ChadLlmUsage => {
	const root = asObject(raw, "chad_llm.usage's output");
	if (!('first_minute' in root)) throw new Error(`chad_llm.usage's output has no "first_minute"`);
	const first = root['first_minute'];
	let firstMinute: number | null = null;
	if (first !== null) {
		const m = typeof first === 'string' ? MINUTE.exec(first) : null;
		if (!m) throw new Error(`chad_llm.usage's first_minute should be a minute in UTC (YYYY-MM-DDTHH:MMZ) or null, not ${JSON.stringify(first)}`);
		firstMinute = Date.parse(`${m[1]}T${m[2]}:00Z`);
	}
	const rows = list(root, 'rows', "chad_llm.usage's output").map((r, i): ChadLlmRow => {
		const what = `chad_llm.usage's row ${i + 1}`;
		const o = asObject(r, what);
		const period = text(o, 'period', what);
		if (!DATE.test(period)) throw new Error(`${what} has period "${period}", not a date (YYYY-MM-DD)`);
		const transport = text(o, 'transport', what);
		if (!TRANSPORTS.includes(transport)) throw new Error(`${what} has transport "${transport}", not one of ${TRANSPORTS.join(', ')}`);
		if (!('billed_usd' in o)) throw new Error(`${what} has no "billed_usd"`);
		const billedUsd = o['billed_usd'] === null ? null : dollars(o, 'billed_usd', what);
		if ((transport === 'openrouter') !== (billedUsd !== null)) throw new Error(`${what} has billed_usd ${JSON.stringify(o['billed_usd'])} for ${transport}; only openrouter reports what it charged`);
		count(o, 'calls', what);
		count(o, 'reasoning_tokens', what);
		return {
			period,
			app: text(o, 'app', what),
			transport,
			model: text(o, 'model', what),
			input: count(o, 'input_tokens', what),
			cacheRead: count(o, 'cache_read_tokens', what),
			cacheCreation: count(o, 'cache_creation_tokens', what),
			output: count(o, 'output_tokens', what),
			billedUsd,
		};
	});
	if (firstMinute === null && rows.length) throw new Error(`chad_llm.usage printed ${rows.length} rows but no first_minute`);
	return {firstMinute, rows};
};

export const parseChadLlm = (stdout: string): ChadLlmUsage => parseChadLlmObj(parseJson(stdout, "chad_llm.usage's output"));

export const parseChadLlmBatch = (stdout: string, countExpected: number): ChadLlmUsage[] => {
	const raw = parseJson(stdout, "chad_llm.usage's output");
	if (!Array.isArray(raw)) throw new Error("chad_llm.usage's batch output should be a JSON array");
	if (raw.length !== countExpected) throw new Error(`chad_llm.usage returned ${raw.length} cuts, expected ${countExpected}`);
	return raw.map(parseChadLlmObj);
};

// A row as spend: OpenRouter's at what it charged, the rest at list price
// (null when the price isn't known). `agent` is the transport.
export const rowSpend = (row: ChadLlmRow, prices: PriceList | null): ModelSpend => {
	const tokens = row.input + row.cacheRead + row.cacheCreation + row.output;
	if (row.billedUsd !== null) return {agent: row.transport, model: row.model, usd: row.billedUsd, tokens};
	if (!prices) throw new Error(`a ${row.transport} row of ${row.model} needs LiteLLM's prices, which weren't read`);
	return {agent: row.transport, model: row.model, usd: tokenCost(prices, row.model, row), tokens};
};
