# t3tui Mockup UI Review

Reviewed from the 140×40 and 100×28 screenshots in `.shots/` and the components in `src/mockups/`. UI strings in `src/mockups/copy.ts` were updated in parallel for clarity, consistency, and narrow-width fit.

## Screen-by-screen review

### 1. Sidebar and thread, composer first (`s01`)
- **Works:** Immediate typing matches Claude Code, and two-line Needs attention/Working rows versus single-line Shelved/Settled rows keep urgent work scannable alongside the four-colour palette and bottom colour band.
- **Change:** At 100×28 (`z-small.png`), the header clips `checks r…` and the statusline clips `agy`. Prioritise PR number and check state over `awaiting review` when truncating the header, switch to the compact statusline below 115 columns, and stop repeating `placeholderShelved` in both the composer and footer (`Workspace.tsx`).

### 2. Sidebar and thread, modal navigation (`s02`)
- **Works:** The cyan divider and solid `NAV` badge versus cyan composer border and `INSERT` badge clearly signal focus.
- **Change:** `j`/`k` already opens each thread, so `enter` and `i` both focus the composer (updated in `copy.ts`). Overloading `Esc` for interrupt, `NAV` mode, and double-`Esc` rewind clashes with Claude Code habits; if kept, highlight the sidebar header in `NAV` mode rather than only the 1-cell divider.

### 3. Claude Code layout with a thread switcher (`s03`)
- **Works:** Full-width transcripts feel closest to Claude Code, and the amber `● 5 need attention  ^K` badge preserves cross-machine awareness without a sidebar.
- **Change:** `Switch thread` flattens all 16 threads together without attention reasons. Add section dividers and show `approval`, `question`, or `failed` beside the age.

### 4. Dashboard by machine (`s04`)
- **Works:** Four machine columns with online dots and summary counts give a clear fleet overview, and full-screen opening on `Enter` is clean.
- **Change:** At 140 columns each 34-cell lane heavily truncates titles and drops PR badges and attention reasons. Inside an opened thread (`c-opened.png`), the header reads `^K dashboard` while the footer reads `^K threads` for the same shortcut. This layout will also struggle past four machines or at 100×28.

### 5. Sidebar sections and grouping (`s05`)
- **Works:** Variant 1 (`by status`) scans fastest because urgent threads sit at the top regardless of host.
- **Change:** Variant 2 (`by status, then project`) spends a header row per single-thread project, pushing `Settled` off screen and dropping PR badges. Variant 3 (`by machine`) buries `approval` and `failed` under `TOWER` and `LAB` and drops project names. Default to `by status`, and omit single-thread project headers in variant 2.

### 6. New thread (`s06`)
- **Works:** Cross-machine fuzzy project filtering followed by model, effort, and worktree options with live branch preview is quick and uncluttered.
- **Change:** New empty threads land in `Settled` with a green tick (`e-created.png`), looking finished before any prompt is sent. Place empty threads in an active or draft state instead, and render a muted welcome summary (project, machine, branch, worktree) in the blank transcript.

### 7. Agent asks for approval, or asks a question (`s07`)
- **Works:** Replacing the composer with an amber-bordered card mirrors Claude Code, and shelving during an approval (`a2-shelved-while-asking.png`) parks the thread without cancelling the prompt.
- **Change:** Both footers promise `esc decide later`, yet `ApprovalPrompt` and `QuestionPrompt` (`prompts.tsx`) ignore `Escape` at priority 5. Wire `Esc` to blur or shelve (or drop the hint), and dim the amber border slightly while shelved.

### 8. Terminal pane (`s08`)
- **Works:** Bottom split (`a-bottom.png`) keeps transcript and shell readable, and switching the header bar from cyan (`focused`) to grey (`blurred`) clarifies focus.
- **Change:** Right split breaks down at 140×40 and fails at 100×28 (`z-small-right.png`), dropping the title line, wrapping the placeholder, and pushing `^T back to thread` off screen. Default to bottom split (enforced below 150 columns) and middle-truncate long paths in `Terminal.tsx` so `^T` stays pinned right.

