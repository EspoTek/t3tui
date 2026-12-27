// The tools agents are given (`t3tui agent-tools`), run as T3 runs them: over
// stdin and stdout, beside a T3 database of this test's own.
//   npx tsx tests/agent-tools-test.mts
import {execFileSync, spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {INSTRUCTIONS} from '../src/desk/instructions.ts';
import {TOOLS_MARK, isStale, launch} from '../src/desk/switch.ts';
import {TOOLS} from '../src/desk/tools/index.ts';
import {needsYou} from '../src/desk/tools/needs_you.ts';
import {news} from '../src/desk/tools/news.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};
const home = mkdtempSync(join(tmpdir(), 't3tui-tools-'));
mkdirSync(join(home, 'userdata'));
const db = new DatabaseSync(join(home, 'userdata/statev2.sqlite'));
db.exec(`
	CREATE TABLE orchestration_v2_projection_turn_items (turn_item_id TEXT, thread_id TEXT, ordinal INTEGER, type TEXT, payload_json TEXT);
	CREATE TABLE orchestration_v2_projection_runs (run_id TEXT, thread_id TEXT, ordinal INTEGER, payload_json TEXT);
	CREATE TABLE orchestration_v2_projection_messages (message_id TEXT, thread_id TEXT, role TEXT, created_at TEXT, payload_json TEXT);
	CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, payload_json TEXT);
`);
const at = '2026-12-26T10:00:00.000Z';
let n = 0;
const thread = (id: string, more: object = {}) => db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?, ?)').run(id, JSON.stringify({id, lineage: {parentThreadId: null, relationshipToParent: null}, ...more}));
const called = (threadId: string, tool: string, input: unknown) =>
	db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)').run(`i${++n}`, threadId, n, 'dynamic_tool', JSON.stringify({id: `i${n}`, type: 'dynamic_tool', status: 'completed', startedAt: at, updatedAt: at, runId: 'r', parentItemId: null, toolName: `t3tui.${tool}`, input}));
thread('T');
db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)').run('r', 'T', 1, JSON.stringify({id: 'r', status: 'running'}));
db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)').run('q', 'T', 0, 'user_message', JSON.stringify({id: 'q', type: 'user_message', status: 'completed', startedAt: at, updatedAt: at, runId: 'r', messageId: 'mq', text: 'Which colour is earth? Black?'}));
db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('mq', 'T', 'user', at, JSON.stringify({id: 'mq', createdBy: 'user'}));
thread('sub', {lineage: {parentThreadId: 'T', relationshipToParent: 'subagent'}});
thread('sent', {delegatedFrom: {environmentId: 'e', threadId: 'T'}});
thread('other');
const question = (id: string, text: string) => ({id, kind: 'question', text});
called('other', needsYou.name, {items: [question('elsewhere', 'In another thread?')]});

