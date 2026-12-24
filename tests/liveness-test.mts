// A connection that stops carrying anything without closing (a laptop that
// slept, a machine off the tailnet for a while) is given up on and made
// again, against a fake T3 on 127.0.0.1: one socket goes silent and stays
// open, and the stream on it has to come back on a new one with a fresh
// snapshot. A second connection, whose server answers pings and sends
// nothing else, has to stay up the whole time. The waits are T3's own
// timings (a ping every 5 s, 15 s to answer), so this takes about 20 s.
//   npx tsx tests/liveness-test.mts
import {WebSocketServer, type WebSocket} from 'ws';
import {RpcConnection, type ConnectionState} from '../src/t3/rpc.ts';
import {until} from './until.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};

type Msg = {_tag: string; id?: string; tag?: string};
// Sockets told to go silent keep their connection open and never send again.
const silent = new Set<WebSocket>();
const sockets: WebSocket[] = [];
// When the server last sent each socket anything: the client hears it a
// moment later, and its 15 s of silence count from then.
const lastSent = new Map<WebSocket, number>();
const send = (ws: WebSocket, m: unknown) => {
	ws.send(JSON.stringify(m));
	lastSent.set(ws, Date.now());
};
let snapshots = 0;
const server = new WebSocketServer({host: '127.0.0.1', port: 0});
server.on('connection', ws => {
	sockets.push(ws);
	ws.on('message', data => {
		if (silent.has(ws)) return;
		const m = JSON.parse(String(data)) as Msg;
		if (m._tag === 'Ping') send(ws, {_tag: 'Pong'});
		else if (m._tag === 'Request' && m.tag === 'orchestration.subscribeShell') send(ws, {_tag: 'Chunk', requestId: m.id, values: [{kind: 'snapshot', n: ++snapshots}]});
		else if (m._tag === 'Request' && m.tag === 'server.probe') send(ws, {_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value: {ok: true}}});
	});
});
await new Promise(done => server.once('listening', done));
const url = `ws://127.0.0.1:${(server.address() as {port: number}).port}`;

const connect = (label: string) => {
	const states: ConnectionState[] = [];
	const conn = new RpcConnection(label, async () => url, s => states.push({...s}));
	const seen: number[] = [];
	let starts = 0;
	conn.stream('orchestration.subscribeShell', () => ({}), values => seen.push(...(values as {n: number}[]).map(v => v.n)), undefined, () => starts++);
	return {conn, states, seen, starts: () => starts};
};

const quiet = connect('omarchy');
check('connects and gets its snapshot', await until(() => quiet.seen.length === 1 && quiet.states.at(-1)?.state === 'ready'));
const steady = connect('mini');
check('the second connection is up too', await until(() => steady.seen.length === 1));
const [quietSocket] = sockets;

// omarchy's socket goes silent and stays open.
silent.add(quietSocket!);
check('a silent connection is given up on', await until(() => quiet.states.some(s => s.state === 'error'), 30_000), JSON.stringify(quiet.states));
// Timed from the last thing the socket was sent, as t3tui times its silence
// from the last thing it heard. Timing from when the socket was told to go
// silent, a little later, can make a give-up on time look early.
const after = (Date.now() - lastSent.get(quietSocket!)!) / 1000;
check('after T3’s 15 s timeout, not before', after >= 15 && after < 25, `${after.toFixed(2)} s`);
const lost = quiet.states.find(s => s.state === 'error');
check('it says the machine stopped answering and is reconnecting', lost?.detail === 'omarchy stopped answering; reconnecting', JSON.stringify(lost));

check('it connects again on a new socket', await until(() => quiet.states.at(-1)?.state === 'ready' && sockets.length === 3), JSON.stringify(quiet.states));
check('the stream is asked for again and gets a fresh snapshot', await until(() => quiet.seen.length === 2 && quiet.starts() === 2), JSON.stringify({seen: quiet.seen, starts: quiet.starts()}));

// The silent socket finally closes, as a dead TCP connection does in the end;
// that must not take down the connection that replaced it.
const errorsBefore = quiet.states.filter(s => s.state === 'error').length;
quietSocket!.terminate();
const answered = await quiet.conn.call<{ok: boolean}>('server.probe', {});
check('the new connection still answers once the old socket closes', answered.ok === true);
check('the old socket closing is not taken for the new one dropping', quiet.states.filter(s => s.state === 'error').length === errorsBefore && quiet.states.at(-1)?.state === 'ready', JSON.stringify(quiet.states));

check('a connection that answers its pings stays up throughout', steady.states.every(s => s.state !== 'error') && steady.starts() === 1, JSON.stringify(steady.states));

quiet.conn.close();
steady.conn.close();
server.close();
if (failures) {
	console.log(`${failures} failed`);
	process.exit(1);
}
console.log('all passed');
process.exit(0);
