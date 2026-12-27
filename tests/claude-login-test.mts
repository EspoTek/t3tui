// Signing Claude in through a terminal of the machine's T3, against a fake T3 on
// 127.0.0.1. What the terminal sends is what `claude auth login` wrote to a
// terminal (Claude Code 2.1.358, Dec 2026), with a made-up address.
//   npx tsx tests/claude-login-test.mts
import {WebSocketServer, type WebSocket} from 'ws';
import {RpcConnection} from '../src/t3/rpc.ts';
import {claudeLogins} from '../src/t3/claude-login.ts';
import type {SignIn} from '../src/ui/model.ts';
import {until} from './until.mts';

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const URL = 'https://claude.ai/oauth/authorize?made-up';
const PROMPT = '\u001b[01;32m➜  \u001b[36m~\u001b[00m \u001b[K\u001b[?2004h';
const OPENING = `Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\n\u001b]8;;${URL}\u0007\u001b[94m${URL}\u001b[39m\u001b]8;;\u0007\r\nPaste code here if prompted > `;
const NOT_WHOLE = "\r\r\nThat doesn't look like the full code. Copy all of it, including the # in the middle.\r\nPaste code here if prompted > ";
const TAKEN = '\r\r\nFinishing sign-in…\r\n';
const REFUSED = "Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.\r\n";

type Msg = {_tag: string; id: string; tag: string; payload: Record<string, string>};
let asked: {tag: string; payload: Record<string, string>}[] = [];
// How the machine answers the command, in place of Claude Code.
let command: 'signs in' | 'has no claude' | 'is left' = 'signs in';
const server = new WebSocketServer({host: '127.0.0.1', port: 0});
server.on('connection', (ws: WebSocket) => {
	let attach = '';
	const chunk = (v: unknown) => ws.send(JSON.stringify({_tag: 'Chunk', requestId: attach, values: [v]}));
	const show = (data: string) => chunk({type: 'output', data});
	const exit = (exitCode: number) => {
		// What bash says as it goes.
		show('exit\r\n');
		chunk({type: 'exited', exitCode});
	};
	ws.on('message', data => {
		const m = JSON.parse(String(data)) as Msg;
		if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
		if (m._tag !== 'Request') return;
		asked.push({tag: m.tag, payload: m.payload});
		if (m.tag === 'terminal.attach') {
			attach = m.id;
			return chunk({type: 'snapshot', snapshot: {history: ''}});
		}
		ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value: {}}}));
		if (m.tag !== 'terminal.write') return;
		const sent = m.payload['data']!;
		if (sent.includes('claude auth login')) {
			show(`${PROMPT}${sent}\r\n`);
			if (command === 'has no claude') {
				show('sh: line 1: exec: claude: not found\r\n');
				return exit(127);
			}
			// In pieces, one of them cut inside the address.
			show(OPENING.slice(0, 90));
			show(OPENING.slice(90));
			if (command === 'is left') exit(143);
			return;
		}
		show(sent.trim());
		if (!sent.includes('#')) return show(NOT_WHOLE);
		show(TAKEN);
		if (sent.startsWith('good')) return exit(0);
		show(REFUSED);
		exit(1);
	});
});
await new Promise(done => server.once('listening', done));
const conn = new RpcConnection('mac', async () => `ws://127.0.0.1:${(server.address() as {port: number}).port}`, () => {});

const logins = claudeLogins();
let states: SignIn[] = [];
const stop = logins.follow('mac claudeWork', s => states.push(s));
logins.follow('air claudeAgent', () => same('another agent’s sign-in hears nothing', true, false));
const start = async () => {
	states = [];
	asked = [];
	return logins.start('mac claudeWork', conn, 'claudeWork', '/Users/me');
};
const at = (phase: SignIn['phase']) => until(() => states.at(-1)?.phase === phase);
const closed = () => until(() => asked.at(-1)?.tag === 'terminal.close' && asked.at(-1)!.payload['deleteHistory'] !== undefined);
const failure = (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message);

const flowId = await start();
await at('waiting');
same('it asks you to open Claude’s page and paste its code', states, [{phase: 'waiting', flowId, message: null, step: {kind: 'browser', id: 'page', url: URL, consent: false, pasteCode: true}}]);
same('in a terminal with the settings of the agent it signs in', [asked[0]!.tag, asked[0]!.payload['providerInstanceId'], asked[0]!.payload['cwd']], ['terminal.open', 'claudeWork', '/Users/me']);
const line = asked.find(a => a.tag === 'terminal.write')!.payload['data']!;
same('the command stays out of the shell’s history, and no page opens over there', [line.startsWith(' unset HISTFILE; '), line.includes('BROWSER=true'), line.endsWith('; exit\r')], [true, true, true]);
same('T3’s own sign-in, which ends every session, is never asked for', asked.some(a => a.tag.startsWith('provider.auth')), false);
same('half a code is sent back with what Claude says of it', await failure(logins.finish(flowId, 'good')), "That doesn't look like the full code. Copy all of it, including the # in the middle.");
same('and the sign-in goes on', states.length, 1);
await logins.finish(flowId, 'good#code');
await at('succeeded');
same('the whole code signs it in', states.slice(1).map(s => [s.phase, s.step]), [['verifying', null], ['succeeded', null]]);
same('and nothing is left of the terminal, where the code was shown', await closed(), true);

const second = await start();
await at('waiting');
await logins.finish(second, 'bad#code');
await at('failed');
same('a code that Claude refuses fails with its reason', states.at(-1)!.message, REFUSED.replace("Couldn't log in: ", '').trim());
same('and that terminal goes too', await closed(), true);
same('it can’t be finished after that', await failure(logins.finish(second, 'good#code')), 'That sign-in has ended');

const third = await start();
await at('waiting');
await logins.cancel(third);
same('cancelling closes the terminal, which ends claude in it', asked.at(-1)!.tag, 'terminal.close');

command = 'has no claude';
await start();
await at('failed');
same('a machine without claude says so', states.at(-1)!.message, 'claude auth login ended with 127: sh: line 1: exec: claude: not found');
command = 'is left';
await start();
await at('failed');
same('one that nobody finished says that', states.at(-1)!.message, 'It wasn’t finished within 15 minutes.');

stop();
conn.close();
server.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
