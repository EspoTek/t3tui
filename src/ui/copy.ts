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
		shelved: 'Shelved',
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
		placeholderShelved: 'Send a message to unshelve this thread',
		placeholderNew: (project: string, machine: string) => `What should the agent do in ${project} on ${machine}?`,
		effortHint: '/effort',
		cleared: (n: number) => `Cleared ${plural(n, 'character')}; press ctrl+z to restore`,
		restored: (n: number) => `Restored ${plural(n, 'character')}`,
		nothingToRestore: 'Nothing to restore',
		typeAnswer: 'Type your answer and press Enter',
		sayInstead: 'Tell the agent what to do instead',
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
		more: (n: number) => `… +${plural(n, 'line')} (${M}+o to expand)`,
		added: (n: number) => `Added ${plural(n, 'line')}`,
		removed: (n: number) => `removed ${plural(n, 'line')}`,
		updated: 'Updated',
		wrote: 'Wrote the file',
	},
	sidebar: {
		focusHint: `↑↓ move between threads · s shelve · n new · → back to typing · ${M}+b hides the list`,
	},
	badge: {
		attention: (n: number) => `${n} need${n === 1 ? 's' : ''} attention`,
	},
	toasts: {
		shelved: (title: string) => `Shelved "${title}" until you send something`,
		unshelved: (title: string) => `Unshelved "${title}"`,
		interrupted: 'Interrupted the agent',
		stopped: 'Stopped the agent and the tasks it delegated',
		unsettled: 'Back in Needs attention',
		renamed: (title: string) => `Renamed to "${title}"`,
		forked: 'Forked; this is the new thread, and the original is unchanged',
		renameHow: 'Type the new title after /rename and press Enter',
		expanded: 'Showing full tool output',
		folded: 'Folding tool output',
	},
	connection: {
		connecting: 'Connecting to T3…',
		starting: 'Starting the thread…',
		failed: (detail: string) => `T3: ${detail}`,
		empty: `There are no threads yet; press ${M}+n to start one.`,
	},
	// One panel for finding a thread: titles, projects and machines as you
	// type, and the messages themselves from two letters on.
	resume: {
		title: 'Resume thread',
		search: 'Search…',
		footer: `Type to search titles and messages · Enter to open · ${M}+s to shelve · Esc to close`,
		searching: 'Searching messages…',
		none: 'No threads match',
		inMessages: 'In messages',
	},
	newThread: {
		title: 'New thread',
		subtitle: 'Choose a project for the new thread, which starts with the current model until you change it with /model.',
		search: 'Search projects…',
		noProject: 'No project',
		noProjectHint: 'T3’s scratch folder, outside any git repo',
		newProject: 'New project…',
		newProjectHint: 'a new folder and git repo in ~/git on this machine',
		workIn: 'Work in',
		where: ['a new worktree', 'the project folder'],
		footer: 'Type to filter · Tab to toggle the worktree · Enter to select · Esc to cancel',
		ready: (project: string) => `New thread in ${project}: send a message to create it`,
	},
	slash: {
		// t3tui's own commands. Anything else starting with / goes to the agent,
		// which runs its own commands and skills (listed under these).
		commands: [
			{name: '/clear', description: 'Start a fresh thread in this project with the same model'},
			{name: '/effort', description: 'Set the effort level for this thread'},
			{name: '/exit', description: 'Quit t3tui'},
			{name: '/feedback', description: 'Send feedback about this thread to Anthropic using Claude Code’s form in the terminal'},
			{name: '/fork', description: 'Fork this thread into a new one that carries on from here'},
			{name: '/help', description: 'Show the shortcuts'},
			{name: '/import', description: 'Scan ~/git for repos and worktrees to import'},
			{name: '/model', description: 'Switch the model or effort for this thread'},
			{name: '/new', description: `Start a new thread (${M}+n)`},
			{name: '/rename', description: 'Rename this thread (/rename New title)'},
			{name: '/resume', description: `Find and open another thread (${M}+k)`},
			{name: '/rewind', description: 'Go back to an earlier message (esc esc)'},
			{name: '/settle', description: 'Mark this thread as settled'},
			{name: '/shelve', description: `Move to Shelved until you send something (${M}+s)`},
			{name: '/stop', description: 'Stop the agent and every task it delegated'},
			{name: '/terminal', description: `Show, focus or hide the terminal (${M}+t)`},
			{name: '/unsettle', description: 'Bring a settled thread back to Needs attention'},
			{name: '/unshelve', description: `Return this thread to its normal section (${M}+s)`},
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
		['/ for commands', 'esc esc to rewind', '← for threads', '\\ enter for newline', 'ctrl+z to restore deleted text'],
		['shift+tab to cycle modes', `${M}+o to expand tool output`, `${M}+k to resume a thread`, `${M}+n for a new thread`, `${M}+t for the terminal`],
		[`${M}+b to show or hide threads`, `${M}+p to switch model`, `${M}+s to shelve this thread`, `${M}+u for usage`, 'wheel or pgup/pgdn to scroll', 'shift+drag to select (fn in Terminal.app)'],
	],
};
