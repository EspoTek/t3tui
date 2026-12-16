// The Usage view's data (src/usage): quoting a command through every shell
// on the way (this machine to the reader, the reader to a source), the whole-hour
// zone a window is cut in for ccusage, ccusage's output (a real sample,
// trimmed), chad_llm's output and its pricing (made-up rows and prices), the
// sources file, and whole reads with stand-ins for ssh, the login shell,
// npx (ccusage) and uv (chad_llm): sources that work, one that can't be
// reached, one whose reader isn't deployed and one that has recorded nothing,
// which must all end up in the report, and a read that is cancelled; a reader
// that is this machine and one reached over ssh, each running its own entry
// without a hop. Antigravity's limits, read with agy through the reader on the machine the
// sources file's agy-limits entry names: its output (a real sample), their
// windows split like T3's, agy failing without sinking the report, no entry
// (not set up), and two entries (an error).
//   npx tsx tests/usage-test.mts
import {spawn} from 'node:child_process';
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {agyWindows, parseAgyUsage} from '../src/usage/agy.ts';
import {parseCcusage} from '../src/usage/ccusage.ts';
import {parseChadLlm, rowSpend} from '../src/usage/chadllm.ts';
import {collectUsage} from '../src/usage/collect.ts';
import {tokenCost} from '../src/usage/pricing.ts';
import {onReader, shellQuote, spawnOnReader} from '../src/usage/shell.ts';
import {parseSources} from '../src/usage/sources.ts';
import {dateIn, isoWithOffset, reportDays, startOfDay, wholeHourCut} from '../src/usage/time.ts';
import type {SourceProgress, UsageReport, WindowRef} from '../src/usage/types.ts';
import {until} from './until.mts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name: string, fn: () => unknown, says: string) => {
	try {
		fn();
		check(name, false, 'did not throw');
	} catch (e) {
		check(name, (e as Error).message.includes(says), `threw ${(e as Error).message}`);
	}
};
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b));

// ---- stand-ins for ssh, the login shell, npx, uv and agy ----------------------

