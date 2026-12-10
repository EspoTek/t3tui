// Moving a thread to another machine, done by t3tui itself so that the thread
// arrives as it was: the agent keeps its whole session (tool calls and their
// results included), and T3 there shows everything T3 here showed (each
// command, file read and thinking step, from every agent the thread has had).
// T3's own move, and T3's import of an agent's session, give a thread of the
// conversation's text alone.
//
// Scripts run in each machine's shell (this machine's, or another's over
// ssh). On the machine the thread is on, PACK packs its work, SESSION_READ
// reads its session and RECORDS_READ reads T3's records of it; on the other,
// TIPS first lists the commits it already has, UNPACK makes a worktree of the
// work, SESSION_WRITE puts the session where the agent looks for it, under a
// new id, with every path in it moved over, and RECORDS_WRITE puts T3's
// records in T3's database there, pointed at the worktree and the session.
//
// The agents t3tui knows how to carry the session of: Claude Code
// (~/.claude/projects/<folder>/<id>.jsonl, next to a folder of subagent
// transcripts and saved tool output) and Codex
// (~/.codex/sessions/<date>/rollout-<time>-<id>.jsonl, which Codex compresses
// with zstd once it is old; t3tui decompresses it on the way, since a Mac has
// no zstd to do it there).

import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {zstdDecompressSync} from 'node:zlib';
import {SSH_OPTIONS} from './ssh.ts';

// A machine's shell: `ssh` is its ssh host, or null for this machine.
export type Shell = {label: string; ssh: string | null};
export type Agent = 'claude' | 'codex';

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

// Runs a bash script with `vars` set, `input` on its standard input; resolves
// to what it printed, or rejects with what it said went wrong.
export const runScript = (shell: Shell, script: string, vars: Record<string, string>, input: Buffer = Buffer.alloc(0)): Promise<Buffer> =>
	new Promise((resolve, reject) => {
		const text = `${Object.entries(vars)
			.map(([k, v]) => `${k}=${quote(v)}`)
			.join('\n')}\n${script}`;
		const child = shell.ssh ? spawn('ssh', [...SSH_OPTIONS, shell.ssh, `bash -c ${quote(text)}`]) : spawn('bash', ['-c', text]);
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		child.stdout.on('data', (d: Buffer) => out.push(d));
		child.stderr.on('data', (d: Buffer) => err.push(d));
		child.on('error', reject);
		child.on('close', code => {
			if (code === 0) return resolve(Buffer.concat(out));
			const said = Buffer.concat(err).toString().trim();
			reject(new Error(`${shell.label}: ${said || `the script exited with ${code}`}`));
		});
		child.stdin.end(input);
	});

