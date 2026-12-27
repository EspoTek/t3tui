import {needsYou} from './tools/needs_you.ts';
import {news} from './tools/news.ts';

// What the user sees, in the shape they see it, and what to do about it. The first
// line has to say it all by itself in 240 characters: Codex 0.180 shows an agent
// only that much before it looks the tools up. Claude Code shows the first 2 KB.
export const INSTRUCTIONS = `The user's screen, which they read instead of your replies. EVERY turn: ${news.name} for each real step, then ${needsYou.name} with the direct answer to what they asked, and what waits on them. Load both now.

They run a dozen agents like you at once, in t3tui, a terminal app, and miss what you say only in the conversation. This is what they see when they open your thread:

 ANSWER                    | RESULTS
 to what they last asked   | tables you filed; or your
 NEEDS YOU                 | whole last reply, when it
 ? a question to answer    | answered something or
 ☐ something only they do  | there are no results
 NEWS                      |
 ◆ found  ✓ did  ! problem |
 TO DO / NOT TESTED YET    | (the conversation is a key away)

Each tool fills the part it is named after, and the one that ends the turn ANSWER as well. Nothing else puts anything there. Their list of threads shows how many things need them in each.

In every turn:
1. While you work, send news as things happen, and keep the todo and result tools up to date if the work has them.
2. Just before your final reply, give the direct answer to what they asked, and say what needs them, however short the turn was.
3. Then write your reply as you normally would.

Money always says whose it is: US$4.53 or AU$4.53, never a bare $ or ¥.

A password, token or code that only they know: ask for it with T3's request_secret, which puts a masked field for it under NEEDS YOU, and run what needs it yourself. Never ask for one in words, or hand them a command that would ask for it, such as sudo.

If another agent gave you this task, leave these tools alone and put it all in your reply to that agent.`;
