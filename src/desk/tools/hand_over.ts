import * as z from 'zod/v4';
import {defineTool, oneLine, orNull} from './tool.ts';
import {needOf, needsCheck, needsInput} from './waiting.ts';

// The last thing an agent does in a turn: the whole of your screen for its thread, as
// it is now. Nothing that was there before stays unless it is said again, so nothing
// can go out of date there because an agent forgot about it. And by then the agent
// knows how everything came out, so this is where it decides what is worth your
// attention: what it told you while it worked was a guess at that, and goes.
export const handOver = defineTool({
	name: 'hand_over_before_every_final_reply',
	description: `Ends your turn on the user's screen: what they see when they come to your thread. CALL IT IN EVERY TURN, just before your final reply, however short the turn was.

It is the whole screen as it is now. Everything you don't say again is gone, so check each thing that was there: is it still true, and do they still need it?

Write also_know with hindsight, as if they'd asked "anything else I should know?". [] is a good answer: most turns have none or one, a big job three. Read each line beside the answer, the list and what you show: if it is there already in other words, drop it. What is left is something they'd do, decide, expect or believe differently for having read it:
✓ "The cheap kits hold only M3 screws, so nothing for the M4 holes"
✓ "Saving fails on files over 2 GB; older than this change, not fixed"
✓ "Kept the old API running until March, since two customers still call it"
✗ "The shop's site emptied the cart; I filled it again" (over, and cost them nothing)
✗ "All 12 tests pass" (they assume so; say when they don't)
✗ "The build machine was busy, so I tried again" (yours to deal with)
✗ "I committed this without asking", "Pushed to the test branch" (your housekeeping: account for it in the reply, unless they'd have to undo something)

Take back what was wrong. If something you told them in any turn has turned out wrong, or was right and isn't any more, and they could still be going by it, put it in corrections: the old line is struck out and they see what is true now.

A password, token or code that only they know never goes here: use T3's request_secret. If another agent started you, your calls never reach the user: put it in your reply to that agent.`,
	input: z.object({
		answer: z
			.string()
			.min(1)
			.max(700)
			.nullable()
			.describe(
				'The direct answer to what they wrote, as you would say it in passing; if they asked two things or wrote again while you worked, to each of them: first the yes, no, number, name or verdict, then whatever would trip them up if they read nothing else. "Yes, black is earth: the loose black wire beside the red and yellow, not the one from the thick cable." One to three plain sentences, best under 250 characters; the detail goes in your reply. For a job they gave you: what they have now that they didn\'t, and what is still missing. For a reading, a photo or a "still broken": what it means. null only when there is nothing new since they last looked.',
			),
		waiting_on_them: needsInput.describe('All that is theirs to decide or do, the most urgent first; [] when nothing is. When they write to you, this list is emptied, because their message may have settled it: list again only what it didn\'t settle. Not a decision with an obvious answer (make it, and say so in also_know if they might have chosen differently), permission for your own housekeeping, trying out something you know isn\'t ready, more work you could do, anything they could as well leave undone, or "tell me if anything looks wrong".'),
		also_know: z
			.array(
				z.object({
					kind: z.enum(['found', 'done', 'decided', 'trouble']).describe('found: a fact that changes something for them. done: something they can use or stop worrying about. decided: you chose for them, and they might have chosen differently. trouble: it costs them something, or something they expect won\'t be there.'),
					line: z.string().min(1).max(200).describe('One plain sentence for someone coming from other work: the thing by its everyday name, and what it means for them. Best under 60 characters. No file names, commit ids or test names.'),
					detail: z.string().max(6000).optional().describe('Markdown for when they open it: the evidence, and for something you decided, what it takes to change it.'),
				}),
			)
			.max(5),
		corrections: z
			.array(z.object({of: z.string().describe('The code of the line you take back, as the tools list what you told them earlier: "k3f9". Without one, how the line begins, word for word.'), now: z.string().min(1).max(200).nullable().describe('What is true instead, in one plain sentence. null when the answer, the list or what you show says it: then the old line is only struck out.')}))
			.max(5)
			.describe('[] when all you have told them still holds. An old figure, price, date or piece of advice that would mislead them now counts; an old line that was right then and has only been followed by news doesn\'t.'),
		not_tested_yet: z.array(z.string().min(1).max(160)).max(4).describe('What you have changed or claimed that nobody has seen work, where that could still bite them, the riskiest first: "The new firmware on a real board". [] when there is nothing.'),
		still_to_come: z.array(z.string().min(1).max(160)).max(5).describe('What will still happen without them, now that this turn is over, and when: "The full test, about 3 hours, then the release". [] when you have stopped, and nothing more happens until they write.'),
		still_showing: z.array(z.string()).describe('The ids of what you showed in earlier turns that is still right and still useful to them. Everything else from earlier comes down. What you showed or updated in this turn is up without being named.'),
	}),
	check: i => needsCheck(i.waiting_on_them),
	entry: i => ({
		type: 'handover',
		answer: orNull(i.answer ?? undefined),
		needs: i.waiting_on_them.map(needOf),
		know: i.also_know.map(x => ({kind: x.kind === 'done' ? 'did' : x.kind === 'trouble' ? 'problem' : x.kind, text: oneLine(x.line), detail: orNull(x.detail)})),
		corrections: i.corrections.map(x => ({of: x.of.trim().replace(/^\[|\]$/g, '').toLowerCase(), now: x.now === null ? null : oneLine(x.now)})),
		untested: i.not_tested_yet.map(oneLine),
		ahead: i.still_to_come.map(oneLine),
		keep: i.still_showing,
	}),
});
