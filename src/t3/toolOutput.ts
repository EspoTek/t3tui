// A tool's full output as T3 Code's item detail view shows it: the text, and
// the images it returned. T3 sends tool outputs trimmed in the conversation
// and its own client reads an item whole (orchestration.getTurnItem) when you
// open it; this reads that item the same way. Ported from T3 Code's
// client-runtime work-log/itemDetail.ts and shared/toolOutput.ts.

export type ToolImage = {mimeType: string};
export type FullOutput = {text: string | null; images: ToolImage[]};

type Item = {type: string; status: string; updatedAt: string; [k: string]: unknown};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSummarized = (v: unknown) => isRecord(v) && v['truncated'] === true && typeof v['summary'] === 'string';

// Whether T3 trimmed the item, so that its full output has to be read: a
// command or tool whose output it left out, or a tool whose input it cut down.
export const needsFullOutput = (item: Item): boolean =>
	item.type === 'command_execution' ? item['outputOmitted'] === true : item.type === 'dynamic_tool' ? item['outputOmitted'] === true || isSummarized(item['input']) : false;

// An item still running is read once while it runs and again when it has
// finished, rather than on every change, as T3's own client does.
const LIVE = new Set(['idle', 'pending', 'running', 'waiting']);
export const outputRevision = (item: Item): string => (LIVE.has(item.status) ? 'live' : item.updatedAt);

// Raster images only, so a tool can't have SVG or HTML served as an image.
const IMAGE_TYPES = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGES = 8;
const readImage = (block: unknown): ToolImage | null => {
	if (!isRecord(block) || block['type'] !== 'image') return null;
	const source = isRecord(block['source']) ? block['source'] : undefined;
	if (source !== undefined && source['type'] !== 'base64') return null;
	const mimeType = source === undefined ? block['mimeType'] : source['media_type'];
	return typeof mimeType === 'string' && IMAGE_TYPES.has(mimeType.toLowerCase()) ? {mimeType: mimeType.toLowerCase()} : null;
};
const outputBlocks = (v: unknown): unknown[] => (Array.isArray(v) ? v : isRecord(v) && Array.isArray(v['content']) ? (v['content'] as unknown[]) : [v]);
const imageBlocks = (v: unknown): unknown[] => outputBlocks(v).filter(b => readImage(b) !== null).slice(0, MAX_IMAGES);

// JSON text that may not be JSON: tool output is usually plain text.
const parseJson = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch (e) {
		if (e instanceof SyntaxError) return undefined;
		throw e;
	}
};
// Raw JSON is kept when a number in it wouldn't survive a round trip.
const JSON_STRING_OR_NUMBER = /"(?:[^"\\]|\\.)*"|(-?\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?/g;
const hasLossyNumber = (json: string) => {
	for (const [token, mantissa] of json.matchAll(JSON_STRING_OR_NUMBER)) {
		if (mantissa === undefined) continue;
		const value = Number(token);
		if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) || (value === 0 && /[1-9]/.test(mantissa))) return true;
	}
	return false;
};
const prettyJsonText = (text: string): string => {
	const trimmed = text.trim();
	if (!/^[[{]/.test(trimmed)) return text;
	const whole = parseJson(trimmed);
	if (whole !== undefined) return hasLossyNumber(trimmed) ? text : JSON.stringify(whole, null, 2);
	const documents = trimmed
		.split('\n')
		.filter(line => line.trim())
		.map(line => parseJson(line.trim()));
	if (documents.some(d => d === undefined) || hasLossyNumber(trimmed)) return text;
	return documents.map(d => JSON.stringify(d, null, 2)).join('\n\n');
};
const formatJsonValue = (v: unknown): string | null => {
	if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) return null;
	const json = JSON.stringify(v, null, 2);
	return json === undefined || json === '{}' || json === '[]' ? null : json;
};
// The text of MCP content blocks: text as it is, links and resources by their
// address, and a marker for an image that isn't shown as one.
const textFromBlocks = (v: unknown, depth: number, shownImages: unknown[]): string | null => {
	if (depth > 4) return null;
	if (typeof v === 'string') return v;
	if (Array.isArray(v)) {
		const parts = v.map(b => textFromBlocks(b, depth + 1, shownImages));
		return parts.every(p => p !== null) ? parts.filter(p => p !== '').join('\n') : null;
	}
	if (!isRecord(v)) return null;
	if (v['type'] === 'text' && typeof v['text'] === 'string') return v['text'];
	// ACP tool calls wrap each content block in a `content` entry.
	if (v['type'] === 'content' && isRecord(v['content'])) return textFromBlocks(v['content'], depth + 1, shownImages);
	if (v['type'] === 'image') return shownImages.includes(v) ? '' : '[image]';
	if (v['type'] === 'resource_link' && typeof v['uri'] === 'string') return v['uri'];
	if (v['type'] === 'resource' && isRecord(v['resource'])) {
		const r = v['resource'];
		if (typeof r['text'] === 'string') return r['text'];
		if (typeof r['uri'] === 'string') return r['uri'];
	}
	const keys = Object.keys(v).filter(k => k !== 'isError' && k !== 'is_error');
	if (keys.length === 1 && keys[0] === 'content') return textFromBlocks(v['content'], depth + 1, shownImages);
	if (keys.length === 2 && keys.includes('content') && keys.includes('structuredContent')) {
		const text = textFromBlocks(v['content'], depth + 1, shownImages);
		const images = Array.isArray(v['content']) ? (v['content'] as unknown[]).filter(b => isRecord(b) && b['type'] === 'image') : [];
		const structured = formatJsonValue(v['structuredContent']);
		if (structured !== null && (images.length > 0 || !text?.trim())) return [structured, textFromBlocks(images, depth + 1, shownImages)].filter(Boolean).join('\n');
		return text;
	}
	return null;
};
const formatToolValue = (v: unknown, hasImagePreview: boolean, shownImages: unknown[]): string | null => {
	if (v === undefined || v === null) return null;
	if (hasImagePreview && isRecord(v) && v['type'] === 'image') return null;
	const text = textFromBlocks(v, 0, shownImages);
	if (text !== null) return text.trim() ? prettyJsonText(text) : null;
	return formatJsonValue(v);
};
// An MCP app's call keeps the server's result beside the app; its images are
// the app's, so none is listed.
const mcpResultOutput = (result: Record<string, unknown>): unknown => {
	const s = result['structuredContent'];
	const structured = (Array.isArray(s) || isRecord(s)) && Object.keys(s).length === 0 ? undefined : s;
	return structured != null && imageBlocks(result['content']).length > 0 ? {content: result['content'], structuredContent: structured} : (structured ?? result['content']);
};

// What a command or tool item read whole from T3 shows. An image the agent
// viewed (Claude's Read of a picture) is listed already, under its path, so
// it isn't listed again among the images.
export const fullOutput = (item: Item): FullOutput => {
	if (item.type === 'command_execution') {
		const output = item['output'];
		return {text: typeof output === 'string' && output.trim() ? output : null, images: []};
	}
	if (item.type !== 'dynamic_tool') throw new Error(`fullOutput: T3 has no full output for a ${item.type} item`);
	const output = item['output'];
	if (isRecord(output) && 't3McpApp' in output && 'result' in output) {
		const result = output['result'];
		return {text: formatToolValue(isRecord(result) ? mcpResultOutput(result) : result, false, []), images: []};
	}
	const viewed = item['viewedImagePath'] !== undefined;
	const shown = imageBlocks(output);
	return {text: formatToolValue(output, viewed, shown), images: viewed ? [] : shown.map(b => readImage(b)!)};
};
