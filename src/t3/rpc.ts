// A minimal client for T3 Code's Effect RPC over WebSocket.
//
//   -> {"_tag":"Request","id":"1","tag":"server.probe","payload":{},"headers":[]}
//   <- {"_tag":"Exit","requestId":"1","exit":{"_tag":"Success","value":{...}}}
//   <- {"_tag":"Chunk","requestId":"2","values":[...]}   (streams; must be Acked)
//
// The server pauses a stream after 8 un-acknowledged chunks, so every Chunk is
// Acked as it arrives. Streams are re-requested after a reconnect, with their
// payload asked for again: their handlers see a fresh snapshot, as on first
// connect, unless that payload says where to carry on from.
//
// A connection can stop carrying anything without closing: a laptop that
// slept, or a machine that dropped off the tailnet for a while. The socket
// then stays open for many minutes (TCP keeps retrying), and the threads
// would sit there looking live while nothing reaches them. So, as T3 Code's
// own client does (Effect RPC's socket protocol, with T3's 5 s ping and 15 s
// timeout), a ping goes out every PING_EVERY_MS, anything that arrives counts
// as an answer, and a ping still unanswered once nothing has arrived for
// ANSWER_WITHIN_MS drops the connection and connects again.
const PING_EVERY_MS = 5_000;
const ANSWER_WITHIN_MS = 15_000;

export class RpcError extends Error {
	constructor(
		readonly method: string,
		// What T3 said went wrong, without the method in front of it.
		readonly detail: string,
		readonly cause_: unknown,
	) {
		super(`${method}: ${detail}`);
	}
}

// A call the connection dropped, or that was made while it was down. The
// connection reports this through its own state, and reconnects by itself.
export class ConnectionLost extends Error {}

const describeFailure = (cause: unknown): string => {
	const parts = Array.isArray(cause) ? cause : [cause];
	for (const p of parts) {
		if (p && typeof p === 'object') {
			// Some of T3's errors (SourceControlRepositoryError) say what went wrong in `detail`.
			const o = p as {_tag?: string; error?: {message?: string; detail?: string; _tag?: string}; defect?: unknown};
			if (o._tag === 'Fail' && o.error) return o.error.message ?? o.error.detail ?? o.error._tag ?? JSON.stringify(o.error);
			if (o._tag === 'Die') return `server defect: ${JSON.stringify(o.defect).slice(0, 300)}`;
			if (o._tag === 'Interrupt') return 'interrupted';
		}
	}
	return JSON.stringify(cause).slice(0, 300);
};

type Pending = {method: string; resolve: (v: unknown) => void; reject: (e: Error) => void; onChunk?: (values: unknown[]) => void};
type StreamSpec = {method: string; payload: () => unknown; onChunk: (values: unknown[]) => void; onEnd: (error: Error | null) => void; onStart: () => void; id: string | null};

export type ConnectionState = {state: 'connecting' | 'ready' | 'error'; detail: string | null};

export class RpcConnection {
	private ws: WebSocket | null = null;
	private nextId = 1;
	private pending = new Map<string, Pending>();
	private streams = new Set<StreamSpec>();
	private pingTimer: NodeJS.Timeout | null = null;
	private retryTimer: NodeJS.Timeout | null = null;
	private closed = false;
	private ready: Promise<void> | null = null;
	state: ConnectionState = {state: 'connecting', detail: null};

	constructor(
		private readonly label: string,
		// Returns a fresh ws:// URL with a one-time ticket in it.
		private readonly connectUrl: () => Promise<string>,
		private readonly onState: (s: ConnectionState) => void,
	) {}

	start(): Promise<void> {
		if (!this.ready)
			this.ready = this.open().catch((e: Error) => {
				this.dropped(e.message);
				throw e;
			});
		return this.ready;
	}

	private setState(state: ConnectionState) {
		this.state = state;
		this.onState(state);
	}

