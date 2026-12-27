// The tools agents are given (`t3tui agent-tools`), run as T3 runs them: over
// stdin and stdout, beside a T3 database of this test's own.
//   npx tsx tests/agent-tools-test.mts
import {execFileSync, spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import * as z from 'zod/v4';
import {INSTRUCTIONS} from '../src/desk/instructions.ts';
import {launch, programOf} from '../src/desk/switch.ts';
import {EARLIER} from '../src/desk/tools/earlier.ts';
import {handOver} from '../src/desk/tools/hand_over.ts';
import {TOOLS} from '../src/desk/tools/index.ts';
import {tell} from '../src/desk/tools/tell.ts';

// What each tool has taken in any version so far. After a change that takes more,
// write it again: npx tsx tests/agent-tools-test.mts --write
const TAKEN = join(import.meta.dirname, 'agent-tools-taken.json');
type Schema = {[k: string]: any};
// Where `after` refuses something `before` took, or no longer reads it.
const AT_MOST = ['maxLength', 'maxItems', 'maximum'];
const AT_LEAST = ['minLength', 'minItems', 'minimum'];
const narrower = (before: Schema, after: Schema, at: string): string[] => {
	const either = (s: Schema): Schema[] | undefined => s['anyOf'];
	if (either(before)) return either(before)!.flatMap(b => narrower(b, after, at));
	if (either(after)) {
		const each = either(after)!.map(a => narrower(before, a, at));
		return each.find(found => !found.length) ?? each[0]!;
	}
	const found: string[] = [];
	for (const [key, value] of Object.entries(after)) {
		const was = before[key];
		if (key === 'description' || key === '$schema') continue;
		if (key === 'properties') {
			for (const [name, b] of Object.entries((was ?? {}) as Schema)) found.push(...(value[name] ? narrower(b, value[name], `${at}.${name}`) : [`${at}.${name} is gone`]));
		} else if (key === 'items' && was) found.push(...narrower(was, value, `${at}[]`));
		else if (key === 'required') found.push(...value.filter((r: string) => !((was ?? []) as string[]).includes(r)).map((r: string) => `${at}.${r} is required`));
		else if (key === 'enum' && was) found.push(...was.filter((w: unknown) => !value.includes(w)).map((w: unknown) => `${at} doesn't take ${w}`));
		else if (AT_MOST.includes(key) ? was === undefined || was > value : AT_LEAST.includes(key) ? was === undefined || was < value : JSON.stringify(was) !== JSON.stringify(value)) found.push(`${at}: ${key} is ${JSON.stringify(value)}, and was ${JSON.stringify(was)}`);
	}
	return found;
};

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
const question = (id: string, text: string) => ({id, kind: 'question', text, why: 'It is all you need to know.'});
// The whole of a hand-over, with nothing in it but what a test is about.
const over = (more: object = {}) => ({answer: 'Yes.', waiting_on_them: [], also_know: [], corrections: [], not_tested_yet: [], still_to_come: [], still_showing: [], ...more});
called('other', handOver.name, over({waiting_on_them: [question('elsewhere', 'In another thread?')]}));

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
	check('in a first line that says it all and that Codex shows whole', first.length <= 240 && first.includes(handOver.name) && first.includes(tell.name) && first.includes('EVERY turn'), first);
	check('and all of it within what Claude Code shows, as each tool is', Buffer.byteLength(INSTRUCTIONS) < 2048 && TOOLS.every(t => Buffer.byteLength(t.description) < 2048), TOOLS.map(t => Buffer.byteLength(t.description)));
	const line = (text: string, more: object = {}) => ({kind: 'found', line: text, ...more});
	const told = (await own.call(tell.name, line('The seal leaks.'))).text;
	check('a line is shown, and how to end the turn is said', told.includes('NEEDS YOU: nothing.') && told.includes('The seal leaks.') && told.includes(`End this turn with ${handOver.name}`), told);
	const asked = (await own.call(handOver.name, over({waiting_on_them: [question('which', 'Which one?')]}))).text;
	check('it hears what their screen says now', asked.includes('which (“Which one?”)') && !asked.includes('End this turn'), asked);
	check('one thread’s questions aren’t another’s', !asked.includes('elsewhere'), asked);
	called('T', tell.name, line('The seal leaks.'));
	const code = /\[(\w{4})\] The seal leaks/.exec((await own.call(tell.name, line('It is cheap.'))).text)?.[1];
	check('each line of the turn has a code', !!code);
	const instead = (await own.call(tell.name, line('The hose leaks.', {instead_of: code}))).text;
	check('which another takes the place of', instead.includes('The hose leaks.') && !instead.includes('The seal leaks.'), instead);
	called('T', handOver.name, over({answer: null, waiting_on_them: [question('which', 'Which one?')], not_tested_yet: ['On hardware'], still_to_come: ['The long test']}));
	called('T', 'show_their_list', {id: 'list', title: 'Your list', items: [{item: 'a', state: 'done'}, {item: 'b', state: 'open'}]});
	const open = (await own.call('how_far_along_you_are', {stages: [{text: 'Measure it', state: 'doing'}, {text: 'Old', state: 'done'}]})).text;
	check('any call reads back all that is there', ['which', 'Measure it (doing)', 'On hardware', 'list (“Your list”)'].every(x => open.includes(x)) && !open.includes('Old'), open);
	const mid = (await own.call('ask_them_while_you_work', question('phone', 'Is it plugged in?'))).text;
	check('one more thing can be asked in the middle, and the rest still waits', mid.includes('phone (“Is it plugged in?”)') && mid.includes('which (“Which one?”)'), mid);
	const dropped = (await own.call(handOver.name, over({waiting_on_them: [question('other', 'Another?')]}))).text;
	check('one left out unanswered is pointed out, in case it was forgotten', /Taken off, though they hadn't answered it here: which/.test(dropped) && dropped.includes('Another?'), dropped);
	check('what isn’t said again is gone', !dropped.includes('On hardware') && !dropped.includes('The long test'), dropped);
	check('one kept isn’t', !(await own.call(handOver.name, over({waiting_on_them: [question('which', 'Which one?')]}))).text.includes('Taken off'));
	const answered = (await own.call(handOver.name, over({answer: 'Yes, black is earth: the loose wire.', also_know: [{kind: 'found', line: 'The loose black wire is earth'}, {kind: 'found', line: 'The fuse is a 5 amp one'}]}))).text;
	check('it hears that the answer is there', answered.includes('ANSWER: “Yes, black is earth: the loose wire.”'), answered);
	check('and which line says it again', answered.includes('“The loose black wire is earth” seems to say what the answer says') && !answered.includes('“The fuse is a 5 amp one” seems'), answered);
	check('and is told when it left a question of yours without one', (await own.call(handOver.name, over({answer: null}))).text.includes('Their last message has a question in it') && !answered.includes('has a question in it'));
	check('but it has to say each part, if only that it is nothing', (await own.call(handOver.name, {answer: 'Yes.'})).error);
	const bom = (more: object) => own.call('show_options', {id: 'bom', title: 'Parts', verdict: 'The first.', columns: ['Each'], options: [{name: 'x', values: ['US$4.53']}, {name: 'y', values: ['US$5']}], ...more});
	for (const [where, more] of [['“x”', {options: [{name: 'x', values: ['$4.53']}, {name: 'y', values: ['US$5']}]}], ['the title', {title: 'Parts, $ each'}], ['column 1', {columns: ['Price ($)']}]] as const) {
		const money = await bom(more);
		check(`money that doesn’t say whose it is is sent back, from ${where}`, money.error && money.text.includes(`in ${where} doesn't say whose money it is`) && money.text.includes('AU$4.53'), money);
	}
	check('and shown once it does', !(await bom({})).error);
	const page = await own.call('show_page', {id: 'plan', title: 'Plan', markdown: 'It costs $5.\n\n```sh\necho $HOME $1\n```'});
	check('in a page too, but not in a command', page.error && page.text.includes('in line 1') && !(await own.call('show_page', {id: 'plan', title: 'Plan', markdown: '```sh\necho $1\n```'})).error, page);
	const bad = await bom({columns: ['Each', 'Arrives']});
	check('a comparison that doesn’t add up is sent back, saying why', bad.error && bad.text.includes('"x" has 1 values for 2 columns'), bad);
	const bare = await own.call(handOver.name, over({waiting_on_them: [{id: 'which', kind: 'question', text: 'Which one?'}]}));
	check('a question without its background is sent back', bare.error && bare.text.includes('why'), bare);
	const where = await own.call(handOver.name, over({waiting_on_them: [{id: 'run', kind: 'action', text: 'Run this', why: 'To see.', command: 'ls'}]}));
	check('a command without where it runs is sent back', where.error && where.text.includes('say where the command runs'), where);
	// A password is asked for with T3's request_secret, never as text to read or a
	// command that asks for it in their terminal. The first is the shape of a real
	// call (27 Dec 2026), with made-up words.
	const refused = async (name: string, item: Record<string, unknown>) => {
		const got = await own.call(handOver.name, over({waiting_on_them: [{id: 'it', kind: 'action', text: 'Do it', why: 'It has to be done.', ...item}]}));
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
		check(`but not ${what}`, !(await own.call(handOver.name, over({waiting_on_them: [{id: 'it', kind: 'action', text: 'Do it', why: 'It has to be done.', ...item}]}))).error, item);
	const big = await own.call(tell.name, line('Big.', {detail: '字'.repeat(5900)}));
	check('one T3 would cut short is sent back', big.error && /Not shown: that is 18 KB/.test(big.text), big);
}
for (const [who, server] of [['a subagent', sub], ['an agent another machine sent work to', sent]] as const) {
	const tools = await server.tools();
	const told = await server.call(handOver.name, over());
	// The same tools as any other thread, since T3 may hand on what one was offered.
	check(`${who} is offered the same, and told that nobody would see it`, tools.length === TOOLS.length && told.error && told.text.includes('you work for another agent'), {tools: tools?.length, told});
}
check('outside a thread it says what is missing', none.hello.exited === 1 && none.hello.errors.includes('T3CODE_THREAD_ID is not set'), none.hello);
{
	const told = await gone.call(tell.name, {kind: 'done', line: 'It works.'});
	check('without T3’s database a message still arrives, and it says what it couldn’t read', !told.error && told.text.startsWith('On their screen.') && told.text.includes('nowhere/userdata/statev2.sqlite'), told);
}
{
	const run = (id: string, status: string) => db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)').run(id, 'back', ++n, JSON.stringify({id, status}));
	const put = (runId: string, type: string, more: object) => db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)').run(`i${++n}`, 'back', n, type, JSON.stringify({id: `i${n}`, type, status: 'completed', startedAt: at, updatedAt: at, runId, parentItemId: null, ...more}));
	thread('back');
	run('kept', 'completed');
	run('undone', 'rolled_back');
	run('waiting', 'queued');
	put('kept', 'dynamic_tool', {toolName: `t3tui.${handOver.name}`, input: over({waiting_on_them: [question('first', 'Still open?')]})});
	const asked = `i${n}`;
	put('undone', 'dynamic_tool', {toolName: 't3tui.how_far_along_you_are', input: {stages: [{text: 'A step you took back', state: 'open'}]}});
	db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('m1', 'back', 'user', at, JSON.stringify({id: 'm1', createdBy: 'user', context: {records: [{kind: 't3tui', payload: {answers: [{key: `${asked}:0`, text: 'Yes'}]}}]}}));
	put('waiting', 'user_message', {messageId: 'm1', text: 'Yes', inputIntent: 'queued_turn'});
	const back = await serve('back');
	const open = (await back.call(tell.name, {kind: 'done', line: 'x'})).text;
	check('what a rewind took back is gone, and an answer still in the queue hasn’t been given', open.includes('Still open?') && !open.includes('took back'), open);
	// What you wrote since something was asked, and what you dismissed.
	thread('wrote');
	const runW = (id: string, status: string) => db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)').run(id, 'wrote', ++n, JSON.stringify({id, status}));
	const putW = (runId: string, type: string, more: object) => db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?, ?, ?)').run(`i${++n}`, 'wrote', n, type, JSON.stringify({id: `i${n}`, type, status: 'completed', startedAt: at, updatedAt: at, runId, parentItemId: null, ...more}));
	runW('w1', 'completed');
	runW('w2', 'running');
	putW('w1', 'dynamic_tool', {toolName: `t3tui.${handOver.name}`, input: over({answer: 'The gate is shut.', waiting_on_them: [question('first', 'Still open?'), question('second', 'Blue or green?')], also_know: [{kind: 'found', line: 'It opens at nine'}]})});
	putW('w1', 'dynamic_tool', {toolName: 't3tui.show_page', input: {id: 'hours', title: 'Hours', markdown: 'Nine to five.'}});
	db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)').run('m2', 'wrote', 'user', at, JSON.stringify({id: 'm2', createdBy: 'user', context: {records: [{kind: 't3tui', payload: {dismissed: [{id: 'second', text: 'Blue or green?'}]}}]}}));
	putW('w2', 'user_message', {messageId: 'm2', text: 'It is closed now.'});
	const wrote = await serve('wrote');
	const during = (await wrote.call(tell.name, {kind: 'done', line: 'x'})).text;
	check('what was asked before you wrote is off, and it is told so', during.includes('NEEDS YOU: nothing.') && /Asked before their last message, and off their screen since: first.*second/.test(during), during);
	const relisted = (await wrote.call(handOver.name, over({waiting_on_them: [question('second', 'Blue or green?')]}))).text;
	check('and at the end of its turn, what it left out, and what it lists again though you dismissed it', /off their screen since: first/.test(relisted) && /They dismissed second/.test(relisted), relisted);
	const codes = Object.fromEntries([...during.matchAll(/\[(\w{4})\] ([^·.]+)/g)].map(m => [m[2]!.trim(), m[1]!]));
	check('it is shown what it told them in earlier turns, each with a code', !!codes['The gate is shut'] && !!codes['It opens at nine'], during);
	const back2 = (await wrote.call(handOver.name, over({corrections: [{of: codes['It opens at nine'], now: 'It opens at eight.'}, {of: 'zzzz', now: null}]}))).text;
	check('to take back, after which it no longer stands', back2.includes('Correction: It opens at eight.') && back2.includes('The gate is shut') && !back2.includes('It opens at nine') && back2.includes('There is no line “zzzz”'), back2);
	check('what it showed them before comes down unless it says otherwise', back2.includes('Down from the right: hours') && back2.includes('ON THE RIGHT: nothing.') && (await wrote.call(handOver.name, over({still_showing: ['hours']}))).text.includes('ON THE RIGHT: hours'), back2);
	await wrote.end();
	thread('fork', {lineage: {parentThreadId: 'T', relationshipToParent: 'fork'}});
	const fork = await serve('fork');
	check('a fork is told its earlier lists aren’t in what it reads', (await fork.call(tell.name, {kind: 'done', line: 'x'})).text.includes('forked') && !(await fork.call(handOver.name, over({not_tested_yet: ['All of it']}))).text.includes('forked'));
	await Promise.all([back.end(), fork.end()]);
}
{
	// What T3 is told to run for an installed t3tui, on a machine with another home.
	const {command, args} = launch(true);
	const there = mkdtempSync(join(tmpdir(), 't3tui-home-'));
	mkdirSync(join(there, '.local/bin'), {recursive: true});
	writeFileSync(join(there, '.local/bin/t3tui'), '#!/bin/sh\necho "$0 $*"\n', {mode: 0o755});
	const ran = execFileSync(command, args, {env: {HOME: there}, encoding: 'utf8'}).trim();
	check('the setting names no machine’s own folder, and finds the t3tui of the one it is on', !JSON.stringify({command, args}).includes(homedir()) && ran === `${there}/.local/bin/t3tui agent-tools`, {command, args, ran});
	rmSync(there, {recursive: true});

	check('one that build 119 wrote is known to run the same', programOf({command, args: ['-c', `${args[1]} # 119 24de16d4`]}) === programOf({command, args}) && programOf({command: '/bin/sh', args: ['-c', 'exec other']}) === '/bin/sh');
}
{
	// An agent can go on with the tools of an earlier version (src/desk/server.ts). One
	// that is gone had another take its place, which an agent has at once, and its calls
	// in the record are still read.
	const taken = JSON.parse(readFileSync(TAKEN, 'utf8')) as Record<string, Schema>;
	const now = Object.fromEntries(TOOLS.map(t => [t.name, z.toJSONSchema(t.input, {io: 'input'}) as Schema]));
	const refused = Object.entries(taken).flatMap(([name, before]) => (now[name] ? narrower(before, now[name], name) : EARLIER.some(t => t.name === name) ? [] : [`${name} is gone`]));
	check('a call as it was taken before is still taken', refused.length === 0, refused);
	if (process.argv.includes('--write') && refused.length === 0) writeFileSync(TAKEN, `${JSON.stringify(now, null, '\t')}\n`);
	else check('and what is taken now is on file, for the next version (npx tsx tests/agent-tools-test.mts --write)', JSON.stringify(taken) === JSON.stringify(now));

	const text = (more: Schema = {}): Schema => ({type: 'object', properties: {a: {type: 'string', maxLength: 9, ...more}}, required: ['a']});
	check('taking more is no trouble', !narrower(text(), {...text({maxLength: 10}), properties: {...text({maxLength: 10}).properties, b: {type: 'string'}}}, '').length);
	check('and taking less is found', [text({maxLength: 8}), text({minLength: 1}), text({pattern: 'x'}), {...text(), required: ['a', 'b']}, {type: 'object', properties: {}}, text({type: 'number'})].every(after => narrower(text(), after, '').length === 1));
}
check('it ends when T3 closes it', (await own.end()) === 0);
await Promise.all([sub.end(), sent.end(), gone.end()]);

db.close();
rmSync(home, {recursive: true});
process.exit(failures ? 1 : 0);