// A new session id of the kind each agent makes: Codex's are UUIDv7 (time
// first), Claude Code's random. A move always gives the session a new one,
// so that on a move back to where the thread came from it doesn't meet the
// session it left there.
export const newSessionId = (agent: Agent): string => {
	if (agent === 'claude') return randomUUID();
	const b = Buffer.concat([Buffer.alloc(6), randomBytes(10)]);
	b.writeUIntBE(Date.now(), 0, 6);
	b[6] = (b[6]! & 0x0f) | 0x70;
	b[8] = (b[8]! & 0x3f) | 0x80;
	const h = b.toString('hex');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

// What SESSION_READ printed: the source's $HOME and the session's folder under
// ~/.claude/projects (empty for Codex) on one line, then the session file,
// decompressed when Codex had compressed it.
export const readSession = (printed: Buffer): {home: string; folder: string; session: Buffer} => {
	const nl = printed.indexOf(0x0a);
	if (nl < 0) throw new Error('The session read printed nothing');
	const [home, folder] = printed.subarray(0, nl).toString().split('\t') as [string, string];
	const body = printed.subarray(nl + 1);
	const zstd = body.length >= 4 && body.readUInt32LE(0) === 0xfd2fb528;
	return {home, folder, session: zstd ? zstdDecompressSync(body) : body};
};

// Sets `found` to the session file (AGENT, SID), or says why there is none.
const FIND_SESSION = `if [ "$AGENT" = claude ]; then
	found=$(find "$HOME/.claude/projects" -mindepth 2 -maxdepth 2 -name "$SID.jsonl")
else
	set -- "$HOME/.codex/sessions"
	if [ -d "$HOME/.codex/archived_sessions" ]; then set -- "$@" "$HOME/.codex/archived_sessions"; fi
	found=$(find "$@" -name "rollout-*-$SID.jsonl" -o -name "rollout-*-$SID.jsonl.zst")
fi
if [ -z "$found" ]; then echo "The $AGENT session $SID isn't on this machine where $AGENT keeps its sessions" >&2; exit 1; fi
if [ "$(printf '%s\\n' "$found" | wc -l)" -ne 1 ]; then echo "There is more than one $AGENT session $SID on this machine" >&2; exit 1; fi`;

// Rewrites a session file from standard input to $1, moving it over: the
// thread's folder (SRC_CWD to WT), Claude's session folder name (SRC_ENC to
// DST_ENC, unless empty), the home folder, and the session id.
const REWRITE = `rewrite() {
	FROM_CWD="$SRC_CWD" TO_CWD="$WT" FROM_ENC="$SRC_ENC" TO_ENC="$DST_ENC" FROM_HOME="$SRC_HOME/" TO_HOME="$HOME/" FROM_SID="$SID" TO_SID="$NEWSID" \\
		perl -pe 's/\\Q$ENV{FROM_CWD}\\E/$ENV{TO_CWD}/g; s/\\Q$ENV{FROM_ENC}\\E/$ENV{TO_ENC}/g if $ENV{FROM_ENC} ne ""; s/\\Q$ENV{FROM_HOME}\\E/$ENV{TO_HOME}/g; s/\\Q$ENV{FROM_SID}\\E/$ENV{TO_SID}/g' > "$1"
}`;

// The commits a repository has at the tips of its branches, remote branches
// and tags (a tag's commit, not the tag), one per line. ROOT: the repository.
export const TIPS = `set -euo pipefail
git -C "$ROOT" for-each-ref --format='%(objecttype) %(objectname) %(*objectname)' refs/heads refs/remotes refs/tags |
	awk '$1 == "commit" { print $2 } $1 == "tag" && $3 != "" { print $3 }' | sort -u`;

// The thread's work as a tar on standard output, given the other machine's
// tips on standard input: meta (HEAD, and the branch or an empty line),
// work.bundle (the commits the other machine lacks, when there are any),
// work.diff (uncommitted changes and untracked files, from a separate index so
// the real one is left alone), and for Claude Code side/ (the session's
// folder of subagent transcripts and saved tool output, when it has one).
// CWD: the thread's folder. AGENT, SID: its session.
export const PACK = `set -euo pipefail
out=$(mktemp -d)
work=$(mktemp -d)
trap 'rm -rf "$out" "$work"' EXIT
cd "$CWD"
head=$(git rev-parse HEAD)
if branch=$(git symbolic-ref --quiet --short HEAD); then :; else branch=; fi
printf '%s\\n' "$head" "$branch" > "$out/meta"
git cat-file --batch-check='%(objectname) %(objecttype)' | awk '$2 == "commit" { print "^" $1 }' > "$work/have"
if [ "$(git rev-list --count HEAD --stdin < "$work/have")" -gt 0 ]; then
	git bundle create -q "$out/work.bundle" HEAD --stdin < "$work/have"
fi
cp "$(git rev-parse --git-path index)" "$work/index"
GIT_INDEX_FILE="$work/index" git add -A
GIT_INDEX_FILE="$work/index" git -c diff.noprefix=false -c diff.mnemonicPrefix=false diff --cached --binary HEAD > "$out/work.diff"
${FIND_SESSION}
if [ "$AGENT" = claude ] && [ -d "$(dirname "$found")/$SID" ]; then cp -Rp "$(dirname "$found")/$SID" "$out/side"; fi
COPYFILE_DISABLE=1 tar -C "$out" -cf - .`;

// The session file as it is on disk, after a line with $HOME and, for Claude
// Code, the name of its folder under ~/.claude/projects. AGENT, SID: the session.
export const SESSION_READ = `set -euo pipefail
${FIND_SESSION}
if [ "$AGENT" = claude ]; then folder=$(basename "$(dirname "$found")"); else folder=; fi
printf '%s\\t%s\\n' "$HOME" "$folder"
cat "$found"`;

// Makes a worktree of what PACK sent (on standard input) in ~/git, on the
// thread's branch, leaving the repository's own checkout alone, and for Claude
// Code puts the session's side folder in Claude Code's folder for it, under
// NEWSID, moved over (see REWRITE). Prints the worktree's path. ROOT: the
// repository there. AGENT, SID, NEWSID, SRC_CWD, SRC_HOME, SRC_ENC: the
// session, its new id, and where it was.
//
// The thread's branch, there:
// - missing: it is made.
// - behind the thread's work (or level with it) and checked out nowhere: it is
//   moved forward.
// - the same, but checked out in another worktree (the one a thread moved
//   from earlier, on a move back): that worktree is detached where it is,
//   which changes none of its files, and the branch moves forward.
// - checked out in the repository's own folder: the worktree is made detached
//   at the thread's work, as T3's own move does, when the branch is level
//   with it; otherwise the move stops.
// - ahead of the thread's work in any way: it is someone's work, so the move
//   stops and says so.
export const UNPACK = `set -euo pipefail
${REWRITE}
in=$(mktemp -d)
trap 'rm -rf "$in"' EXIT
tar -C "$in" -xf -
{ read -r head; read -r branch; } < "$in/meta"
cd "$ROOT"
if [ -f "$in/work.bundle" ]; then git bundle unbundle "$in/work.bundle" > /dev/null; fi
if ! git cat-file -e "$head^{commit}" 2> /dev/null; then echo "$ROOT doesn't have the commit the thread's work starts from ($head), even with the commits sent across" >&2; exit 1; fi
slug=$(printf '%s' "\${branch:-detached}" | sed 's#[^A-Za-z0-9._-]#-#g')
WT="$HOME/git/$(basename "$ROOT")-$slug"
if [ -e "$WT" ]; then WT="$WT-\${NEWSID%%-*}"; fi
mkdir -p "$HOME/git"
if [ -z "$branch" ]; then
	git worktree add -q --detach "$WT" "$head"
elif tip=$(git rev-parse --verify --quiet "refs/heads/$branch"); then
	if ! git merge-base --is-ancestor "$tip" "$head"; then
		echo "Branch $branch here has commits the thread's work doesn't, so it was left alone; rename or delete it, then move again" >&2; exit 1
	fi
	holder=$(git worktree list --porcelain | awk -v want="branch refs/heads/$branch" '/^worktree / { w = substr($0, 10) } $0 == want { print w }')
	main=$(git rev-parse --show-toplevel)
	if [ "$holder" = "$main" ]; then
		if [ "$tip" != "$head" ]; then
			echo "Branch $branch is checked out in $main here and is behind the thread's work, so the move would have to change that checkout; switch it to another branch, then move again" >&2; exit 1
		fi
		git worktree add -q --detach "$WT" "$head"
	else
		if [ -n "$holder" ]; then git -C "$holder" checkout -q --detach; fi
		if [ "$tip" != "$head" ]; then git update-ref "refs/heads/$branch" "$head" "$tip"; fi
		git worktree add -q "$WT" "$branch"
	fi
else
	git worktree add -q -b "$branch" "$WT" "$head"
fi
if [ -s "$in/work.diff" ]; then git -C "$WT" apply --binary "$in/work.diff"; fi
if [ -d "$in/side" ]; then
	DST_ENC=$(printf '%s' "$WT" | sed 's/[^a-zA-Z0-9]/-/g')
	dst="$HOME/.claude/projects/$DST_ENC/$NEWSID"
	mkdir -p "$dst"
	(cd "$in/side" && find . -type d) | while read -r d; do mkdir -p "$dst/$d"; done
	(cd "$in/side" && find . -type f) | while read -r f; do rewrite "$dst/$f" < "$in/side/$f"; done
fi
printf '%s\\n' "$WT"`;

// Writes the session (standard input) where the agent looks for it, moved
// over (see REWRITE): Claude Code's folder for the worktree WT, or Codex's
// folder for today, named as Codex names it. AGENT, SID, NEWSID, SRC_CWD,
// SRC_HOME, SRC_ENC: as for UNPACK.
export const SESSION_WRITE = `set -euo pipefail
${REWRITE}
if [ "$AGENT" = claude ]; then
	DST_ENC=$(printf '%s' "$WT" | sed 's/[^a-zA-Z0-9]/-/g')
	file="$HOME/.claude/projects/$DST_ENC/$NEWSID.jsonl"
else
	DST_ENC=
	file="$HOME/.codex/sessions/$(date +%Y/%m/%d)/rollout-$(date +%Y-%m-%dT%H-%M-%S)-$NEWSID.jsonl"
fi
mkdir -p "$(dirname "$file")"
rewrite "$file"
chmod 600 "$file"`;

// T3's records of a thread and of the threads under it (its subagents), by
// the tables T3 keeps them in, each with a thread_id column. Not carried: the
// counts T3's own triggers keep from these, agent sessions (each machine has
// its own; the moved thread's comes up again when the agent next runs),
// checkpoints (git refs in the repository here, so a moved thread can't be
// rewound to before the move), and T3's queue of work to do and its event
// log, which hold nothing for a thread that isn't running.
const TABLES = [
	'orchestration_v2_projection_threads',
	'orchestration_v2_projection_runs',
	'orchestration_v2_projection_run_attempts',
	'orchestration_v2_projection_nodes',
	'orchestration_v2_projection_turn_items',
	'orchestration_v2_turn_item_positions',
	'orchestration_v2_projection_messages',
	'orchestration_v2_projection_provider_threads',
	'orchestration_v2_projection_provider_turns',
	'orchestration_v2_projection_subagents',
	'orchestration_v2_projection_runtime_requests',
	'orchestration_v2_projection_plans',
	'orchestration_v2_projection_context_handoffs',
].join(' ');
// What a thread on the machine leaves behind that RECORDS_WRITE replaces, on
// top of TABLES: the records not carried.
const LEFT = 'orchestration_v2_projection_provider_sessions orchestration_v2_projection_provider_session_bindings orchestration_v2_projection_checkpoint_scopes orchestration_v2_projection_checkpoints orchestration_v2_effect_outbox';

// T3's database, and the version of T3 running on it (whose schema it has).
// T3CODE_HOME picks another T3 folder, as it does for T3.
const T3_DB = String.raw`home=$(printenv T3CODE_HOME) || home=$HOME/.t3
db=$home/userdata/statev2.sqlite
version=$(sed -n 's/.*"serverVersion":"\([^"]*\)".*/\1/p' "$home/userdata/server-runtime.json")
if [ -z "$version" ]; then echo "No T3 server is running here" >&2; exit 1; fi
q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }`;

// The thread THREAD's records (see TABLES), read in one transaction into a
// database of their own, printed after a line with the version of T3. ids
// lists the threads, and context transfers (what passed between the thread
// and its subagents) go with them.
export const RECORDS_READ = String.raw`set -euo pipefail
${T3_DB}
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
{
	echo ".bail on"
	echo ".timeout 30000"
	echo "ATTACH '$out/records.db' AS x;"
	echo "BEGIN;"
	echo "CREATE TABLE x.ids AS WITH RECURSIVE kids(id) AS (SELECT $(q "$THREAD") UNION SELECT t.thread_id FROM main.orchestration_v2_projection_threads t JOIN kids ON json_extract(t.payload_json, '\$.lineage.parentThreadId') = kids.id) SELECT id FROM kids;"
	for t in ${TABLES}; do echo "CREATE TABLE x.$t AS SELECT * FROM main.$t WHERE thread_id IN (SELECT id FROM x.ids);"; done
	echo "CREATE TABLE x.orchestration_v2_projection_context_transfers AS SELECT * FROM main.orchestration_v2_projection_context_transfers WHERE source_thread_id IN (SELECT id FROM x.ids) AND target_thread_id IN (SELECT id FROM x.ids);"
	echo "COMMIT;"
} | sqlite3 "$db"
printf '%s\n' "$version"
cat "$out/records.db"`;

// What RECORDS_READ printed: the version of T3 there, then the records.
export const readRecords = (printed: Buffer): {version: string; records: Buffer} => {
	const nl = printed.indexOf(0x0a);
	if (nl < 0) throw new Error('The read of T3’s records printed nothing');
	return {version: printed.subarray(0, nl).toString(), records: printed.subarray(nl + 1)};
};

// Puts what RECORDS_READ read (standard input) in T3's database here, in one
// transaction: the threads in project PROJECT, a folder SRC_CWD among them
// changed to the worktree WT, and the moved session (SID, now NEWSID) the
// thread's, under T3's agent INSTANCE here. SRC_VERSION is the T3 they were
// read from, which has to be this one, as the tables are its.
// The thread may be here already only as the copy a move took it away from
// earlier (archived): that copy, and the threads under it, are replaced.
export const RECORDS_WRITE = String.raw`set -euo pipefail
${T3_DB}
if [ "$version" != "$SRC_VERSION" ]; then echo "T3 here is $version and T3 where the thread is is $SRC_VERSION, and a thread moves only between machines on the same version; update both, then move again" >&2; exit 1; fi
in=$(mktemp -d)
trap 'rm -rf "$in"' EXIT
cat > "$in/records.db"
{
	echo ".bail on"
	echo ".timeout 30000"
	echo "ATTACH '$in/records.db' AS x;"
	echo "BEGIN IMMEDIATE;"
	echo "CREATE TEMP TABLE guard(n INTEGER CONSTRAINT thread_is_here_already CHECK (n = 0));"
	echo "INSERT INTO guard SELECT count(*) FROM main.orchestration_v2_projection_threads WHERE thread_id = $(q "$THREAD") AND archived_at IS NULL;"
	echo "CREATE TEMP TABLE stale AS WITH RECURSIVE kids(id) AS (SELECT thread_id FROM main.orchestration_v2_projection_threads WHERE thread_id = $(q "$THREAD") UNION SELECT t.thread_id FROM main.orchestration_v2_projection_threads t JOIN kids ON json_extract(t.payload_json, '\$.lineage.parentThreadId') = kids.id) SELECT id FROM kids;"
	for t in ${TABLES} ${LEFT}; do echo "DELETE FROM main.$t WHERE thread_id IN (SELECT id FROM stale);"; done
	echo "DELETE FROM main.orchestration_v2_projection_context_transfers WHERE source_thread_id IN (SELECT id FROM stale) OR target_thread_id IN (SELECT id FROM stale);"
	for t in ${TABLES} orchestration_v2_projection_context_transfers; do
		cols=$(sqlite3 "$in/records.db" "SELECT group_concat(name, ', ') FROM pragma_table_info('$t')")
		echo "INSERT INTO main.$t ($cols) SELECT $cols FROM x.$t;"
	done
	echo "UPDATE main.orchestration_v2_projection_threads SET project_id = $(q "$PROJECT"), payload_json = json_set(json_remove(payload_json, '\$.handoff'), '\$.projectId', $(q "$PROJECT"), '\$.worktreePath', CASE json_extract(payload_json, '\$.worktreePath') WHEN $(q "$SRC_CWD") THEN $(q "$WT") ELSE json_extract(payload_json, '\$.worktreePath') END) WHERE thread_id IN (SELECT id FROM x.ids);"
	echo "UPDATE main.orchestration_v2_projection_provider_threads SET provider_session_id = NULL, payload_json = json_set(payload_json, '\$.providerSessionId', NULL) WHERE thread_id IN (SELECT id FROM x.ids);"
	echo "CREATE TEMP TABLE moved(n INTEGER CONSTRAINT session_not_in_the_records CHECK (n = 1));"
	echo "UPDATE main.orchestration_v2_projection_provider_threads SET provider_instance_id = $(q "$INSTANCE"), payload_json = json_set(payload_json, '\$.nativeThreadRef.nativeId', $(q "$NEWSID"), '\$.providerInstanceId', $(q "$INSTANCE")) WHERE thread_id = $(q "$THREAD") AND json_extract(payload_json, '\$.nativeThreadRef.nativeId') = $(q "$SID");"
	echo "INSERT INTO moved VALUES (changes());"
	echo "COMMIT;"
} > "$in/write.sql"
sqlite3 "$db" < "$in/write.sql"`;
