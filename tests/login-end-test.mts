// Reading when a machine's Claude sign-in runs out through a terminal of its
// T3, against a fake T3 on 127.0.0.1. What the terminal sends is what a real
// one on a Mac sent (T3 0.1.17, Claude Code 2.1.358, Dec 2026: zsh's own
// codes, the command echoed twice, \r\n), with made-up values.
//   npx tsx tests/login-end-test.mts
import {WebSocketServer, type WebSocket} from 'ws';
import {ConnectionLost, RpcConnection} from '../src/t3/rpc.ts';
import {loginEndIn, readLoginEnd} from '../src/t3/login-end.ts';

let failures = 0;
const same = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
// Claude Code's own codes come right before the JSON, on the same line.
const status = (end: string) =>
	`\u001b7\u001b[r\u001b8\u001b[?25h{\r\n  "loggedIn": true,\r\n  "authMethod": "claude.ai",\r\n  "configDirectory": "/Users/me/.claude",\r\n${end}  "email": "me@example.com",\r\n  "orgName": "me@example.com's Organization",\r\n  "planTier": "max_20x"\r\n}\r\n`;
const PROMPT = '\u001b]2;me@Mac:~\u0007\r\u001b[0m\u001b[27m\u001b[24m\u001b[J\u001b[01;32m➜  \u001b[36m~\u001b[00m \u001b[K\u001b[?1h\u001b=\u001b[?2004h unset HISTFILE; claude auth status; exit\u001b[?1l\u001b>\u001b[?2004l\r\r\n';
const RESET = '\u001b(B\u000f\u001b[0m\u001b[?1016l\u001b[?1006l\u001b[?25h';
const DATED = status('  "loginExpiresAt": "2027-01-23T17:16:51.534Z",\r\n');
const AT = Date.parse('2027-01-23T17:16:51.534Z');

const failure = (f: () => unknown): string => {
	try {
		return `no error: ${JSON.stringify(f())}`;
	} catch (e) {
		return (e as Error).message;
	}
};
same('the date is read out of what the shell and Claude Code printed', loginEndIn(PROMPT + DATED + RESET), AT);
same('a sign-in with no end has none', loginEndIn(status('  "loginExpiresAt": null,\r\n')), null);
same('a Claude Code too old to say is not taken for one with no end', failure(() => loginEndIn(status(''))), 'Claude Code there is older than 2.1.318, the first to say');
same('no claude on the machine is an error', failure(() => loginEndIn(`${PROMPT}zsh: command not found: claude\r\n`)), 'claude auth status didn’t print a sign-in');
same('a date that isn’t one is an error', failure(() => loginEndIn(status('  "loginExpiresAt": "soon",\r\n'))), 'claude auth status gave "soon" as the end');

type Msg = {_tag: string; id: string; tag: string; payload: Record<string, unknown>; requestId?: string};
let asked: {tag: string; payload: Record<string, unknown>}[] = [];
let drop = false;
const server = new WebSocketServer({host: '127.0.0.1', port: 0});
server.on('connection', (ws: WebSocket) => {
	let attach = '';
	const chunk = (v: unknown) => ws.send(JSON.stringify({_tag: 'Chunk', requestId: attach, values: [v]}));
	ws.on('message', data => {
		const m = JSON.parse(String(data)) as Msg;
		if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
		if (m._tag !== 'Request') return;
		asked.push({tag: m.tag, payload: m.payload});
		if (m.tag === 'terminal.attach') {
			attach = m.id;
			return chunk({type: 'snapshot', snapshot: {history: ''}});
		}
		if (m.tag === 'terminal.write' && drop) return ws.terminate();
		ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value: {}}}));
		if (m.tag !== 'terminal.write') return;
		// In pieces, as a terminal sends it, one of them cut inside the date.
		const cut = DATED.indexOf('01-23');
		for (const data of [PROMPT, DATED.slice(0, cut), DATED.slice(cut), RESET]) chunk({type: 'output', data});
		chunk({type: 'exited'});
	});
});
await new Promise(done => server.once('listening', done));
const conn = new RpcConnection('mac', async () => `ws://127.0.0.1:${(server.address() as {port: number}).port}`, () => {});

same('the date comes back through the terminal', await readLoginEnd(conn, 'claudeWork', '/Users/me'), AT);
same('it opens a terminal, runs the command there and closes it', asked.map(a => a.tag), ['terminal.open', 'terminal.attach', 'terminal.write', 'terminal.close']);
same('with the settings of the agent it asks about', [asked[0]!.payload['providerInstanceId'], asked[0]!.payload['cwd']], ['claudeWork', '/Users/me']);
same('the command stays out of the shell’s history', asked[2]!.payload['data'], ' unset HISTFILE; claude auth status; exit\r');
same('nothing is left of the terminal', asked[3]!.payload['deleteHistory'], true);
same('it is one and the same terminal throughout', new Set(asked.map(a => a.payload['terminalId'])).size, 1);
const first = asked[0]!.payload['terminalId'];
asked = [];
await readLoginEnd(conn, 'claudeWork', '/Users/me');
same('and another one for the next read', asked[0]!.payload['terminalId'] !== first, true);

drop = true;
const lost = await readLoginEnd(conn, 'claudeWork', '/Users/me').then(() => null, (e: Error) => e);
same('a connection dropped on the way says so, to be asked again', lost instanceof ConnectionLost, true);

conn.close();
server.close();
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
