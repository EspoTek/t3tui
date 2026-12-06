import {existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import type {ModelChoice, Project} from '../ui/model.ts';
import type {Updater} from '../update/updater.ts';

// What t3tui carries across a restart into a new build (/update, or
// scripts/install.sh asking a running copy to restart): the thread that was
// open, every New Thread draft and everything typed and not sent. It is
// written to a file only you can read just before the restart, and the next
// start reads it once and deletes it. This is the one time unsent text
// touches the disk.

// A thread that exists only in t3tui until its first message creates it in T3.
export type Draft = {id: string; project: Project; model: ModelChoice; effort: string | null; worktree: boolean; mode: string};

export type Resume = {
	version: 1;
	currentId: string | null;
	openDraftId: string | null;
	drafts: Draft[];
	// The number the newest draft's id was made from, so new ids don't repeat.
	draftCount: number;
	// What was typed and not sent, by the id of the thread or draft it was typed in.
	typed: [string, string][];
};

export const saveResume = (file: string, resume: Resume) => {
	mkdirSync(dirname(file), {recursive: true, mode: 0o700});
	writeFileSync(file, JSON.stringify(resume), {mode: 0o600});
};

// What the previous copy left for this one, or null on an ordinary start.
export const takeResume = (file: string): Resume | null => {
	if (!existsSync(file)) return null;
	const text = readFileSync(file, 'utf8');
	unlinkSync(file);
	const resume = JSON.parse(text) as Resume;
	if (resume.version !== 1) throw new Error(`${file} was written by a t3tui this one can't read (version ${String(resume.version)})`);
	return resume;
};

// What only a release build has: the updater, and a way to start again as
// whatever is installed by then.
export type Release = {
	updater: Updater;
	// Saves `resume` for the next copy and restarts t3tui.
	restart: (resume: Resume) => void;
	// scripts/install.sh, having installed a newer build, asks every running
	// copy to restart (SIGUSR2). `fn` is called then; one listener at a time.
	onRestartAsked: (fn: () => void) => () => void;
};

// What the workspace is started with.
export type Session = {
	// What the previous copy left for this one, or null on an ordinary start.
	resume: Resume | null;
	// Null in a dev build, which never updates or restarts itself.
	release: Release | null;
};
