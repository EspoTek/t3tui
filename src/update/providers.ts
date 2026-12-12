import {execFile, spawn} from 'node:child_process';
import {localConnection, localToken, runningVersion} from '../t3/backend.ts';
import type {Platform} from './install.ts';

// `t3tui update`'s third part: bringing the agents T3 runs (Codex, Claude
// Code, Antigravity's agy) up to date, so that T3 offers the models that need
// a newer one. T3 holds such a model back until its agent is new enough: it
// lists GPT-6.3 Astra under the Codex provider's updateRequiredModels, with
// the minimum Codex version, rather than among its models.
//
// T3's own one-click update (server.updateProvider) can't do this. It doesn't
// know pacman, so on Linux it updates none of them, and on a Mac it doesn't
// update agy, and goes by Homebrew's local index for what the newest version
// is, which is out of date on a Mac that hasn't run `brew update` lately. So
// t3tui runs the package manager that installed each agent: pacman on Linux,
// through sudo with a rule that allows this one command (SUDOERS_FILE), and
// Homebrew on a Mac, after `brew update`. That is the same command T3's
// button runs where it can.
//
// The agents updated are every one T3 has installed and turned on. Afterwards
// T3 checks them again, and each must report the version its package now has:
// one that doesn't is an agent T3 runs from somewhere the package manager
// didn't update, and is an error.

type Kind = Platform['kind'];

// The package each driver comes in. On a Mac, Claude Code is in either of two
// casks, and whichever is installed is the one updated.
export const PACKAGES: Record<string, Record<Kind, string[]>> = {
	codex: {'linux-x64': ['openai-codex'], 'macos-arm64': ['codex']},
	claudeAgent: {'linux-x64': ['claude-code'], 'macos-arm64': ['claude-code@latest', 'claude-code']},
	antigravity: {'linux-x64': ['antigravity-cli'], 'macos-arm64': ['antigravity-cli']},
};

export const SUDOERS_FILE = '/etc/sudoers.d/t3tui-providers';
const PACMAN = '/usr/bin/pacman';
// Updates the named packages to the repositories' newest without touching
// anything else, and doesn't stop to ask. -y refreshes the package lists
// first, which a nightly job needs: they are otherwise as old as the last
// time you updated the system.
export const pacmanArgs = (packages: string[]) => [PACMAN, '-Sy', '--needed', '--noconfirm', ...packages];
export const sudoersLine = (user: string, packages: string[]) => `${user} ALL=(root) NOPASSWD: ${pacmanArgs(packages).join(' ')}`;
const BREW = '/opt/homebrew/bin/brew';

// The version a package manager gives, as the agent itself reports it: pacman
// adds an epoch ("1:") and a release ("-1"), Homebrew a build after a comma
// (agy's "1.5.29,4984632496750592").
export const bareVersion = (kind: Kind, version: string) => (kind === 'linux-x64' ? version.replace(/^\d+:/, '').replace(/-[^-]+$/, '') : version.split(',')[0]!);

export type Agent = {instanceId: string; driver: string; name: string; version: string | null};

// Everything updateProviders does to the world, so the tests can drive it.
export type ProvidersWorld = {
	kind: Kind;
	user: string;
	// The agents T3 has installed and turned on, as T3 reports them.
	agents: () => Promise<Agent[]>;
	// The installed version of a package, as its package manager reports it,
	// or null when it isn't installed: which of a driver's packages is
	// installed is what decides the one to update.
	installedOrNull: (pkg: string) => Promise<string | null>;
	// Runs the package manager on the packages, passing on what it prints.
	// Throws SudoRefused when sudo wants a password.
	upgrade: (packages: string[]) => Promise<void>;
	// Has T3 check the agents again, and reports them as T3 then sees them.
	recheck: (instanceIds: string[]) => Promise<Agent[]>;
	say: (line: string) => void;
};

export class SudoRefused extends Error {}