	private async open(): Promise<void> {
		this.setState({state: 'connecting', detail: null});
		const url = await this.connectUrl();
		const ws = new WebSocket(url);
		this.ws = ws;
		await new Promise<void>((resolve, reject) => {
			ws.onopen = () => resolve();
			ws.onerror = () => reject(new Error(`could not connect to ${this.label}`));
		});
		// A socket given up on (see the ping below) can still deliver what was
		// on its way, or close, long after its replacement is up; its events
		// are no longer this connection's.
		const current = () => this.ws === ws;
		// Wall-clock time, so that time spent asleep counts as silence.
		let heard = Date.now();
		let pinged = false;
		ws.onmessage = ev => {
			if (!current()) return;
			heard = Date.now();
			pinged = false;
			this.receive(String(ev.data));
		};
		ws.onclose = () => {
			if (current()) this.dropped(`connection to ${this.label} closed`);
		};
		ws.onerror = () => {
			if (current()) this.dropped(`connection to ${this.label} failed`);
		};
		this.pingTimer = setInterval(() => {
			if (pinged && Date.now() - heard > ANSWER_WITHIN_MS) {
				this.dropped(`${this.label} stopped answering`);
				ws.close();
				return;
			}
			pinged = true;
			this.raw({_tag: 'Ping'});
		}, PING_EVERY_MS);
		this.setState({state: 'ready', detail: null});
		for (const s of this.streams) this.request(s);
	}

	private dropped(detail: string) {
		if (this.pingTimer) clearInterval(this.pingTimer);
		this.pingTimer = null;
		this.ws = null;
		for (const [, p] of this.pending) p.reject(new ConnectionLost(detail));
		this.pending.clear();
		for (const s of this.streams) s.id = null;
		if (this.closed) return;
		this.setState({state: 'error', detail: `${detail}; reconnecting`});
		if (this.retryTimer) return;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			this.ready = this.open().catch((e: Error) => this.dropped(e.message));
		}, 3000);
	}

	private raw(msg: unknown) {
		this.ws?.send(JSON.stringify(msg));
	}

	private receive(data: string) {
		const parsed = JSON.parse(data) as unknown;
		const msgs = (Array.isArray(parsed) ? parsed : [parsed]) as {_tag: string; requestId?: string; values?: unknown[]; exit?: {_tag: string; value?: unknown; cause?: unknown}}[];
		for (const m of msgs) {
			if (m._tag === 'Pong') continue;
			const p = m.requestId ? this.pending.get(m.requestId) : undefined;
			if (!p) continue;
			if (m._tag === 'Chunk') {
				this.raw({_tag: 'Ack', requestId: m.requestId});
				p.onChunk?.(m.values ?? []);
			} else if (m._tag === 'Exit') {
				this.pending.delete(m.requestId!);
				if (m.exit?._tag === 'Success') p.resolve(m.exit.value);
				else p.reject(new RpcError(p.method, describeFailure(m.exit?.cause), m.exit?.cause));
			}
		}
	}

	private request(s: StreamSpec) {
		const id = String(this.nextId++);
		s.id = id;
		s.onStart();
		this.pending.set(id, {
			method: s.method,
			onChunk: s.onChunk,
			resolve: () => {
				this.streams.delete(s);
				s.onEnd(null);
			},
			reject: e => {
				// A dropped socket re-requests the stream on reconnect; anything else ends it.
				if (this.ws) {
					this.streams.delete(s);
					s.onEnd(e);
				}
			},
		});
		this.raw({_tag: 'Request', id, tag: s.method, payload: s.payload(), headers: []});
	}

	// For a method that streams its progress and then ends (a git action, say),
	// onChunk sees what it streams. Unlike stream(), a dropped connection fails
	// the call and never sends the request again.
	async call<T>(method: string, payload: unknown, onChunk?: (values: unknown[]) => void): Promise<T> {
		await this.start();
		if (!this.ws) throw new ConnectionLost(`${this.label} is not connected`);
		const id = String(this.nextId++);
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, {method, resolve: v => resolve(v as T), reject, ...(onChunk ? {onChunk} : {})});
			this.raw({_tag: 'Request', id, tag: method, payload, headers: []});
		});
	}

	// Returns a function that cancels the stream.
	// onStart runs each time the stream is (re)requested, e.g. after a reconnect,
	// so a handler can start collecting a fresh snapshot.
	stream(
		method: string,
		payload: () => unknown,
		onChunk: (values: unknown[]) => void,
		onEnd: (error: Error | null) => void = () => {},
		onStart: () => void = () => {},
	): () => void {
		const spec: StreamSpec = {method, payload, onChunk, onEnd, onStart, id: null};
		this.streams.add(spec);
		if (this.ws && this.state.state === 'ready') this.request(spec);
		// A failed connect is reported through onState by dropped(), which also retries.
		else this.start().catch(() => undefined);
		return () => {
			this.streams.delete(spec);
			if (spec.id) {
				this.pending.delete(spec.id);
				this.raw({_tag: 'Interrupt', requestId: spec.id});
			}
		};
	}

	close() {
		this.closed = true;
		if (this.pingTimer) clearInterval(this.pingTimer);
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.ws?.close();
	}
}
