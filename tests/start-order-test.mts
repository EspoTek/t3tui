// t3tui opened before what it connects to is up, as when a machine restarts
// and opens its apps again: before this machine's T3, which then has no
// server-runtime.json yet or one left by the server from before the restart,
// and before the way to the other machines (Tailscale). Each comes up later,
// and t3tui has to end up where it would have been had it been opened last.
//   npx tsx tests/start-order-test.mts
import {createServer} from 'node:http';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {WebSocketServer, type WebSocket} from 'ws';
import {fakeT3Process} from './fake-t3.mts';
import {until} from './until.mts';

const dir = mkdtempSync(join(tmpdir(), 't3tui-start-order-'));
process.env['HOME'] = dir; // where t3tui's log goes
process.env['T3CODE_HOME'] = join(dir, 't3');
process.env['T3TUI_TOKENS'] = join(dir, 'tokens.json');
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(detail));
};

// A T3 whose address is known from the start and refuses connections until up().
const fakeT3 = async (environmentId: string, label: string, links: unknown[]) => {
	const sockets = new Set<WebSocket>();
	const server = createServer((req, res) => {
		const json = (o: unknown) => void res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(o));
		if (req.url === '/.well-known/t3/environment') return json({environmentId, label});
		if (req.url === '/api/auth/websocket-ticket/rpc') return json({ticket: 'x'});
		res.writeHead(404).end();
	});
	new WebSocketServer({server}).on('connection', ws => {
		sockets.add(ws);
		ws.on('close', () => sockets.delete(ws));
		ws.on('message', data => {
			const m = JSON.parse(String(data)) as {_tag: string; id: string; tag: string};
			if (m._tag === 'Ping') return ws.send(JSON.stringify({_tag: 'Pong'}));
			if (m._tag !== 'Request') return;
			const answer = (value: unknown) => ws.send(JSON.stringify({_tag: 'Exit', requestId: m.id, exit: {_tag: 'Success', value}}));
			if (m.tag === 'orchestration.subscribeShell') return ws.send(JSON.stringify({_tag: 'Chunk', requestId: m.id, values: [{kind: 'snapshot', snapshot: {threads: [], projects: []}}, {kind: 'synchronized'}]}));
			if (m.tag === 'server.getConfig') return answer({providers: [], settings: {projectSettingsOverrides: {}}, scratchWorkspaceRoot: '/scratch'});
			if (m.tag === 'peerLinks.list') return answer({links});
			if (m.tag === 'filesystem.browse') return answer({entries: []});
			answer(null);
		});
	});
	const listen = (port: number) => new Promise<void>(done => server.listen(port, '127.0.0.1', done));
	await listen(0);
	const {port} = server.address() as AddressInfo;
	await new Promise(done => server.close(done));
	return {environmentId, origin: `http://127.0.0.1:${port}`, sockets, up: () => listen(port)};
};

const RUNTIME = join(dir, 't3/userdata/server-runtime.json');
mkdirSync(join(dir, 't3/userdata'), {recursive: true});
const t3 = await fakeT3Process(dir);
const before = await fakeT3Process(mkdtempSync(join(dir, 'before-')));
await before.stop(); // the server from before the restart: its process is gone
const writeRuntime = (origin: string, pid: number) => writeFileSync(RUNTIME, JSON.stringify({origin, pid, serverVersion: '0.1.18', serviceManaged: true}));

const {createT3Backend} = await import('../src/t3/backend.ts');
type Backend = ReturnType<typeof createT3Backend>;
const machines = async () => {
	const air = await fakeT3('env-air', 'Air', []);
	const mini = await fakeT3('env-mini', 'Mini', [{environmentId: air.environmentId, label: 'Air', urls: [air.origin], status: 'unreachable'}]);
	writeFileSync(process.env['T3TUI_TOKENS']!, JSON.stringify({[air.environmentId]: {label: 'Air', url: air.origin, token: 'login'}}));
	return {air, mini};
};
// Every machine connected, listed and with its models read, well before the
// minute after which t3tui reads those again anyway.
const complete = (backend: Backend) => {
	const s = backend.snapshot();
	return s.connection.state === 'ready' && s.machinesListed && s.machines.length === 2 && s.machines.every(m => m.online && m.listed);
};
const state = (backend: Backend) => {
	const s = backend.snapshot();
	return {connection: s.connection, machinesListed: s.machinesListed, machines: s.machines};
};

for (const [name, leave] of [
	['T3 here has written nothing yet', () => rmSync(RUNTIME, {force: true})],
	['T3 here left its file from before the restart', (origin: string) => writeRuntime(origin, before.pid)],
] as const) {
	const {air, mini} = await machines();
	await air.up();
	leave(mini.origin);
	let backend: Backend;
	try {
		backend = createT3Backend();
	} catch (error) {
		check(`${name}: t3tui opens`, false, (error as Error).message);
		continue;
	}
	check(`${name}: t3tui says it isn't connected`, await until(() => backend.snapshot().connection.state === 'error'), state(backend));
	await mini.up();
	writeRuntime(mini.origin, t3.pid);
	check(`${name}: once T3 is up, every machine connects`, await until(() => complete(backend)), state(backend));
}

{
	const name = 'the other machine is out of reach';
	const {air, mini} = await machines();
	await mini.up();
	writeRuntime(mini.origin, t3.pid);
	const backend = createT3Backend();
	const other = () => backend.snapshot().machines.find(m => m.id === air.environmentId);
	check(`${name}: it is listed as not connected`, await until(() => other() !== undefined && !other()!.online && !other()!.connecting), state(backend));
	await air.up();
	check(`${name}: once it can be reached, it connects`, await until(() => complete(backend)), state(backend));
	// The links are read on connecting, so connecting again must not add a
	// second connection to a machine there already is one to.
	for (const ws of mini.sockets) ws.terminate();
	await until(() => !complete(backend));
	check(`${name}: when T3 here restarts later, t3tui connects again`, await until(() => complete(backend)), state(backend));
	check(`${name}: and still has one connection to each machine`, mini.sockets.size === 1 && air.sockets.size === 1, [mini.sockets.size, air.sockets.size]);
}

rmSync(dir, {recursive: true});
if (failures) console.log(`${failures} failed`);
process.exit(failures ? 1 : 0);
