// Prices for chad_llm's tokens, from LiteLLM's price list: the list ccusage
// prices with, so that a model costs the same here as in a ccusage source.
// Cached in memory and on disk for an hour so refreshes don't re-fetch 2 MB.
import {existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {asObject, parseJson, type JsonObject} from './json.ts';

export const LITELLM_PRICES = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

export type PriceList = JsonObject;

const PRICE_TTL_MS = 3_600_000;
const cachePath = () => process.env['T3TUI_PRICES_CACHE'] ?? join(homedir(), '.cache', 't3tui', 'litellm-prices.json');

let memCache: {at: number; prices: PriceList} | null = null;

export const fetchPrices = async (signal: AbortSignal): Promise<PriceList> => {
	const now = Date.now();
	if (memCache && now - memCache.at < PRICE_TTL_MS) return memCache.prices;
	const file = cachePath();
	if (existsSync(file)) {
		const mtime = statSync(file).mtimeMs;
		if (now - mtime < PRICE_TTL_MS) {
			const prices = asObject(parseJson(readFileSync(file, 'utf8'), file), file);
			memCache = {at: mtime, prices};
			return prices;
		}
	}
	const res = await fetch(LITELLM_PRICES, {signal});
	if (!res.ok) throw new Error(`LiteLLM's price list answered HTTP ${res.status} (${LITELLM_PRICES})`);
	const body = await res.text();
	const prices = asObject(parseJson(body, "LiteLLM's price list"), "LiteLLM's price list");
	memCache = {at: now, prices};
	try {
		mkdirSync(dirname(file), {recursive: true});
		const tmp = `${file}.${process.pid}.tmp`;
		writeFileSync(tmp, body, {mode: 0o600});
		renameSync(tmp, file);
	} catch {}
	return prices;
};

// The token counts of one row, split as ccusage splits them: input excludes
// the cache's tokens, output includes reasoning.
export type Tokens = {input: number; cacheRead: number; cacheCreation: number; output: number};

// LiteLLM lists most models by their bare name (claude-opus-5-5,
// gpt-6.2-sol); the vendors' own prefixed keys are tried after it, as
// ccusage also matches a key that is the model behind a provider qualifier.
const KEYS = (model: string) => [model, `anthropic/${model}`, `openai/${model}`, `gemini/${model}`];

const rate = (entry: JsonObject, key: string, model: string): number | null => {
	if (!(key in entry) || entry[key] === null) return null;
	const v = entry[key];
	if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`LiteLLM's price list has ${key} ${JSON.stringify(v)} for ${model}`);
	return v;
};

// What the tokens cost at list price, or null when the price isn't known: the
// model isn't listed, or a kind of token it used has no price. Per-request
// tiers (prices above 200k tokens) aren't applied: chad_llm keeps per-minute
// sums, which can't tell how large each request was.
export const tokenCost = (prices: PriceList, model: string, t: Tokens): number | null => {
	const key = KEYS(model).find(k => k in prices);
	if (key === undefined) return null;
	const entry = asObject(prices[key], `LiteLLM's price list entry ${key}`);
	let usd = 0;
	for (const [n, field] of [
		[t.input, 'input_cost_per_token'],
		[t.output, 'output_cost_per_token'],
		[t.cacheRead, 'cache_read_input_token_cost'],
		[t.cacheCreation, 'cache_creation_input_token_cost'],
	] as const) {
		if (n === 0) continue;
		const r = rate(entry, field, key);
		if (r === null) return null;
		usd += n * r;
	}
	return usd;
};
