// Every user-facing string lives here, so the wording can be rewritten in one
// place without touching layout code. Where Claude Code has the same thing,
// the words are Claude Code's. `M` is the shortcut modifier, written the way
// Claude Code writes keys (opt+p): cmd in the t3tui Dock app, opt in
// Terminal.app and over SSH.

const M = process.env['T3TUI_DOCK'] === '1' ? 'cmd' : 'opt';
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const copy = {
	sections: {
		attention: 'Needs attention',
		working: 'Working',
		// Called "shelved" in the code and in the tag T3 keeps for it.
		shelved: 'Kicked',
		settled: 'Settled',
	},
	reasons: {
		approval: 'approval',
		question: 'question',
		finished: 'finished',
		error: 'failed',
		new: 'new',
	},
	composer: {
		placeholder: 'Message the agent',
		placeholderShelved: 'Send a message to bring this thread back from Kicked',
		placeholderNew: (project: string, machine: string) => `What should the agent do in ${project} on ${machine}?`,
		effortHint: '/effort',
		cleared: (n: number) => `Cleared ${plural(n, 'character')}; press ctrl+z to restore`,
		restored: (n: number) => `Restored ${plural(n, 'character')}`,
		nothingToRestore: 'Nothing to restore',
		typeAnswer: 'Type your answer and press Enter',
		sayInstead: 'Tell the agent what to do instead',
		// Shown when ↑ swaps what you were typing for an earlier message.
		draftKept: '↓ returns to what you were typing',
		// Claude Code's words for both of these.
		queued: 'Press up to edit queued messages',
		escAgain: 'Esc again to clear',
		refused: (why: string) => `${why.replace(/\.$/, '')}; your message is back in the input`,
		// The same, for a new thread you had already moved away from.
		refusedKept: (why: string) => `${why.replace(/\.$/, '')}; your message was kept as a New Thread draft`,
		// Stands in for a long paste in the input; the paste itself is sent.
		pasted: (n: number, lines: number) => (lines ? `[Pasted text #${n} +${plural(lines, 'line')}]` : `[Pasted text #${n}]`),
	},
	// The line under the statusline, as Claude Code words it.
	modes: {
		auto: 'auto mode on',
		'approval-required': 'manual mode on',
		'auto-accept-edits': 'accept edits on',
		plan: 'plan mode on',
		'full-access': 'bypass permissions on',
	} as Record<string, string>,
	modeHint: '(shift+tab to cycle)',
	// In place of the mode line after one Ctrl+C or Ctrl+D, as Claude Code has it.
	exitHint: (key: string) => `Press ${key} again to exit`,
	// Under a message that is waiting for the running turn to end.
	queued: 'Queued · ↑ to edit',
	interrupt: 'esc to interrupt',
	threadsHint: '← for threads',
	// The spinner while the agent works, and the line when it finishes. Tapirs
	// forage, wallow and swim with their snouts up like snorkels.
	verbs: [
		['Foraging', 'Foraged'],
		['Snuffling', 'Snuffled'],
		['Rummaging', 'Rummaged'],
		['Browsing', 'Browsed'],
		['Wallowing', 'Wallowed'],
		['Trundling', 'Trundled'],
		['Paddling', 'Paddled'],
		['Snorkelling', 'Snorkelled'],
		['Grazing', 'Grazed'],
		['Truffling', 'Truffled'],
		['Wading', 'Waded'],
		['Ambling', 'Ambled'],
		['Munching', 'Munched'],
	] as [string, string][],
	working: (verb: string) => `${verb}…`,
	turn: (verb: string, duration: string, when: string) => `${verb} for ${duration} · done ${when}`,
	interrupted: 'Interrupted · What should the agent do instead?',
	scroll: {
		below: (n: number) => `↓ ${plural(n, 'more line', 'more lines')} below`,
	},
	tools: {
		// Consecutive tool calls fold into one line, as Claude Code does.
		read: (n: number) => `read ${plural(n, 'file')}`,
		searched: (n: number) => `searched for ${plural(n, 'pattern')}`,
		listed: (n: number) => `listed ${plural(n, 'directory', 'directories')}`,
		ran: (n: number) => `ran ${plural(n, 'shell command')}`,
		fetched: (n: number) => `fetched ${plural(n, 'page')}`,
		web: (n: number) => `searched the web ${n === 1 ? 'once' : `${n} times`}`,
		agents: (n: number) => `ran ${plural(n, 'agent')}`,
		other: (n: number) => `used ${plural(n, 'tool')}`,
		more: (n: number) => `… +${plural(n, 'line')} (ctrl+o to expand)`,
		added: (n: number) => `Added ${plural(n, 'line')}`,
		removed: (n: number) => `removed ${plural(n, 'line')}`,
		updated: 'Updated',
		wrote: 'Wrote the file',
	},
	sidebar: {
		focusHint: `↑↓ move between threads · s settle · ${M}+k kick · n new · → back to typing · ${M}+b hide`,
		// A new thread you typed in and left without sending, listed first in
		// Needs attention: its name, the tag on its right, and what stands in
		// for its text while it has none.
		draft: 'New Thread',
		draftTag: 'draft',
		draftEmpty: 'nothing typed yet',
	},
	badge: {
		attention: (n: number) => `${n} need${n === 1 ? 's' : ''} attention`,
	},
	toasts: {
		shelved: (title: string) => `Kicked "${title}" until you send something`,
		unshelved: (title: string) => `Brought "${title}" back from Kicked`,
		settled: (title: string) => `Settled "${title}"`,
		interrupted: 'Interrupted the agent',
		stopped: 'Stopped the agent and the tasks it delegated',
		unsettled: 'Back in Needs attention',
		renamed: (title: string) => `Renamed to "${title}"`,
		forked: 'Forked; this is the new thread, and the original is unchanged',
		renameHow: 'Type the new title after /rename and press Enter',
		expanded: 'Showing full tool output',
		folded: 'Folding tool output',
		draftKept: 'Kept what you typed as a New Thread draft in Needs attention',
	},
	// Text selected by dragging the mouse and copied when the button comes up.
	selection: {
		copied: (lines: number, characters: number) => (lines > 1 ? `Copied ${plural(lines, 'line')}` : `Copied ${plural(characters, 'character')}`),
	},
	// A click on a link in the conversation.
	links: {
		opened: (name: string) => `Opened ${name}`,
		openedCopy: (name: string, machine: string) => `Opened a copy of ${name} fetched from ${machine}`,
		openedUrl: (url: string) => `Opened ${url} in your browser`,
	},
	connection: {
		connecting: 'Connecting to T3…',
		starting: 'Starting the thread…',
		failed: (detail: string) => `T3: ${detail}`,
		empty: `There are no threads yet; press ${M}+n to start one.`,
	},
	// The search screen: titles, projects and machines as you type, and the
	// messages themselves from two letters on.
	search: {
		title: 'Search',
		placeholder: 'Search threads by title, project, machine or message…',
		footer: `Type to search · ↑↓ to choose · Enter to open · ${M}+k to kick · ${M}+s to settle · Esc to close`,
		searching: 'Searching messages…',
		none: 'No threads match',
		inMessages: 'In messages',
	},
	// The screen a new thread starts from: what t3tui opens on, and what
	// ${M}+n shows. Nothing exists in T3 until the first message is sent.
	newThread: {
		heading: 'What do you want to build?',
		placeholder: 'Describe a task and press Enter',
		in: (project: string, machine: string) => `${project} on ${machine}`,
		// T3's "No project" area, which is a plain folder and not a git repo.
		inScratch: (machine: string) => `No project (scratch folder) on ${machine}`,
		effort: (effort: string) => `${effort} effort`,
		where: ['in a new worktree', 'in the project folder'],
		// What each key changes, in the order the line above lists them. The
		// worktree key names the choice it switches to.
		project: `${M}+p project`,
		worktree: [`${M}+w for the project folder`, `${M}+w for a new worktree`],
		// On No project, where the key is listed but can't be used.
		worktreeNone: `${M}+w worktree (needs a project)`,
		noWorktree: `No project isn’t a git repo, so it can’t have a worktree; ${M}+p picks a project`,
		model: `${M}+m model and effort`,
		mode: 'shift+tab to change permissions',
		back: 'esc esc to go back',
		noProject: `T3 has no projects yet; press ${M}+p to create one`,
	},
	// ${M}+p: which project the new thread is for.
	project: {
		title: 'Project',
		subtitle: 'Choose the project for the new thread.',
		search: 'Search projects…',
		noProject: 'No project',
		noProjectHint: 'T3’s scratch folder, outside any git repo',
		newProject: 'New project…',
		newProjectHint: 'a new folder and git repo in ~/git on this machine',
		footer: 'Type to filter · Enter to select · Esc to cancel',
	},
	slash: {
		// t3tui's own commands. Anything else starting with / goes to the agent,
		// which runs its own commands and skills (listed under these).
		commands: [
			{name: '/clear', description: 'Start a new thread in this project with the same model'},
			{name: '/effort', description: 'Set the effort level for this thread'},
			{name: '/exit', description: 'Quit t3tui'},
			{name: '/feedback', description: 'Send feedback about this thread to Anthropic using Claude Code’s form in the terminal'},
			{name: '/fork', description: 'Fork this thread into a new one that carries on from here'},
			{name: '/help', description: 'Show the shortcuts'},
			{name: '/import', description: 'Scan ~/git for repos and worktrees to import'},
			{name: '/model', description: `Switch the model or effort for this thread (${M}+m)`},
			{name: '/new', description: `Start a new thread (${M}+n)`},
			{name: '/rename', description: 'Rename this thread (/rename New title)'},
			{name: '/kick', description: `Move to Kicked until you send something (${M}+k)`},
			{name: '/resume', description: `Search for another thread and open it (${M === 'cmd' ? 'cmd+f' : 'opt+f on empty input'})`},
			{name: '/rewind', description: 'Go back to an earlier message (esc esc)'},
			{name: '/settle', description: `Mark this thread as settled (${M}+s)`},
			{name: '/stop', description: 'Stop the agent and every task it delegated'},
			{name: '/terminal', description: `Show, focus or hide the terminal (${M}+t)`},
			{name: '/unkick', description: `Bring this thread back from Kicked (${M}+k)`},
			{name: '/unsettle', description: `Bring a settled thread back to Needs attention (${M}+s)`},
			{name: '/usage', description: `Show usage for every agent (${M}+u)`},
		],
	},
	// /feedback opens Claude Code's own feedback form on a copy of the thread's
	// Claude session, in the terminal on the thread's machine.
	feedback: {
		opened: 'Claude Code’s feedback form is open in the terminal; when you’re done, press ctrl+c twice to close it',
	},
	rewind: {
		title: 'Rewind',
		subtitle: (worktree: boolean) =>
			worktree
				? 'Move files and the conversation back to just before a message; that message returns to the input.'
				: 'Move the conversation back to just before a message; that message returns to the input. Files in the project folder stay as they are.',
		footer: 'Enter to rewind · Esc to cancel',
		none: 'There are no earlier messages in this thread.',
		done: 'Rewound; edit the message and press Enter to send it again',
	},
	approval: {
		// Titles by the kind of request T3 reports.
		titles: {command: 'Bash command', file_change: 'Edit file', file_read: 'Read file', network: 'Network access', mcp: 'Tool use'} as Record<string, string>,
		titleOther: 'Permission request',
		question: 'Do you want to proceed?',
		options: ['Yes', "Yes, and don't ask again in this thread", 'No'],
		footer: 'Esc to cancel',
	},
	// T3 has other kinds of request (linking a machine, agent feedback) that
	// t3tui has no prompt for yet; this says so instead of showing nothing.
	otherRequest: 'T3 is waiting on a request t3tui can’t show yet; respond in T3 Code',
	// T3 asking for a secret on the agent's behalf (see SecretPrompt).
	secret: {
		placeholder: 'Type or paste it here',
		kept: 'T3 keeps this out of the conversation and gives it only to the agent’s commands',
		footer: 'Enter to send · Esc to decline',
		footerFields: 'Tab to switch fields · Enter to send · Esc to decline',
		saved: 'Sent to T3',
		declined: 'Told the agent you declined',
	},
	question: {
		other: 'Type something else',
		of: (i: number, n: number) => `${i} of ${n}`,
		footer: 'Enter to select · ↑/↓ to navigate · Esc to cancel',
	},
	terminal: {
		title: (label: string) => `terminal  ${label}`,
		hide: 'hides it',
		focus: 'focuses it',
		opening: 'Opening a terminal…',
	},
	newProject: {
		title: 'New project',
		subtitle: (machine: string) => `A new folder in ~/git on ${machine}, with a git repo and a T3 project.`,
		fields: {name: 'Name', repo: 'GitHub'},
		repoChoices: ['a private repo with the same name', 'no repo yet'],
		creates: 'This will create:',
		steps: (folder: string, repo: boolean) => [folder, 'a git repo on master', 'a T3 project', ...(repo ? ['a private GitHub repo with that name'] : [])],
		footer: 'Tab to switch field · ←/→ to change · Enter to create · Esc to cancel',
		created: (name: string) => `Created ${name}`,
	},
	importScan: {
		title: 'Import ~/git',
		titleDone: 'Import ~/git: done',
		scanning: 'Scanning ~/git…',
		add: 'Would add as projects',
		attach: 'Worktrees (would attach to their repo)',
		skipped: 'Skipped',
		known: (n: number) => `${n} already in T3`,
		footer: 'Esc to close',
		footerApply: 'Enter to import · Esc to cancel',
		applying: 'Importing…',
		done: (added: number, attached: number) => `Imported ${plural(added, 'project')} and attached ${plural(attached, 'worktree')}.`,
	},
	usage: {
		title: 'Usage',
		resets: (when: string) => `resets ${when}`,
		none: 'No agent is reporting usage limits.',
		footer: 'Esc to close',
	},
	model: {
		title: 'Select model',
		subtitle: 'Applies to this thread; models are grouped by service, with how much of each one’s limits you have used.',
		effort: (effort: string) => `${effort[0]!.toUpperCase()}${effort.slice(1)} effort ←/→ to adjust`,
		footer: 'Enter to save · Esc to cancel',
		switched: (name: string) => `This thread now uses ${name}`,
		noUsage: 'no usage reported',
	},
	effort: {
		title: 'Effort',
		faster: 'Faster',
		smarter: 'Smarter',
		footer: '←/→ to adjust · Enter to save · Esc to cancel',
		set: (effort: string) => `Effort is now ${effort}`,
	},
	notify: {
		title: (project: string) => `${project} needs attention`,
		body: (title: string, reason: string) => `${title} (${reason})`,
		toast: (project: string, title: string, reason: string) => `${project}: "${title}" (${reason})`,
	},
	pr: {
		checks: {pass: 'checks passed', fail: 'checks failing', pending: 'checks running', none: '', error: 'checks unavailable'},
		review: {approved: 'approved', changes: 'changes requested', waiting: 'awaiting review'},
		merged: 'merged',
	},
	// Shown under the input when you press ? on an empty input, in Claude Code's three columns.
	help: [
		['/ for commands', 'esc esc to clear or rewind', '← for threads', `${M === 'cmd' ? 'shift' : 'opt'}+enter for newline`, 'ctrl+z to undo', 'ctrl+c twice to quit', 'click a link to open it'],
		['shift+tab to cycle modes', 'ctrl+o to expand tool output', `${M}+n for a new thread`, `${M}+p to pick a project`, `${M}+w for worktree or folder`, `${M}+m for model and effort`],
		[M === 'cmd' ? 'cmd+f to search threads' : 'opt+f on empty input to search', `${M}+b to show or hide threads`, `${M}+1 to ${M}+9 to open a thread`, `${M}+k to kick, ${M}+s to settle`, `${M}+t for the terminal`, `${M}+u for usage`, 'wheel or pgup/pgdn to scroll', 'drag to select and copy'],
	],
};