export const updateProviders = async (w: ProvidersWorld) => {
	const agents = await w.agents();
	if (!agents.length) throw new Error('T3 has no agent installed and turned on here, so there is nothing to update');
	const targets: {agent: Agent; pkg: string}[] = [];
	for (const agent of agents) {
		const candidates = PACKAGES[agent.driver]?.[w.kind];
		if (!candidates) throw new Error(`t3tui doesn't know which package ${agent.name} (T3's ${agent.driver} driver) comes in, so it can't update it`);
		const installed: string[] = [];
		for (const pkg of candidates) if ((await w.installedOrNull(pkg)) !== null) installed.push(pkg);
		const manager = w.kind === 'linux-x64' ? 'pacman' : 'Homebrew';
		if (installed.length !== 1)
			throw new Error(
				installed.length
					? `${agent.name} is installed from more than one package (${installed.join(', ')}), so t3tui can't tell which one T3 runs; uninstall all but one`
					: `${agent.name} isn't installed from ${manager} (no ${candidates.join(' or ')} package), so t3tui can't update it; T3 runs it from somewhere else`,
			);
		targets.push({agent, pkg: installed[0]!});
	}

	const packages = targets.map(t => t.pkg);
	w.say(`updating ${targets.map(t => `${t.agent.name} (${t.pkg}, ${t.agent.version ?? 'version unknown'})`).join(', ')}`);
	try {
		await w.upgrade(packages);
	} catch (error) {
		if (!(error instanceof SudoRefused)) throw error;
		throw new Error(`pacman needs root, and sudo asked for a password, which the nightly job can't give. Allow this one command without a password by putting this line in ${SUDOERS_FILE} (sudo visudo -f ${SUDOERS_FILE}): ${sudoersLine(w.user, packages)}`);
	}

	const after = await w.recheck(targets.map(t => t.agent.instanceId));
	const wrong: string[] = [];
	for (const {agent, pkg} of targets) {
		const now = after.find(a => a.instanceId === agent.instanceId);
		if (!now) throw new Error(`T3 no longer lists ${agent.name} after checking it again`);
		const packaged = await w.installedOrNull(pkg);
		if (packaged === null) throw new Error(`${pkg} is no longer installed after updating it`);
		const want = bareVersion(w.kind, packaged);
		if (now.version !== want) wrong.push(`${agent.name}: T3 runs ${now.version ?? 'a version it can’t tell'}, but ${pkg} is ${want}`);
		else w.say(now.version === agent.version ? `${agent.name} is up to date (${want})` : `${agent.name} updated from ${agent.version ?? 'an unknown version'} to ${want}`);
	}
	if (wrong.length) throw new Error(`after updating, T3 doesn't run the versions the packages now have, so it runs these agents from somewhere else: ${wrong.join('; ')}`);
};

// ---------------------------------------------------------------- the real world

type ServerProvider = {instanceId: string; driver: string; displayName?: string; enabled?: boolean; installed: boolean; version: string | null};

// pacman and Homebrew need nothing from your PATH but their own folders.
const ENV = () => ({...process.env, PATH: '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin'});

const run = (cmd: string, args: string[]): Promise<{code: number; stdout: string; stderr: string}> =>
	new Promise((resolve, reject) =>
		execFile(cmd, args, {env: ENV(), timeout: 60_000}, (error, stdout, stderr) => {
			if (error && typeof error.code !== 'number') return reject(new Error(`${cmd} ${args.join(' ')} failed: ${error.message}`));
			resolve({code: error ? (error.code as number) : 0, stdout, stderr});
		}),
	);

// Runs a command that may take minutes, passing on what it prints a line at a time.
const stream = (cmd: string, args: string[], say: (line: string) => void, prefix: string): Promise<{code: number; output: string}> =>
	new Promise((resolve, reject) => {
		const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe'], env: ENV()});
		let output = '';
		const pass = (s: NodeJS.ReadableStream) => {
			let rest = '';
			s.setEncoding('utf8');
			s.on('data', (d: string) => {
				output += d;
				const lines = (rest + d).split(/\r?\n|\r/);
				rest = lines.pop()!;
				for (const l of lines) if (l.trim()) say(`${prefix}: ${l.trimEnd()}`);
			});
			s.on('end', () => rest.trim() && say(`${prefix}: ${rest.trimEnd()}`));
		};
		pass(child.stdout);
		pass(child.stderr);
		child.on('error', reject);
		child.on('close', (code, signal) => (signal ? reject(new Error(`${cmd} ${args.join(' ')} was ended by ${signal}`)) : resolve({code: code!, output})));
	});

