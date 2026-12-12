// How a usage command reaches a source: this machine runs ssh to the relay,
// and the relay runs ssh to the source (or, for the relay itself, runs the
// command there). Each layer is a shell that splits its command line again,
// so every word is quoted once for each shell it passes through.
import {SSH_OPTIONS} from '../t3/ssh.ts';

// One word for a POSIX shell (sh, bash, zsh): single quotes, with each single
// quote inside closed, escaped and reopened.
export const shellQuote = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`;

// sshd runs a command in the user's shell without a login, which on a Mac
// leaves Homebrew's and mise's tools off PATH, so the command runs in a login
// shell of the user's own kind (zsh on a Mac, bash on Linux).
export const inLoginShell = (command: string): string => `exec "$SHELL" -lc ${shellQuote(command)}`;

// The arguments for this machine's ssh that run `command` on a source: `hop`
// is the source's ssh arguments as the relay runs them (its host alias, -J,
// -p, -o ...), or empty for the relay itself.
export const sshArgsVia = (relay: string, hop: string[], command: string): string[] => {
	const onSource = inLoginShell(command);
	const onRelay = hop.length ? ['ssh', ...SSH_OPTIONS, ...hop, '--', onSource].map(shellQuote).join(' ') : onSource;
	return [...SSH_OPTIONS, relay, '--', onRelay];
};

// Several commands run at once on a source over ONE ssh connection, so a
// machine that others are reached through (a jump host) never sees more
// than one new connection per source: sshd refuses connections beyond its
// MaxStartups, which showed up as "Connection reset by peer" when each run
// had its own. Each command's output, exit status and last error lines come
// back after a marker line carrying `nonce`; parseBatch takes them apart.
export const batchScript = (commands: string[], nonce: string): string => {
	const runs = commands.map((c, i) => `{ ( ${c} ) >"$d/o${i}" 2>"$d/e${i}"; echo $? >"$d/s${i}"; } &`).join('\n');
	const report = commands.map((_, i) => `printf '\\n@@${nonce} ${i} %s\\n' "$(cat "$d/s${i}")"; cat "$d/o${i}"; printf '\\n@@${nonce}-err\\n'; tail -n 4 "$d/e${i}"`).join('\n');
	return `d=$(mktemp -d) || exit 1\ntrap 'rm -rf "$d"' EXIT\n${runs}\nwait\n${report}\n`;
};

export type BatchRun = {stdout: string; stderr: string; code: number};
export const parseBatch = (out: string, nonce: string, count: number): BatchRun[] => {
	const parts = out.split(`\n@@${nonce} `).slice(1);
	if (parts.length !== count) throw new Error(`expected ${count} runs back from the source, got ${parts.length}`);
	return parts.map((part, i) => {
		const header = part.slice(0, part.indexOf('\n'));
		const [index, status] = header.split(' ');
		if (Number(index) !== i || !/^\d+$/.test(status ?? '')) throw new Error(`run ${i} came back garbled: ${JSON.stringify(header)}`);
		const body = part.slice(header.length + 1);
		const cut = body.lastIndexOf(`\n@@${nonce}-err\n`);
		if (cut < 0) throw new Error(`run ${i} came back without its error part`);
		return {stdout: body.slice(0, cut), stderr: body.slice(cut + `\n@@${nonce}-err\n`.length), code: Number(status)};
	});
};
