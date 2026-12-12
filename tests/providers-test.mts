// `t3tui update`'s agents part (src/update/providers.ts), driven against a
// made-up T3 and package manager whose answers are copied from real ones:
// T3's getConfig on omarchy and on the Mac mini, `pacman -Q` and
// `brew list --cask --versions`. No T3, no package manager, no network.
//   npx tsx tests/providers-test.mts
import {PACKAGES, SUDOERS_FILE, SudoRefused, bareVersion, sudoersLine, updateProviders, type Agent, type ProvidersWorld} from '../src/update/providers.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const rejects = async (fn: () => Promise<unknown>): Promise<string | null> => {
	try {
		await fn();
	} catch (error) {
		return (error as Error).message;
	}
	return null;
};

// T3's names and versions for its agents, as getConfig gave them on 2026-12-12.
const OMARCHY: Agent[] = [
	{instanceId: 'codex', driver: 'codex', name: 'Codex', version: '0.174.0'},
	{instanceId: 'claudeAgent', driver: 'claudeAgent', name: 'Claude', version: '2.1.337'},
	{instanceId: 'antigravity', driver: 'antigravity', name: 'Antigravity', version: '1.5.25'},
];
const MINI: Agent[] = [
	{instanceId: 'codex', driver: 'codex', name: 'Codex', version: '0.170.0'},
	{instanceId: 'claudeAgent', driver: 'claudeAgent', name: 'Claude', version: '2.1.328'},
	{instanceId: 'antigravity', driver: 'antigravity', name: 'Antigravity', version: '1.5.20'},
];

// A package manager holding `before`, which an upgrade moves to `after`, and
// a T3 that then reports `reports` (by default, what the packages now hold).
const world = (o: {kind: ProvidersWorld['kind']; agents: Agent[]; before: Record<string, string>; after: Record<string, string>; reports?: Record<string, string | null>; sudo?: 'refuses'}) => {
	let held = {...o.before};
	const upgrades: string[][] = [];
	const said: string[] = [];
	const w: ProvidersWorld = {
		kind: o.kind,
		user: 'esposch',
		agents: async () => o.agents,
		installedOrNull: async pkg => held[pkg] ?? null,
		upgrade: async packages => {
			upgrades.push(packages);
			if (o.sudo === 'refuses') throw new SudoRefused();
			for (const p of packages) held[p] = o.after[p] ?? held[p]!;
		},
		recheck: async ids =>
			o.agents
				.filter(a => ids.includes(a.instanceId))
				.map(a => {
					const pkg = Object.keys(held).find(p => PACKAGES[a.driver]![o.kind].includes(p))!;
					return {...a, version: o.reports && a.instanceId in o.reports ? o.reports[a.instanceId]! : bareVersion(o.kind, held[pkg]!)};
				}),
		say: line => said.push(line),
	};
	return {w, upgrades, said};
};

// ---- versions as the package managers give them

same('pacman: the release goes', bareVersion('linux-x64', '0.177.3-1'), '0.177.3');
same('pacman: and an epoch', bareVersion('linux-x64', '1:2.1.346-2'), '2.1.346');
same('Homebrew: the build after the comma goes', bareVersion('macos-arm64', '1.5.20,6722198040346624'), '1.5.20');
same('Homebrew: a plain version stays', bareVersion('macos-arm64', '0.177.3'), '0.177.3');

// ---- omarchy: three pacman packages

{
	const t = world({
		kind: 'linux-x64',
		agents: OMARCHY,
		before: {'openai-codex': '0.174.0-1', 'claude-code': '2.1.337-1', 'antigravity-cli': '1.5.25-1'},
		after: {'openai-codex': '0.177.3-1', 'claude-code': '2.1.346-1', 'antigravity-cli': '1.5.30-1'},
	});
	same('linux: no error', await rejects(() => updateProviders(t.w)), null);
	same('linux: one pacman run for every agent, in T3’s order', t.upgrades, [['openai-codex', 'claude-code', 'antigravity-cli']]);
	check('linux: it says what each went from and to', t.said.includes('Codex updated from 0.174.0 to 0.177.3') && t.said.includes('Antigravity updated from 1.5.25 to 1.5.30'), t.said.join('\n'));
}
{
	const v = {'openai-codex': '0.177.3-1', 'claude-code': '2.1.346-1', 'antigravity-cli': '1.5.30-1'};
	const t = world({kind: 'linux-x64', agents: OMARCHY.map(a => ({...a, version: bareVersion('linux-x64', Object.values(v)[OMARCHY.indexOf(a)]!)})), before: v, after: v});
	await updateProviders(t.w);
	check('linux: nothing newer is "up to date", not "updated"', t.said.includes('Codex is up to date (0.177.3)'), t.said.join('\n'));
}
{
	const t = world({kind: 'linux-x64', agents: OMARCHY, before: {'openai-codex': '0.174.0-1', 'claude-code': '2.1.337-1', 'antigravity-cli': '1.5.25-1'}, after: {}, sudo: 'refuses'});
	const error = await rejects(() => updateProviders(t.w));
	const line = 'esposch ALL=(root) NOPASSWD: /usr/bin/pacman -Sy --needed --noconfirm openai-codex claude-code antigravity-cli';
	check('linux: sudo asking for a password says which sudoers line to add, and where', error?.includes(line) === true && error.includes(SUDOERS_FILE), `${error}`);
	same('linux: the line is the command the job runs, word for word', sudoersLine('esposch', ['openai-codex', 'claude-code', 'antigravity-cli']), line);
}

