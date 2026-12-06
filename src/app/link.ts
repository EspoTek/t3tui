// `t3tui link`: give t3tui a login on each machine this machine's T3 is
// linked to, so it can connect to that machine's T3 server directly (T3's own
// forwarding between machines can't approve requests, set tags or open
// terminals).
//
// For each linked machine it runs that machine's own `t3 auth session issue`
// over SSH, checks the token works, and saves it in ~/.config/t3tui/tokens.json
// (readable only by you). Tokens are never printed. Revoke one on its machine
// with `t3 auth session list` and `t3 auth session revoke <id>`.

import {execFileSync} from 'node:child_process';
import {chmodSync, mkdirSync, writeFileSync} from 'node:fs';
import {hostname} from 'node:os';
import {dirname} from 'node:path';
import {RpcConnection} from '../t3/rpc.ts';
import {TOKENS_FILE, localToken, readTokens, runtimeOrigin} from '../t3/backend.ts';

type PeerLink = {environmentId: string; label: string; urls: string[]};

// Whether the machine at `url` takes this login: it hands out a connection
// ticket for it. Any other answer, or none, means no.
const accepts = async (url: string, token: string): Promise<boolean> => {
	const res = await fetch(`${url}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(10_000)});
	return res.ok;
};

export const link = async () => {
	const origin = runtimeOrigin();
	const token = localToken();
	const conn = new RpcConnection(
		'this machine',
		async () => {
			const res = await fetch(`${origin}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${token}`}});
			if (!res.ok) throw new Error(`T3 refused a connection ticket (HTTP ${res.status})`);
			const {ticket} = (await res.json()) as {ticket: string};
			return `${origin.replace(/^http/, 'ws')}/ws?orchestrationProtocol=2&clientSurface=cli&wsTicket=${encodeURIComponent(ticket)}`;
		},
		() => {},
	);
	const {links} = await conn.call<{links: PeerLink[]}>('peerLinks.list', {});
	conn.close();
	if (!links.length) {
		console.log('This machine has no linked T3 environments. Link them in T3 Code first (Settings, Sharing & access).');
		return;
	}
	const tokens = readTokens();
	const label = `t3tui on ${hostname().replace(/\.local$/, '')}`;
	let failures = 0;
	for (const l of links) {
		const url = l.urls[0];
		if (!url) {
			console.log(`${l.label}: skipped, T3 has no address for it`);
			failures++;
			continue;
		}
		// A machine whose saved login still works keeps it, so running this
		// again after linking a new machine issues a login there only.
		const saved = tokens[l.environmentId];
		let works: boolean;
		try {
			works = !!saved && (await accepts(url, saved.token));
		} catch (error) {
			console.log(`${l.label}: unreachable, ${(error as Error).message}`);
			failures++;
			continue;
		}
		if (works) {
			console.log(`${l.label}: already linked`);
			continue;
		}
		const sshHost = new URL(url).hostname.split('.')[0]!;
		process.stdout.write(`${l.label}: minting a token over ssh ${sshHost}… `);
		let minted: string;
		try {
			minted = execFileSync(
				'ssh',
				['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', sshHost, `PATH="$HOME/.local/bin:$PATH" t3 auth session issue --token-only --ttl 30d --label "${label}"`],
				{encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']},
			).trim();
		} catch (error) {
			const e = error as {stderr?: string; message: string};
			console.log(`failed: ${(e.stderr || e.message).trim().split('\n')[0]}`);
			failures++;
			continue;
		}
		const check = await fetch(`${url}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${minted}`}});
		if (!check.ok) {
			console.log(`failed: ${l.label} did not accept the new token (HTTP ${check.status})`);
			failures++;
			continue;
		}
		tokens[l.environmentId] = {label: l.label, url, token: minted};
		console.log('linked, valid for 30 days');
	}
	mkdirSync(dirname(TOKENS_FILE), {recursive: true});
	writeFileSync(TOKENS_FILE, JSON.stringify(tokens, null, '\t') + '\n', {mode: 0o600});
	chmodSync(TOKENS_FILE, 0o600);
	console.log(`Saved to ${TOKENS_FILE}`);
	if (failures) process.exitCode = 1;
};