// A server and what it answers, by the id of what it was asked.
const serve = async (threadId: string | undefined, dir = home) => {
	const child = spawn(join(import.meta.dirname, '../bin/t3tui'), ['agent-tools'], {env: {...process.env, T3CODE_HOME: dir, ...(threadId === undefined ? {T3CODE_THREAD_ID: ''} : {T3CODE_THREAD_ID: threadId})}});
	const waiting = new Map<number, (v: any) => void>();
	let buffer = '';
	let errors = '';
	child.stderr.on('data', d => (errors += d));
	child.stdout.on('data', d => {
		buffer += d;
		for (let i; (i = buffer.indexOf('\n')) !== -1; buffer = buffer.slice(i + 1)) {
			const m = JSON.parse(buffer.slice(0, i)) as {id: number};
			waiting.get(m.id)?.(m);
		}
	});
	const exited = new Promise<number | null>(done => child.on('close', done));
	let id = 0;
	const ask = (method: string, params: unknown) =>
		Promise.race([
			new Promise<any>(done => {
				waiting.set(++id, done);
				child.stdin.write(`${JSON.stringify({jsonrpc: '2.0', id, method, params})}\n`);
			}),
			exited.then(code => ({exited: code, errors})),
		]);
	const hello = await ask('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}});
	if (!hello.exited) child.stdin.write(`${JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'})}\n`);
	return {
		hello,
		tools: async () => (await ask('tools/list', {})).result?.tools as any[],
		call: async (name: string, input: unknown) => {
			const r = await ask('tools/call', {name, arguments: input});
			return {text: (r.result?.content?.[0]?.text ?? JSON.stringify(r.error ?? r)) as string, error: r.result?.isError === true || !!r.error};
		},
		end: () => {
			child.stdin.end();
			return exited;
		},
	};
};

const [own, sub, sent, none, gone] = await Promise.all([serve('T'), serve('sub'), serve('sent'), serve(undefined), serve('T', join(home, 'nowhere'))]);
{
	const tools = await own.tools();
	check('an agent is offered every tool', JSON.stringify(tools.map(t => t.name)) === JSON.stringify(TOOLS.map(t => t.name)), tools?.map(t => t.name));
	check('up front, for Claude', tools.every(t => t._meta?.['anthropic/alwaysLoad'] === true), tools.map(t => t._meta));
	check('each with what it takes', tools.every(t => t.inputSchema.type === 'object' && t.description.length > 100), tools.map(t => t.inputSchema));
	check('and is told what they are for', own.hello.result?.instructions === INSTRUCTIONS, own.hello);
	const first = INSTRUCTIONS.split('\n')[0]!;
	check('in a first line that says it all and that Codex shows whole', first.length <= 240 && first.includes(needsYou.name) && first.includes(news.name) && first.includes('EVERY turn'), first);
	check('and the rest within what Claude Code shows', Buffer.byteLength(INSTRUCTIONS) < 2000);
	const told = (await own.call(news.name, {items: [{kind: 'did', text: 'It works.'}]})).text;
	check('news is shown, and what is still to be said this turn is asked for', told.includes('NEEDS YOU: nothing.') && told.includes(`call ${needsYou.name}`), told);
	const asked = (await own.call(needsYou.name, {answer: 'Yes.', items: [question('which', 'Which one?')]})).text;
	check('it hears what their screen says now', asked.includes('which (“Which one?”)') && !asked.includes('Before you end this turn'), asked);
	check('one thread’s questions aren’t another’s', !asked.includes('elsewhere'), asked);
	called('T', needsYou.name, {items: [question('which', 'Which one?')]});
	called('T', 'todo', {todo: [{text: 'Measure it', state: 'doing'}, {text: 'Ship it', state: 'open'}, {text: 'Old', state: 'done'}], untested: ['On hardware']});
	called('T', 'result', {id: 'speeds', title: 'Speeds', columns: ['a', 'b'], rows: [['x', 1]]});
	const open = (await own.call('todo', {})).text;
	check('any call reads back all that is there', ['which', 'Measure it (doing)', 'Ship it', 'On hardware', 'speeds'].every(x => open.includes(x)) && !open.includes('Old'), open);
	check('without asking for what it has said this turn', !open.includes('Before you end this turn'), open);
	const dropped = (await own.call(needsYou.name, {answer: 'Yes.', items: [question('other', 'Another?')]})).text;
	check('one left out unanswered is pointed out, in case it was forgotten', /Taken off, though they hadn't answered it here: which/.test(dropped) && dropped.includes('Another?'), dropped);
	check('one kept isn’t', !(await own.call(needsYou.name, {answer: 'Yes.', items: [question('which', 'Which one?')]})).text.includes('Taken off'));
	const answered = (await own.call(needsYou.name, {answer: 'Yes, black is earth.', items: [question('which', 'Which one?')]})).text;
	check('it hears that the answer is there', answered.startsWith('Their screen now says:\nANSWER: “Yes, black is earth.”'), answered);
	check('and is told when it left a question of yours without one', (await own.call(needsYou.name, {answer: null, items: [question('which', 'Which one?')]})).text.includes('Their last message has a question in it') && !answered.includes('has a question in it'));
	check('but it has to say so', (await own.call(needsYou.name, {items: []})).error);
	for (const [where, more] of [['row 1', {}], ['the title', {title: 'Parts, $ each', rows: [['x', 'US$4.53']]}], ['heading 2', {columns: ['a', 'Price ($)'], rows: [['x', '4.53']]}]] as const) {
		const money = await own.call('result', {id: 'bom', title: 'Parts', columns: ['a', 'b'], rows: [['x', '$4.53']], ...more});
		check(`money that doesn’t say whose it is is sent back, from ${where}`, money.error && money.text.includes(`in ${where} doesn't say whose money it is`) && money.text.includes('AU$4.53'), money);
	}
	check('and shown once it does', !(await own.call('result', {id: 'bom', title: 'Parts', columns: ['a', 'b'], rows: [['x', 'US$4.53']]})).error);
	const bad = await own.call('result', {id: 'x', title: 'X', columns: ['a', 'b'], rows: [['only one']]});
	check('a result that doesn’t add up is sent back, saying why', bad.error && bad.text.includes('row 1 has 1 values for 2 columns'), bad);
	const where = await own.call(needsYou.name, {answer: null, items: [{id: 'run', kind: 'action', text: 'Run this', command: 'sudo true'}]});
	check('a command without where it runs is sent back', where.error && where.text.includes('say where the command runs'), where);
	// A password is asked for with T3's request_secret, never as text to read or a
	// command that asks for it in their terminal. The first is the shape of a real
	// call (27 Dec 2026), with made-up words.
	const refused = async (name: string, item: Record<string, unknown>) => {
		const got = await own.call(needsYou.name, {answer: null, items: [{id: 'it', kind: 'action', text: 'Do it', ...item}]});
		check(name, got.error && got.text.startsWith('Not shown') && got.text.includes('request_secret') && got.text.includes('sudo -S'), got);
	};
	await refused('a command that asks for their password is sent back, with what to do instead', {text: 'Type the laptop’s password so it never sleeps, even unplugged', command: "sudo sh -c 'pmset -a sleep 0'", runs_on: 'Laptop (lap)'});
	await refused('so is one that does it over ssh', {command: 'ssh lap sudo pmset -a sleep 0', runs_on: 'this machine'});
	await refused('and an item that asks for one in words', {text: 'Type the laptop’s password so it never sleeps'});
	await refused('or in why it is asked', {text: 'Keep the laptop awake', why: 'Paste the API key for the staging server here.'});
	for (const [what, item] of [
		['a sudo that never asks', {command: 'sudo -n pmset -g', runs_on: 'this machine'}],
		['a word that only has sudo in it', {command: 'pseudo-sudoku --solve', runs_on: 'this machine'}],
		['a password they change themselves', {text: 'Reset the router’s admin password'}],
	] as const)
		check(`but not ${what}`, !(await own.call(needsYou.name, {answer: null, items: [{id: 'it', kind: 'action', text: 'Do it', ...item}]})).error, item);
	const big = await own.call(news.name, {items: [{kind: 'did', text: 'Big.', detail: '字'.repeat(5900)}]});
	check('one T3 would cut short is sent back', big.error && /Not shown: that is 18 KB/.test(big.text), big);
}
for (const [who, server] of [['a subagent', sub], ['an agent another machine sent work to', sent]] as const) {
	const tools = await server.tools();
	const told = await server.call(needsYou.name, {answer: null, items: [question('which', 'Which one?')]});
	// The same tools as any other thread, since T3 may hand on what one was offered.
	check(`${who} is offered the same, and told that nobody would see it`, tools.length === TOOLS.length && told.error && told.text.includes('you work for another agent'), {tools: tools?.length, told});
}
check('outside a thread it says what is missing', none.hello.exited === 1 && none.hello.errors.includes('T3CODE_THREAD_ID is not set'), none.hello);
{
	const told = await gone.call(news.name, {items: [{kind: 'did', text: 'It works.'}]});
	check('without T3’s database a message still arrives, and it says what it couldn’t read', !told.error && told.text.startsWith('On their screen.') && told.text.includes('nowhere/userdata/statev2.sqlite'), told);
}
{
	const run = (id: string, status: string) => db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)').run(id, 'back', ++n, JSON.stringify({id, status}));
	const put = (runId: string, type: string, more: object) => db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)').run(`i${++n}`, 'back', n, type, JSON.stringify({id: `i${n}`, type, status: 'completed', startedAt: at, updatedAt: at, runId, parentItemId: null, ...more}));
	thread('back');
	run('kept', 'completed');
	run('undone', 'rolled_back');
	run('waiting', 'queued');
	put('kept', 'dynamic_tool', {toolName: `t3tui.${needsYou.name}`, input: {items: [question('first', 'Still open?')]}});
	const asked = `i${n}`;
	put('undone', 'dynamic_tool', {toolName: 't3tui.todo', input: {todo: [{text: 'A step you took back', state: 'open'}]}});
	db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('m1', 'back', 'user', at, JSON.stringify({id: 'm1', createdBy: 'user', context: {records: [{kind: 't3tui', payload: {answers: [{key: `${asked}:0`, text: 'Yes'}]}}]}}));
	put('waiting', 'user_message', {messageId: 'm1', text: 'Yes', inputIntent: 'queued_turn'});
	const back = await serve('back');
	const open = (await back.call('todo', {})).text;
	check('what a rewind took back is gone, and an answer still in the queue hasn’t been given', open.includes('Still open?') && !open.includes('took back'), open);
	thread('fork', {lineage: {parentThreadId: 'T', relationshipToParent: 'fork'}});
	const fork = await serve('fork');
	check('a fork is told its earlier lists aren’t in what it reads', (await fork.call('todo', {})).text.includes('forked') && !(await fork.call('todo', {untested: ['All of it']})).text.includes('forked'));
	await Promise.all([back.end(), fork.end()]);
}
{
	// What T3 is told to run for an installed t3tui, on a machine with another home.
	const {command, args} = launch(117);
	const there = mkdtempSync(join(tmpdir(), 't3tui-home-'));
	mkdirSync(join(there, '.local/bin'), {recursive: true});
	writeFileSync(join(there, '.local/bin/t3tui'), '#!/bin/sh\necho "$0 $*"\n', {mode: 0o755});
	const ran = execFileSync(command, args, {env: {HOME: there}, encoding: 'utf8'}).trim();
	check('the setting names no machine’s own folder, and finds the t3tui of the one it is on', !JSON.stringify({command, args}).includes(homedir()) && ran === `${there}/.local/bin/t3tui agent-tools`, {command, args, ran});
	rmSync(there, {recursive: true});

	const by = (build: number, tools: string) => ({command, args: ['-c', args[1]!.replace(/# .*$/, `# ${build} ${tools}`)]});
	check('it says which tools it is from', args[1]!.endsWith(`agent-tools # 117 ${TOOLS_MARK}`), args);
	check('one from an older build with other tools is written again', isStale(by(116, 'abcd1234'), 117) && isStale({command, args: ['-c', args[1]!.replace(/ # .*$/, '')]}, 117));
	check('one with the same tools isn’t, which would cut off the turns that are running for nothing', !isStale(by(116, TOOLS_MARK), 117));
	check('nor one from a newer build, on a machine that was updated first', !isStale(by(118, 'abcd1234'), 117) && !isStale(by(117, 'abcd1234'), 117));
	check('nor a checkout’s, or somebody else’s', !isStale(launch(null), 117) && !isStale({command: '/bin/sh', args: ['-c', 'exec other # 1 abcd1234']}, 117) && !isStale({}, 117));
}
check('it ends when T3 closes it', (await own.end()) === 0);
await Promise.all([sub.end(), sent.end(), gone.end()]);

db.close();
rmSync(home, {recursive: true});
process.exit(failures ? 1 : 0);
