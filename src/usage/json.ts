// Strict readers for the JSON the usage report is built from (the sources
// file, ccusage's output, chad_llm's output, LiteLLM's price list): a field
// that should be there and isn't, or has the wrong type, is an error naming
// where it is, never a default.

export type JsonObject = Record<string, unknown>;

const shown = (v: unknown): string => (JSON.stringify(v) ?? String(v)).slice(0, 80);

export const parseJson = (text: string, what: string): unknown => {
	try {
		return JSON.parse(text);
	} catch (e) {
		throw new Error(`${what} isn't valid JSON (${(e as Error).message})`);
	}
};

export const asObject = (v: unknown, what: string): JsonObject => {
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${what} should be a JSON object, not ${shown(v)}`);
	return v as JsonObject;
};

const field = (o: JsonObject, key: string, what: string): unknown => {
	if (!(key in o)) throw new Error(`${what} has no "${key}"`);
	return o[key];
};

export const text = (o: JsonObject, key: string, what: string): string => {
	const v = field(o, key, what);
	if (typeof v !== 'string' || !v) throw new Error(`${what} needs "${key}" as a non-empty string, not ${shown(v)}`);
	return v;
};

export const list = (o: JsonObject, key: string, what: string): unknown[] => {
	const v = field(o, key, what);
	if (!Array.isArray(v)) throw new Error(`${what} needs "${key}" as a list, not ${shown(v)}`);
	return v;
};

// A count of tokens or calls: a whole number, 0 or more.
export const count = (o: JsonObject, key: string, what: string): number => {
	const v = field(o, key, what);
	if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error(`${what} needs "${key}" as a whole number of 0 or more, not ${shown(v)}`);
	return v;
};

// Dollars: a finite number, 0 or more.
export const dollars = (o: JsonObject, key: string, what: string): number => {
	const v = field(o, key, what);
	if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`${what} needs "${key}" as a number of 0 or more, not ${shown(v)}`);
	return v;
};

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