// ---- the Mac mini: Homebrew casks, Claude Code in claude-code@latest

{
	const t = world({
		kind: 'macos-arm64',
		agents: MINI,
		before: {codex: '0.170.0', 'claude-code@latest': '2.1.328', 'antigravity-cli': '1.5.20,6722198040346624'},
		after: {codex: '0.177.3', 'claude-code@latest': '2.1.346', 'antigravity-cli': '1.5.29,4984632496750592'},
	});
	same('mac: no error', await rejects(() => updateProviders(t.w)), null);
	same('mac: Claude Code from whichever of its casks is installed', t.upgrades, [['codex', 'claude-code@latest', 'antigravity-cli']]);
	check('mac: agy’s version without Homebrew’s build', t.said.includes('Antigravity updated from 1.5.20 to 1.5.29'), t.said.join('\n'));
}
{
	const t = world({kind: 'macos-arm64', agents: MINI, before: {codex: '0.170.0', 'claude-code@latest': '2.1.328', 'claude-code': '2.1.300', 'antigravity-cli': '1.5.20,1'}, after: {}});
	const error = await rejects(() => updateProviders(t.w));
	check('mac: Claude Code in both casks is an error, before anything is upgraded', error?.includes('claude-code@latest, claude-code') === true && t.upgrades.length === 0, `${error}`);
}

// ---- agents t3tui can't update

{
	const t = world({kind: 'macos-arm64', agents: MINI, before: {'claude-code@latest': '2.1.328', 'antigravity-cli': '1.5.20,1'}, after: {}});
	const error = await rejects(() => updateProviders(t.w));
	check('an agent installed some other way is an error, and nothing is upgraded', error?.includes("Codex isn't installed from Homebrew") === true && t.upgrades.length === 0, `${error}`);
}
{
	const t = world({kind: 'linux-x64', agents: [...OMARCHY, {instanceId: 'cursor', driver: 'cursor', name: 'Cursor', version: '2026.05.09'}], before: {'openai-codex': '0.177.3-1', 'claude-code': '2.1.346-1', 'antigravity-cli': '1.5.30-1'}, after: {}});
	const error = await rejects(() => updateProviders(t.w));
	check('an agent t3tui has no package for is an error, and nothing is upgraded', error?.includes("Cursor (T3's cursor driver)") === true && t.upgrades.length === 0, `${error}`);
}
{
	const t = world({kind: 'linux-x64', agents: [], before: {}, after: {}});
	check('no agents at all is an error', (await rejects(() => updateProviders(t.w)))?.includes('nothing to update') === true);
}

// ---- T3 running something other than what was updated

{
	const t = world({
		kind: 'linux-x64',
		agents: OMARCHY,
		before: {'openai-codex': '0.174.0-1', 'claude-code': '2.1.337-1', 'antigravity-cli': '1.5.25-1'},
		after: {'openai-codex': '0.177.3-1', 'claude-code': '2.1.346-1', 'antigravity-cli': '1.5.30-1'},
		reports: {codex: '0.174.0'},
	});
	const error = await rejects(() => updateProviders(t.w));
	check('T3 still reporting the old version afterwards is an error that names both', error?.includes('Codex: T3 runs 0.174.0, but openai-codex is 0.177.3') === true, `${error}`);
	check('and the agents that did update are still reported', t.said.includes('Claude updated from 2.1.337 to 2.1.346'), t.said.join('\n'));
}

if (failures) {
	console.log(`\n${failures} failed`);
	process.exit(1);
}
console.log('\nall passed');
