// Whether a thread's work is finished, judged by Claude from the end of its
// conversation, before t3tui settles the thread. T3 keeps nothing that says
// so: a change can sit uncommitted in a repo outside the thread's own folder,
// and agents here never commit, push or deploy without being told to. So the
// last few messages are read for what is still open (something an earlier
// report left open stays open unless a later message closes it), and when
// something is, Claude says in two sentences what it is and what putting the
// thread away would leave hanging.
//
// It runs Claude Code headless on this machine (`claude -p`, the Haiku model)
// with no tools, no MCP servers and none of your settings, in an empty folder,
// so it sees only the messages and these instructions. A check takes 3 to 5 s.
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import type {FinishedCheck} from '../ui/model.ts';

export const FINISHED_INSTRUCTIONS = `You read the end of a thread of work between a person and an AI coding agent: their last few messages, oldest first. Decide whether the problem the person brought to the thread is solved, so that the thread can be put away.

finished is true when what the person asked for has been done or answered. These do not make a thread unfinished: the agent's offers ("want me to…", "say the word and I'll…"), optional cleanups, suggestions for further work, things worth keeping an eye on, checks that would be nice to have, and notes about other threads or unrelated problems. The agents put anything critical that is still undone first, under its own heading, and minor caveats in a list further down; treat minor caveats as notes.

finished is false when something the person asked for is still not done, not working or not shipped; when it can't be finished until the person acts or decides (answers a question it depends on, approves something, does a step the agent can't do); or when the person's last message hasn't been answered. The person's agents never commit, push or deploy without being told to, so a change that is written but not committed, pushed or deployed, or that waits for the person to say "deploy", is not finished. Something an earlier message left open stays open unless a later message shows it was done, or the person dropped it.

When finished is false, why is exactly two plain sentences addressed to the person: what is still open, and what would be left hanging or lost if the thread were put away now. Write each as one full sentence; never write clipped fragments or slogans. When finished is true, why is an empty string.`;

const SCHEMA = JSON.stringify({
	type: 'object',
	properties: {finished: {type: 'boolean'}, why: {type: 'string'}},
	required: ['finished', 'why'],
	additionalProperties: false,
});

// The arguments `claude` is run with: the instructions above as the whole
// system prompt, no tools, no MCP servers, no settings (your output style
// and hooks stay out of it), nothing saved, and the answer as JSON.
export const claudeArgs = () => [
	'-p',
	'--model',
	'haiku',
	'--system-prompt',
	FINISHED_INSTRUCTIONS,
	'--tools',
	'',
	'--strict-mcp-config',
	'--setting-sources',
	'',
	'--disable-slash-commands',
	'--no-session-persistence',
	'--output-format',
	'json',
	'--json-schema',
	SCHEMA,
];

// A message of the conversation, yours or the agent's, as the transcript shows it.
export type Said = {who: 'person' | 'agent'; text: string};
const EXCHANGES = 6;
const TAIL_CHARS = 80_000;
// The end of the conversation Claude reads: your sixth-last message and
// everything after it (all of it when you have written fewer), oldest first.
// Past TAIL_CHARS the oldest text goes first. Null when the agent hasn't
// written anything, which leaves nothing to say the work is done.
export const conversationTail = (said: Said[]): string | null => {
	if (!said.some(m => m.who === 'agent')) return null;
	const yours = said.flatMap((m, i) => (m.who === 'person' ? [i] : []));
	const from = yours.length >= EXCHANGES ? yours[yours.length - EXCHANGES]! : 0;
	const blocks: string[] = [];
	let left = TAIL_CHARS;
	for (const m of said.slice(from).reverse()) {
		if (left <= 0) break;
		const head = m.who === 'person' ? '### The person' : '### The agent';
		const text = m.text.trim();
		blocks.unshift(`${head}\n\n${text.length <= left ? text : `…${text.slice(text.length - left)}`}`);
		left -= text.length;
	}
	return blocks.join('\n\n');
};

const TIMEOUT_MS = 90_000;

// Asks Claude about the end of one conversation (see conversationTail).
// Rejects, saying why, when Claude can't be run or doesn't answer as asked.
export const askIfFinished = (tail: string): Promise<FinishedCheck> =>
	new Promise((resolve, reject) => {
		const child = spawn('claude', claudeArgs(), {cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe']});
		let out = '';
		let err = '';
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error(`Claude didn't answer within ${TIMEOUT_MS / 1000} s`));
		}, TIMEOUT_MS);
		child.stdout.on('data', (d: Buffer) => (out += d.toString()));
		child.stderr.on('data', (d: Buffer) => (err += d.toString()));
		child.on('error', e => {
			clearTimeout(timer);
			reject(new Error(`Couldn't run claude: ${e.message}`));
		});
		child.on('close', code => {
			clearTimeout(timer);
			if (code !== 0) return reject(new Error(`claude exited with ${code}: ${(err || out).trim().slice(0, 300)}`));
			const answer = JSON.parse(out) as {is_error: boolean; result: string; structured_output?: FinishedCheck};
			if (answer.is_error) return reject(new Error(`Claude couldn't answer: ${answer.result.slice(0, 300)}`));
			if (!answer.structured_output) return reject(new Error(`Claude answered without the verdict: ${out.slice(0, 300)}`));
			resolve(answer.structured_output);
		});
		child.stdin.end(`The end of the thread, oldest first:\n\n${tail}`);
	});
