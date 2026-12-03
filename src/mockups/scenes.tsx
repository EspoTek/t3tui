import React from 'react';
import {Workspace} from './Workspace.tsx';
import {Dashboard} from './Dashboard.tsx';
import type {Grouping} from './Sidebar.tsx';
import type {StatusVariant} from './StatusLine.tsx';

type Size = {width: number; height: number};
export type Scene = {title: string; about: string; variants: string[]; render: (variant: number, size: Size) => React.ReactNode};

const groupings: Grouping[] = ['status', 'status-project', 'machine'];
const statusVariants: StatusVariant[] = ['inline', 'line', 'compact', 'script', 'live'];

export const scenes: Scene[] = [
	{
		title: 'Sidebar and thread, composer first',
		about: 'Claude Code habits: you are always typing, and everything else is a Ctrl chord or a slash command.',
		variants: ['finished turn'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" />,
	},
	{
		title: 'Sidebar and thread, modal navigation',
		about: 'Esc leaves the composer for a navigation mode where j and k move through threads; i or Enter goes back to typing.',
		variants: ['navigation mode'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="modal" initialThread="t1" />,
	},
	{
		title: 'Claude Code layout with a thread switcher',
		about: 'No sidebar; the conversation gets the full width and Ctrl+K brings up a filterable list of every thread.',
		variants: ['switcher open'],
		render: (_v, s) => <Workspace {...s} layout="full" focusModel="composer" initialThread="t1" initialOverlay="switcher" />,
	},
	{
		title: 'Dashboard by machine',
		about: 'A home screen with a column per machine; Enter opens a thread full screen and Esc on an empty composer comes back.',
		variants: ['dashboard'],
		render: (_v, s) => <Dashboard {...s} />,
	},
	{
		title: 'Sidebar sections and grouping',
		about: 'The same threads grouped three ways. Ctrl+S shelves the current thread so you can watch it move.',
		variants: ['by status', 'by status, then project', 'by machine'],
		render: (v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t2" grouping={groupings[v]} />,
	},
	{
		title: 'New thread (Ctrl+N)',
		about: 'Pick the project first, from every machine at once, then the model, effort and whether to use a worktree.',
		variants: ['project picker'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" initialOverlay="newThread" />,
	},
	{
		title: 'Agent asks for approval, or asks a question',
		about: 'The prompt takes the place of the composer, as in Claude Code. Answer with the arrows and Enter, or a number.',
		variants: ['approval', 'question'],
		render: (v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread={v === 0 ? 't2' : 't3'} />,
	},
	{
		title: 'Terminal pane (Ctrl+T)',
		about: "A T3 terminal in the thread's worktree on the thread's machine. Ctrl+T moves focus between it and the composer; exit closes it.",
		variants: ['bottom', 'right'],
		render: (v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" terminalOpen terminal={v === 0 ? 'bottom' : 'right'} />,
	},
	{
		title: 'Slash commands',
		about: "Claude Code's commands plus t3tui's own, such as /shelve. Tab completes, Enter runs, and most of them work here.",
		variants: ['menu open'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" initialComposer="/" />,
	},
	{
		title: 'Rewind (Esc Esc)',
		about: 'Double Esc on an empty composer lists your earlier messages; with text in the composer it clears it, and Ctrl+Z brings it back.',
		variants: ['rewind open'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" initialOverlay="rewind" />,
	},
	{
		title: 'Search every machine (Ctrl+F)',
		about: 'Searches titles, messages and tool output in every thread on every machine. Enter opens the thread.',
		variants: ['results'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" initialOverlay="search" searchQuery="retr" />,
	},
	{
		title: 'New project and the ~/git import',
		about: 'Creating a project on any machine, and the summary of importing every repo in ~/git on each machine.',
		variants: ['new project', 'import summary'],
		render: (v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" initialOverlay={v === 0 ? 'newProject' : 'import'} />,
	},
	{
		title: 'Statusline variants',
		about: 'The first variant is what we decided; the last one runs your real ~/.claude/statusline.sh on this fake thread.',
		variants: ['decided: Codex and agy on line 2', 'usage on its own line', 'compact', 'statusline.sh as it is today', 'live statusline.sh'],
		render: (v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" statusVariant={statusVariants[v]} />,
	},
	{
		title: 'PR and CI status, and the Needs-attention notification',
		about: 'Watch for a few seconds: a working thread finishes and moves up (with a bell), then PR #142 turns green.',
		variants: ['live demo'],
		render: (_v, s) => <Workspace {...s} layout="sidebar" focusModel="composer" initialThread="t1" demo="notify" />,
	},
];
