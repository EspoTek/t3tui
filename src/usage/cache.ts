// Disk cache for the last completed UsageReport so pressing ⌘U shows results
// immediately even right after starting or restarting t3tui.
import {existsSync, readFileSync} from 'node:fs';
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import type {UsageReport} from './types.ts';

export type CachedUsage = {report: UsageReport; reader: string};

const VERSION = 1;
const cacheFile = () =>
	process.env['T3TUI_USAGE_CACHE'] ??
	(process.env['T3TUI_SETTINGS'] ? join(dirname(process.env['T3TUI_SETTINGS']), 'usage-report.json') : join(homedir(), '.cache', 't3tui', 'usage-report.json'));

const isReport = (v: unknown): v is UsageReport => {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
	const o = v as Record<string, unknown>;
	return (
		typeof o['readAt'] === 'number' &&
		typeof o['tz'] === 'string' &&
		Array.isArray(o['days']) &&
		Array.isArray(o['entities']) &&
		Array.isArray(o['windows']) &&
		Array.isArray(o['sources']) &&
		Array.isArray(o['pending']) &&
		Array.isArray(o['unpricedModels']) &&
		Array.isArray(o['folders']) &&
		Array.isArray(o['relayLimits']) &&
		(o['agyLimits'] === 'read' || o['agyLimits'] === 'failed' || o['agyLimits'] === 'not set up')
	);
};

export const loadUsageCache = (): CachedUsage | null => {
	const file = cacheFile();
	if (!existsSync(file)) return null;
	try {
		const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
		if (raw['version'] !== VERSION || typeof raw['reader'] !== 'string' || !isReport(raw['report'])) return null;
		if (raw['report'].pending.length) return null;
		return {reader: raw['reader'], report: raw['report']};
	} catch {
		return null;
	}
};

export const saveUsageCache = async (kept: CachedUsage): Promise<void> => {
	const file = cacheFile();
	await mkdir(dirname(file), {recursive: true});
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, JSON.stringify({version: VERSION, reader: kept.reader, report: kept.report}), {mode: 0o600});
	await rename(tmp, file);
};
