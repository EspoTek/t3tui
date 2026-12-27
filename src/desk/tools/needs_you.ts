import * as z from 'zod/v4';
import {defineTool, oneLine, orNull, type DeskTool} from './tool.ts';

const HERE = 'this machine';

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

const closing = defineTool({
	name: 'needs_you_call_before_every_final_reply',
	description:
		'ANSWER and NEEDS YOU, the top of the user\'s screen for this thread and the first things they look at: the answer to what they last asked you, and everything that waits on them. A password, token or code that only they know never goes here: ask for it with T3\'s request_secret, which puts a masked field for it under NEEDS YOU. CALL THIS IN EVERY TURN, just before you write your final reply, however short the turn was. Send the whole list of items each time, since it replaces the one before; send an empty list when nothing waits on them, and their screen says so. Whatever you answer, ask or leave to them in your reply has to be here too, because they may never read the reply. Also call it in the middle of your work as soon as something comes up, and carry on with what doesn\'t depend on it: they can answer while you work, and the answer arrives as a message. Use it instead of any question tool that waits. Keep what they haven\'t answered or done from earlier turns, and take out what they have. Not for decisions with an obvious answer (make those and put them in the news), offers of extra work, or courtesies such as "tell me if anything looks wrong". If another agent started you, your calls never reach the user: put it in your reply to that agent instead.',
	input: z.object({
		answer: z
			.string()
			.min(1)
			.max(700)
			.nullable()
			.describe(
				'The direct answer to their last message, as you would say it to someone standing next to you, often in the middle of doing something: first the yes, no, number, name or verdict, then whatever would trip them up if they read nothing else. "Yes, black is earth: the loose black wire beside the red and yellow, not the one from the thick cable." One to three plain sentences, best under 250 characters; the detail goes in your reply. A reading, a photo or a "still broken" asks what it means, so that gets an answer too. null only when their message was purely work to do, which the news covers.',
			),
		items: z
			.array(
				z
					.object({
						id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).describe('A short name like "over-limit-parcels". Keep it the same for as long as the thing is on the list.'),
						kind: z.enum(['question', 'action']).describe('question: they answer or decide something. action: only they can do it, such as plugging something in, signing in, testing by hand or reviewing a pull request.'),
						text: z.string().min(1).max(300).describe('The question as you would ask it, or the action starting with a verb. One plain sentence, best under 100 characters, that makes sense to someone who has read nothing else: name the actual thing.'),
						why: z.string().max(1500).optional().describe('What hangs on it, what you recommend, or how to do it. A sentence or two.'),
						options: z.array(z.object({label: z.string().min(1).max(200), detail: z.string().max(400).optional()})).max(5).optional().describe('For a question, two to four answers to pick from, your recommendation first. They can always type their own.'),
						command: z.string().max(4000).optional().describe('For an action that is running a command that only they can run: the exact command, ready to run. They get a button that puts it in their terminal. Say where in `runs_on`. Never one that would ask for their password, such as sudo: ask for the password with T3\'s request_secret and run the command yourself.'),
						runs_on: z.string().min(1).max(80).optional().describe(`Needed with \`command\`: "${HERE}" for the machine you are working on, or else the name of the machine it is for.`),
					})
					.superRefine((i, ctx) => {
						if (i.command !== undefined && i.runs_on === undefined) ctx.addIssue({code: 'custom', message: `say where the command runs: "${HERE}", or the name of the machine it is for`, path: ['runs_on']});
					}),
			)
			.max(12)
			.describe('Everything that waits on them, the most urgent first. [] when nothing does.'),
	})
	.superRefine((i, ctx) => {
		const ids = i.items.map(x => x.id);
		const twice = ids.find((id, n) => ids.indexOf(id) !== n);
		if (twice !== undefined) ctx.addIssue({code: 'custom', message: `two items are called "${twice}": give each its own id`, path: ['items']});
	}),
	check: i => {
		const command = i.items.find(x => x.command !== undefined && ASKS_FOR_PASSWORD.test(x.command));
		if (command) return `Not shown: "${command.id}" is a command that would ask them for their password. ${USE_REQUEST_SECRET}`;
		const words = i.items.find(x => ASKS_FOR_SECRET.test(x.text) || ASKS_FOR_SECRET.test(x.why ?? ''));
		return words ? `Not shown: "${words.id}" asks them for a password or another secret in words. ${USE_REQUEST_SECRET}` : null;
	},
	entry: i => ({
		type: 'needs',
		answer: orNull(i.answer ?? undefined),
		items: i.items.map(x => ({
			id: x.id,
			kind: x.kind,
			text: oneLine(x.text),
			why: orNull(x.why),
			options: (x.options ?? []).map(o => ({label: oneLine(o.label), detail: orNull(o.detail)})),
			command: orNull(x.command) === null ? null : {text: x.command!.trim(), on: x.runs_on!.trim().toLowerCase() === HERE ? null : x.runs_on!.trim()},
		})),
	}),
});
// Calls from before there was an answer in them (builds 115 and 116) are in T3's
// record of the thread for good, and what they say you still have to do holds.
export const needsYou: DeskTool = {...closing, entry: input => closing.entry(typeof input === 'object' && input !== null ? {answer: null, ...input} : input)};
