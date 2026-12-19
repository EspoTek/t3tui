// `t3tui link`: give t3tui a login on each machine this machine's T3 is
// linked to, so it can connect to that machine's T3 server directly (T3's own
// forwarding between machines can't approve requests, set tags or open
// terminals). t3tui does the same by itself for a machine it has no login
// for, or whose login is refused, as it connects; this does it for all of
// them at once and says how each went.
//
// For each linked machine it runs that machine's own `t3 auth session issue`
// over SSH, checks the token works, and saves it in ~/.config/t3tui/tokens.json
// (readable only by you). Tokens are never printed. Revoke one on its machine
// with `t3 auth session list` and `t3 auth session revoke <id>`.

import {TOKENS_FILE, localConnection, localToken, mintPeerToken, readTokens, runningVersion, saveToken} from '../t3/backend.ts';
import {sshHostOf} from '../t3/ssh.ts';

type PeerLink = {environmentId: string; label: string; urls: string[]};

// Whether the machine at `url` takes this login: it hands out a connection
// ticket for it. Any other answer, or none, means no.
const accepts = async (url: string, token: string): Promise<boolean> => {
	const res = await fetch(`${url}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(10_000)});
	return res.ok;
};

export const link = async () => {
	const conn = localConnection(localToken(runningVersion()));
	const {links} = await conn.call<{links: PeerLink[]}>('peerLinks.list', {});
	conn.close();
	if (!links.length) {
		console.log('This machine has no linked T3 environments. Link them in T3 Code first (Settings, Sharing & access).');
		return;
	}
	const tokens = readTokens();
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
		process.stdout.write(`${l.label}: minting a token over ssh ${sshHostOf(url)}… `);
		let minted: string;
		try {
			minted = await mintPeerToken(url);
		} catch (error) {
			console.log(`failed: ${(error as Error).message}`);
			failures++;
			continue;
		}
		const check = await fetch(`${url}/api/auth/websocket-ticket/rpc`, {method: 'POST', headers: {authorization: `Bearer ${minted}`}});
		if (!check.ok) {
			console.log(`failed: ${l.label} did not accept the new token (HTTP ${check.status})`);
			failures++;
			continue;
		}
		saveToken(l.environmentId, {label: l.label, url, token: minted});
		console.log('linked, valid for 30 days');
	}
	console.log(`Saved to ${TOKENS_FILE}`);
	if (failures) process.exitCode = 1;
};
