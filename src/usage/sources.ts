// The list of sources, read on the reader (see SourceConfig in types.ts).
import {asObject, list, parseJson, text} from './json.ts';
import type {SourceConfig} from './types.ts';

export const SOURCES_FILE = '~/.config/t3tui/usage-sources.json';

const KINDS: SourceConfig['kind'][] = ['ccusage', 'chad_llm', 'agy-limits'];
const SOURCE_KEYS = ['name', 'host', 'group', 'kind', 'ssh'];

// `where` names the file in errors (reader:path).
export const parseSources = (content: string, where: string): SourceConfig[] => {
	const root = asObject(parseJson(content, where), where);
	const extra = Object.keys(root).filter(k => k !== 'sources');
	if (extra.length) throw new Error(`${where} has keys the Usage view doesn't know: ${extra.join(', ')}`);
	const sources = list(root, 'sources', where).map((v, i): SourceConfig => {
		const what = `${where}: source ${i + 1}`;
		const o = asObject(v, what);
		const unknown = Object.keys(o).filter(k => !SOURCE_KEYS.includes(k));
		if (unknown.length) throw new Error(`${what} has keys the Usage view doesn't know: ${unknown.join(', ')}`);
		const name = text(o, 'name', what);
		const kind = text(o, 'kind', `${what} (${name})`);
		if (!KINDS.includes(kind as SourceConfig['kind'])) throw new Error(`${what} (${name}) has kind "${kind}"; it should be one of ${KINDS.join(', ')}`);
		const ssh = list(o, 'ssh', `${what} (${name})`);
		if (!ssh.length || !ssh.every(a => typeof a === 'string' && a)) throw new Error(`${what} (${name}) needs "ssh" as a list of non-empty strings, the arguments that reach it with ssh`);
		return {name, host: text(o, 'host', `${what} (${name})`), group: text(o, 'group', `${what} (${name})`), kind: kind as SourceConfig['kind'], ssh: ssh as string[]};
	});
	if (!sources.length) throw new Error(`${where} lists no sources`);
	const names = sources.map(s => s.name);
	const twice = names.filter((n, i) => names.indexOf(n) !== i);
	if (twice.length) throw new Error(`${where} names more than one source ${[...new Set(twice)].join(', ')}`);
	// Antigravity's limits are one account's, read in one place.
	const agy = sources.filter(s => s.kind === 'agy-limits');
	if (agy.length > 1) throw new Error(`${where} has more than one agy-limits entry (${agy.map(s => s.name).join(', ')}); Antigravity's limits are read in one place`);
	return sources;
};
