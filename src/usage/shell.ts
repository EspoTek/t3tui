// How a usage command reaches a source: through the reader, the machine the
// Usage view reads through (this one, or another reached over ssh). The
// reader runs ssh to the source, or, for its own entry, runs the command
// itself. Each layer is a shell that splits its command line again, so every
// word is quoted once for each shell it passes through.
import {SSH_OPTIONS} from '../t3/ssh.ts';
import type {Shell} from '../t3/move.ts';

// One word for a POSIX shell (sh, bash, zsh): single quotes, with each single
// quote inside closed, escaped and reopened.
export const shellQuote = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`;

// sshd runs a command in the user's shell without a login, which on a Mac
// leaves Homebrew's and mise's tools off PATH, so the command runs in a login
// shell of the user's own kind (zsh on a Mac, bash on Linux).
export const inLoginShell = (command: string): string => `exec "$SHELL" -lc ${shellQuote(command)}`;

// The command line the reader runs to run `command` on a source: ssh with
// the source's arguments as the reader runs them (its host alias, -J, -p,
// -o ...), or, for the reader's own entry (hop null), the command itself.
export const onReader = (hop: string[] | null, command: string): string =>
	hop ? ['ssh', ...SSH_OPTIONS, ...hop, '--', inLoginShell(command)].map(shellQuote).join(' ') : inLoginShell(command);

// What this machine spawns to have the reader run a command line: sh here
// when the reader is this machine, or ssh to it, whose shell runs the line
// as sh would.
export const spawnOnReader = (reader: Shell, line: string): {program: string; args: string[]} =>
	reader.ssh === null ? {program: '/bin/sh', args: ['-c', line]} : {program: 'ssh', args: [...SSH_OPTIONS, reader.ssh, '--', line]};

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
