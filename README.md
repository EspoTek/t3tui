# t3tui

> **Unofficial project.** t3tui is not affiliated with, endorsed by or maintained by T3 Tools, Inc. "T3 Code" is their trademark, and t3tui uses none of their logos or branding. It is a separate client that talks to T3 Code servers.

t3tui is a keyboard-driven terminal client built with Ink and React for T3 Code servers, designed to look and behave like Claude Code. It connects to the T3 Code server on this Mac over its WebSocket API, and to your other machines once `t3tui link` has given it a login on each.

## Requirements

- Node 22 or newer.
- A running T3 Code server on this Mac: the T3 Code desktop app, `t3 serve`, or the background service from `t3 up`.
- [Alacritty](https://alacritty.org/) if you want the macOS Dock app.
- `uv` and Google Chrome only if you want to run the screenshot tool.

## Install and run

```sh
./scripts/install.sh
```

The installer runs `npm install`, links `~/.local/bin/t3tui` (make sure `~/.local/bin` is on your `PATH`), and on a Mac with Alacritty builds `~/Applications/t3tui.app`, which you can drag to the Dock.

Start it from a terminal with `t3tui`, or open `~/Applications/t3tui.app`. Shortcuts use `⌘` in the Dock app (an Alacritty window) and `⌥` in Terminal.app (with **Use Option as Meta key** enabled in your profile) and over SSH; t3tui shows the matching symbol automatically.

## Connecting other machines

Run `t3tui link` to mint a 30-day login on each linked machine over `ssh` using that machine's own `t3` CLI. Tokens are saved in `~/.config/t3tui/tokens.json`, readable only by your user account. To revoke a login, run `t3 auth session list` and `t3 auth session revoke <id>` on that machine.

## Shortcuts

In Terminal.app and over SSH, use `⌥` in place of `⌘`.

| Key | Action |
|---|---|
| `⌘K` or `⌘F` | Find a thread (`/resume`): titles, projects and machines as you type, and message text from two letters on |
| `⌘N` | Start a new thread |
| `←` on empty input | Focus the thread list (`→` comes back) |
| `Shift ↑` / `Shift ↓` | Previous or next thread |
| `⌘S` | Shelve or unshelve the current thread |
| `⌘B` | Focus the thread list, or hide it when it is focused |
| `⌘T` | Show and focus the terminal, or hide it when focused (the shell keeps running) |
| `⌘P` | Switch model (`/model`) |
| `⌘U` | Show usage for every agent |
| `⌘O` | Show or fold full tool output |
| `Shift Tab` | Next mode: auto, manual, accept edits, plan, bypass permissions |
| `/` | Slash commands: t3tui's own, then the agent's own commands and skills, which are sent to it |
| `?` on empty input | Show shortcuts under the input |
| `Esc` | Interrupt the agent (in a permission prompt, answers No) |
| `Esc Esc` | Rewind to an earlier message, or clear what you typed |
| `↑` on empty input | Recall your last message |
| `Ctrl Z` | Restore deleted text (kept in memory only, never saved to disk) |
| `\` then `Enter` | Insert a new line |
| Mouse wheel | Scroll whatever is under the pointer: the conversation, the thread list or the terminal |
| `PgUp` / `PgDn` | Scroll the conversation |

The mouse wheel is captured, so selecting text needs `Shift`-drag in the Dock app (Alacritty) and `Fn`-drag in Terminal.app.

Starting a new thread (`⌘N`) asks where it runs: a repo, **No project** (T3's scratch area) or **New project…**, in a new worktree or the project folder (`Tab` switches). It starts with the current thread's model and effort, which `/model` and `/effort` change before you send; the thread itself is created when you send its first message.

Rewinding (`Esc Esc` or `/rewind`) moves both files and conversation back in a worktree thread, whereas in a thread working in the project folder it moves only the conversation back because T3 only restores files in worktrees.

## Sidebar and shelving

The sidebar pins **Needs attention** at the top and stacks **Shelved**, **Working** and **Settled** at the bottom; **Settled** shows only a count until you move into it. Hiding the sidebar with `⌘B` leaves a `● N need attention` badge in the bottom-right corner whenever threads are waiting.

Shelving (`⌘S` or `/shelve`) moves a thread to **Shelved** until you send something in it—a message, an approval or an answer. Reading a shelved thread does not unshelve it, and shelving does not stop the agent from working.

## Statusline

If `~/.claude/statusline.sh` exists, t3tui runs it and displays its first two lines, feeding it usage for the current thread's agent only. Press `⌘U` to view usage across every agent.

## Development and testing

To test against an isolated T3 server without touching your main workspace, start one with its own base directory and point `t3tui` at it:

```sh
t3 serve --base-dir /tmp/t3-test --port 3999 --no-browser
T3CODE_HOME=/tmp/t3-test t3tui
```

New projects and the `~/git` import still use your real `~/git` unless you also set `T3TUI_GIT_ROOT` to a scratch folder.

To capture scripted terminal screenshots as text, HTML and PNG, run `scripts/shoot.ts` (requires `uv` and Google Chrome):

```sh
npx tsx scripts/shoot.ts --cols 120 --rows 36 --out shots/run \
  --steps "wait:1500 snap:start key:meta+k wait:300 snap:resume" \
  -- t3tui
```

Screenshots use Terminal.app's dark Homebrew colours by default; pass `--profile basic` for black text on white. For earlier UI exploration and design notes, see [docs/mockup-review.md](docs/mockup-review.md).

## Not done yet

- Other machines must be set up with `t3tui link` before t3tui can connect to them.
- The `~/git` import (`/import`) shows what it would add and imports only when you press Enter. Worktrees on other machines can't be attached automatically, because their parent repo can't be read through T3.
- New projects can only be created on this Mac.

## Licence

MIT; see [LICENSE](LICENSE).
