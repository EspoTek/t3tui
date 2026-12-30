import * as z from 'zod/v4';
import {sidesShape} from '../sides.ts';
import {oneLine, orNull, type NeedItem} from './tool.ts';

// Something that waits on the user, as an agent sends it while it works.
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
		'They come to it from other work and have forgotten yours, so it is all they need to answer without reading anything else: what you found, what follows from each answer, and which you recommend; or for an action, what it is for, what exactly they do, where, and how long it takes. A few short sentences of Markdown, with the full link or path of anything they have to look at. Never "as above", "option B" or "the last tab" without saying what that is.',
	);

export const oneNeedInput = z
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
		sides: sidesShape.optional().describe('For a question with options: the case for and against the first of them, your recommendation. They see the two sides argue over it, so what is here isn\'t in `why` as well.'),
		command: z.string().max(4000).optional().describe('For an action that is running a command that only they can run: the exact command, ready to run. They get a button that puts it in their terminal. Say where in `runs_on`. Never one that would ask for their password, such as sudo: ask for the password with T3\'s request_secret and run the command yourself.'),
		runs_on: z.string().min(1).max(80).optional().describe(`Needed with \`command\`: "${HERE}" for the machine you are working on, or else the name of the machine it is for.`),
	})
	.superRefine((i, ctx) => {
		if (i.command !== undefined && i.runs_on === undefined) ctx.addIssue({code: 'custom', message: `say where the command runs: "${HERE}", or the name of the machine it is for`, path: ['runs_on']});
	});
type Sent = z.output<typeof oneNeedInput>;
// What is wrong with it, or null.
export const needsCheck = (x: Sent): string | null => {
	if (x.command !== undefined && ASKS_FOR_PASSWORD.test(x.command)) return `Not shown: that is a command that would ask them for their password. ${USE_REQUEST_SECRET}`;
	return ASKS_FOR_SECRET.test(x.text) || ASKS_FOR_SECRET.test(x.why) ? `Not shown: that asks them for a password or another secret in words. ${USE_REQUEST_SECRET}` : null;
};
export const needOf = (x: Sent): NeedItem => ({
	id: x.id,
	kind: x.kind,
	text: oneLine(x.text),
	why: orNull(x.why),
	options: (x.options ?? []).map(o => ({label: oneLine(o.label), detail: orNull(o.detail)})),
	sides: x.sides && x.options?.length ? x.sides : null,
	command: orNull(x.command) === null ? null : {text: x.command!.trim(), on: x.runs_on!.trim().toLowerCase() === HERE ? null : x.runs_on!.trim()},
});
