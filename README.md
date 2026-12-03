# t3tui

> **Unofficial project.** t3tui is not affiliated with, endorsed by or maintained by T3 Tools, Inc. "T3 Code" is their trademark, and t3tui uses none of their logos or branding. It is a separate client that talks to T3 Code servers.

t3tui is a keyboard-driven terminal client for the T3 Code servers on your machines, meant to feel as much like Claude Code as possible while adding things T3 Code doesn't do: a Shelved section for threads you want out of the way, automatic import of every repo in `~/git`, a terminal pane on the thread's own machine, and search across every machine.

**Status:** mockups only. Nothing here talks to a server yet; every machine, project and thread on screen is invented.

## Running the mockups

You need Node 22 or newer.

```sh
npm install
npm run mockups        # opens the index of screens
npm run mockups -- 7   # opens screen 7 directly
```

The window must be at least 100 columns by 28 rows; 140 by 40 or larger shows them best. They are built for Apple Terminal.app, so the shortcuts use Ctrl rather than Cmd. Colours come from your terminal profile: ordinary text uses its default colour and everything else uses its 16 ANSI colours, with no painted backgrounds, so a green-on-black profile, a light one or a translucent window all look like themselves.

Moving between mockups uses a Ctrl+X prefix, so it never clashes with the keys inside a screen:

| Keys | Does |
|---|---|
| `^X n` / `^X p` | next / previous screen |
| `^X v` | next variant of this screen |
| `^X 1`…`^X 9` | jump to a screen |
| `^X i` | back to the index |
| `^X h` | hide or show the top banner |
| `^X q` or `^C` | quit |

Inside the screens, the shortcuts are the ones t3tui would have: `?` lists them.

## The screens

1. Sidebar and thread, composer first (Claude Code habits)
2. Sidebar and thread, modal navigation (vim-style j/k)
3. Claude Code layout with a thread switcher (^K)
4. Dashboard with a column per machine
5. Sidebar sections and three ways of grouping them
6. New thread (^N): project first, then model, effort and worktree
7. The agent asks for approval, or asks a question
8. Terminal pane (^T), below or beside the thread
9. Slash commands, including t3tui's own such as `/shelve`
10. Rewind (Esc Esc)
11. Search every machine (^F)
12. New project, and the summary of importing `~/git`
13. Statusline variants, including a run of your real `~/.claude/statusline.sh`
14. PR and CI status, and the Needs-attention notification

## Screenshots without a terminal

`scripts/shoot-mockups.sh <out-dir> [screens…]` runs each screen in a pseudo-terminal posing as Terminal.app, presses the keys that screen is about, and saves every step as text, HTML and PNG. It needs `uv` (for a small Python pty bridge) and Google Chrome (to turn the HTML into PNGs). Screenshots use Terminal.app's colours with the Homebrew profile by default; `PROFILE=basic` renders them black on white instead.
