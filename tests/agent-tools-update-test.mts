// An update of t3tui while agents work: the tools program of a release (its two
// bundles), run as T3 runs it, with the folder it is in swapped underneath it.
//   npx tsx tests/agent-tools-update-test.mts
import {execFileSync, spawn} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TOOLS} from '../src/desk/tools/index.ts';
import {progress} from '../src/desk/tools/progress.ts';
import {tell} from '../src/desk/tools/tell.ts';
import {until} from './until.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
const work = mkdtempSync(join(tmpdir(), 't3tui-tools-update-'));
const installed = join(work, 't3tui');
mkdirSync(installed);
execFileSync(join(import.meta.dirname, '../scripts/bundle-agent-tools.sh'), [installed]);

const CHANGED = 'notifications/tools/list_changed';
// Both ways of opening a connection: T3 takes the newer (2026-07-28), in which a
// client hears of changes only where it has asked to.
const start = (newer: boolean) => {
	const child = spawn(process.execPath, [join(installed, 'agent-tools.mjs')], {env: {...process.env, T3CODE_THREAD_ID: 'T', T3CODE_HOME: work}});
	const got: any[] = [];
	let errors = '';
	let buffer = '';
	child.stderr.on('data', d => (errors += d));
	child.stdout.on('data', d => {
		buffer += d;
		for (let i; (i = buffer.indexOf('\n')) !== -1; buffer = buffer.slice(i + 1)) got.push(JSON.parse(buffer.slice(0, i)));
	});
	const exited = new Promise<number | null>(done => child.on('close', done));
	const meta = newer ? {_meta: {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': {name: 'test', version: '1'}, 'io.modelcontextprotocol/clientCapabilities': {}}} : {};
	let id = 0;
	const send = (m: object) => child.stdin.write(`${JSON.stringify({jsonrpc: '2.0', ...m})}\n`);
	const ask = async (method: string, params: object): Promise<any> => {
		const mine = ++id;
		send({id: mine, method, params: {...params, ...meta}});
		await until(() => got.some(m => m.id === mine) || child.exitCode !== null);
		return got.find(m => m.id === mine) ?? {exited: child.exitCode, errors};
	};
	return {
		open: async () => {
			if (!newer) {
				await ask('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
				return send({method: 'notifications/initialized'});
			}
			await ask('server/discover', {});
			send({id: 'listen', method: 'subscriptions/listen', params: {notifications: {toolsListChanged: true}, ...meta}});
			await until(() => got.some(m => m.method === 'notifications/subscriptions/acknowledged'));
		},
		tools: async () => (await ask('tools/list', {})).result.tools as {name: string; description: string}[],
		call: async (name: string, input: object) => (await ask('tools/call', {name, arguments: input})).result as {content: {text: string}[]; isError?: boolean},
		told: () => got.filter(m => m.method === CHANGED).length,
		end: () => {
			child.stdin.end();
			return exited;
		},
		pid: child.pid,
	};
};

// The next version: one tool described another way, and one gone.
const next = join(work, 'next');
cpSync(installed, next, {recursive: true});
const file = join(next, 'agent-tools-offer.mjs');
const before = readFileSync(file, 'utf8');
const after = before.replace('One line on the user', 'NEXT VERSION: one line on the user').replace(/server: SERVER,/, 'server: SERVER, next: TOOLS.splice(TOOLS.findIndex((t) => t.name === "how_far_along_you_are"), 1),');
check('the next version is another one', after.includes('NEXT VERSION') && after.includes('next: TOOLS.splice'));
writeFileSync(file, after);

const agents = [start(false), start(true)];
await Promise.all(agents.map(a => a.open()));
const line = {kind: 'done', line: 'It works.'};
for (const a of agents) check('an agent starts with the tools that are installed', (await a.tools()).some(t => t.name === progress.name) && !(await a.call(tell.name, line)).isError);
await until(() => agents.every(a => a.told() === 0));

renameSync(installed, join(work, 'before'));
renameSync(next, installed);
rmSync(join(work, 'before'), {recursive: true});
await until(() => agents.every(a => a.told() > 0));
for (const [a, how] of [[agents[0]!, 'the older protocol'], [agents[1]!, 'the newer one']] as const) {
	const tools = await a.tools();
	check(`an update reaches a program that is running, over ${how}`, tools.some(t => t.description.startsWith('NEXT VERSION')), tools.map(t => t.description.slice(0, 40)));
	check('with a tool that was dropped gone', !tools.some(t => t.name === progress.name) && tools.length === TOOLS.length - 1, tools.map(t => t.name));
	check('its agent is told once', a.told() === 1, a.told());
	check('and its calls go on being answered', (await a.call(tell.name, line)).content[0]!.text.startsWith('On their screen.'));
}
renameSync(installed, join(work, 'removed'));
check('with t3tui removed it goes on', !(await agents[1]!.call(tell.name, line)).isError);
check('and it ends when T3 closes it', (await Promise.all(agents.map(a => a.end()))).every(code => code === 0));

rmSync(work, {recursive: true});
process.exit(failures ? 1 : 0);
