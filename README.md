# t3tui

> **Unofficial project.** t3tui is not affiliated with, endorsed by or maintained by T3 Tools, Inc. "T3 Code" is their trademark, and t3tui uses none of their logos or branding. It is a separate client that talks to T3 Code servers.

t3tui is a keyboard-driven terminal client built with Ink and React for T3 Code servers, designed to look and behave like Claude Code. It connects to the T3 Code server on this Mac over its WebSocket API, and to your other machines once `t3tui link` has given it a login on each.

## Requirements

- An Apple Silicon Mac, or x86-64 Linux. A release carries its own Node, and on a Mac its own terminal, so there is nothing else to install for t3tui itself. On Linux, opening a link uses `xdg-open` (from xdg-utils) and copying uses `wl-copy` (from wl-clipboard, in a Wayland session), so those two need to be installed for links and `⌘C` to work there. A link that t3tui opens from a copy it fetched through T3 (a page an agent rendered, an image, an attached file, or a file on another machine) doesn't open on Linux yet, because t3tui marks each such copy as a download with a macOS tool before opening it, and Linux has neither the tool nor the mark.
- A running T3 Code server on this machine: the T3 Code desktop app, `t3 serve`, or the background service from `t3 up`.
- `curl` for installing. Updating needs nothing that isn't in the release.
- For working on t3tui from a checkout: Node 22 or newer, and `uv` and Google Chrome if you want to run the screenshot tool.

## Install and run

```sh
curl -fsSL https://raw.githubusercontent.com/EspoTek/t3tui/master/scripts/install.sh | bash
```