const installedOrNull = async (kind: Kind, pkg: string): Promise<string | null> => {
	if (kind === 'linux-x64') {
		const r = await run(PACMAN, ['-Q', pkg]);
		if (r.code === 1 && r.stderr.includes('was not found')) return null;
		if (r.code !== 0) throw new Error(`pacman -Q ${pkg} exited with ${r.code}: ${r.stderr.trim()}`);
		const m = /^\S+ (\S+)\n?$/.exec(r.stdout);
		if (!m) throw new Error(`pacman -Q ${pkg} printed ${JSON.stringify(r.stdout)}, not "<name> <version>"`);
		return m[1]!;
	}
	const r = await run(BREW, ['list', '--cask', '--versions', pkg]);
	// Homebrew answers 1 with nothing printed for a cask that isn't installed.
	if (r.code === 1 && !r.stdout.trim()) return null;
	if (r.code !== 0) throw new Error(`brew list --cask --versions ${pkg} exited with ${r.code}: ${r.stderr.trim()}`);
	const m = /^\S+ (\S+)\n?$/.exec(r.stdout);
	if (!m) throw new Error(`brew list --cask --versions ${pkg} printed ${JSON.stringify(r.stdout)}, not "<cask> <version>"`);
	return m[1]!;
};

const upgrade = async (kind: Kind, packages: string[], say: (line: string) => void) => {
	if (kind === 'linux-x64') {
		const r = await stream('/usr/bin/sudo', ['-n', ...pacmanArgs(packages)], say, 'pacman');
		if (r.code !== 0 && /sudo: (a password is required|a terminal is required)/.test(r.output)) throw new SudoRefused();
		if (r.code !== 0) throw new Error(`sudo pacman -Sy ${packages.join(' ')} exited with ${r.code}`);
		return;
	}
	const fetched = await stream(BREW, ['update'], say, 'brew');
	if (fetched.code !== 0) throw new Error(`brew update exited with ${fetched.code}`);
	const r = await stream(BREW, ['upgrade', '--cask', ...packages], say, 'brew');
	if (r.code !== 0) throw new Error(`brew upgrade --cask ${packages.join(' ')} exited with ${r.code}`);
};

const agentOf = (p: ServerProvider): Agent => ({instanceId: p.instanceId, driver: p.driver, name: p.displayName ?? p.instanceId, version: p.version});

export const realProvidersWorld = (kind: Kind, user: string, say: (line: string) => void): ProvidersWorld => {
	// Asked for when it is used: `t3tui update` may have restarted T3 into a
	// new version just before, and only that version's t3 can log in.
	const config = async () => {
		const conn = localConnection(localToken(runningVersion()));
		try {
			return await conn.call<{providers: ServerProvider[]}>('server.getConfig', {});
		} finally {
			conn.close();
		}
	};
	return {
		kind,
		user,
		agents: async () => (await config()).providers.filter(p => p.enabled !== false && p.installed).map(agentOf),
		installedOrNull: pkg => installedOrNull(kind, pkg),
		upgrade: packages => upgrade(kind, packages, say),
		recheck: async instanceIds => {
			const conn = localConnection(localToken(runningVersion()));
			try {
				// One call per agent, all at once, as /model's refresh does.
				await Promise.all(instanceIds.map(instanceId => conn.call('server.refreshProviders', {instanceId, refreshModels: true})));
				return (await conn.call<{providers: ServerProvider[]}>('server.getConfig', {})).providers.map(agentOf);
			} finally {
				conn.close();
			}
		},
		say,
	};
};
