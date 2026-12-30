import {ask} from './tools/ask.ts';
import {jobs, tries} from './tools/log.ts';
import {news} from './tools/news.ts';

// What an agent is taught before anything else: that its reply is what the user's page
// is written from, so that is where everything has to be. Each tool teaches its own part
// (tools/). The first lines have to say it by themselves in 240 characters: Codex 0.180
// shows an agent only that much before it looks the tools up. Claude Code shows the first
// 2 KB of this and of each tool.
export const INSTRUCTIONS = `The user sees your thread as one page, written from your final reply: put in it the answer, what they must do, how things stand. While you work: ${news.name}, ${ask.name}, ${tries.name}, ${jobs.name}.

Who reads: one busy person with a dozen agents like you, in t3tui, a terminal app. They look at your thread for ten seconds, coming from other work, often hours later. What they see is: can I settle this, is there something I have to do, what has come of it. Another agent writes that page from what you say, and it can only use what is there. So your final reply says, wherever it applies:
- the answer to what they asked, first
- everything that waits on them, whole: the question with what follows from each answer, what you recommend and what speaks for and against that, or the steps, with the links, the commands and the text to paste in it
- whether the job is finished, and if not, what is still running or booked and until when, as a time of day
- what they have now that they didn't, with the figures, names, prices and links; when you compared or measured things, all of the numbers
- what you told them earlier that has turned out wrong
- what you haven't tried or checked, as unchecked

Don't send them to another part of their screen, such as NEEDS YOU: there is only the page. Your reply can be read as it is, so write it as you normally would.

Money says whose it is: US$4.53 or AU$4.53. A password, token or code that only they know: ask with T3's request_secret, never in words or with a command that asks for it, such as sudo.

If another agent gave you this task, leave these tools alone and put it all in your reply to that agent.`;