The installer downloads the newest build of `master` from the [continuous release](https://github.com/EspoTek/t3tui/releases/tag/continuous), checks it against the SHA-512 in the release's manifest, unpacks it and has the copy it unpacked install itself, with the same installer `/update` uses: on a Mac as `~/Applications/t3tui.app`, which you can drag to the Dock, and on Linux as the folder `~/.local/share/t3tui`. Either way it links `~/.local/bin/t3tui` to the installed copy (make sure `~/.local/bin` is on your `PATH`). Running it again installs the newest build over the one you have, or tells you that you already have it, and `scripts/install.sh` in a checkout does the same thing. It replaces only an installed t3tui: if something else is in that place, it stops and leaves it alone.

The first install trusts GitHub. The installer script can't check the release's signature (macOS's own `openssl` has no Ed25519), and it comes from GitHub like the release does, so the SHA-512 it checks guards against a damaged download and not against a replaced one. From then on t3tui checks the signature itself, as described under [Updates](#updates).

Start it from a terminal with `t3tui`, or double-click `~/Applications/t3tui.app`. The app bundles its own terminal ([Alacritty](https://alacritty.org/) 0.17.0, Apache 2.0, downloaded from the official release and checked against a pinned checksum), so you don't need one installed separately. It starts t3tui through your login shell, so it finds the same `t3` and `claude` as your own terminal. Shortcuts use `⌘` in the app and `⌥` in Terminal.app (with **Use Option as Meta key** enabled in your profile) and over SSH; t3tui shows the matching symbol automatically.

`t3tui --version` prints the commit the installed build was made from, and `t3tui --build` its build number, which goes up by one with every build CI makes.

## Updating

t3tui checks for a newer build when it starts, every 30 minutes while it is open, and shortly after the machine wakes from sleep. When there is one, a note at the right of the bottom line says so: `Update available: type /update`. Nothing is downloaded or installed until you do.

`/update` checks again, downloads the new build (the line above the input shows how far it has got), verifies it, installs it in place of the running copy and restarts t3tui at once. It downloads about 1 MB: a release carries its own Node, and on a Mac its own terminal, which make up nearly all of its 50 MB and stay the same from one build to the next, so `/update` fetches the build without them and copies them from the copy you have. When a build moves to a newer Node or Alacritty, `/update` downloads the whole release instead. The restart reopens the thread you were on, with your New Thread drafts and everything you had typed and not sent, in every thread. If that thread is on another machine that hasn't reconnected yet, t3tui waits for it with a spinner naming the machines it is waiting on, and opens the new-thread screen only if none of them lists the thread. In the app the whole window closes and reopens, so a new build's window settings and key bindings take effect; in a terminal t3tui restarts in place. If there is nothing newer, `/update` says so. If anything goes wrong before the new copy is in place, it says why and the copy you were running stays installed. Once the new copy is in place the update has happened: t3tui restarts into it, and if the old copy then can't be cleared away, the new build tells you so when it starts.

`/update` installs a build only when three checks pass. The release's manifest must carry a valid Ed25519 signature from the key whose public half is in t3tui's source (`src/app/build.ts`). The download must match the SHA-512 that signed manifest gives for it, and every file of Node or Alacritty copied from the installed copy must match the SHA-512 that the new build's runtime listing (`t3tui-runtime.txt`, inside that download) gives for it. And the manifest's build number must be higher than that of the build you are running, so an older build is never installed over a newer one, even a properly signed one. So the release page is not trusted to run code on your machine: someone who could change the files there could keep an update from you, or go on serving an old manifest that a newer build ignores, and could neither ship code of their own nor roll you back.

Before it replaces anything, the new copy must also name itself as that build (every release carries a marker file, `t3tui-release.txt`) and run and report that commit and build number. On a Mac it must be the same app, with its seal intact; the app is signed ad hoc, so that seal shows the bundle is whole and says nothing about who made it, which only the SHA-512 does. What gets replaced must be an installed t3tui too: a folder named `t3tui.app` (or `t3tui` on Linux) that holds the marker. A copy unpacked by hand straight into another folder is refused, and the same check is made before the previous copy or a half-unpacked one is deleted. The swap is a single atomic rename, made by a small helper that ships inside the release, and the previous copy is kept beside the new one until a new build has started. Every program the updater runs is named by its full path and run with a fixed `PATH`, so nothing in the folder you started t3tui in, or on your own `PATH`, is run.

Other windows of t3tui that were open during an update carry on as they were, and `/update` in one of them restarts it as the build that is already installed. Running the installer while t3tui is open, when it replaces the installed copy with a newer one, asks each running copy to restart the same way.

A background check that fails (no network, say) is never shown; it is written to `~/Library/Logs/t3tui.log` on a Mac or `~/.local/state/t3tui/t3tui.log` on Linux, and the next check carries on as usual.

## Trying unpushed changes: the dev app

In a checkout, `npm install` and then `npm start` (or `bin/t3tui`) run the source as it is. On a Mac you can also build a second app for it:

```sh
dock/build-app.sh dev
```

That makes `~/Applications/t3tui dev.app`, which runs the checkout's source directly in a window of its own, with the app's `⌘` shortcuts, so an edit shows the next time you open it. It is named "t3tui dev", has its own bundle id and its own icon (the tapir on amber with a DEV band), so it runs beside the installed `t3tui.app`, never replaces it, and is easy to tell apart in the Dock. A build run from source has no commit baked in, so it never updates itself: `/update` there says `Self-update is disabled in dev builds`, and `t3tui --version` prints `dev build`.

`dock/build-app.sh release` builds the release app and its zip into `dist/`, as CI does, and `scripts/build-linux.sh` builds the Linux tarball there.

## Connecting other machines

Run `t3tui link` to mint a 30-day login on each linked machine over `ssh` using that machine's own `t3` CLI. Tokens are saved in `~/.config/t3tui/tokens.json`, readable only by your user account. Run it again after linking a new machine in T3: machines whose login still works are left as they are. To revoke a login, run `t3 auth session list` and `t3 auth session revoke <id>` on that machine.

## Shortcuts

In the app's window, t3tui's own shortcuts are `⌘` keys, and each one acts once for every press however long you hold it down (the window's terminal tells t3tui which key events are a held key repeating, using the kitty keyboard protocol). In Terminal.app (with "Use Option as Meta key" on) and over SSH, use `⌥` in place of `⌘`; there a held shortcut repeats, since Terminal.app can't say which presses are repeats.

| Key | Action |
|---|---|
| `⌘F` | Open Search (also `/resume`): titles, projects and machines as you type, and message text on every connected machine from two letters on. With `⌥` as the modifier, `⌥F` opens Search only while the input is empty (see below) |
| `⌘1` to `⌘9` | Open the first to ninth row of the thread list outside Kicked, leaving out a New Thread you haven't typed in, whether or not the list is showing; each of those rows shows its number at its left edge |
| `⌘N` | Open a new new-thread screen (`/new`); one you had typed in stays in Needs attention as a draft |
| `⌘E` | Pick the machine for a new thread, then one of its projects |
| `⌘P` | Pick the project for a new thread, among those on its machine |
| `⌘W` | On the new-thread screen, switch between a new worktree and the project folder |
| `⌘M` | Switch model and effort (`/model`, `/effort`). Both also take a name without opening the list: `/model opus`, `/model sol` or `/model neon` switches to that model on its maker's own service (Claude Code, Codex or Antigravity), keeping the effort as the list would, and `/model sol high` sets the effort too. What a name means comes from T3, so new models need no new t3tui: a name T3 gives a model (Claude's `opus`, `fable` and so on, from T3's model manifest) picks that model, and otherwise the name is a word in the model's name, picking the first such model in the agent's own order (Codex lists its newest Sol first). More words pick a version (`/model sol 6.1`), and a full slug names one exactly. `/effort high` sets a level the model has |
| `←` on empty input | Focus the thread list, where `↑` and `↓` move between threads. `→`, `Enter` or `Esc` come back to the input, and so does typing, which lands in the input as if it had never left |
| `Shift ↑` / `Shift ↓` | Previous or next row of the thread list: New Thread drafts, then threads. It stops at the first and last rows |
| `⌘K` | Kick the current thread, or bring it back (`/kick`, `/unkick`) |
| `⌘S` | Settle the current thread, or unsettle it (`/settle`, `/unsettle`). A thread whose work isn't finished asks first (see below), and pressing `⌘S` again settles it without waiting for the check (`/force-settle`) |
| `⌘B` | Show or hide the thread list (the keys stay where they were) |
| `⌘T` | Show and focus the terminal, or hide it when focused (the shell keeps running) |
| `⌘U` | Show usage for every agent |
| `Ctrl O` or `⌘O` | Show or fold full tool output |
| `Shift Tab` | Next permission mode: auto, manual, accept edits, plan, bypass permissions |
| `/` | Slash commands: t3tui's own, then the agent's own commands and skills, which are sent to it |
| `?` on empty input | Show shortcuts under the input |
| `Esc` | Interrupt the agent (in a permission prompt it declines and stops the agent, as in Claude Code; for the other prompts, see [When T3 waits on you](#when-t3-waits-on-you)). An `Esc` pressed within a moment of one that closed a dialog, a prompt, the command menu or the shortcut list does nothing, so pressing it once too many doesn't interrupt the agent. The same goes for an `Esc` right after one that interrupted it, so a quick second press never stops the queued message that T3 starts as the turn ends |
| `Esc Esc` | Clear what you typed (the first Esc says so), or on an empty input rewind to an earlier message |
| `↑` on the first line | Take queued messages back into the input, otherwise recall an earlier message (`↓` returns to what you were typing) |
| `Ctrl Z` or `Ctrl _` | Undo |
| `Shift Enter` | Insert a new line (`⌥ Enter` in Terminal.app; `\` then `Enter` works everywhere) |
| Mouse wheel | Scroll whatever is under the pointer: the conversation, the thread list or the terminal |
| Click a link | Open a file or web link in the conversation (see [Links](#links)) |
| Drag, double-click, triple-click | Select text in the conversation, the terminal or the input, as in Terminal.app (see [Selecting and copying](#selecting-and-copying)) |
| `⌘C` | Copy the selection (`⌥C` in Terminal.app) |
| `Ctrl V` | Paste the image on the clipboard |
| `PgUp` / `PgDn` | Scroll the conversation |

Selecting text with the mouse works as it does in Terminal.app; see [Selecting and copying](#selecting-and-copying).

Typing in the input works like Claude Code and a standard macOS text field: `⌥←` and `⌥→` move by a word, `⌥⌫` deletes a word, `Ctrl A` and `Ctrl E` jump to the start and end of the line, `Ctrl K` and `Ctrl U` delete to the end or start of the line, `Ctrl W` deletes the previous word, and `Ctrl Y` puts back whatever was last deleted with those keys. When a message spans several lines, `↑` and `↓` move between lines first and recall earlier messages only after the cursor reaches the top or bottom. In the app's own window, `⌘←` and `⌘→` move to the ends of the line, `⌘⌫` deletes to the start of the line, `⌘Z` undoes, and `Shift Enter` inserts a new line; in Terminal.app and over SSH, press `⌥ Enter` or type a backslash (`\`) before Enter to start a new line.

Pasting inserts the text as one block and never sends the message on its own. If a paste is longer than 800 characters or spans more than 2 lines, the input collapses it to a placeholder such as `[Pasted text #1 +12 lines]` while still sending the full text when you submit.

`Ctrl V` pastes the image on the clipboard, as in Claude Code: a screenshot, an image copied from a browser or Preview, or a PNG, JPEG, GIF or WebP file copied in Finder. It goes into the input as a label such as `[Image #1]`, and the image is attached to the message when you send it, with the label left in the text so the message can refer to it. One `Backspace` removes the label and the image with it. An image larger than 2000 pixels on its longest side is scaled down to that, as T3 Code's own client does. This reads the clipboard of the Mac t3tui runs on, so it does not work over SSH.

A message sent while the agent is still working waits in T3's queue and appears in grey after the conversation, marked `Queued`. T3 sends it once the current turn finishes, or you can press `↑` to bring queued messages back into the input to edit them.

Pressing `Ctrl C` clears any text in the input and asks for a second press; pressing it again within a second quits t3tui, and `Ctrl D` on an empty input does the same. Quitting closes only the client and leaves any running agents working in T3, and inside the terminal pane `Ctrl C` goes straight to the shell.

In Terminal.app and over SSH, `⌥←` sends the same key sequence as `⌥B` and `⌥→` sends the same sequence as `⌥F`, so while there is text in the input they move by a word instead of running app shortcuts. When the input is empty, `⌥B` toggles the thread list and `⌥F` opens Search.

t3tui opens on the new-thread screen, and `⌘N` or `/new` opens a new one: a question above the input, and under the input the project and machine, working folder, model, effort and permission mode the thread will use. `⌘E` picks the machine, from those t3tui is connected to, and goes on to its projects. `⌘P` picks the project, and lists only the projects on the thread's machine: **No project** for T3's scratch folder there; **New project…**, which makes a folder and git repo in `~/git` on that machine, with a first commit holding a README so that a worktree has something to start from, and a private GitHub repo if you ask for one, made with that machine's `gh` login and given the first commit; **Import from GitHub…**, which clones a repo you name (`owner/name`, the name of one of your own, or its `https://github.com/…` address) into `~/git` on that machine through T3, using that machine's `gh` login, shows the clone's progress at the bottom of the screen, and opens it as a project once it has finished; then that machine's T3 projects, most recently used first; and last, by name and marked *not in T3 yet*, every git repository one folder down in that machine's `~/git` that T3 has no project for (archived ones count as projects). Typing filters both kinds together, the best match by name first. t3tui looks in each machine's `~/git` through that machine's T3 every time it connects and every time the list opens, and makes such a repo a T3 project only when you choose it. A folder whose `.git` is a file is a worktree of a repo kept elsewhere and isn't listed. `⌘W` switches between a new worktree and the project folder (unavailable for **No project**, since the scratch folder is not a git repository), `⌘M` changes the model and effort, and `Shift Tab` changes the permission mode, which is named and coloured as it is on the mode line. A new thread starts with the model, effort and mode of the thread you were in, or of the one you worked in last, and nothing is created in T3 until you send the first message.

Where a new thread starts is set with `/settings`, which has a **Default machine** and a **Default project**. The machine is either **Last used machine** (that of the thread you were in, or of the one you worked in last) or any machine t3tui is linked to, connected or not. The project is **Last opened project**, **No project**, or one of the default machine's projects, which can be chosen while that machine is connected. Out of the box both are "last", so a new thread starts in the project of the thread you were in, or with no thread open, the one you worked in last. The defaults apply to t3tui's first screen, `⌘N` and `/new`; `/clear` still starts in the current thread's project, and `⌘E` and `⌘P` still change the one thread on screen. When t3tui starts, it waits for a default machine that is still connecting. If the default machine isn't connected, or the default project is no longer in T3 there, the thread starts where you worked last and a note at the bottom of the screen says why.

A change in `/settings` is saved at once in `~/.config/t3tui/settings.json`, which names the machine and the project by the ids T3 gives them, the same whichever machine t3tui runs on. Syncing that file to your other machines (with your dotfiles, say) makes every t3tui start new threads in the same place, and since t3tui reads it each time it opens a new-thread screen, a change that arrives this way applies without a restart. A file t3tui can't read is reported, naming what is wrong with it, and nothing is opened until it is fixed or deleted.

If you move to another thread (or press `⌘N` again) after typing on the new-thread screen, what you typed is kept as a draft called **New Thread** at the top of **Needs attention**, along with the project, folder, model, effort and mode you had chosen. Selecting it brings the screen back as you left it, sending it creates the thread and removes the draft, and you can keep several. A new-thread screen you typed nothing in is not kept. Drafts live in memory like everything else you type and don't send, so they are gone when you quit t3tui. In the app's window, `⌘W` and `⌘M` no longer close or minimise it, though `⌘Q` still quits.

Each shortcut works the same way wherever you press it, even while a dialog is open, and pressing a dialog's shortcut again closes it.

What you send is saved to `~/.config/t3tui/history.jsonl` (readable only by you), as Claude Code saves its history, so `↑` recalls it after a restart. History is kept per project, and a thread also recalls its own earlier messages from T3. What you type and don't send is kept in memory until you quit and is written to disk only to carry it across the restart of an update (in a file readable only by you under `~/.config/t3tui/resume/`, which the new build reads and deletes as the first thing it does; a file that no start picked up is deleted by a later start once it is 15 minutes old): if `↑`, `Esc Esc` or `Ctrl C` removes it from the input, `↓` or `Ctrl Z` brings it straight back, and later `↑` finds it again as the newest entry.

`/feedback` (in a Claude thread) opens Claude Code's own feedback form in a new terminal on the thread's machine, which sends your report and the real transcript to Anthropic under that machine's Claude login. It runs `claude --resume <session> --fork-session`, so the thread's session stays untouched (Claude Code may ask whether you trust the folder first). Press `Ctrl C` twice when you're done to leave Claude Code and close the terminal.

`/continue` carries on a turn you stopped by mistake (with `Esc` or `/stop`) from where it was cut off, as T3 Code's **Resume thread** button does. Claude and Codex pick the turn up again in the same session, and the conversation marks the point with *Resumed thread*. Antigravity can't pick up a stopped turn, so for an Antigravity thread `/continue` works only when the stopped message never reached the agent, and otherwise asks you to send a message instead. Messages you had queued when you used `/stop` are held back by T3, and `/continue` sends them once the turn has carried on. When the last turn wasn't stopped, `/continue` says there is nothing to continue.

Rewinding (`Esc Esc` or `/rewind`) moves both files and conversation back in a worktree thread, whereas in a thread working in the project folder it moves only the conversation back because T3 only restores files in worktrees.

## When T3 waits on you

Anything T3 is waiting on you for takes the place of the input, as Claude Code's prompts do, so you never need T3 Code to answer it. When several requests are waiting, the prompt says how many more there are, and they come up one after another. A prompt that has just appeared, or that you have just switched to, ignores every key except t3tui's own `⌘` shortcuts until you have stopped typing for a second, so a sentence you were in the middle of can't answer it with a stray digit or `Enter`. The mouse works in a prompt as it does in the conversation: drag over its text to select it and copy it with `⌘C`, and click a link in it to open it. The line that sits above the input stays above a prompt, so what t3tui has to say while the prompt waits is still said there: that a link opened or why it didn't, or that T3 refused an answer.

- **Permission requests** list Claude Code's choices: yes, yes without asking again this session, and no. Choosing no opens a line where you can tell the agent what to do differently; T3 passes that on with the refusal, or, for an agent that can't take a reason, refuses and sends what you typed as your next message. `Esc` refuses and stops the agent. When the agent offers choices of its own, they are listed with its own labels and any warnings.
- **Questions** (Claude's AskUserQuestion) are asked one per tab, with a last tab that reads your answers back before sending them. `Space` or `Enter` ticks options in a multiple-choice question, typing gives your own answer (which replaces the options you ticked, as in T3), and a highlighted option's preview is shown beside the list, or under it in a narrow window. `Esc` interrupts the agent, or dismisses a question it asked and kept working past.
- **Secrets** such as an API token: what you type or paste is drawn as dots, sent straight to T3 (which keeps it out of the conversation), and never stored locally or added to input history. A request that asks for values of its own names each one, and `Tab` moves between them. A value is edited with the input's keys (`⌥←`, `Ctrl A`, `⌥⌫` and the rest), except that what you cut from it is not kept for `Ctrl Y`, which would let it be pasted into a message. The blanks around what you send are dropped, as T3 Code drops them. When the agent gives a web address with the request, such as a page to sign in on, the whole address is shown under the agent's words and a click opens it in your browser. Press `Enter` to send it or `Esc` to decline.
- **Linking a machine**: you pick the machine and how much access agents get there. A machine that is already linked is used as it is; for one t3tui is connected to, it fetches the pairing code for you; for any other, you type its address and a pairing code from that machine. `Esc` declines.
- **Feedback for the T3 team**, when you ask an agent to send feedback: the report is shown in full, and you choose whether to send it, send it with the text of the conversation, or not send it.
- **Guest messages**, suggested by someone watching the thread through T3 Connect, can be sent to the agent or dismissed; `Esc` leaves them for later.
- **A plan ready in plan mode** comes with Claude Code's question under it. *Yes, implement it* takes the thread out of plan mode while keeping its permission mode, and asks the agent to carry the plan out. *No, keep planning* (or `Esc`) leaves the thread in plan mode with the input free so you can say what to change, and the same prompt appears when the agent proposes its next plan.

A subagent T3 started for the thread (a delegated task) can need your approval or a secret too. Its request shows in the thread that started it, marked with the subagent's name, and that thread waits in **Needs attention** until you answer. A request whose agent session has ended can't be answered any more, and the line above the input says so.

The conversation shows the other things T3 records as well: a proposed plan in a box, task lists, notices, compacted conversations, and how each request was answered. A page an agent rendered with `html_render`, an image it looked at or returned, and a file attached to a message each get a line of their own. Click it, or press `Enter` on an empty input to open the newest one from the latest turn; it opens in your browser or in the app that owns its type, from a copy fetched through T3 into a new folder of its own, as links to files on other machines do. An MCP app opens the same way, without the controls T3 Code gives it. The agent's reasoning shows when you expand tool output with `Ctrl O`. T3 sends shortened output for most tools, so in the expanded view t3tui reads each tool's full output from T3 as it comes into view, matching T3 Code's own detail view, and lists each image the tool returned on a clickable line. Until the full output arrives, the line says it is loading, and if it can't be loaded the line explains why and shows the shortened output instead.

## Selecting and copying

Selecting text works as it does in Terminal.app, except that a selection stays inside the pane it started in (the conversation, the terminal pane, the input, or the prompt that has taken the input's place), so the thread list beside the conversation is never taken along. Drag over text to select it, from where you pressed to where you let go, with whole rows in between. Double-click to select a word and triple-click to select a line, including every row it wrapped onto; dragging on from a double or triple click goes word by word or line by line. Hold `⌥` while dragging to select a rectangle. In Terminal.app, `Shift`-click carries the selection on to where you click; the app keeps `Shift` with the mouse for its own selection (below). Dragging past the top or bottom of the conversation or the terminal pane scrolls it, faster the further past you go, so a selection can be longer than the screen. The selection is drawn in Terminal.app's selection blue, and the text keeps its own colour.

The selection stays until you click somewhere, and `⌘C` copies it (`⌥C` in Terminal.app, where `⌘C` never reaches t3tui). Letting go of the mouse copies nothing. A press and release without moving is a click, so links still open.

What is copied is the text itself. The thread list beside it, the bullets and gutters at the left, and the padding at the ends of lines are left out, and a paragraph that was wrapped to fit the pane is copied as one line. A selection that runs past the end of a line takes its line break too, as Terminal.app's does. A selection stays on its text when its pane scrolls, and it goes away once that text changes.

On a Mac the text goes to the clipboard through `pbcopy`, and on Linux through `wl-copy`, as plain text. When t3tui runs on another machine over SSH, it is sent to your terminal as an OSC 52 sequence, which puts it on the clipboard of the machine you are sitting at; Alacritty (and so the t3tui app) accepts that, and Terminal.app does not.

The terminal's own selection is still there with a modifier: `Shift`-drag in the app and `Fn`-drag in Terminal.app. It knows nothing about t3tui's panes, so it takes whole screen rows with the thread list in them, and it disappears as soon as t3tui redraws one of those rows (a spinner is enough). In the app it is drawn in the same blue and copied when you let go, because `⌘C` there belongs to t3tui.

## Sidebar, kicking and settling

The sidebar runs the full height of the window on the left, and the statusline and mode line sit under the conversation beside it. **Needs attention** is pinned at the top (starting with any New Thread drafts), and **Kicked**, **Working** and **Settled** are stacked at the bottom. The first nine rows outside **Kicked** show a grey number at their left edge, and `⌘1` to `⌘9` open the row with that number. A New Thread you haven't typed in has no number either, since it is dropped when you leave it, and it takes one as soon as you type in it, moving the rows below it down by one. The row that is open is marked by colour alone: a grey band behind it, with its number and title in the accent colour (with the list focused by `←`, it is drawn in reverse instead). Settled's threads have numbers only while Settled is open, and a number with no row does nothing. Moving with `Shift ↑` and `Shift ↓` stops at the first and last rows, so Settled is never opened by coming round from the top.

The list holds every thread except the tasks agents delegate. A thread an agent launched because you asked for a new one is listed like a thread you started. A task delegated from another machine stays out of the sidebar and out of Search until you write in it. Before then it is listed only while something in it waits on you, such as an approval or a secret, and while you have it open (from a link to it, say), until you open another thread. A subagent T3 starts on the thread's own machine is never listed; its requests show in the thread that started it (see [When T3 waits on you](#when-t3-waits-on-you)).

A thread is under **Working** while its agent is busy or waiting on work it started, such as a subagent or a background command, just as T3 shows it. t3tui adds one case that T3's own sidebar doesn't cover: a thread that delegated a task to another machine stays under Working until that delegate has finished. T3 records the link only on the delegate, so its own sidebar shows the parent as finished while the work is still running. This needs the delegate's machine to be connected in t3tui; if it isn't, the parent is shown as T3 reports it. **Settled** shows only a count until you move into it with `Shift ↑` or `Shift ↓`. A settled thread that is open some other way, because you settled it while it was on screen or opened it from Search, is brought out on its own: Settled stays shut and shows that one thread under its heading, numbered as the last row, until you move to another thread. It is still settled. A thread keeps its place in its section and moves only when it enters another, going to the top of the new section. Hiding the sidebar with `⌘B` leaves a `● N need attention` badge in the bottom-right corner whenever threads are waiting.

Settling a thread first checks whether its work is finished, behind a panel that holds the keyboard until the settle is over; it takes a few seconds, and `Esc` cancels it and leaves the thread as it is. t3tui reads the end of the thread's conversation (your last six messages and everything the agent wrote after the first of them) and asks Claude, running `claude -p` on Haiku on this machine with no tools, MCP servers or settings of yours, whether the problem you brought is solved. A thread that is finished is settled, and a random dot-matrix celebration plays over its title for a couple of seconds without repeating the previous one (any key ends it sooner). Otherwise t3tui asks "This thread isn't finished. Are you sure you want to settle it?" with two sentences from Claude on what is still open and what putting the thread away would leave hanging: a change not committed or deployed, a question or decision waiting on you, something that still doesn't work. Offers, optional cleanups and minor caveats don't count. If the check fails (`claude` isn't installed or signed in, or the thread's machine isn't connected), it asks too, saying what went wrong. It works the same however you settle: `⌘S`, `/settle`, or `⌘S` on a thread highlighted in Search, where it opens under the search screen. "No" is chosen to begin with, so `Enter` alone leaves the thread as it is. Pressing `⌘S` again while the panel is open settles the thread straight away, with a note and no celebration, whether the check is still running or has come back and asked, and `/force-settle` does the same without starting a check at all. No other shortcut acts while the panel is open.

Kicking (`⌘K` or `/kick`) moves a thread to **Kicked** until you send something in it—a message, an approval or an answer—or settle it. Reading a kicked thread does not bring it back, and kicking does not stop the agent from working. A kicked thread that is settled goes to **Settled** wherever it was settled, in t3tui, in T3's own app or by an agent, and unsettling it brings it back to **Needs attention** rather than to **Kicked**. A settled thread can't be kicked, so `⌘K` on one tells you to unsettle it first. On the search screen, `⌘K` and `⌘S` act on the highlighted thread.

## Search

Search is a full screen in place of the conversation, opened with `⌘F` or with `/resume`. Typing filters threads by title, project and machine at once, and from two letters on T3 on every connected machine also searches message text; those matches are listed under **In messages** with the words around the match. With nothing typed it lists every thread by section. It finds the same threads the sidebar lists, so a task delegated from another machine that you haven't written in isn't found (see [Sidebar, kicking and settling](#sidebar-kicking-and-settling)). `↑` and `↓` choose, `Enter` opens, and `Esc` goes back to what you had open.

## Links

T3 tells its agents to link the files they mention by absolute path, as in `[index.html](/Users/you/project/index.html)`, with a line number after a colon where they mean one. In the conversation those links, and links to `http` and `https` addresses, are underlined in the accent colour, and clicking one opens it (the same goes for a link in a prompt, such as one in a plan): a web link in your browser, and a file with macOS `open` (`xdg-open` on Linux), in whatever app owns its type (the line number is dropped). If it can't be opened, the line above the input says why, in the words of the program that tried. When the thread is on another machine, t3tui fetches the file from that machine through T3 and opens a copy kept in this Mac's temporary folder, so edits to the copy don't reach the original. The copy is treated as a download from somewhere untrusted: it goes into a new folder of its own under its file name alone, it is not executable, and it carries macOS's quarantine mark, so a script or app that an agent on another machine links to is stopped by Gatekeeper instead of being run by the click. A file that isn't there is reported under the conversation.

T3 also gives its agents a `t3-thread://` link for every thread they mention, such as a thread they launched for you or a task they delegated, and clicking one opens that thread in t3tui, on whichever connected machine it is. A delegated task you haven't written in stays listed while it is open. A thread t3tui doesn't show is reported under the conversation instead: a subagent's own thread on the machine that started it, an archived one, or one on a machine t3tui isn't connected to. Other links, such as relative paths, are underlined without the accent colour and can't be clicked.

## Keywords

In a Claude thread the input colours the words that change how Claude Code runs the turn, as Claude Code's own input does: `ultrathink` (deeper reasoning) in a rainbow and `ultracode` (a multi-agent workflow) in violet. They keep their colours in the message once it is sent. As in Claude Code, a word inside quotes, backticks or brackets, part of a path or a hyphenated word such as `ultra-think`, or in a message that starts with `/`, is not a keyword and stays plain. Threads run by other agents don't act on these words, so nothing is coloured there.

## Statusline

If `~/.claude/statusline.sh` exists, t3tui runs it and displays its first two lines under the conversation, feeding it what Claude Code would: the model and effort, the folder, repo and worktree, the thread's title as the session name, how much of the context window the thread's agent has used (once it has answered at least once), and usage for the current thread's agent only. A usage window T3 doesn't report for that agent, such as the 5-hour one when T3 only has weekly figures, is left out. The statusline stays on screen under dialogs, permission prompts and the new-thread screen. When the second line is too long for the space beside the thread list, t3tui shortens the thread's title so the context and usage figures after it stay visible. When the thread's model (such as Fable) has its own weekly limit, t3tui adds it at the end of the script's second line, as in `7d Fable ▓░░░░░░░░░ 14%`. Press `⌘U` to view usage across every agent.

The usage figures come from T3, which checks each agent's limits again every five minutes, but only while one of its clients says someone is using it. t3tui says so to every machine it is connected to, as T3's own window does, while its terminal window has focus or you have typed, clicked or moved the mouse in it in the last 45 seconds (it turns on the terminal's focus reporting for this). While you use t3tui the figures are therefore at most about five minutes old, even with T3's own window closed.

## Development and testing

`npx tsc` checks the types and `npm test` runs the checks in `tests/`. None of them needs a T3 server: they drive t3tui's own modules with made-up input (the input's editing rules, the thread list's order, selection, links and keywords, every prompt driven by its keys, the mouse on a prompt in the real workspace, how the desktop's programs for opening and copying are run, fetched files, and where a new thread starts with each setting, with `/settings` driven by its keys), and the updater and the installer with a throwaway signing key and a server on 127.0.0.1, including tampered manifests and artifacts, older builds and folders that are not t3tui, all of which must be refused, and `scripts/install.sh` run against a made-up release in a scratch home folder. They compile the release's small C helper, so they need a C compiler (`cc`). GitHub Actions runs both on every push and pull request, on Linux and macOS, then builds the two releases and checks that each one runs and reports its commit and build number. A push to `master` that passes all of it is published to the continuous release, provided it is still the newest commit on `master`: the artifacts first, then the signed manifest, `latest.txt`. Last, a fresh Linux and a fresh macOS machine each install what was published with the real `curl … | bash` and check the commit and build number it reports.

A release build needs its build number from the environment: `T3TUI_BUILD_NUMBER=<n> dock/build-app.sh release` (or `scripts/build-linux.sh`). CI passes the workflow's run number.

The manifest is signed in CI with the `UPDATE_SIGNING_KEY` secret. `scripts/setup-update-signing.sh` makes that key if there isn't one (`~/.config/t3tui-signing/update_signing_key.pem`, in a folder of its own, away from the files t3tui reads and writes while it runs), stops if its public half isn't the one in `src/app/build.ts`, and sets the secret. Keep a copy of the key: installed builds accept updates signed with it and nothing else.

To test against an isolated T3 server without touching your main workspace, start one with its own base directory and point `t3tui` at it:

```sh
t3 serve --base-dir /tmp/t3-test --port 3999 --no-browser
T3CODE_HOME=/tmp/t3-test t3tui
```

The project list looks in, and **New project…** and **Import from GitHub…** write to, the `~/git` of the machine whose T3 server it is, which that server finds from its own home folder; start the test server with `HOME` set to a scratch folder to keep them away from your real `~/git`.

To capture scripted terminal screenshots as text, HTML and PNG, run `scripts/shoot.ts` (requires `uv` and Google Chrome):

```sh
npx tsx scripts/shoot.ts --cols 120 --rows 36 --out shots/run \
  --steps "wait:1500 snap:start key:meta+f wait:300 snap:search" \
  -- t3tui
```

Screenshots use Terminal.app's dark Homebrew colours by default; pass `--profile basic` for black text on white. A `click:<col>,<row>` step presses the left mouse button on a cell; set `T3TUI_OPEN` to a script of your own so that clicking a link in a test run doesn't open anything on your desktop. A `drag:<col>,<row>-<col>,<row>` step drags between two cells; set `T3TUI_COPY` to a script that reads its standard input so that a test run leaves your clipboard alone. `T3TUI_HISTORY`, `T3TUI_FETCHED`, `T3TUI_TOKENS` and `T3TUI_SETTINGS` move the input history, the folder for fetched copies, the file of tokens for other machines and the settings file somewhere else, so a test run doesn't touch your own. For earlier UI exploration and design notes, see [docs/mockup-review.md](docs/mockup-review.md).

## Not done yet

- Other machines must be set up with `t3tui link` before t3tui can connect to them.

## Licence

MIT; see [LICENSE](LICENSE).
