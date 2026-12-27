import * as z from 'zod/v4';
import {oneLine, orNull, type NeedItem} from './tool.ts';

// Something that waits on the user, as an agent sends it: in the call that ends a
// turn, and while it works.
export const HERE = 'this machine';

// A password, a token or a code that only they know is never asked for here, where
// they would read the request as text and type the answer where it can be seen:
// T3's own request_secret puts a masked field for it on their screen, under NEEDS
// YOU, and gives the agent what they type as a file. So an item that asks for one
// in words, or a command that would ask them for their password (sudo), is
// refused, with what to do instead.
const SECRET = '(?:password|passphrase|passcode|pin code|api key|access token|secret key)s?';
const ASKS_FOR_SECRET = new RegExp(`\\b(?:type|enter|paste|give|send|tell|share|provide|supply|what is|what's)\\b[^.?!\\n]{0,60}?\\b${SECRET}\\b`, 'i');
// sudo or doas, as a command anywhere in the line, unless it is told never to ask (-n).
const ASKS_FOR_PASSWORD = /(?:^|[\s;&|(`'"])(?:sudo|doas)(?=\s|$)(?!\s+-n\b)/;
const USE_REQUEST_SECRET =
	'Call T3\'s request_secret instead, with delivery "file": it puts a masked field for it under NEEDS YOU, and gives you a file with what they type. Then run the command yourself, and pass the file on stdin, never as an argument: `sudo -S -p \'\' <command> < "$file"`, or `ssh <machine> "sudo -S -p \'\' <command>" < "$file"` for another machine. If that machine is asleep, keep the file and run it once the machine wakes.';

const why = z
	.string()
	.min(1)
	.max(1500)
	.describe(
		'They come to it from other work and have forgotten yours, so it is all they need to answer without reading anything else: what you found, what follows from each answer, and which you recommend; or for an action, what it is for, what exactly they do, where, and how long it takes. A few short sentences of Markdown, with the full link or path of anything they have to look at. When a page you show has the steps, name it and leave them out. Never "as above", "option B" or "the last tab" without saying what that is.',
	);

// `why` is asked for since the tools of build 122; calls before that could be without.
const needInput = <W extends z.ZodType<string | undefined>>(why: W) => z
	.object({
		id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).describe('A short name like "over-limit-parcels". The same for as long as it waits.'),
		kind: z.enum(['question', 'action']).describe('question: they answer or decide something. action: only they can do it: plug something in, sign in, pay, try it by hand.'),
		text: z.string().min(1).max(300).describe('The question as you would ask it, or the action starting with a verb. One plain sentence, best under 100 characters, that names the actual thing.'),
		why,
		options: z
			.array(z.object({label: z.string().min(1).max(200).describe('The answer in full, as they would say it: "Yes, release it if the tests pass". It is sent to you as it stands.'), detail: z.string().max(400).optional().describe('What you will do then, or what it costs them.')}))
			.max(5)
			.optional()
			.describe(
				'Only for a choice between a few things you can name, where you would start on any one of them at once with nothing more to ask: two to four, your recommendation first. Leave it out when the answer is in their head: a name, a reading, what they saw, what they think of something, what to change. Guesses at that are worse than none, and they always have a line to type in. An action has "Done" already.',
			),
		look_at: z.string().optional().describe('The id of something you show that they need in front of them for this, such as the plan they are to approve. Without it they see your reply beside the question.'),
		command: z.string().max(4000).optional().describe('For an action that is running a command that only they can run: the exact command, ready to run. They get a button that puts it in their terminal. Say where in `runs_on`. Never one that would ask for their password, such as sudo: ask for the password with T3\'s request_secret and run the command yourself.'),
		runs_on: z.string().min(1).max(80).optional().describe(`Needed with \`command\`: "${HERE}" for the machine you are working on, or else the name of the machine it is for.`),
	})
	.superRefine((i, ctx) => {
		if (i.command !== undefined && i.runs_on === undefined) ctx.addIssue({code: 'custom', message: `say where the command runs: "${HERE}", or the name of the machine it is for`, path: ['runs_on']});
	});
type Sent = Omit<z.output<ReturnType<typeof needInput<typeof why>>>, 'why'> & {why?: string | undefined};
const needsInputOf = <W extends z.ZodType<string | undefined>>(w: W) => z
	.array(needInput(w))
	.max(12)
	.superRefine((items, ctx) => {
		const ids = items.map(x => x.id);
		const twice = ids.find((id, n) => ids.indexOf(id) !== n);
		if (twice !== undefined) ctx.addIssue({code: 'custom', message: `two items are called "${twice}": give each its own id`});
	});
export const oneNeedInput = needInput(why);
export const needsInput = needsInputOf(why);
export const needsInputBefore = needsInputOf(z.string().optional());
// What is wrong with them, or null.
export const needsCheck = (items: Sent[]): string | null => {
	const command = items.find(x => x.command !== undefined && ASKS_FOR_PASSWORD.test(x.command));
	if (command) return `Not shown: "${command.id}" is a command that would ask them for their password. ${USE_REQUEST_SECRET}`;
	const words = items.find(x => ASKS_FOR_SECRET.test(x.text) || ASKS_FOR_SECRET.test(x.why ?? ''));
	return words ? `Not shown: "${words.id}" asks them for a password or another secret in words. ${USE_REQUEST_SECRET}` : null;
};
export const needOf = (x: Sent): NeedItem => ({
	id: x.id,
	kind: x.kind,
	text: oneLine(x.text),
	why: orNull(x.why),
	options: (x.options ?? []).map(o => ({label: oneLine(o.label), detail: orNull(o.detail)})),
	lookAt: orNull(x.look_at),
	command: orNull(x.command) === null ? null : {text: x.command!.trim(), on: x.runs_on!.trim().toLowerCase() === HERE ? null : x.runs_on!.trim()},
});