// A scratch home folder, which is the reader's and every source's: the
// stand-in ssh runs each command here, with bash, as sshd hands it to the
// user's shell.
const home = mkdtempSync(join(tmpdir(), 't3tui-usage-'));
const bin = join(home, 'bin');
mkdirSync(bin);
mkdirSync(join(home, '.local', 'bin'), {recursive: true});
mkdirSync(join(home, 'git', 'chad_llm'), {recursive: true});
mkdirSync(join(home, '.config', 't3tui'), {recursive: true});
const script = (path: string, text: string) => {
	writeFileSync(path, `#!/usr/bin/env bash\n${text}`);
	chmodSync(path, 0o755);
};
const SSH_LOG = join(home, 'ssh.log');
const NPX_LOG = join(home, 'npx.log');
const UV_LOG = join(home, 'uv.log');
// Notes its arguments (one line per run, split by \x1f, each cut short so that
// the line is written in one go however many run at once), drops ssh's own
// options, and runs what follows the host. A host named unreachable-* can't
// be reached.
script(
	join(bin, 'ssh'),
	`line=
for a in "$@"; do line+="${'$'}{a:0:200}"$'\\x1f'; done
printf '%s\\n' "$line" >> ${shellQuote(SSH_LOG)}
host=
while [ $# -gt 0 ]; do
	case "$1" in
		-o|-J|-p) shift 2 ;;
		--) shift; break ;;
		-*) shift ;;
		*) if [ -z "$host" ]; then host=$1; shift; else break; fi ;;
	esac
done
case "$host" in unreachable*) echo "ssh: connect to host $host port 22: Operation timed out" >&2; exit 255 ;; esac
FAKE_HOST=$host exec bash -c "$*"
`,
);
// The user's login shell, which the commands are run in as `$SHELL -lc <command>`.
script(join(bin, 'login-shell'), `[ "$1" = -lc ] || { echo "login-shell: wanted -lc, got $1" >&2; exit 2; }\nexec bash -c "$2"\n`);
const CCUSAGE_JSON = join(import.meta.dirname, 'usage-fixtures', 'ccusage-daily.json');
// npx: installs/exposes ccusage on PATH, as `npx -y -p ccusage@… -c 'command -v ccusage'` expects.
script(
	join(bin, 'npx'),
	`if [ "$2" = -p ]; then exec sh -c "$5"; fi
echo "unexpected npx args: $*" >&2; exit 2
`,
);
// ccusage: the captured sample (filtered by subcommand), logging every run to NPX_LOG.
writeFileSync(
	join(bin, 'ccusage'),
	`#!/usr/bin/env node
const fs = require('node:fs');
const host = process.env.FAKE_HOST || '';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(NPX_LOG)}, host + ' telemetry-off=' + (process.env.CCUSAGE_TELEMETRY_DISABLED || '') + (process.env.DO_NOT_TRACK || '') + ' ' + args.join(' ') + '\\n');
if (host.startsWith('slow')) { setTimeout(() => {}, 30000); return; }
if (host.startsWith('mute')) { console.error('npm error code ETARGET'); process.exit(0); }
const sample = JSON.parse(fs.readFileSync(${JSON.stringify(CCUSAGE_JSON)}, 'utf8'));
if (args.includes('29991231')) { console.log(JSON.stringify({daily: [], totals: {totalCost: 0}})); return; }
if (args[0] === 'claude') {
	const days = sample.daily.map(d => {
		const c = d.agents.find(a => a.agent === 'claude');
		return c ? {date: d.period, modelBreakdowns: c.modelBreakdowns} : null;
	}).filter(Boolean);
	console.log(JSON.stringify({projects: {'-work-app': days}, totals: sample.totals}));
	return;
}
console.log(JSON.stringify(sample));
`,
);
chmodSync(join(bin, 'ccusage'), 0o755);
// Minimal log layout so the unified helper exercises claude, codex and antigravity.
mkdirSync(join(home, '.claude', 'projects', '-work-app'), {recursive: true});
writeFileSync(join(home, '.claude', 'projects', '-work-app', 'a.jsonl'), '{"type":"user","cwd":"/work/app"}\n');
mkdirSync(join(home, '.codex', 'sessions'), {recursive: true});
writeFileSync(join(home, '.codex', 'sessions', 'r.jsonl'), '{"type":"session_meta","payload":{"cwd":"/work/app"}}\n');
mkdirSync(join(home, '.gemini', 'antigravity-cli', 'conversations'), {recursive: true});
writeFileSync(join(home, '.gemini', 'antigravity-cli', 'conversations', 'c1.db'), 'x');
{
	const {DatabaseSync} = await import('node:sqlite');
	const db = new DatabaseSync(join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db'));
	db.exec('CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT)');
	db.prepare('INSERT INTO conversation_summaries VALUES (?, ?)').run('c1', JSON.stringify(['file:///work/app']));
	db.close();
}
// chad_llm.usage: batched through uv (args after -c <py>: <tz> <since1> <since2> ...).
script(
	join(home, '.local', 'bin', 'uv'),
	`args_one="$*"
printf '%s %s %s\\n' "$FAKE_HOST" "$PWD" "\${args_one//$'\\n'/ }" >> ${shellQuote(UV_LOG)}
case "$FAKE_HOST" in
	prod-old) printf 'Traceback (most recent call last):\\n  File "<frozen runpy>", line 189, in _run_module_as_main\\n  File "<frozen runpy>", line 148, in _get_module_details\\nModuleNotFoundError: No module named %s\\n' "'chad_llm.usage'" >&2; exit 1 ;;
	prod-new) one='{"first_minute": null, "rows": []}' ;;
	prod-or) one='{"first_minute": "2026-12-12T09:53Z", "rows": [{"period": "2026-12-12", "app": "vidya", "transport": "openrouter", "model": "qwen/qwen4-72b", "calls": 3, "input_tokens": 1000, "cache_read_tokens": 0, "cache_creation_tokens": 0, "output_tokens": 200, "reasoning_tokens": 0, "billed_usd": 0.25}]}' ;;
	*) echo "uv: no data for $FAKE_HOST" >&2; exit 3 ;;
esac
# Count sinces: args are run --quiet --no-project python -B -c <script> <tz> <since...>
n=$(( $# - 8 ))
out="["
for ((i=0; i<n; i++)); do
	[ $i -gt 0 ] && out+=","
	out+="$one"
done
out+="]"
printf '%s\\n' "$out"
`,
);
// agy: the captured /usage output, or, when ~/agy-mode says
// "signed-out", what agy says when it has no account to read.
const AGY_JSON = join(import.meta.dirname, 'usage-fixtures', 'agy-usage.json');
const AGY_LOG = join(home, 'agy.log');
script(
	join(bin, 'agy'),
	`printf '%s %s\\n' "$FAKE_HOST" "$*" >> ${shellQuote(AGY_LOG)}
if [ "$(cat ~/agy-mode 2>/dev/null)" = slow ]; then sleep 30; fi
if [ "$(cat ~/agy-mode 2>/dev/null)" = signed-out ]; then echo "Error: authentication required. Run 'antigravity' to log in, then retry." >&2; exit 1; fi
cat ${shellQuote(AGY_JSON)}
`,
);
const agyMode = (mode: 'signed-in' | 'signed-out' | 'slow') => writeFileSync(join(home, 'agy-mode'), mode);
// hostname -s: the stand-in ssh's host, or this machine's.
script(join(bin, 'hostname'), `[ "$1" = -s ] || { echo "hostname: wanted -s, got $1" >&2; exit 2; }\necho "${'$'}{FAKE_HOST:-this-box}"\n`);
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
process.env['HOME'] = home;
process.env['SHELL'] = join(bin, 'login-shell');
const lines = (file: string) => {
	try {
		return readFileSync(file, 'utf8').trimEnd().split('\n');
	} catch {
		return [];
	}
};

// Runs what this machine spawns to have a reader run a command line, and
// resolves to what it printed.
const run = (c: {program: string; args: string[]}) =>
	new Promise<{code: number | null; out: string; err: string}>(resolve => {
		const child = spawn(c.program, c.args, {stdio: ['ignore', 'pipe', 'pipe']});
		let out = '';
		let err = '';
		child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
		child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
		child.on('close', code => resolve({code, out, err}));
	});

// ---- quoting ---------------------------------------------------------------------

same('quote: a plain word', shellQuote('abc'), `'abc'`);
same('quote: an empty word', shellQuote(''), `''`);
same('quote: a single quote inside', shellQuote(`it's`), `'it'\\''s'`);

// What the command prints must come back as it was written, through every
// shell on the way: this machine's sh (a reader that is this machine) or ssh
// (one that isn't), the reader's ssh to the source, and the source's login
// shell.
const tricky = `printf '%s|' "it's" '$HOME "q"' 'a  b' '\\n' ~`;
const want = `it's|$HOME "q"|a  b|\\n|${home}|`;
const hop = ['-o', 'UserKnownHostsFile=~/.config/t3tui/usage known_hosts', '-J', 'jump', '-p', '2226', 'me@127.0.0.1'];
const LOCAL = {label: 'this machine', ssh: null};
const REMOTE = {label: 'relay', ssh: 'relay'};
for (const [reader, where] of [[LOCAL, 'here'], [REMOTE, 'over ssh']] as const) {
	rmSync(SSH_LOG, {force: true});
	same(`quoting: a reader ${where}, its own entry, runs the command as written`, (await run(spawnOnReader(reader, onReader(null, tricky)))).out, want);
	same(`quoting: a reader ${where}, its own entry, needs no ssh but the reader's`, lines(SSH_LOG).length, reader.ssh ? 1 : 0);
	rmSync(SSH_LOG, {force: true});
	same(`quoting: a reader ${where}, through a hop, runs the command as written`, (await run(spawnOnReader(reader, onReader(hop, tricky)))).out, want);
	const runs = lines(SSH_LOG).map(l => l.split('\x1f').slice(0, -1));
	if (reader.ssh) same('quoting: a reader over ssh is reached with BatchMode and a timeout', runs[0]?.slice(0, 6), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'relay', '--']);
	const toSource = runs.at(-1);
	same(`quoting: a reader ${where} runs ssh with the source’s arguments intact (spaces and ~ kept for ssh)`, toSource?.slice(0, 12), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', ...hop, '--']);
	same(`quoting: a reader ${where}, the source gets a login shell`, toSource?.[12]?.startsWith(`exec "$SHELL" -lc '`), true);
}

// ---- time ------------------------------------------------------------------------

const MEL = 'Australia/Melbourne';
const at = (iso: string) => Date.parse(iso);
const cut = (iso: string) => {
	const c = wholeHourCut(at(iso));
	return {at: new Date(c.at).toISOString(), zone: c.zone, since: c.since};
};
same('cut: 08:59 AEDT is cut at 09:00, midnight at UTC+2', cut('2026-12-12T08:59+11:00'), {at: '2026-12-11T22:00:00.000Z', zone: 'Etc/GMT-2', since: '20261212'});
same('cut: 18:47 AEDT is cut at 19:00, midnight at UTC-8 (Etc/GMT+8: the sign is inverted)', cut('2026-12-06T18:47+11:00'), {at: '2026-12-06T08:00:00.000Z', zone: 'Etc/GMT+8', since: '20261206'});
same('cut: 14:11 AEDT is cut at 14:00, midnight at UTC-3', cut('2026-12-06T14:11+11:00'), {at: '2026-12-06T03:00:00.000Z', zone: 'Etc/GMT+3', since: '20261206'});
same('cut: 11:00 AEDT is midnight in UTC', cut('2026-12-12T11:00+11:00'), {at: '2026-12-12T00:00:00.000Z', zone: 'Etc/GMT', since: '20261212'});
same('cut: half past rounds up', cut('2026-12-12T10:30+11:00'), {at: '2026-12-12T00:00:00.000Z', zone: 'Etc/GMT', since: '20261212'});
same('cut: 23:00 AEDT is midnight at UTC+12', cut('2026-12-12T23:00+11:00'), {at: '2026-12-12T12:00:00.000Z', zone: 'Etc/GMT-12', since: '20261213'});
same('cut: 22:00 AEDT is midnight at UTC-11', cut('2026-12-12T22:00+11:00'), {at: '2026-12-12T11:00:00.000Z', zone: 'Etc/GMT+11', since: '20261212'});
same('cut: 00:00 AEDT is midnight in AEDT', cut('2026-12-13T00:00+11:00'), {at: '2026-12-12T13:00:00.000Z', zone: 'Etc/GMT-11', since: '20261213'});
// Every hour of a day: the chosen zone's clock reads midnight on `since` at the hour.
let everyHour = true;
for (let h = 0; h < 24; h++) {
	const c = wholeHourCut(Date.UTC(2026, 11, 12, h, 7));
	const local = new Intl.DateTimeFormat('en-CA', {timeZone: c.zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}).format(c.at);
	if (local !== `${c.since.slice(0, 4)}-${c.since.slice(4, 6)}-${c.since.slice(6)}, 00:00`) everyHour = false;
}
check('cut: at every hour of the day, the zone’s midnight is the cut', everyHour);
same('days: the last 3 in Melbourne end with today there', reportDays(at('2026-12-12T13:30Z'), MEL, 3), ['2026-12-11', '2026-12-12', '2026-12-13']);
same('days: across a month end', reportDays(at('2026-03-01T01:00+11:00'), MEL, 2), ['2026-02-28', '2026-03-01']);
same('date: in the zone, not UTC', dateIn(at('2026-12-12T13:30Z'), MEL), '2026-12-13');
same('start of day: summer time in Melbourne', new Date(startOfDay('2026-12-12', MEL)).toISOString(), '2026-12-11T13:00:00.000Z');
same('start of day: winter time in Melbourne', new Date(startOfDay('2026-06-12', MEL)).toISOString(), '2026-06-11T14:00:00.000Z');
same('start of day: the day summer time begins', new Date(startOfDay('2026-10-04', MEL)).toISOString(), '2026-10-03T14:00:00.000Z');
same('start of day: the day after', new Date(startOfDay('2026-10-05', MEL)).toISOString(), '2026-10-04T13:00:00.000Z');
same('iso: an explicit offset that Python 3.10 reads', isoWithOffset(at('2026-12-12T08:59:31.5+11:00')), '2026-12-11T21:59:31+00:00');

// ---- ccusage -----------------------------------------------------------------------

const sample = readFileSync(CCUSAGE_JSON, 'utf8');
const parsed = parseCcusage(sample, 'npm warn exec …');
same('ccusage: every day of the sample', Object.keys(parsed.daily), ['2026-12-09', '2026-12-10', '2026-12-11']);
same('ccusage: the unpriced models', parsed.unpriced, ['gemini-4-hydrogen-tiered-high']);
same('ccusage: an unpriced model is $ unknown, not $0, with its tokens', parsed.daily['2026-12-10']?.find(s => s.model === 'gemini-4-hydrogen-tiered-high'), {agent: 'antigravity', model: 'gemini-4-hydrogen-tiered-high', usd: null, tokens: 162593});
same('ccusage: a priced model as ccusage priced it', parsed.daily['2026-12-09']?.find(s => s.model === 'claude-opus-5-5'), {agent: 'claude', model: 'claude-opus-5-5', usd: 223.80775199999968, tokens: 406934938});
same('ccusage: each agent’s models', parsed.daily['2026-12-11']?.map(s => `${s.agent}:${s.model}`), ['antigravity:gemini-4-neon', 'claude:claude-opus-5-5', 'claude:claude-fable-5-2', 'claude:claude-sonnet-5-5', 'claude:claude-haiku-5-5', 'codex:gpt-6.2-sol']);
same('ccusage: no unpricedModels means every model is priced', parseCcusage('{"daily": [], "totals": {"totalCost": 0}}', '').unpriced, []);
throws('ccusage: no JSON says what stderr said', () => parseCcusage('', 'npm error code ETARGET\nnpm error notarget No matching version'), 'npm error code ETARGET');
throws('ccusage: a model without its cost', () => parseCcusage('{"daily": [{"period": "2026-12-09", "agents": [{"agent": "claude", "modelBreakdowns": [{"modelName": "m", "inputTokens": 1, "outputTokens": 1, "cacheCreationTokens": 0, "cacheReadTokens": 0}]}]}], "totals": {}}', ''), 'has no "cost"');
throws('ccusage: no totals', () => parseCcusage('{"daily": []}', ''), "ccusage's totals should be a JSON object");

// ---- chad_llm and its prices ---------------------------------------------------------

const PRICES = {
	'claude-haiku-5-5': {input_cost_per_token: 1e-7, output_cost_per_token: 5e-7, cache_read_input_token_cost: 1e-8, cache_creation_input_token_cost: 1.25e-7},
	'anthropic/claude-made-up-1': {input_cost_per_token: 2e-6, output_cost_per_token: 1e-5, cache_read_input_token_cost: 2e-7, cache_creation_input_token_cost: 2.5e-6},
	'gpt-6-luna': {input_cost_per_token: 1e-7, output_cost_per_token: 5e-7, cache_read_input_token_cost: 1e-8},
};
const row = (o: object) => ({period: '2026-12-12', app: 'scraper', transport: 'codex', model: 'gpt-6-luna', calls: 1, input_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, output_tokens: 0, reasoning_tokens: 0, billed_usd: null, ...o});
const chad = parseChadLlm(
	JSON.stringify({
		first_minute: '2026-12-12T09:53Z',
		rows: [
			row({app: 'classifier', transport: 'claude-cli', model: 'claude-haiku-5-5', calls: 40, input_tokens: 1000, cache_read_tokens: 20000, cache_creation_tokens: 3000, output_tokens: 500, reasoning_tokens: 200}),
			row({input_tokens: 800, cache_read_tokens: 4000, output_tokens: 100, reasoning_tokens: 60}),
			row({model: 'gpt-6-luna', cache_creation_tokens: 10, input_tokens: 1}),
			row({app: 'chadboard', transport: 'anthropic-api', model: 'claude-made-up-1', input_tokens: 100, output_tokens: 10}),
			row({app: 'vidya', transport: 'openrouter', model: 'qwen/qwen4-72b', input_tokens: 1000, output_tokens: 200, billed_usd: 0.25}),
			row({app: 'auctionman', transport: 'anthropic-api', model: 'claude-unlisted-9', input_tokens: 5, output_tokens: 5}),
		],
	}),
);
same('chad_llm: first_minute is read as UTC', chad.firstMinute, at('2026-12-12T09:53Z'));
const spends = chad.rows.map(r => rowSpend(r, PRICES));
check('chad_llm: priced from the list, cache tokens at their own prices', near(spends[0]!.usd, 1000 * 1e-7 + 20000 * 1e-8 + 3000 * 1.25e-7 + 500 * 5e-7), String(spends[0]!.usd));
same('chad_llm: tokens are input, cache and output (reasoning is inside output)', spends[0]!.tokens, 1000 + 20000 + 3000 + 500);
check('chad_llm: no cache writes need no cache-write price', near(spends[1]!.usd, 800 * 1e-7 + 4000 * 1e-8 + 100 * 5e-7), String(spends[1]!.usd));
same('chad_llm: cache writes with no cache-write price are $ unknown', spends[2]!.usd, null);
check('chad_llm: a model listed under anthropic/ is found there', near(spends[3]!.usd, 100 * 2e-6 + 10 * 1e-5), String(spends[3]!.usd));
same('chad_llm: OpenRouter is what it charged', spends[4], {agent: 'openrouter', model: 'qwen/qwen4-72b', usd: 0.25, tokens: 1200});
same('chad_llm: an unlisted model is $ unknown with its tokens', spends[5], {agent: 'anthropic-api', model: 'claude-unlisted-9', usd: null, tokens: 10});
same('pricing: nothing used costs nothing, listed or not', tokenCost(PRICES, 'gpt-6-luna', {input: 0, cacheRead: 0, cacheCreation: 0, output: 0}), 0);
same('chad_llm: nothing recorded yet', parseChadLlm('{"first_minute": null, "rows": []}'), {firstMinute: null, rows: []});
throws('chad_llm: billed_usd from a transport that doesn’t report it', () => parseChadLlm(JSON.stringify({first_minute: '2026-12-12T09:53Z', rows: [row({billed_usd: 0.1})]})), 'only openrouter reports what it charged');
throws('chad_llm: an unknown transport', () => parseChadLlm(JSON.stringify({first_minute: '2026-12-12T09:53Z', rows: [row({transport: 'carrier-pigeon'})]})), 'carrier-pigeon');
throws('chad_llm: a row without its tokens', () => parseChadLlm(JSON.stringify({first_minute: '2026-12-12T09:53Z', rows: [{period: '2026-12-12', app: 'a', transport: 'codex', model: 'm', billed_usd: null}]})), 'has no "calls"');
throws('chad_llm: a first minute that isn’t UTC', () => parseChadLlm('{"first_minute": "2026-12-12T09:53+11:00", "rows": []}'), 'first_minute should be a minute in UTC');

// ---- Antigravity's limits -------------------------------------------------------------

const agySample = readFileSync(AGY_JSON, 'utf8');
const limits = parseAgyUsage(agySample);
same('agy: every limit, used % from what is left, a window not yet started without a reset', limits, [
	{account: 'agy', label: '7d', model: 'Gemini', usedPct: (1 - 0.14857108891010284) * 100, resetsAt: at('2026-12-13T03:11:18Z')},
	{account: 'agy', label: '5h', model: 'Gemini', usedPct: (1 - 0.7917012572288513) * 100, resetsAt: at('2026-12-12T16:07:47Z')},
	{account: 'agy', label: '7d', model: 'Claude and GPT', usedPct: 0, resetsAt: null},
	{account: 'agy', label: '5h', model: 'Claude and GPT', usedPct: 0, resetsAt: null},
]);
same('agy: the started windows, back from their reset by their length', agyWindows(limits).map(w => [w.label, w.model, new Date(w.start).toISOString(), w.usedPct > 0]), [
	['7d', 'Gemini', '2026-12-06T03:11:18.000Z', true],
	['5h', 'Gemini', '2026-12-12T11:07:47.000Z', true],
]);
// The sample with its Claude and GPT group started, as agy reports a used one.
const started = JSON.parse(agySample);
started.command.data.groups[1].buckets[0] = {...started.command.data.groups[1].buckets[0], remaining_fraction: 0.6, reset_time: '2026-12-18T00:00:00Z'};
same('agy: a started Claude and GPT window', parseAgyUsage(JSON.stringify(started))[2], {account: 'agy', label: '7d', model: 'Claude and GPT', usedPct: 40, resetsAt: at('2026-12-18T00:00:00Z')});
const broken = (change: (o: any) => void) => {
	const o = JSON.parse(agySample);
	change(o);
	return JSON.stringify(o);
};
throws('agy: not JSON', () => parseAgyUsage('Error: authentication required'), "agy's /usage output isn't valid JSON");
throws('agy: a failed status', () => parseAgyUsage(broken(o => (o.status = 'ERROR'))), 'ended with status ERROR');
throws('agy: some used but no reset time', () => parseAgyUsage(broken(o => delete o.command.data.groups[0].buckets[0].reset_time)), 'Gemini 7d limit has 15% left but no reset time');
throws('agy: a window it doesn’t know', () => parseAgyUsage(broken(o => (o.command.data.groups[0].buckets[1].window = 'daily'))), 'window "daily"');
throws('agy: a fraction out of range', () => parseAgyUsage(broken(o => (o.command.data.groups[0].buckets[1].remaining_fraction = 79))), 'remaining_fraction from 0 to 1');
throws('agy: a group not named for its models', () => parseAgyUsage(broken(o => (o.command.data.groups[0].name = 'Gemini'))), 'isn\'t named');
throws('agy: a reset time that isn’t one', () => parseAgyUsage(broken(o => (o.command.data.groups[0].buckets[0].reset_time = 'tomorrow'))), 'reset_time "tomorrow"');
throws('agy: no groups', () => parseAgyUsage(broken(o => (o.command.data.groups = []))), 'listed no limits');
throws('agy: another command answered', () => parseAgyUsage(broken(o => (o.command.name = 'models'))), 'the command "models"');

// ---- the sources file ------------------------------------------------------------------

const W = 'reader:~/.config/t3tui/usage-sources.json';
same('sources: one of each kind', parseSources('{"sources": [{"name": "a", "host": "Box-A", "group": "G", "kind": "ccusage", "ssh": ["a"]}, {"name": "b", "host": "b", "group": "P", "kind": "chad_llm", "ssh": ["-p", "2222", "b"]}, {"name": "c", "host": "c", "group": "L", "kind": "agy-limits", "ssh": ["c"]}]}', W), [
	{name: 'a', host: 'Box-A', group: 'G', kind: 'ccusage', ssh: ['a']},
	{name: 'b', host: 'b', group: 'P', kind: 'chad_llm', ssh: ['-p', '2222', 'b']},
	{name: 'c', host: 'c', group: 'L', kind: 'agy-limits', ssh: ['c']},
]);
throws('sources: an entry without its host', () => parseSources('{"sources": [{"name": "a", "group": "G", "kind": "ccusage", "ssh": ["a"]}]}', W), 'source 1 (a) has no "host"');
throws('sources: an empty ssh', () => parseSources('{"sources": [{"name": "a", "host": "a", "group": "G", "kind": "ccusage", "ssh": []}]}', W), 'needs "ssh" as a list of non-empty strings');
throws('sources: not JSON', () => parseSources('{"sources": [', W), `${W} isn't valid JSON`);
throws('sources: a kind it doesn’t know', () => parseSources('{"sources": [{"name": "a", "group": "G", "kind": "ledger", "ssh": ["a"]}]}', W), 'kind "ledger"');
throws('sources: ssh as a string', () => parseSources('{"sources": [{"name": "a", "group": "G", "kind": "ccusage", "ssh": "a"}]}', W), 'needs "ssh" as a list');
throws('sources: a group missing', () => parseSources('{"sources": [{"name": "a", "host": "a", "kind": "ccusage", "ssh": ["a"]}]}', W), 'has no "group"');
throws('sources: one name twice', () => parseSources('{"sources": [{"name": "a", "host": "a", "group": "G", "kind": "ccusage", "ssh": ["a"]}, {"name": "a", "host": "x", "group": "G", "kind": "ccusage", "ssh": ["x"]}]}', W), 'more than one source a');
throws('sources: none', () => parseSources('{"sources": []}', W), 'lists no sources');

// ---- whole reads ------------------------------------------------------------------------

const setSources = (sources: object[]) => writeFileSync(join(home, '.config', 't3tui', 'usage-sources.json'), JSON.stringify({sources}));
const window = (o: Partial<WindowRef>): WindowRef => ({account: 'claude', label: '7d', model: null, start: at('2026-12-12T08:59+11:00'), resetsAt: at('2026-12-19T08:59+11:00'), usedPct: 18, ...o});
const W_CLAUDE = window({});
const W_UNUSED = window({account: 'codex', label: '5h', start: at('2026-12-12T20:00+11:00'), resetsAt: at('2026-12-13T01:00+11:00'), usedPct: 0});

setSources([
	// The reader's own entry, its host in other case: its ssh can't be used.
	{name: 'here', host: 'RELAY', group: 'Workstations', kind: 'ccusage', ssh: ['unreachable-self']},
	{name: 'laptop', host: 'laptop', group: 'Workstations', kind: 'ccusage', ssh: ['-o', 'UserKnownHostsFile=~/.config/t3tui/usage_known_hosts', '-J', 'jump', '-p', '2226', 'me@laptop']},
	{name: 'gone', host: 'gone', group: 'Other', kind: 'ccusage', ssh: ['unreachable-gone']},
	{name: 'prod-old', host: 'prod-old', group: 'Prod', kind: 'chad_llm', ssh: ['prod-old']},
	{name: 'prod-new', host: 'prod-new', group: 'Prod', kind: 'chad_llm', ssh: ['prod-new']},
	{name: 'prod-or', host: 'prod-or', group: 'Prod', kind: 'chad_llm', ssh: ['prod-or']},
	{name: 'agy', host: 'agy-box', group: 'Limits', kind: 'agy-limits', ssh: ['-J', 'jump', 'agy-box']},
]);
rmSync(NPX_LOG, {force: true});
rmSync(UV_LOG, {force: true});
const seen: SourceProgress[][] = [];
const partials: UsageReport[] = [];
rmSync(SSH_LOG, {force: true}); // count only the read's own connections
agyMode('signed-in');
const report = await collectUsage({reader: REMOTE, getWindows: async () => [W_CLAUDE, W_UNUSED], tz: MEL, days: 30, onProgress: (p, partial) => {
	seen.push(p);
	if (partial) partials.push(partial);
}, signal: new AbortController().signal});
check('progress: completed sources are available while others are pending', partials.length > 0 && partials.every(r => r.entities.length && r.sources.every(s => !r.pending.includes(s.name))));
same('progress: nothing pending in the final report', report.pending, []);
check('progress: relay limits reported in progress updates', seen.some(p => p.some(s => s.relayLimits?.length)));
const status = Object.fromEntries(report.sources.map(s => [s.name, s]));
same('read: every source is in the report, in the file’s order', report.sources.map(s => s.name), ['here', 'laptop', 'gone', 'prod-old', 'prod-new', 'prod-or', 'agy']);
same('agy read: its status is its entry’s', status['agy'], {...status['agy'], name: 'agy', kind: 'agy-limits', group: 'Limits', ok: true, entities: [], note: null});
same('agy read: the report says the limits were read', report.agyLimits, 'read');
same('agy read: every limit is in the report', report.relayLimits, limits);
check('agy read: agy runs on the entry’s machine, through its hop, with agy usage --json', lines(AGY_LOG).at(-1) === 'agy-box usage --json', lines(AGY_LOG).join('\n'));
same('agy read: its started windows follow T3’s in the splits', report.windows.map(w => `${w.window.account} ${w.window.label} ${w.window.model}`), ['claude 7d null', 'codex 5h null', 'agy 7d Gemini', 'agy 5h Gemini']);
same('agy read: its 7d window is cut at the whole hour nearest its start', report.windows[2]!.countedFrom, {here: at('2026-12-06T03:00Z'), laptop: at('2026-12-06T03:00Z'), 'prod-or': at('2026-12-12T09:53Z')});
check('agy read: and ccusage reads it from midnight in that hour’s zone', lines(NPX_LOG).some(l => l.endsWith('-z Etc/GMT+3 --since 20261206')), lines(NPX_LOG).join('\n'));
same('agy read: its window is split by entity', Object.keys(report.windows[2]!.byEntity), ['here', 'laptop', 'prod-or/vidya']);
same('read: the reader’s own entry and a source through it read', [status['here']?.ok, status['laptop']?.ok], [true, true]);
check('read: the reader’s own entry ran on the reader, its host matched without case, its ssh unused', lines(NPX_LOG).some(l => l.startsWith('relay ')) && !lines(SSH_LOG).some(l => l.includes('unreachable-self')), lines(SSH_LOG).join('\n'));
const gone = status['gone'];
check('read: a source that can’t be reached fails with ssh’s words, saying which machine tried', gone?.ok === false && gone.error.startsWith("couldn't be reached from relay: ssh: connect to host unreachable-gone") && gone.error.includes('exit 255'), JSON.stringify(gone));
const old = status['prod-old'];
check('read: a reader that isn’t deployed fails with Python’s last line', old?.ok === false && old.error.includes(`ModuleNotFoundError: No module named 'chad_llm.usage'`), JSON.stringify(old));
same('read: nothing recorded is a source that worked, with no entities and a note', status['prod-new'], {...status['prod-new'], ok: true, entities: [], note: 'nothing recorded yet'});
same('read: the entities', report.entities.map(e => [e.id, e.label, e.group, e.source, e.historyFrom]), [
	['here', 'here', 'Workstations', 'here', '2026-12-09'],
	['laptop', 'laptop', 'Workstations', 'laptop', '2026-12-09'],
	['prod-or/vidya', 'vidya', 'Prod', 'prod-or', '2026-12-12'],
]);
same('read: 30 days, today last', [report.days.length, report.days.at(-1)], [30, dateIn(Date.now(), MEL)]);
same('read: the unpriced models of every source', report.unpricedModels, ['gemini-4-hydrogen-tiered-high']);
const npx = lines(NPX_LOG);
const lost = status['here']?.ok ? status['here'].folderProblems : [];
same('read: folders read cleanly through the unified helper', lost, []);
check('read: telemetry is off for every ccusage run', npx.every(l => l.includes('telemetry-off=11')), npx.join('\n'));
check('read: the history is read in the report’s zone from its first day', npx.some(l => l.startsWith('relay ') && l.endsWith(`-z Australia/Melbourne --since ${report.days[0]!.replaceAll('-', '')}`)), npx.join('\n'));
check('read: the window is read from its whole hour', npx.some(l => l.endsWith('-z Etc/GMT-2 --since 20261212')), npx.join('\n'));
const uv = lines(UV_LOG);
check('read: chad_llm runs in its repo', uv.every(l => l.split(' ')[1] === join(home, 'git', 'chad_llm')), uv.join('\n'));
check('read: chad_llm batches its cuts in one uv run per source', uv.filter(l => l.startsWith('prod-or ')).length === 1 && uv.some(l => l.startsWith('prod-or ') && l.includes('2026-12-11T21:59:00+00:00')), uv.join('\n'));
const split = report.windows[0]!;
same('split: counted from the whole hour for ccusage, from the first record for chad_llm', split.countedFrom, {here: at('2026-12-11T22:00Z'), laptop: at('2026-12-11T22:00Z'), 'prod-or': at('2026-12-12T09:53Z')});
same('split: by entity, failed sources left out', Object.keys(split.byEntity), ['here', 'laptop', 'prod-or/vidya']);
const opus = split.byEntity['here']!.find(s => s.model === 'claude-opus-5-5');
check('split: each day ccusage gave is added up', near(opus?.usd ?? null, 223.80775199999968 + 426.03267779999993 + 774.546159800003) && opus?.tokens === 406934938 + 1009714389 + 1820937940, JSON.stringify(opus));
same('split: an unused window has nothing to split', report.windows[1], {window: W_UNUSED, countedFrom: {}, byEntity: {}});
const last = seen.at(-1)!;
same('progress: ends with every source done or failed', last.map(p => `${p.name}:${p.state}`), ['here:done', 'laptop:done', 'gone:failed', 'prod-old:failed', 'prod-new:done', 'prod-or:done', 'agy:done']);
check('progress: reports ccusage while reading', seen.some(p => p.some(s => s.name === 'here' && s.detail === 'ccusage')), JSON.stringify(seen.map(p => p.find(s => s.name === 'here'))));
// Each source uses one connection for its main read (plus at most one tiny
// follow-up if Antigravity has used windows and that source used Antigravity).
const hostOf = (args: string[]) => {
	for (let i = 0; i < args.length; i++) {
		const a = args[i]!;
		if (a === '-o' || a === '-J' || a === '-p') i++;
		else if (a === '--') return null;
		else if (!a.startsWith('-')) return a;
	}
	return null;
};
const hosts = lines(SSH_LOG).map(l => hostOf(l.split('\x1f').slice(0, -1)));
const perHost = (h: string) => hosts.filter(x => x === h).length;
same('read: agy’s machine gets one connection', perHost('agy-box'), 1);
same('read: chad_llm source gets one connection regardless of windows', perHost('prod-or'), 1);
check('read: a ccusage source gets at most one connection for history+T3 and one for agy follow-up', perHost('me@laptop') <= 2 && perHost('me@laptop') >= 1, String(perHost('me@laptop')));

// agy signed out on the entry's machine (as on a Mac, whose keychain an ssh
// session can't open), reached through a hop: its status says so, and the
// rest of the report is as before.
agyMode('signed-out');
setSources([
	{name: 'here', host: 'relay', group: 'Workstations', kind: 'ccusage', ssh: ['unreachable-self']},
	{name: 'agy-mac', host: 'mac-box', group: 'Limits', kind: 'agy-limits', ssh: ['-J', 'jump', 'mac-box']},
]);
{
	const r = await collectUsage({reader: REMOTE, getWindows: async () => [W_CLAUDE, W_UNUSED], tz: MEL, days: 30, onProgress: () => {}, signal: new AbortController().signal});
	const agy = r.sources.find(s => s.name === 'agy-mac');
	check('agy fails: a failed status with agy’s words', agy?.ok === false && agy.kind === 'agy-limits' && agy.error.includes('authentication required') && agy.error.includes('exit 1'), JSON.stringify(agy));
	check('agy fails: it ran on the entry’s machine', lines(AGY_LOG).at(-1)?.startsWith('mac-box ') === true, lines(AGY_LOG).join('\n'));
	same('agy fails: the report says so', r.agyLimits, 'failed');
	same('agy fails: no limits', r.relayLimits, []);
	same('agy fails: T3’s windows alone', r.windows.map(w => w.window), [W_CLAUDE, W_UNUSED]);
	same('agy fails: the sources still read', r.sources.map(s => `${s.name}:${s.ok}`), ['here:true', 'agy-mac:false']);
	same('agy fails: and their figures are there', Object.keys(r.windows[0]!.byEntity), ['here']);
}
// An agy-limits entry its machine can't be reached for.
setSources([
	{name: 'here', host: 'relay', group: 'Workstations', kind: 'ccusage', ssh: ['unreachable-self']},
	{name: 'agy-gone', host: 'agy-gone', group: 'Limits', kind: 'agy-limits', ssh: ['-J', 'jump', 'unreachable-agy']},
]);
{
	const r = await collectUsage({reader: REMOTE, getWindows: async () => [W_CLAUDE], tz: MEL, days: 30, onProgress: () => {}, signal: new AbortController().signal});
	const agy = r.sources.find(s => s.name === 'agy-gone');
	check('agy unreachable: a failed status with ssh’s words', agy?.ok === false && agy.error.includes('Operation timed out'), JSON.stringify(agy));
	same('agy unreachable: the rest reads', [r.agyLimits, r.sources.find(s => s.name === 'here')?.ok], ['failed', true]);
}
// No agy-limits entry: nothing read, and the report says it isn't set up.
agyMode('signed-in');
setSources([{name: 'here', host: 'relay', group: 'Workstations', kind: 'ccusage', ssh: ['unreachable-self']}]);
{
	const before = lines(AGY_LOG).length;
	const r = await collectUsage({reader: REMOTE, getWindows: async () => [W_CLAUDE], tz: MEL, days: 30, onProgress: () => {}, signal: new AbortController().signal});
	same('agy not set up: the report says so', r.agyLimits, 'not set up');
	same('agy not set up: no limits, no agy windows, no status', [r.relayLimits, r.windows.length, r.sources.map(s => s.name)], [[], 1, ['here']]);
	same('agy not set up: agy isn’t run', lines(AGY_LOG).length, before);
}
// Two agy-limits entries: the file is wrong, naming both.
throws('sources: two agy-limits entries', () => parseSources('{"sources": [{"name": "agy-a", "host": "a", "group": "L", "kind": "agy-limits", "ssh": ["a"]}, {"name": "agy-b", "host": "b", "group": "L", "kind": "agy-limits", "ssh": ["b"]}]}', W), 'more than one agy-limits entry (agy-a, agy-b)');
setSources([
	{name: 'agy-a', host: 'relay', group: 'Limits', kind: 'agy-limits', ssh: ['relay']},
	{name: 'agy-b', host: 'agy-box', group: 'Limits', kind: 'agy-limits', ssh: ['agy-box']},
]);
await (async () => {
	try {
		await collectUsage({reader: REMOTE, getWindows: async () => [], tz: MEL, days: 7, onProgress: () => {}, signal: new AbortController().signal});
		check('agy twice: the read is refused', false, 'did not throw');
	} catch (e) {
		check('agy twice: the read is refused, naming both', (e as Error).message.includes('agy-a, agy-b'), (e as Error).message);
	}
})();

// The reader itself, or its file, is a read that can't be made at all.
const rejects = async (name: string, host: string, says: string) => {
	try {
		await collectUsage({reader: {label: host, ssh: host}, getWindows: async () => [], tz: MEL, days: 7, onProgress: () => {}, signal: new AbortController().signal});
		check(name, false, 'did not throw');
	} catch (e) {
		check(name, (e as Error).message.includes(says), (e as Error).message);
	}
};
await rejects('reader: one that can’t be reached is an error', 'unreachable-relay', `Couldn't read unreachable-relay:~/.config/t3tui/usage-sources.json: ssh: connect to host unreachable-relay port 22: Operation timed out`);
writeFileSync(join(home, '.config', 't3tui', 'usage-sources.json'), '{"sources": [{"name": "a"}]}');
await rejects('reader: a bad sources file is an error saying what is wrong', 'relay', 'source 1 (a) has no "kind"');
rmSync(join(home, '.config', 't3tui', 'usage-sources.json'));
await rejects('reader: no sources file is an error', 'relay', 'No such file');

// Closing the view cancels the read and kills what it started.
// A reader that is this machine: everything runs here, its own entry
// (this-box, in other case) without ssh, the rest through their hops.
setSources([
	{name: 'self', host: 'This-Box', group: 'Workstations', kind: 'ccusage', ssh: ['unreachable-self']},
	{name: 'laptop', host: 'laptop', group: 'Workstations', kind: 'ccusage', ssh: ['-J', 'jump', 'me@laptop']},
	{name: 'gone', host: 'gone', group: 'Other', kind: 'ccusage', ssh: ['unreachable-gone']},
]);
{
	rmSync(SSH_LOG, {force: true});
	rmSync(NPX_LOG, {force: true});
	rmSync(join(home, '.cache', 't3tui'), {recursive: true, force: true});
	const r = await collectUsage({reader: LOCAL, getWindows: async () => [W_CLAUDE], tz: MEL, days: 30, onProgress: () => {}, signal: new AbortController().signal});
	const st = Object.fromEntries(r.sources.map(x => [x.name, x]));
	same('local reader: its own entry and one through a hop read', [st['self']?.ok, st['laptop']?.ok], [true, true]);
	check('local reader: its own entry ran here, with no ssh at all', lines(NPX_LOG).some(l => l.startsWith(' ')) && !lines(SSH_LOG).some(l => l.includes('unreachable-self')), lines(NPX_LOG).join('\n'));
	check('local reader: the hop is ssh from here, with nothing in front', lines(SSH_LOG).some(l => l.startsWith('-o\x1fBatchMode=yes\x1f-o\x1fConnectTimeout=10\x1f-J\x1fjump\x1fme@laptop\x1f--\x1f')), lines(SSH_LOG).join('\n'));
	const g = st['gone'];
	check('local reader: a source it can’t reach fails, naming it', g?.ok === false && g.error.startsWith("couldn't be reached from this machine: ssh: connect to host unreachable-gone"), JSON.stringify(g));
	same('local reader: its window split', Object.keys(r.windows[0]!.byEntity), ['self', 'laptop']);
}

setSources([{name: 'slow', host: 'slow-host', group: 'Other', kind: 'ccusage', ssh: ['slow-host']}]);
{
	const stop = new AbortController();
	let latest: SourceProgress[] = [];
	const started = performance.now();
	const read = collectUsage({reader: REMOTE, getWindows: async () => [W_CLAUDE], tz: MEL, days: 7, onProgress: p => (latest = p), signal: stop.signal}).then(
		() => 'finished',
		(e: Error) => e.name,
	);
	await until(() => lines(NPX_LOG).some(l => l.startsWith('slow-host ')));
	stop.abort();
	same('cancel: the read ends as aborted', await read, 'AbortError');
	check('cancel: at once, not when ccusage would have finished', performance.now() - started < 20_000, `${performance.now() - started} ms`);
	same('cancel: the source was reading', latest.find(p => p.name === 'slow')?.state, 'reading');
}

// Esc while agy is still reading: what collectUsage left running must end
// without a rejection nobody hears, which Node treats as a crash (it took
// t3tui down from the Usage view). Once while T3's windows are on their way,
// once while a source reads.
setSources([
	{name: 'slow', host: 'slow-host', group: 'Other', kind: 'ccusage', ssh: ['slow-host']},
	{name: 'agy', host: 'agy-box', group: 'Limits', kind: 'agy-limits', ssh: ['agy-box']},
]);
agyMode('slow');
for (const during of ['getWindows', 'a source'] as const) {
	const unheard: unknown[] = [];
	const hear = (e: unknown) => unheard.push(e);
	process.on('unhandledRejection', hear);
	rmSync(AGY_LOG, {force: true});
	rmSync(NPX_LOG, {force: true});
	const stop = new AbortController();
	// T3's windows, held back until after the abort in the first case.
	let giveWindows = null as ((w: WindowRef[]) => void) | null;
	const getWindows = during === 'getWindows' ? () => new Promise<WindowRef[]>(r => (giveWindows = r)) : async () => [W_CLAUDE];
	const read = collectUsage({reader: REMOTE, getWindows, tz: MEL, days: 7, onProgress: () => {}, signal: stop.signal}).then(
		() => 'finished',
		(e: Error) => e.name,
	);
	await until(() => lines(AGY_LOG).length > 0 && (during === 'getWindows' ? giveWindows !== null : lines(NPX_LOG).some(l => l.startsWith('slow-host '))));
	// The abort makes spawn give up on agy's ssh at once (its 'error' event),
	// not when agy's sleep would have ended.
	stop.abort();
	giveWindows?.([W_CLAUDE]);
	same(`cancel during ${during} with agy reading: the read ends as aborted`, await read, 'AbortError');
	// Node reports a rejection nobody heard once the turn it happened in is over.
	await new Promise(r => setImmediate(r));
	process.off('unhandledRejection', hear);
	same(`cancel during ${during} with agy reading: no rejection goes unheard`, unheard.map(String), []);
}
agyMode('signed-in');

rmSync(home, {recursive: true, force: true});
process.exit(failures ? 1 : 0);