### 9. Slash commands (`s09`)
- **Works:** Listing commands below the composer matches Claude Code, and the faint `t3tui` tag cleanly marks client commands.
- **Change:** `copy.slash.footer` is never rendered in `Workspace.tsx`; default composer hints remain visible while the menu is open (`a-menu.png`). Render `copy.slash.footer` whenever `slashItems.length > 0`, and right-align `t3tui` in a fixed column.

### 10. Rewind (`s10`)
- **Works:** Timestamped prompts, changed-file counts, and loading the rewound prompt back into the composer (`c-rewound.png`) make rewinding predictable and practical.
- **Change:** Colour `[Restore code and conversation]` and `[Restore code only]` in amber (`c.warn`) instead of cyan whenever `filesChanged > 0`, separating git-reverting restores from conversation-only rewind.

### 11. Search every machine (`s11`)
- **Works:** Yellow highlights on dark text stand out immediately, and `project › title`, right-aligned machine, and `+1 more` pack context cleanly into two lines.
- **Change:** Opening a hit (`c-opened.png`) lands at the bottom of the thread despite `enter open at match`. Pass the matched message index to `Transcript` to scroll to and briefly highlight that line, and show a short hint below two characters.

### 12. New project and ~/git import (`s12`)
- **Works:** The live `This will create` checklist prevents surprises, and the import summary separates new projects, attached worktrees, and skipped files clearly.
- **Change:** During scanning (`c-import-scanning.png`), the machine name repeats twice (`macbook   Scanning ~/git on macbook`); render `Scanning ~/git...` beside the machine column. On the finished summary (`d-import-done.png`), shrink the modal height to fit its content instead of leaving 8 blank rows above `enter/esc close`.

### 13. Statusline variants (`s13`)
- **Works:** Reusing `~/.claude/statusline.sh` styling and the bottom colour band makes t3tui immediately familiar, and variant 1 (`inline`) fits Claude, Codex, and agy quotas into three rows.
- **Change:** Variant 1 (`a-inline.png`) leaves both `agy` bars unlabeled and clips `agy` at 100 columns. Add compact `5h`/`7d` markers and auto-switch to variant 3 (`compact`) below 115 columns. Trim duplicated branch, worktree, and machine fields from the top header so titles and PR checks have room.

### 14. PR and CI status, and Needs-attention notification (`s14`)
- **Works:** Moving a finished thread to `Needs attention` with an amber flash, toast, and bell alerts you without stealing focus, and PR #142 turning green on pass is unmistakable.
- **Change:** On the yellow flash row (`#5f5f00` in `b-notified.png`), muted grey text (`mailroom · tower`) loses contrast; use `#000000` text on the flash (or `#ffffff` on `#3a3000`). Route the hardcoded PR toast in `Workspace.tsx` through `copy.pr.checks.pass`.

## Top five recommendations overall

1. **Harden narrow layouts:** Force bottom terminal split below 150 columns, middle-truncate terminal paths so `^T` stays visible, prioritise header truncation, and switch to the compact statusline below 115 columns.
2. **Honour advertised interactions:** Render `copy.slash.footer` while the slash menu is open, wire `Esc` on approval/question prompts, and scroll to the matched message from search.
3. **Remove duplicate chrome:** Stop repeating `placeholderShelved` in both composer and footer, and stop repeating branch/worktree/machine metadata in both header and statusline.
4. **Fix edge-state cues and contrast:** Keep new empty threads out of `Settled`, raise flash-row text contrast, and tint code-reverting rewind modes amber.
5. **Group the `^K` switcher:** Add section headers and attention reasons so it works both for fast jumps and narrow-window navigation.

## Recommended layout (screens 1 to 4)

**Pick Screen 1 (Sidebar and thread, composer first)**, paired with Screen 3's `^K` switcher and automatic sidebar collapse below ~105 columns (revealing Screen 3's top-right `● N need attention  ^K` badge).

Screen 1 preserves Claude Code's habit of always being ready to type, keeping `Esc` cleanly for interrupting the agent and `Esc Esc` for rewind rather than overloading it with Screen 2's modal switching. Meanwhile, the `by status` sidebar provides constant peripheral vision of approvals, questions, failures, elapsed times, and PR checks across every machine, which Screen 3 hides in a modal and Screen 4 truncates inside 34-column lanes.
