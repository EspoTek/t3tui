// Every user-facing string lives here, so the wording can be rewritten in one
// place without touching layout code. Where Claude Code has the same thing,
// the words are Claude Code's. `M` is the shortcut modifier, written the way
// Claude Code writes keys (opt+p): cmd in the t3tui Dock app, opt in
// Terminal.app and over SSH.

import {homedir} from 'node:os';
import {DOCK} from '../app/launch.ts';

const M = DOCK ? 'cmd' : 'opt';
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const copy = {
	sections: {
		attention: 'Needs attention',
		working: 'Working',
		// T3's Snoozed.
		kicked: 'Kicked',
		settled: 'Settled',
		// Needs attention, once a thread's page says how it stands.
		yours: 'Needs you',
		ready: 'Ready to settle',
		later: 'Not yet',
	},
	reasons: {
		approval: 'approval',
		question: 'question',
		plan: 'plan ready',
		guest: 'guest message',
		finished: 'finished',
		error: 'failed',
		new: 'new',
	},
	composer: {
		placeholder: 'Message the agent',
		placeholderKicked: 'Send a message to bring this thread back from Kicked',
		placeholderNew: (project: string, machine: string) => `What should the agent do in ${project} on ${machine}?`,
		effortHint: '/effort',
		cleared: (n: number) => `Cleared ${plural(n, 'character')}; press ctrl+z to restore`,
		restored: (n: number) => `Restored ${plural(n, 'character')}`,
		nothingToRestore: 'Nothing to restore',
		nothingToRedo: 'Nothing to redo',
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
		// Stands in for an image pasted with ctrl+v, as in Claude Code; it is sent
		// as written, and the image goes with the message.
		image: (n: number) => `[Image #${n}]`,
		// The terminal pastes text on cmd+v, in the t3tui app and Terminal.app alike.
		noImage: 'There’s no image on the clipboard (cmd+v pastes text)',
		// For cmd+shift+v, which pastes text in full instead of as a placeholder.
		noText: 'There’s no text on the clipboard',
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
	// After the mode a Claude thread is in, the one you chose that T3 can't
	// switch it to while it is at work (Thread.modeNext), and how to have it
	// sooner: /stop also ends the background tasks that would keep it waiting.
	modeNext: (mode: string) => `switches to ${mode.toLowerCase()} when it stops`,
	modeNow: '(/stop, /continue to switch now)',
	// In place of the mode line after one Ctrl+C or Ctrl+D, as Claude Code has it.
	exitHint: (key: string) => `Press ${key} again to exit`,
	// Under a message that is waiting for the running turn to end.
	queued: 'Queued · ↑ to edit',
	interrupt: 'esc to interrupt',
	threadsHint: '← for threads',
	// The spinner while the agent works, and the line when it finishes. Tapirs
	// forage, wallow and swim with their snouts up like snorkels. The past
	// tense is read as "Wallowed for 3m 12s", so every pair has to make sense
	// that way, and none may sound like a failure ("Crashed", "Flopped") or
	// like the sidebar's Kicked and Settled. Each is one word, as Claude Code's
	// are, and something a tapir really does, rather than a person
	// ("Promenading") or another animal ("Skulking").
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
		['Tapiring', 'Tapired'],
		// For Shifty, the tapir on the new-thread screen.
		['Shifting', 'Shifted'],
		// In the mud, where a tapir cools off and gets rid of ticks.
		['Squelching', 'Squelched'], ['Squishing', 'Squished'], ['Squidging', 'Squidged'], ['Squooshing', 'Squooshed'],
		['Smooshing', 'Smooshed'], ['Mudlarking', 'Mudlarked'], ['Mudding', 'Mudded'], ['Rolling', 'Rolled'],
		['Soaking', 'Soaked'], ['Marinating', 'Marinated'], ['Basking', 'Basked'], ['Sunbathing', 'Sunbathed'],
		['Bathing', 'Bathed'],
		// In the river, where a tapir walks along the bottom, hides from jaguars
		// with only its snout showing, and bolts into the water when startled.
		['Swimming', 'Swam'], ['Periscoping', 'Periscoped'], ['Submarining', 'Submarined'], ['Riverwalking', 'Riverwalked'],
		['Splashing', 'Splashed'], ['Sploshing', 'Sploshed'], ['Splooshing', 'Splooshed'], ['Plopping', 'Plopped'],
		['Bellyflopping', 'Bellyflopped'], ['Dipping', 'Dipped'], ['Dunking', 'Dunked'], ['Diving', 'Dived'],
		['Surfacing', 'Surfaced'], ['Submerging', 'Submerged'], ['Bobbing', 'Bobbed'], ['Floating', 'Floated'],
		['Drifting', 'Drifted'], ['Dripping', 'Dripped'], ['Puddling', 'Puddled'], ['Frolicking', 'Frolicked'],
		['Burbling', 'Burbled'], ['Gurgling', 'Gurgled'], ['Bubbling', 'Bubbled'], ['Lurking', 'Lurked'],
		// Eating, which is most of what a tapir does: leaves, twigs, fruit and
		// water plants, pulled in with the snout.
		['Chomping', 'Chomped'], ['Champing', 'Champed'], ['Chewing', 'Chewed'], ['Crunching', 'Crunched'],
		['Nibbling', 'Nibbled'], ['Nomming', 'Nommed'], ['Noshing', 'Noshed'], ['Snacking', 'Snacked'],
		['Gobbling', 'Gobbled'], ['Guzzling', 'Guzzled'], ['Gorging', 'Gorged'], ['Feasting', 'Feasted'],
		['Hoovering', 'Hoovered'], ['Snarfing', 'Snarfed'], ['Slurping', 'Slurped'], ['Gulping', 'Gulped'],
		['Glugging', 'Glugged'], ['Slobbering', 'Slobbered'], ['Leafing', 'Leafed'], ['Twigging', 'Twigged'],
		['Defoliating', 'Defoliated'], ['Pruning', 'Pruned'], ['Mulching', 'Mulched'],
		// Looking for food. Tapirs spread so many seeds in their dung that they
		// are called the gardeners of the forest.
		['Grubbing', 'Grubbed'], ['Scrounging', 'Scrounged'], ['Fossicking', 'Fossicked'], ['Gardening', 'Gardened'],
		['Reforesting', 'Reforested'], ['Rewilding', 'Rewilded'],
		// The snout, which grips like a hand, and the lip curl a tapir pulls to
		// smell something properly (the flehmen response).
		['Sniffing', 'Sniffed'], ['Whiffling', 'Whiffled'], ['Whuffling', 'Whuffled'], ['Snorfling', 'Snorfled'],
		['Schnozzling', 'Schnozzled'], ['Snouting', 'Snouted'], ['Proboscising', 'Proboscised'], ['Flehmening', 'Flehmened'],
		['Booping', 'Booped'], ['Nuzzling', 'Nuzzled'], ['Nosing', 'Nosed'], ['Rootling', 'Rootled'],
		['Wiggling', 'Wiggled'], ['Waggling', 'Waggled'], ['Twiddling', 'Twiddled'], ['Twitching', 'Twitched'],
		// Tapirs talk to each other in whistles and squeaks.
		['Whistling', 'Whistled'], ['Squeaking', 'Squeaked'], ['Squealing', 'Squealed'], ['Chirping', 'Chirped'],
		['Chuffing', 'Chuffed'], ['Harrumphing', 'Harrumphed'], ['Grumbling', 'Grumbled'], ['Snoring', 'Snored'],
		// Resting through the day in a thicket, where a striped calf passes for
		// dappled light, and toppling over sideways to have a belly scratched.
		['Napping', 'Napped'], ['Dozing', 'Dozed'], ['Snoozing', 'Snoozed'], ['Kipping', 'Kipped'],
		['Drowsing', 'Drowsed'], ['Slumbering', 'Slumbered'], ['Resting', 'Rested'], ['Yawning', 'Yawned'],
		['Stretching', 'Stretched'], ['Lolling', 'Lolled'], ['Lounging', 'Lounged'], ['Loafing', 'Loafed'],
		['Lazing', 'Lazed'], ['Vegging', 'Vegged'], ['Sprawling', 'Sprawled'], ['Flumping', 'Flumped'],
		['Nestling', 'Nestled'], ['Hunkering', 'Hunkered'], ['Hiding', 'Hid'], ['Camouflaging', 'Camouflaged'],
		['Scratching', 'Scratched'],
		// Getting about at a tapir's pace, on hooves, like its cousins the horse and rhino.
		['Plodding', 'Plodded'], ['Lumbering', 'Lumbered'], ['Shambling', 'Shambled'], ['Shuffling', 'Shuffled'],
		['Clomping', 'Clomped'], ['Clopping', 'Clopped'], ['Stomping', 'Stomped'], ['Tromping', 'Tromped'],
		['Tramping', 'Tramped'], ['Thudding', 'Thudded'], ['Trudging', 'Trudged'], ['Slogging', 'Slogged'],
		['Toddling', 'Toddled'], ['Waddling', 'Waddled'], ['Swaying', 'Swayed'], ['Bumbling', 'Bumbled'],
		['Rustling', 'Rustled'], ['Wriggling', 'Wriggled'], ['Meandering', 'Meandered'], ['Wandering', 'Wandered'],
		['Roaming', 'Roamed'], ['Ungulating', 'Ungulated'],
		// Getting about in a hurry. A startled tapir bolts headlong through the
		// undergrowth, leaving tunnels in it, and can climb a steep riverbank.
		['Trotting', 'Trotted'], ['Cantering', 'Cantered'], ['Galloping', 'Galloped'], ['Lolloping', 'Lolloped'],
		['Galumphing', 'Galumphed'], ['Hoofing', 'Hoofed'], ['Bolting', 'Bolted'], ['Hightailing', 'Hightailed'],
		['Barrelling', 'Barrelled'], ['Barging', 'Barged'], ['Bulldozing', 'Bulldozed'], ['Ploughing', 'Ploughed'],
		['Bushwhacking', 'Bushwhacked'], ['Bushbashing', 'Bushbashed'], ['Trailblazing', 'Trailblazed'], ['Tunnelling', 'Tunnelled'],
		['Scrambling', 'Scrambled'], ['Clambering', 'Clambered'],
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
		// When a kicked thread comes back.
		back: (at: string) => `till ${at}`,
		// When a working thread's agent expects to finish.
		finish: (at: string) => `till ${at}`,
		focusHint: `↑↓ move between threads · ${M}+s settle · ${M}+k kick · ${M}+n new · → back to typing · ${M}+b hide`,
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
		kicked: (title: string, at: string | null) => (at === null ? `Kicked "${title}" · ${M}+shift+k to set when it comes back` : `Kicked "${title}" until ${at}`),
		unkicked: (title: string) => `Brought "${title}" back from Kicked`,
		kickSettled: (title: string) => `"${title}" is settled, so unsettle it before kicking it`,
		// What T3 won't put a thread away with.
		kickApproval: (title: string) => `"${title}" is waiting for your approval, so answer that before kicking it`,
		kickGuest: (title: string) => `"${title}" has a guest’s message to send or dismiss, so do that before kicking it`,
		kickQueued: (title: string) => `"${title}" still has a message of yours queued, so kick it once the agent has that`,
		settled: (title: string) => `Settled "${title}"`,
		interrupted: 'Interrupted the agent',
		stopped: 'Stopped the agent and the tasks it delegated',
		unsettled: 'Back in Needs attention',
		renamed: (title: string) => `Renamed to "${title}"`,
		forked: 'Forked; this is the new thread, and the original is unchanged',
		renameHow: 'Type the new title after /rename and press Enter',
		btwHow: 'Type your question after /btw and press Enter',
		expanded: 'Showing full tool output',
		folded: 'Folding tool output',
		draftKept: 'Kept what you typed as a New Thread draft in Needs attention',
	},
	// A click on a link in the conversation.
	links: {
		opened: (name: string) => `Opened ${name}`,
		openedCopy: (name: string, machine: string) => `Opened a copy of ${name} fetched from ${machine}`,
		openedUrl: (url: string) => `Opened ${url} in your browser`,
	},
	// The right-click menu (ContextMenu.tsx): its headings, its items, and
	// what is said once an item has done its job.
	menu: {
		open: 'Open',
		openInBrowser: 'Open in your browser',
		openCopy: 'Open a copy here',
		saveToDownloads: 'Save to Downloads',
		reveal: process.platform === 'darwin' ? 'Show in Finder' : 'Show in the file manager',
		edit: (line: number | null) => (line ? `Edit at line ${line} in the terminal` : 'Edit in the terminal'),
		copy: 'Copy',
		copyPath: 'Copy path',
		copyAddress: 'Copy address',
		copyLink: 'Copy link',
		copyImage: 'Copy image',
		copyCode: 'Copy code',
		quote: 'Quote in your message',
		settle: 'Settle',
		unsettle: 'Unsettle',
		kick: 'Kick',
		unkick: 'Unkick',
		kickUntil: 'Kick until…',
		onMachine: (name: string, machine: string) => `${name} on ${machine}`,
		threadLink: 'Link to a thread',
		selection: 'Selected text',
		codeBlock: 'Code block',
		path: 'the path',
		address: 'the address',
		link: 'the link',
		code: 'the code',
		copied: (what: string) => `Copied ${what}`,
		saved: (name: string, file: string) => `Saved ${name} as ${file.replace(homedir(), '~')}`,
		// Said by the shell after "EDITOR:" when $EDITOR isn't set; it goes
		// inside ${EDITOR:?…}, so it holds no braces, quotes or dollars.
		noEditor: 'is not set, so there is no editor to open the file in',
	},
	connection: {
		connecting: 'Connecting to T3…',
		starting: 'Starting the thread…',
		failed: (detail: string) => `T3: ${detail}`,
		reconnecting: (machine: string) => `Reconnecting to ${machine}…`,
		// Under the header of a thread whose conversation hasn't arrived yet.
		loading: 'Loading this thread…',
		syncing: (machine: string) => `Syncing this thread from ${machine}…`,
		// After a restart, until the thread you had open is listed. `machines`
		// are the ones not yet listed, empty before T3 has named them.
		reopening: (machines: string[]) =>
			machines.length ? `Syncing with ${machines.length > 1 ? `${machines.slice(0, -1).join(', ')} and ${machines.at(-1)}` : machines[0]} to reopen your thread…` : 'Reopening your thread…',
		rereadFailed: (machine: string, detail: string) => `Couldn't refresh this thread from ${machine} (${detail}); trying again`,
		empty: `There are no threads yet; press ${M}+n to start one.`,
	},
	// Choosing when a kicked thread comes back (see kick.ts).
	kick: {
		title: 'Kick until…',
		search: 'Or type a time: 3pm, fri 9:30, 2 jan, 45 min…',
		hour: 'In 1 hour',
		hours: 'In 3 hours',
		evening: 'This evening',
		tomorrow: 'Tomorrow morning',
		monday: 'Monday morning',
		forGood: 'Until I bring it back',
		forGoodHint: 'or it asks you something new, needs an approval or fails, as with the others',
		typed: (at: string) => `Until ${at}`,
		unread: 'No time in that yet',
		passed: 'That time has passed',
		footer: '↑↓ to choose · Enter to kick · Esc to cancel',
	},
	// The search screen: titles, projects and machines as you type, and the
	// messages themselves from two letters on.
	search: {
		title: 'Search',
		placeholder: 'Search threads by title, project, machine or message…',
		footer: `Type to search · ↑↓ to choose · Enter to open · ${M}+k to kick (+shift: until a time) · ${M}+s to settle · Esc to close`,
		searching: 'Searching messages…',
		none: 'No threads match',
		inMessages: 'In messages',
	},
	// What you see after sending a message to a thread in Needs attention, in
	// place of the thread at work (see AllDone.tsx).
	done: {
		heading: 'All done here',
		// What Shifty says in lights beside him when nothing needs you.
		shifty: 'Orphiny',
		// Under the heading: where the thread is now, which can change while the page is open.
		now: {
			working: (title: string) => `“${title}” is at work and carries on without you.`,
			kicked: (title: string, at: string | null) => (at === null ? `“${title}” is kicked until it asks you something or you bring it back.` : `“${title}” is kicked until ${at}, unless it asks you something sooner.`),
			settled: (title: string) => `“${title}” is settled and put away.`,
			attention: (title: string) => `“${title}” needs you again.`,
		},
		// The heading over closing the lid and a new thread, under the threads.
		otherwise: 'Otherwise',
		newThread: 'Start a new thread',
		newThreadKey: `${M}+n`,
		// With nothing in Needs attention, in a box above the list, beside a laptop closing its lid.
		lidFree: 'It is now time to close the lid',
		// With threads waiting, closing the lid is one of the choices in the list.
		lid: 'Close the lid and come back to these later',
		footer: `↑↓ to choose · Enter to open · ${M}+n for a new thread · Esc to go back to it`,
	},
	// ${M}+shift+f: finding text in the conversation on screen, in place of the input.
	find: {
		title: 'Find in this thread',
		placeholder: 'Type what to find…',
		footer: 'Enter or ↑ for the one above · ↓ for the one below · Esc to close',
		count: (at: number, n: number) => `${at} of ${n}`,
		none: 'No matches',
		// Folded tool output is searched only as far as it is drawn.
		noneFolded: 'No matches; ctrl+o shows tool output in full to search that too',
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
		machine: `${M}+e machine`,
		project: `${M}+p project`,
		worktree: [`${M}+w for the project folder`, `${M}+w for a new worktree`],
		// On No project, where the key is listed but can't be used.
		worktreeNone: `${M}+w worktree (needs a project)`,
		noWorktree: `No project isn’t a git repo, so it can’t have a worktree; ${M}+p picks a project`,
		model: `${M}+m model and effort`,
		mode: 'shift+tab to change permissions',
		back: 'esc esc to go back',
		// A key of the new-thread screen's, pressed in a thread, and a thread's key pressed there.
		onlyThere: (key: string) => `${M}+${key} is for the new-thread screen, which ${M}+n opens`,
		notStarted: {kick: 'This thread hasn’t started yet, so there is nothing to kick', settle: 'This thread hasn’t started yet, so there is nothing to settle', terminal: 'This thread hasn’t started yet, so it has no terminal'},
		noProject: `T3 has no projects yet; press ${M}+p to create one`,
		// Shown while the default machine (see /settings) isn't connected.
		waiting: (machine: string | null) => (machine ? `Waiting for ${machine}, your default machine, to connect… ${M}+e picks another machine` : 'Waiting for T3 to list your machines, your default machine among them…'),
		// When the default can't be used, so the thread starts where you worked last.
		missed: {
			unlinked: 'Your default machine isn’t linked to this one, so this thread starts where you worked last',
			gone: (machine: string) => `Your default project has gone from ${machine}, so this thread starts where you worked last`,
			failed: (machine: string, why: string) => `T3 couldn’t make No project on ${machine} (${why.replace(/\.$/, '')}), so this thread starts where you worked last`,
			model: (model: string, machine: string, reason: 'missing' | 'signedOut' | 'quota' | 'unavailable', instead: string) => {
				const why = {
					missing: `T3 on ${machine} doesn’t offer your default model (${model})`,
					signedOut: `You’re signed out of the agent for ${model} on ${machine}`,
					quota: `${model} is out of quota on ${machine}`,
					unavailable: `${model} is unavailable on ${machine}`,
				};
				return `${why[reason]}, so this thread uses ${instead}`;
			},
		},
		// A machine connected without having said yet which models it offers.
		waitingModels: (machine: string) => `Waiting for ${machine} to say which models it offers…`,
		noModelsYet: (machine: string) => `${machine} hasn’t said which models it offers yet, so try again in a moment`,
		noModels: (machine: string) => `No model is available on ${machine} to start a thread`,
		modelNotThere: (model: string, machine: string, instead: string) => `T3 on ${machine} doesn’t offer ${model}, so this thread uses ${instead}`,
	},
	// /settings: where new threads start, and the mode and model they start with.
	settings: {
		title: 'Settings',
		subtitle: (file: string) => `Model priorities and defaults are saved in ${file}.`,
		machine: 'Default machine',
		project: 'Default project',
		mode: 'Default mode',
		modelRow: (index: number) => (index === 0 ? 'Default model' : `Fallback ${index}`),
		addModel: '+ Add fallback',
		orderFooter: '↑↓ choose · ←/→ reorder · Enter edit · d remove · Esc close',
		duplicate: 'That model and effort are already in the list',
		lastModel: 'Last used model',
		lastModelHint: 'the model and effort of the thread you were in',
		unknownModel: (model: string) => `${model}, which T3 here doesn’t offer`,
		modelSubtitle: 'Choose the model and effort new threads start with.',
		modelFooter: '↑↓ to choose · ←/→ for effort · Enter to select · r to refresh models · Esc to go back',
		lastMode: 'Last used mode',
		lastModeHint: 'the permission mode of the thread you were in, or of the one you worked in last',
		modeSubtitle: 'Choose the permission mode new threads start in.',
		modes: {auto: 'Auto', 'approval-required': 'Manual', 'auto-accept-edits': 'Accept edits', plan: 'Plan', 'full-access': 'Bypass permissions'} as Record<string, string>,
		lastMachine: 'Last used machine',
		lastMachineHint: 'the machine of the thread you were in, or of the one you worked in last',
		lastProject: 'Last opened project',
		lastProjectHint: (machine: string | null) => (machine ? `the project you opened last on ${machine}` : 'the project of the thread you were in, or of the one you worked in last'),
		notConnected: 'not connected',
		unlinkedMachine: 'a machine that isn’t linked to this one',
		unknownProject: (machine: string, connected: boolean) => (connected ? `a project that is no longer in T3 on ${machine}` : `a project on ${machine}, which isn’t connected`),
		unlinkedProject: 'a project on a machine that isn’t linked to this one',
		footer: '↑↓ to choose · Enter to change · Esc to close',
		machineTitle: 'Default machine',
		machineSubtitle: 'Choose the machine new threads start on.',
		projectTitle: 'Default project',
		projectSubtitle: (machine: string | null) => (machine ? `Choose the project new threads start in on ${machine}.` : 'Choose the project new threads start in.'),
		search: 'Search projects…',
		needMachine: 'Choose a default machine to make one of its projects the default',
		offline: (machine: string) => `${machine} isn’t connected, so its projects can’t be listed`,
		pickFooter: 'Enter to select · Esc to go back',
	},
	// ${M}+p: which project the new thread is for, among one machine's.
	project: {
		title: 'Project',
		subtitle: (machine: string) => `Choose the project for the new thread on ${machine} (${M}+e to pick another machine).`,
		search: 'Search projects…',
		noProject: 'No project',
		noProjectHint: 'T3’s scratch folder, outside any git repo',
		newProject: 'New project…',
		newProjectHint: (machine: string) => `a new folder and git repo in ~/git on ${machine}`,
		github: 'Import from GitHub…',
		githubHint: (machine: string) => `clone a repo from GitHub into ~/git on ${machine}`,
		// A repo in ~/git that T3 has no project for; it becomes one when you choose it.
		found: (path: string) => `${path} · not in T3 yet`,
		looking: (machine: string) => `Looking in ~/git on ${machine}…`,
		lookFailed: (machine: string, error: string) => `Couldn’t look in ~/git on ${machine}: ${error}`,
		footer: 'Type to filter · Enter to select · Esc to cancel',
	},
	// ${M}+e: which machine the new thread is for, then which of its projects.
	machine: {
		title: 'Machine',
		subtitle: 'Choose the machine for the new thread, and then one of its projects.',
		detail: (local: boolean, projects: number) => `${local ? 'the machine t3tui runs on, with ' : ''}${plural(projects, 'project')} in T3`,
		// When t3tui has lost every machine, this one included.
		none: 'No machine is connected to T3 right now.',
		footer: '↑↓ to choose · Enter to see its projects · Esc to cancel',
	},
	slash: {
		// t3tui's own commands. Anything else starting with / goes to the agent,
		// which runs its own commands and skills (listed under these).
		commands: [
			{name: '/btw', description: 'Ask a side question while the agent keeps working (/btw your question)'},
			{name: '/clear', description: 'Start a new thread, as /new does'},
			{name: '/compact', description: 'Compact the conversation, or compact it and then send a message: /compact your message, or /compact /continue'},
			{name: '/continue', description: 'Carry on a turn that was stopped or failed, from where it was cut off'},
			{name: '/effort', description: 'Set the effort level for this thread, or name one: /effort high'},
			{name: '/exit', description: 'Quit t3tui'},
			{name: '/feedback', description: 'Send feedback about this thread to Anthropic using Claude Code’s form in the terminal'},
			{name: '/force-settle', description: `Settle this thread without checking whether it is finished (${M}+s twice)`},
			{name: '/fork', description: 'Fork this thread into a new one that carries on from here'},
			{name: '/help', description: 'Show the shortcuts'},
			{name: '/login', description: `See each agent’s sign-in on every machine, and sign in or out there (${M}+l)`},
			{name: '/model', description: `Switch the model or effort for this thread (${M}+m), or name one: /model opus, /model neon, /model sol high`},
			{name: '/move', description: 'Move this thread to another machine, with its conversation and uncommitted work'},
			{name: '/new', description: `Start a new thread (${M}+n), with its message if you type one: /new fix the login bug`},
			{name: '/rename', description: 'Rename this thread (/rename New title)'},
			{name: '/kick', description: `Move to Kicked until it asks you something or you bring it back (${M}+k)`},
			{name: '/kick-until', description: `Move to Kicked until a time you choose (${M}+shift+k)`},
			{name: '/resume', description: `Search for another thread and open it (${M === 'cmd' ? 'cmd+f' : 'opt+f on empty input'})`},
			{name: '/rewind', description: 'Go back to an earlier message (esc esc)'},
			{name: '/settings', description: 'Choose the machine, project, mode and model new threads start with'},
			{name: '/settle', description: `Mark this thread as settled (${M}+s)`},
			{name: '/stop', description: 'Stop the agent and every task it delegated'},
			{name: '/terminal', description: `Show, focus or hide the terminal (${M}+t)`},
			{name: '/unkick', description: `Bring this thread back from Kicked (${M}+k)`},
			{name: '/update', description: 'Update t3tui and restart'},
			{name: '/unsettle', description: `Bring a settled thread back to Needs attention (${M}+s)`},
			{name: '/usage', description: `Show usage across every machine and limit (${M}+u)`},
		],
	},
	// The self-updater (src/update): the note that stays at the bottom of the
	// screen while a newer build exists, and what /update says as it works.
	update: {
		note: 'Update available: type /update',
		current: 't3tui is up to date',
		devBuild: 'Self-update is disabled in dev builds',
		checking: 'Checking for updates…',
		downloading: (received: number, total: number | null) => `Downloading update… ${total ? `${Math.floor((received / total) * 100)}%` : `${Math.round(received / 1e6)} MB`}`,
		verifying: 'Verifying signature…',
		installing: 'Installing update…',
		restarting: 'Restarting t3tui…',
		failed: (reason: string) => `Update failed: ${reason}`,
		// The update is in and running; what it left behind could not be removed.
		leftover: (reason: string) => `Updated, but the previous copy could not be removed: ${reason}`,
	},
	// Asked as t3tui starts while the nightly update is neither installed nor declined.
	nightly: {
		title: 'Keep t3tui and T3 Code up to date every night?',
		body: "At 03:00 each night, a scheduled job will run `t3tui update` to update t3tui, this machine's T3 Code and the agents T3 runs (Codex, Claude Code and Antigravity). If a turn is still running when T3 needs to restart, it will wait for up to 90 minutes before restarting anyway.",
		install: 'Yes, update every night',
		decline: "No, and don't ask again",
		footer: '↑↓ to choose · Enter to confirm · Esc to decide next time',
		installed: 'Nightly updates are on; `t3tui update` will run at 03:00 every night',
		declined: 'You won’t be asked again; to turn nightly updates on later, run `t3tui update --install-schedule`',
	},
	// /continue, when there is no stopped or failed turn to carry on.
	continueThread: {
		nothing: "This thread's last turn wasn't stopped and didn't fail, so there is nothing to continue",
		cantResume: "This thread's agent can't pick up a stopped turn where it left off, so send it a message to carry on",
		unheard: 'The last turn failed before your message reached the agent, so send the message again',
		waiting: 'The agent is waiting on an answer from you, so answer it before continuing',
	},
	compact: {
		newThread: 'A new thread has nothing to compact, so send the message without /compact',
		cantFollow: (name: string) => `${name} can't follow /compact; only a message or /continue can`,
	},
	// /feedback opens Claude Code's own feedback form on a copy of the thread's
	// Claude session, in the terminal on the thread's machine.
	feedback: {
		opened: 'Claude Code’s feedback form is open in the terminal; when you’re done, press ctrl+c twice to close it',
	},
	// Settling checks first whether the thread's work is finished (finished.ts).
	settleCheck: {
		settlingTitle: 'Settling this thread',
		settling: 'Settling it in T3',
		title: "This thread isn't finished. Are you sure you want to settle it?",
		unknownTitle: "t3tui couldn't tell whether this thread is finished. Are you sure you want to settle it?",
		working: 'Its agent is still at work.',
		writing: 'The page for its last turn is still being written.',
		noPage: 'It has no page for its last turn, which failed or was stopped.',
		keep: 'No, leave it as it is',
		settle: 'Yes, settle it',
		footer: `↑↓ to choose · Enter to confirm · Esc to leave it as it is · ${M}+s to settle it`,
	},
	rewind: {
		title: 'Rewind',
		subtitle: (worktree: boolean) =>
			worktree
				? 'Move files and the conversation back to just before a message; that message returns to the input.'
				: 'Move the conversation back to just before a message; that message returns to the input. Files in the project folder stay as they are.',
		footer: 'Enter to rewind · Esc to cancel',
		none: 'There are no earlier messages in this thread.',
		done: (restoredFiles: boolean) =>
			restoredFiles
				? 'Rewound the files and the conversation; edit the message and press Enter to send it again'
				: 'Rewound the conversation and left the files as they are; edit the message and press Enter to send it again',
	},
	approval: {
		// Titles by the kind of request T3 reports.
		titles: {command: 'Bash command', 'file-change': 'Edit file', 'file-read': 'Read file', 'mcp-elicitation': 'Tool input', permission: 'Permission request'} as Record<string, string>,
		titleOther: 'Permission request',
		question: 'Do you want to proceed?',
		// T3's own choices, in Claude Code's words. A choice the agent names
		// itself keeps its own label.
		choices: {
			accept: 'Yes',
			acceptForSession: "Yes, and don't ask again this session",
			acceptAlways: "Yes, and don't ask again",
			decline: 'No, and tell the agent what to do differently',
			cancel: 'No, and stop the agent',
		} as Record<string, string>,
		// What you type under "No": sent with the decline where T3 takes it, and
		// otherwise as your next message once the request is declined.
		feedbackPlaceholder: 'Tell the agent what to do differently, or press Enter to decline',
		redirectPlaceholder: 'Type what the agent should do instead, or press Enter to decline',
		footer: 'Enter to select · ↑/↓ to navigate · Esc to cancel',
		footerTyping: 'Enter to send · ↑ to go back · Esc to cancel',
		// T3's own explanations for a request in full-access mode.
		whyAskRule: "Full access skips approvals, but an ask rule in the agent's own settings matches this action, so it still asks. Remove or narrow that rule to stop these prompts.",
		whyProviderCheck:
			"Full access skips approvals, but the agent still stops for a few safety checks of its own that no setting can skip, such as a delete whose path it can't verify. T3 Code can't turn these off, so check the request and approve it if it's what you expect.",
		cancelled: 'Stopped the agent; tell it what to do instead',
		// The agent's session has gone, so nothing can answer the request.
		ended: "This request can't be answered any more because the agent's session ended; send a message to carry on",
	},
	// A request shown in the thread that started the subagent it came from.
	fromSubagent: (title: string) => `From the subagent "${title}"`,
	// /btw: a side chat that answers in a box above the input (see Aside.tsx).
	// What a thread has for you: its page (src/pages), and what waits on you (src/desk).
	// A step of an agent's, over the page while it works.
	step: {
		searched: (what: string) => `Searched the web: ${what}`,
		changed: (file: string) => `Changed ${file}`,
		helper: (what: string) => (what ? `A helper: ${what}` : 'Started a helper'),
	},
	page: {
		// How a thread stands, on its page and in the thread list.
		ready: 'Ready to settle',
		forYou: (n: number) => `${n} for you`,
		until: (when: string) => `Not yet: ${when}`,
		later: 'Not yet',
		writing: 'Just finished',
		writingWhy: 'Its page comes in a few seconds.',
		settles: 'settles it',
		// Under what waits on you.
		done: 'done',
		typeBelow: 'type it below',
		passed: (n: number) => `${n === 1 ? 'One thing' : `${n} things`} it asked before you wrote`,
		// Over the answer.
		asked: (question: string) => `You asked: ${question}`,
		// The row that is recommended.
		picked: 'picked',
		// Over a page that isn't from the last turn.
		from: (when: string) => `The page from ${when}, until this turn ends:`,
		problem: (why: string) => `No page for the last turn: ${why}`,
		failed: (why: string) => `The last turn failed: ${why}`,
		// Why there is none at all, over the conversation.
		noWriter: (machine: string) => `No page: nothing writes them on ${machine} (run t3tui pages on there)`,
		stopped: (machine: string) => `No new pages: what writes them on ${machine} has stopped`,
		notYet: 'No page yet',
		notLogged: (why: string) => `What you do on the pages isn’t being logged: ${why}`,
		steps: (n: number) => (n === 1 ? '1 step' : `${n} steps`),
		// Over the conversation, with what a click shows instead.
		conversation: 'Conversation',
		live: '',
		thereSaid: 'where it said this',
		show: 'page',
		foldOutput: 'fold output',
		expandOutput: 'full output',
		hidden: 'Threads open on the conversation; the same key brings the pages back',
		shown: 'Threads open on their page',
	},
	// Beside a thread's page: what is to be done in it, what was tried, and what was done.
	log: {
		toDo: 'To do',
		done: 'Done',
		today: 'today',
		// The tries at making a figure better.
		now: 'now',
		from: (was: string) => `from ${was}`,
		goal: (n: string) => `goal ${n}`,
		noFigure: 'no figure',
		// What the agent put in the log, in the conversation.
		tried: (figure: string, name: string, value: string) => `${figure}: ${name}, ${value}`,
		states: {next: 'Next', doing: 'Doing', done: 'Done', dropped: 'Dropped'},
		job: (state: string, text: string) => `${state}: ${text}`,
		// Under a log of a thread that was too long to read whole.
		unread: (n: number) => (n === 1 ? 'One earlier turn isn’t in this log' : `${n} earlier turns aren’t in this log`),
	},
	desk: {
		needsYou: 'Needs you',
		// What speaks for and against what is asked, and what a Shifty with no argument says.
		sides: {for: 'For', against: 'Against'},
		sidesOf: (answer: string) => `For and against “${answer}”:`,
		noArgument: {for: 'I’ve got nothing.', against: 'For once, I’ve got nothing.'},
		// Your answers, each under the words it is to: the agent may have asked a long
		// way back.
		answers: (all: {question: string; answer: string}[]) => all.map(({question, answer}) => `> ${question}\n\n${answer}`).join('\n\n'),
		// What t3tui adds to the answers an agent offers: that a task is done, and that
		// something no longer matters.
		doneIt: 'Done',
		dismiss: 'Dismiss',
		// When the agent takes back what it asked, over its steps and in the conversation.
		withdrew: (because: string) => `Question withdrawn: ${because}`,
		withdrewYours: (because: string) => `It withdrew the question (${because}). What you had typed is in the input`,
		dismissHint: 'Takes it off the list. The agent hears of it with your next message.',
		dismissed: 'Dismissed; the agent hears of it with your next message',
		inTerminal: 'Put it in the terminal',
		inTerminalHint: (machine: string) => `Opens the terminal on ${machine} with the command typed in; you press Enter`,
		runThere: (machine: string) => `Run on ${machine}:`,
		putAway: 'Still on the page: click it, or opt+↓, to answer',
		waitingBelow: (n: number) => `${n === 1 ? 'A question is' : `${n} questions are`} waiting: click it, or opt+↓, to answer`,
		unanswerable: 'That question has been answered',
		copyText: 'Copy',
		showThere: 'Show in the conversation',
		fold: 'Fold',
		open: 'Open',
	},
	aside: {
		title: 'btw',
		close: 'esc to close',
		starting: 'Starting a side chat',
		// More of the answer than the box can show.
		more: (n: number) => `${n} more line${n === 1 ? '' : 's'} below, scroll to read`,
		// Said on a request the side chat waits on you for.
		from: 'From the side chat',
		stopped: 'Closed the side chat and stopped its answer',
		inSubagent: "A subagent's thread can't start a side chat, as in T3",
		inSideChat: "A side chat can't start a side chat of its own",
		unsupported: (machine: string) => `T3 on ${machine} is too old for side chats; update it to use /btw`,
		notShown: (machine: string) => `T3 on ${machine} made the side chat but has not reported it yet; try /btw again`,
	},
	// How many more requests wait behind the one on screen.
	moreWaiting: (n: number) => `${n} more waiting`,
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
		other: 'Type something',
		otherPlaceholder: 'Type your answer, or a note to go with the option you choose',
		of: (i: number, n: number) => `${i} of ${n}`,
		// The last tab, where the answers are read back before they are sent.
		submitTab: 'Submit',
		review: 'Review your answers',
		submit: 'Submit answers',
		notAnswered: 'not answered yet',
		forLater: 'Left for later',
		blank: '(left blank)',
		preview: 'Preview',
		// The footer is put together from these parts.
		footer: {
			select: 'Enter to select · ↑/↓ to navigate',
			toggle: 'Space or Enter to tick · ↑/↓ to navigate',
			tabs: '←/→ or Tab to switch questions',
			send: 'Enter to send',
			cancel: 'Esc to cancel',
			dismiss: 'Esc to dismiss',
			// For what waits under Needs you, which Esc leaves there.
			later: 'Esc to leave it for later',
		},
		cancelled: 'Interrupted the agent instead of answering',
		dismissed: 'Dismissed the question',
		ended: "The agent's session ended before you answered, so T3 can no longer pass on an answer; send a message to carry on",
	},
	// An agent asking to link its machine to another, so it can work there.
	link: {
		title: (target: string | null) => (target ? `Link ${target}` : 'Link a machine'),
		subtitle: "Agents here can then start, message and wait on threads there; you can revoke access in that machine's Sharing & access settings.",
		machine: 'Machine',
		accessStep: 'Access',
		linked: 'already linked',
		connected: 'connected',
		notConnected: 'needs a pairing code',
		another: 'Another address…',
		address: 'Address',
		addressPlaceholder: 'https://… (address of the machine to link)',
		code: 'Pairing code',
		codePlaceholder: 'A pairing code from that machine',
		// T3's own names and descriptions for each level of access.
		access: {
			'read-only': {name: 'Read only', hint: 'Read projects and threads; cannot start, message or change anything.'},
			'approval-required': {name: 'Supervised', hint: 'Ask before commands and file changes.'},
			'auto-accept-edits': {name: 'Auto-accept edits', hint: 'Auto-approve edits, ask before other actions.'},
			auto: {name: 'Auto', hint: 'Supported providers approve routine actions; others still ask.'},
			'full-access': {name: 'Full access', hint: 'Allow commands and edits without prompts.'},
		} as Record<string, {name: string; hint: string}>,
		loading: 'Looking for machines…',
		none: 'No other machines found; choose Another address…',
		footer: 'Enter to select · ↑/↓ to navigate · Esc to decline',
		footerAccess: 'Enter to link · ↑/↓ to navigate · ← to go back · Esc to decline',
		footerFields: 'Tab to switch fields · Enter to link · Esc to decline',
		linking: 'Linking…',
		done: (target: string) => `Linked ${target}`,
		reused: (target: string) => `Told the agent to use the existing link to ${target}`,
		declined: 'Told the agent you declined',
	},
	// A report for the T3 team that an agent wrote when you asked it to.
	report: {
		title: 'Send this feedback to the T3 team?',
		fields: {kind: 'Kind', subject: 'About', expected: 'Expected', actual: 'What happened', workaround: 'Workaround'} as Record<string, string>,
		outline: (turns: number) => `With an outline of the last ${turns === 1 ? 'turn' : `${turns} turns`} (no message text)`,
		send: 'Send it',
		sendWithConversation: 'Send it with the text of the conversation',
		decline: "Don't send it",
		footer: 'Enter to select · ↑/↓ to navigate · Esc to cancel',
		sent: 'Sent the report to the T3 team',
		declined: 'The report was not sent',
	},
	// A plan the agent proposed in plan mode, as Claude Code asks about it.
	plan: {
		title: 'Ready to code?',
		question: 'Would you like to proceed?',
		implement: 'Yes, implement it',
		keepPlanning: 'No, keep planning',
		more: (n: number) => `… +${n} more lines (the whole plan is in the conversation above)`,
		footer: 'Enter to select · ↑/↓ to navigate · Esc to keep planning',
		implementing: 'Left plan mode and asked the agent to carry out the plan',
		keptPlanning: 'Still in plan mode, so you can tell the agent what to change',
	},
	// A message a guest watching the thread suggested.
	guest: {
		title: (guest: string | null) => (guest ? `${guest} suggests a message` : 'Your guest suggests a message'),
		send: 'Send it to the agent',
		dismiss: 'Dismiss it',
		footer: 'Enter to select · ↑/↓ to navigate · Esc to decide later',
		sent: "Sent the guest's message to the agent",
		dismissed: "Dismissed the guest's message",
		later: "Left the guest's message for the next time you open this thread",
	},
	// Lines of the conversation for things other than messages and tools.
	items: {
		stopping: 'Stopping the agent…',
		verify: 'Verify your Google account',
		compacted: 'Conversation compacted',
		compactedTokens: (before: string, after: string) => `Conversation compacted from ${before} to ${after} tokens`,
		handoff: (model: string | null) => (model ? `Handed the conversation to ${model}` : 'Handed the conversation to another agent'),
		forked: 'Forked from another thread',
		threadCreated: (model: string) => `Started a thread with ${model}`,
		approved: 'Approved',
		approvedSession: 'Approved for this session',
		approvedAlways: 'Approved from now on',
		declined: 'Declined',
		stopped: 'Declined and stopped the agent',
		requestEnded: 'The request ended without an answer',
		answered: "You answered the agent's questions:",
		notAnswered: "The agent's questions went unanswered:",
		blank: '(left blank)',
		skipped: '(not answered)',
		secretSaved: (label: string) => `Gave the agent ${label}`,
		secretDeclined: (label: string) => `Declined to give the agent ${label}`,
		secretEnded: (label: string) => `The request for ${label} ended`,
		linked: (target: string | null, access: string | null) => `Linked ${target ?? 'a machine'}${access ? ` with ${access} access` : ''}`,
		linkFailed: (why: string | null) => (why ? `Couldn't link the machine: ${why}` : "Couldn't link the machine because the other side refused"),
		linkDeclined: 'Declined to link a machine',
		feedbackSent: 'Sent the feedback report to the T3 team',
		feedbackDeclined: 'Chose not to send the feedback report',
		unknown: (type: string) => `${type} (t3tui doesn't show this kind of item yet)`,
		open: {page: 'HTML page', image: 'Image', file: 'File', app: 'MCP app; its controls work only in T3 Code', link: 'Link'} as Record<string, string>,
		openHint: 'click to open',
		plan: 'Plan',
		planApproved: 'You approved the plan',
		// The whole output of a tool, read from T3 in the expanded view.
		outputLoading: 'Loading the full output…',
		outputFailed: (why: string) => `Couldn't load the full output (${why}), so you're seeing the shortened output from T3`,
		outputImage: (n: number) => `Image ${n}`,
		// Claude Code's word for the agent's reasoning.
		thinking: 'Thinking…',
		tasks: (done: number, total: number) => `Tasks: ${done} of ${total} done`,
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
		steps: (folder: string, repo: boolean) => [folder, 'a git repo on master', 'a first commit holding a README.md', 'a T3 project', ...(repo ? ['a private GitHub repo with that name, with the first commit pushed to it'] : [])],
		footer: 'Tab to switch field · ←/→ to change · Enter to create · Esc to cancel',
		created: (name: string) => `Created ${name}`,
	},
	github: {
		title: 'Import from GitHub',
		subtitle: (machine: string) => `Clones a repo into ~/git on ${machine} and makes it a T3 project, using the GitHub login of gh there.`,
		field: 'Repo',
		placeholder: 'owner/name, a repo of your own, or its GitHub address',
		footer: 'Enter to clone · Esc to cancel',
		// git's own stages, as T3 reports them.
		stages: {connecting: 'connecting', counting: 'counting objects', receiving: 'receiving objects', resolving: 'resolving deltas', checkout: 'checking out files'} as Record<string, string>,
		looking: (typed: string) => `Looking up ${typed} on GitHub…`,
		cloning: (repo: string, machine: string, stage: string | null, percent: number | null) => `Cloning ${repo} into ~/git on ${machine}${stage ? `: ${stage}${percent === null ? '' : ` ${percent}%`}` : '…'}`,
		cloned: (name: string, machine: string) => `Cloned ${name} into ~/git on ${machine}`,
	},
	// /move: moving a thread to another machine with its agent’s session.
	move: {
		title: 'Move thread',
		subtitle: (machine: string) =>
			`Moves this thread from ${machine} to a worktree in ~/git on another machine, with its work (uncommitted changes included), its agent’s session and T3’s record of it, so the agent there remembers everything it did here and the thread shows there as it does here. The original is archived once the thread has arrived.`,
		asking: 'Looking for the thread’s project on your other machines…',
		none: 'There is no other machine to move it to; link one with t3tui link.',
		into: (project: string) => `into ${project}`,
		pick: (n: number) => `${n} projects there have this repository, so Enter lets you choose one`,
		clone: (repo: string) => `clones ${repo} into ~/git there first, then moves the thread into it`,
		add: (path: string) => `makes ${path} there a T3 project first, then moves the thread into it`,
		footer: '↑↓ to choose · Enter to move it there · Esc to cancel',
		pickTitle: (machine: string) => `Project on ${machine}`,
		pickSubtitle: 'Each of these projects has the thread’s repository.',
		pickFooter: '↑↓ to choose · Enter to move it there · Esc to go back',
		// Why a machine can't be chosen.
		notConnected: (machine: string) => `t3tui isn’t connected to ${machine}`,
		noProject: (repo: string) => `no project there has ${repo}, and t3tui clones only from GitHub`,
		// Why the thread can't be moved at all.
		subagent: 'A subagent’s thread can’t be moved on its own; it goes with the thread that started it when that thread is moved',
		scratch: 'A No project thread can’t be moved, because a move carries the thread’s work as git history and No project’s folder isn’t a git repository',
		noRemote: (project: string) => `The thread’s project is found on the other machine by its git remote, and ${project} has none, so this thread can’t be moved`,
		noSession: 'This thread hasn’t started an agent session yet, so there is nothing to move; start it here instead',
		unsupported: (provider: string) =>
			`This thread’s agent is ${provider}, and only Claude Code and Codex threads can be moved so far, since t3tui doesn’t yet know how to carry ${provider}’s session`,
		busy: 'The agent is still working in this thread, and its session would go on changing after the move had copied it; stop it or wait, then move it',
		// While it moves (before the first step reports, then each step), and once it has.
		moving: (machine: string) => `Moving this thread to ${machine}…`,
		copying: (from: string, to: string) => `Copying the thread’s work and session from ${from} to ${to}…`,
		recording: (to: string) => `Copying T3’s record of the thread to ${to}…`,
		moved: (machine: string, from: string) => `This thread now runs on ${machine}, and the original on ${from} is archived`,
		unrecognised: (path: string, machine: string) => `T3 on ${machine} found no git remote it recognises in ${path}, so the thread wasn't moved into it`,
		otherRepo: (path: string, machine: string, found: string, wanted: string) => `${path} on ${machine} is ${found}, not ${wanted}, so the thread wasn't moved into it`,
		notShown: (machine: string) => `The thread is in T3’s records on ${machine} and the original here is archived, but T3 there didn’t show the thread; it should appear once t3tui reconnects to ${machine}`,
	},
	// The Usage view (⌘U, /usage). $ are API-equivalent: what the tokens would
	// cost at list price, since subscriptions aren't billed. "Points" are a
	// machine's part of a limit, in % of the whole limit.
	usage: {
		title: 'Usage',
		tabs: ['Summary', 'Machines', 'Projects', 'Spend', 'Models', 'Sources'],
		dollarsLong: 'API-equivalent spend at list prices',
		dollarsShort: 'API-equivalent $',
		readOn: (reader: string, time: string) => `read on ${reader} at ${time}`,
		readFailed: (error: string) => `Refresh failed · ${error}`,
		failedCount: (n: number) => `${plural(n, 'source')} unread`,
		failedTitle: (reader: string) => `Usage couldn’t be read on ${reader}`,
		noReaderTitle: 'Usage can’t be read',
		// Thrown by the backend when it picks the machine to read on.
		noReader: 'No T3 machine is up to read usage through: neither this machine’s T3 nor any linked machine’s is connected. Press r to try again once one is.',
		noLimits: 'No agent is reporting usage limits.',
		nothingUsedYet: 'nothing used yet',
		unused: 'unused',
		cantSplit: 'can’t be split',
		resetsIn: 'resets in ',
		today: 'today',
		days: (n: number) => `${n} days`,
		in7: ' in 7 days, ',
		in30: ' in 30 days',
		billedLong: 'Billed separately · ',
		billedShort: 'Billed, real money: ',
		billedTag: ' billed',
		ownLong: 't3tui itself, writing your pages · ',
		ownShort: 't3tui itself: ',
		failedLine: (names: string[]) => `≤ At most · missing ${names.join(', ')}`,
		unpriced: (models: {model: string; on: string[]}[]) => `Tokens only (unpriced) · ${models.map(m => `${m.model} (${m.on.join(', ')})`).join(', ')}`,
		unknownDays: 'History is only as long as each machine keeps its records, so days before they start are unknown rather than $0.',
		moreBelow: (n: number) => `↓ ${plural(n, 'more row')} · ↑/↓ to scroll`,
		moreAbove: '↑ more above · ↑/↓ to scroll',
		summary: {
			title: 'By machine',
			subtitle: 'Machine or app  ·  percentage points of each limit',
			subtitleShort: 'Machine or app  ·  percentage points',
			dollarColumn: '7 days',
			used: 'Used',
			rows: (from: number, to: number, n: number) => `  rows ${from}-${to} of ${n}`,
			noRows: 'Nothing used a limit or spent anything in the last 7 days.',
			window: 'Window',
			reset: 'Resets in',
			pace: '┃ Even pace',
			quiet: (none: string[], unknown: string[]) =>
				[none.length ? `Nothing used in the last 7 days on ${none.join(', ')}` : '', unknown.length ? `no records for all of the last 7 days on ${unknown.join(', ')}` : '']
					.filter(Boolean)
					.join('; ')
					.replace(/^n/, 'N'),
			unsplit: (names: string[]) => `No matching split for ${names.join(', ')} · see Sources`,
			unknownShare: '? Incomplete records prevent a reliable share',
			hidden: (n: number) => `${plural(n, 'unused limit')} omitted · see Sources`,
			unlogged: (names: string[]) => `No priced use recorded for ${names.join(', ')}`,
		},
		machine: {
			none: 'No machine or app has any records.',
			recordsFrom: (day: string) => `records from ${day}`,
			noRecords: 'no records',
			position: (n: number, of: number) => `${n} of ${of}`,
			shareTitle: 'Its share of each limit',
			shareSubtitle: '  its part in colour, others’ in grey',
			shareSubtitleShort: '  its part in colour',
			ofUsed: (pct: string) => ` of ${pct}`,
			noRecordsForWindow: 'no records for this window',
			noneOf: (pct: string) => `none of the ${pct} used`,
			// A project's, while a source that may hold some of it couldn't be read.
			noneRead: 'none on those read',
			unknownShare: (pct: string) => `its share of the ${pct} isn’t known, with records from partway through and a source missing`,
			notRead: 'no matching split',
			unusedFive: (names: string[]) => `Nothing to split in ${names.join(', ')}, with nothing used yet`,
			spend: 'Spend',
			modelsTitle: 'Its models, last 30 days',
			modelsSubtitle: '  API-equivalent $',
			models: 'Models ',
			more: (n: number) => `+${n} more`,
			moreModels: (n: number, usd: string) => `+${n} more, ${usd} between them`,
			noModels: 'No priced model use in the last 30 days.',
			tokensOnly: (models: string[]) => `${models.join(', ')}: tokens only, with no list price`,
			byDay: (n: number) => `Spend by day, last ${n} days`,
			byWeek: (n: number) => `Spend by week, last ${n} weeks`,
			chartSubtitle: '  stacked by agent, blank before its records start',
			chartSubtitleWeeks: '  stacked by agent in 7-day blocks ending today, blank before its records start',
			chartSubtitleShort: '  by agent, blank before records',
			nothing: 'Nothing used in this time.',
			onlyBilled: (usd: string) => `No API-equivalent use in this time; its ${usd} of billed use is real money, kept apart`,
		},
		projects: {
			title: 'By project',
			subtitle: 'Project  ·  percentage points across machines',
			subtitleShort: 'Project  ·  percentage points',
			// The rows that aren't a repo or a folder.
			kinds: {scratch: 'Scratch threads', temp: 'Temporary folders', own: 't3tui itself', unknown: 'Folders not known', none: 'No project recorded', unread: 'Folders not read'} as Record<'scratch' | 'temp' | 'own' | 'unknown' | 'none' | 'unread', string>,
			homeFolder: '~ (home folder)',
			// What a project's page says it is, after its name.
			about: {
				noRemote: 'a git repo with no remote known',
				folder: 'a folder in no git repo',
				thread: 'a T3 thread with no project',
				scratch: 'T3 threads with no project',
				temp: 'use in /tmp and the like, Claude Code’s scratchpads included',
				own: 'the pages of your threads, which it has Claude write after every turn',
				unknown: 'Claude Code’s use in folders whose logs don’t say which they are',
				none: (agents: string[]) => `use by ${agents.join(', ')} with no record of the folder it was in`,
				unread: (agents: string[], on: string[]) => `use by ${agents.join(', ')} on ${on.join(', ')}, where it couldn’t be split by folder`,
			},
			quiet: (n: number) => `${plural(n, 'other project')} inactive in the last 7 days`,
			noneLine: (what: string) => `Under No project recorded is ${what}`,
			failedLine: (names: string[]) => `~ Estimate · ≥ minimum · missing ${names.join(', ')}`,
			unreadLine: (name: string, agents: string[] | null, error: string) =>
				`≥ ${agents ? `${agents.join(' and ')} use on ${name}` : `The use on ${name}`} couldn’t be split by project, so it is under Folders not read and any project may have more: ${error}`,
			unknownShare: '? some of that project’s use can’t be told and a source is missing, so its share could be bigger or smaller',
			threadsSubtitle: '  a row per thread, each bar its points out of the whole limit',
			threadsSubtitleShort: '  points of each whole limit, by thread',
			noThreads: 'No scratch thread used anything in the last 7 days.',
			quietThreads: (n: number) => `${plural(n, 'other thread')} used nothing in the last 7 days`,
			machinesTitle: 'Its machines, last 30 days',
			machinesSubtitle: '  each one’s part of its API-equivalent $',
			machines: 'Machines ',
			noMachines: 'No priced use on any machine in the last 30 days.',
		},
		spend: {
			title: (by: 'days' | 'weeks' | 'months', n: number) => `By ${by.slice(0, -1)}, last ${n} ${by}`,
			subtitle: (by: 'days' | 'weeks' | 'months') => `  ${by === 'days' ? 'newest first' : by === 'weeks' ? '7-day blocks ending today, newest first' : 'calendar months, newest first'}, split by group`,
			soFar: ' so far',
			total: 'total',
			billed: 'billed',
			legend: (billed: boolean, hidden: string[]) =>
				`≥ some records start partway through, so the real figure is higher · — not known · · nothing used${billed ? ' · billed is real money, in no total' : ''}${hidden.length ? ` · also in the bars: ${hidden.join(', ')}` : ''}`,
		},
		models: {
			title: (days: number) => `Models, last ${days} days`,
			subtitle: '  ranked by API-equivalent $, coloured by the agent that ran them · ',
			subtitleShort: '  by API-equivalent $ · ',
			model: 'model',
			agent: 'agent',
			share: 'share',
			where: 'where',
			none: 'No priced model use in this time.',
			underCent: (some: boolean, n: number) => `${some ? ' and ' : ''}${n} under a cent`,
			more: (n: number, usd: string) => `and ${n} more, ${usd} between them`,
			billed: 'Billed, real money and not in the shares: ',
			late: (starts: string[]) => `Use before records start isn’t counted, and these start partway through: ${starts.join(', ')}`,
		},
		sources: {
			source: 'source',
			group: 'group',
			readWith: 'read with',
			status: 'status',
			from: 'records from',
			note: 'note',
			kind: {ccusage: 'ccusage', chad_llm: 'chad_llm’s record'} as Record<'ccusage' | 'chad_llm', string>,
			read: (seconds: number) => `read in ${seconds.toFixed(1)}s`,
			failed: 'couldn’t be read',
			foldersFailed: 'its use isn’t all split by project, as said below',
			noRecords: 'no records',
			apps: (n: number) => plural(n, 'app'),
			limit: 'limit',
			used: 'used',
			splitHow: 'split',
			noAccount: 'not one of the Claude, Codex or Antigravity accounts, so not split',
			noReset: 'T3 gives no reset time, so it can’t be placed in time or split',
			noLength: (label: string) => `T3 calls it “${label}”, which doesn’t say how long it is, so it can’t be split`,
			notRead: 'no matching split',
			counted: (from: string[], start: string) => `from ${from.join(' or ')} (reset ${start})`,
			fromReset: (start: string) => `from the reset, ${start}`,
			countedHow: 'ccusage counts in whole hours, so a split runs from the hour nearest the reset; chad_llm’s from the minute.',
			quiet: (names: string[]) => `Read, with no agent use on them: ${names.join(', ')}`,
			noLimit: (agents: string[]) => `Which account ${agents.join(', ')} ${agents.length === 1 ? 'draws' : 'draw'} on isn’t known, so that use counts toward no limit, though it is in every $`,
		},
		reading: {
			limits: 'Limits now',
			limitsSubtitle: '  ┃ Even pace',
			partial: 'Partial totals',
			refresh: (seconds: number) => `Refreshing… ${seconds}s`,
			waiting: (names: string[]) => `Still reading ${names.join(', ')}`,
			asking: (reader: string) => `Reading the sources file on ${reader}…`,
			progress: (reader: string, done: number | null, total: number | null, seconds: number) =>
				total === null ? `Reading on ${reader}… ${seconds}s` : `Reading on ${reader}, ${done} of ${plural(total, 'source')} checked… ${seconds}s`,
			sources: 'Sources',
			count: (done: number, n: number) => `  ${done} of ${n} checked`,
			state: {waiting: 'waiting', reading: 'reading', done: 'read', failed: 'failed'} as Record<'waiting' | 'reading' | 'done' | 'failed', string>,
		},
		keys: {
			close: 'close',
			stop: 'stop and close',
			tryAgain: 'try again',
			readAgain: 'refresh',
			choose: 'machine',
			open: 'open',
			another: 'another machine',
			chooseProject: 'project',
			openProject: 'open',
			anotherProject: 'another project',
			backToProjects: 'back',
			daysOrWeeks: 'days or weeks',
			back: 'back to the summary',
			periods: 'days, weeks or months',
			ranges: '7, 30, 90 or 365 days',
			scroll: 'scroll',
			tabs: 'tabs',
		},
	},
	model: {
		title: 'Select model',
		subtitle: 'Applies to this thread; models are grouped by service, with how much of each one’s limits you have used.',
		effort: (effort: string) => `${effort[0]!.toUpperCase()}${effort.slice(1)} effort ←/→ to adjust`,
		footer: 'Enter to save · r to refresh models · Esc to cancel',
		switched: (name: string) => `This thread now uses ${name}`,
		noUsage: 'no usage reported',
		// The row that shows an agent's older models, which T3 marks legacy.
		older: (count: number) => `${count} older model${count === 1 ? '' : 's'}, press Enter to show ${count === 1 ? 'it' : 'them'}`,
		// Under an agent with no models yet, after what T3 says about it.
		modelless: (message: string | null) => (message === null ? 'No models listed yet, so press r to load them' : `${message} Press r to load its models.`),
		refreshing: 'Asking each agent for its models again…',
		refreshed: 'Each agent has listed its models again',
		refreshFailed: (failures: string) => `Some agents couldn’t list their models again (${failures})`,
	},
	effort: {
		title: 'Effort',
		faster: 'Faster',
		smarter: 'Smarter',
		footer: '←/→ to adjust · Enter to save · Esc to cancel',
		set: (effort: string) => `Effort is now ${effort}`,
		none: (model: string) => `T3 offers no effort levels for ${model}`,
	},
	notify: {
		title: (project: string) => `${project} needs attention`,
		body: (title: string, reason: string) => `${title} (${reason})`,
		toast: (project: string, title: string, reason: string) => `${project}: "${title}" (${reason})`,
		// The reason, for a kicked thread whose time has come.
		back: 'back from Kicked',
	},
	pr: {
		checks: {pass: 'checks passed', fail: 'checks failing', pending: 'checks running', none: '', error: 'checks unavailable'},
		review: {approved: 'approved', changes: 'changes requested', waiting: 'awaiting review'},
		merged: 'merged',
	},
	// The Logins view (⌘L, /login): each agent's sign-in on every machine, and
	// signing in or out there. The wording of a sign-in follows T3's own
	// settings page.
	logins: {
		title: 'Logins',
		subtitle: 'Each agent’s sign-in on every machine, as that machine’s T3 last checked it',
		footer: '↑↓ to choose · Enter to sign in · x to sign out · Esc to close',
		thisMachine: 'this machine',
		notConnected: 'not connected, so its sign-ins aren’t known',
		connecting: 'connecting…',
		waiting: 'connected, waiting for its T3 to report its agents',
		noAgents: 'no agents switched on in T3',
		status: {authenticated: 'signed in', unauthenticated: 'signed out', unknown: 'not checked yet'},
		// The bottom line, while an agent on a connected machine is signed out.
		warning: (agent: string, machine: string) => `${agent} is signed out on ${machine} · ${M}+l`,
		warningMany: (n: number) => `${n} agents are signed out · ${M}+l`,
		// The bottom line, in the last week of a sign-in. Claude Code says a
		// sign-in ends within three days before the date it gives, so "by".
		ending: (agent: string, machine: string, day: string) => `${agent}’s sign-in on ${machine} runs out by ${day} · ${M}+l`,
		endingMany: (n: number, day: string) => `${n} sign-ins run out soon, the first by ${day} · ${M}+l`,
		runsOut: (day: string) => `runs out by ${day}`,
		endUnread: (why: string) => `couldn’t read when it runs out: ${why}`,
		cantSignIn: (agent: string, machine: string) => `T3 can’t sign ${agent} in from its window on ${machine}, so follow ${agent}’s own setup there`,
		cantSignOut: (agent: string) => `T3 can’t sign ${agent} out`,
		confirmSignOut: (agent: string, machine: string) => `Sign out of ${agent} on ${machine}? Threads running there that share this sign-in stop, and their history is kept. y signs out, any other key keeps it.`,
		signedOut: (agent: string, machine: string) => `Signed out of ${agent} on ${machine}`,
		flowTitle: (agent: string, machine: string) => `Sign in to ${agent} on ${machine}`,
		starting: 'Starting sign-in…',
		verifying: 'Checking your account…',
		waitingPage: 'Waiting for the sign-in to finish…',
		succeeded: 'Signed in.',
		failed: 'Sign-in failed.',
		cancelled: 'Sign-in cancelled.',
		openPage: 'Open this page and sign in:',
		consent: 'The page asks for your go-ahead before it opens, which opening it here gives.',
		// What the page ends with: Claude's shows a code, the others land on a
		// localhost address that only loads on the machine signing in.
		pasteCode: 'Code',
		pasteCodeHint: 'paste the code the page shows',
		pasteAddress: 'Address',
		pasteAddressHint: 'if the last page (on localhost) doesn’t load, paste its full address',
		deviceCode: (code: string) => `then enter the code ${code}`,
		elsewhere: (machine: string) => `This sign-in needs a step only T3 Code’s own window can show. Finish it in Settings › Providers on ${machine}, or press Esc to cancel it.`,
		flowFooter: {
			paste: 'Tab opens the page · ctrl+y copies its address · Enter finishes · Esc cancels',
			wait: 'Tab opens the page · ctrl+y copies its address · Esc cancels',
			// A form of fields, with or without a page beside it; Enter goes on
			// to the next field while there are more.
			form: (page: boolean, more: boolean) => [...(page ? ['Tab opens the page', 'ctrl+y copies its address'] : []), more ? 'Enter goes on to the next' : 'Enter finishes', 'Esc cancels'].join(' · '),
			busy: 'Esc cancels',
			done: 'Enter or Esc to go back',
			failed: 'Enter to try again · Esc to go back',
		},
		opened: 'Opened the sign-in page in your browser',
		copied: 'Copied the sign-in page’s address',
	},
	// Shown under the input when you press ? on an empty input, in Claude Code's three columns.
	help: [
		['/ for commands', 'esc esc to clear or rewind', '← for threads', `${M === 'cmd' ? 'shift' : 'opt'}+enter for newline`, 'ctrl+v to paste an image', 'ctrl+z to undo', ...(M === 'cmd' ? ['cmd+shift+z to redo'] : []), 'ctrl+c twice to quit', 'click a link or a thread to open it', 'opt+↑ and opt+↓ through the page'],
		['shift+tab to cycle modes', `${M}+j for the conversation, or back`, `${M}+shift+j for it in every thread`, 'ctrl+o to expand tool output', `${M}+shift+f to find in this thread`, ...(M === 'cmd' ? ['cmd+shift+v to paste in full'] : []), `${M}+n for a new thread`, `${M}+e for a new thread’s machine`, `${M}+p for a new thread’s project`, `${M}+w for its worktree or folder`, `${M}+m for model and effort`],
		[M === 'cmd' ? 'cmd+f to search threads' : 'opt+f on empty input to search', `${M}+b to show or hide threads`, `${M}+1 to ${M}+9 to open a thread`, `${M}+k to kick, ${M}+s to settle`, `${M}+shift+k to kick until a time`, `${M}+t for the terminal`, `${M}+shift+t for this machine’s terminal`, `${M}+u for usage, ${M}+l for logins`, 'wheel or pgup/pgdn to scroll', `drag to select, ${M}+c to copy`],
	],
};
