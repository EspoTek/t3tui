import {existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import type {ModelChoice, Project} from '../ui/model.ts';
import type {Updater} from '../update/updater.ts';

// What t3tui carries across a restart into a new build (/update, or
// scripts/install.sh asking a running copy to restart): the thread that was
// open, every New Thread draft and everything typed and not sent. It is
// written to a file only you can read just before the restart, and the next
// start reads it once and deletes it, before it does anything else. This is
// the one time unsent text touches the disk, and it can hold anything you
// typed, so a file that no start ever picked up is removed by a later one
// (sweepResumes).

// The only folder a resume file may be in. Each is named for the launcher
// that owns it: <its process id>.json (scripts/launcher.sh).
export const RESUME_DIR = join(homedir(), '.config/t3tui/resume');
const RESUME_NAME = /^([0-9]+)\.json$/;
// How long a resume file may wait for the copy it was written for. The app
// reopens within a few seconds of an update; this leaves room for a slow
// start and no more.
export const RESUME_KEPT_MS = 15 * 60_000;

// A thread that exists only in t3tui until its first message creates it in T3.
// Only drafts started with defaults follow the priority list when moved.
// Explicit picks, /clear and drafts from earlier builds keep their choice.
export type Draft = {id: string; project: Project; model: ModelChoice; effort: string | null; worktree: boolean; mode: string; autoModel?: true};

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

// ---- The shape of a resume file. Every field must be there and of its
// type: the file is t3tui's own, so anything else is a bug or a file that is
// not one, and it is said instead of being patched over with defaults.

type Check = (value: unknown) => boolean;
const string: Check = v => typeof v === 'string';
const boolean: Check = v => typeof v === 'boolean';
const number: Check = v => typeof v === 'number' && Number.isFinite(v);
const nullOr =
	(check: Check): Check =>
	v =>
		v === null || check(v);
const listOf =
	(check: Check): Check =>
	v =>
		Array.isArray(v) && v.every(check);
const oneOf =
	(...values: string[]): Check =>
	v =>
		typeof v === 'string' && values.includes(v);
// The first field of `value` that is missing or of the wrong type, as a path
// from `at`; null if every field passes.
const firstWrong = (value: unknown, fields: Record<string, Check | Record<string, Check>>, at: string): string | null => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return at;
	for (const [name, check] of Object.entries(fields)) {
		const field = (value as Record<string, unknown>)[name];
		const wrong = typeof check === 'function' ? (check(field) ? null : `${at}.${name}`) : firstWrong(field, check, `${at}.${name}`);
		if (wrong) return wrong;
	}
	return null;
};

const PROJECT: Record<keyof Project, Check> = {id: string, machineId: string, machineName: string, name: string, path: string, root: string, repo: nullOr(string), lastUsedAt: number, scratch: boolean, disabledProviders: v => v === undefined || listOf(string)(v)};
const MODEL: Record<keyof ModelChoice, Check> = {provider: oneOf('claude', 'codex', 'agy', 'other'), providerInstanceId: string, id: string, name: string, efforts: listOf(string), effortOption: nullOr(string)};
const DRAFT: Record<keyof Draft, Check | Record<string, Check>> = {id: string, project: PROJECT, model: MODEL, effort: nullOr(string), worktree: boolean, mode: string, autoModel: v => v === undefined || v === true};
const RESUME: Record<keyof Resume, Check> = {
	version: v => v === 1,
	currentId: nullOr(string),
	openDraftId: nullOr(string),
	drafts: Array.isArray,
	draftCount: number,
	typed: listOf(v => Array.isArray(v) && v.length === 2 && v.every(string)),
};

// The resume held in `text`, the contents of `file`. Throws on anything that
// is not exactly one.
export const parseResume = (text: string, file: string): Resume => {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (error) {
		throw new Error(`${file} is not a resume file: ${(error as Error).message}`, {cause: error});
	}
	let wrong = firstWrong(value, RESUME, 'resume');
	if (!wrong) for (const [i, draft] of (value as Resume).drafts.entries()) wrong ??= firstWrong(draft, DRAFT, `resume.drafts[${i}]`);
	if (wrong) throw new Error(`${file} is not a resume file this t3tui can read: ${wrong} is missing or not what it should be`);
	return value as Resume;
};

// ---- The files

// `file` in full, if it names a resume file in `dir`. Throws otherwise: the
// name comes from the environment, and the file it names is read and deleted.
export const requireResumeFile = (file: string, dir: string): string => {
	const full = resolve(file);
	if (dirname(full) !== dir || !RESUME_NAME.test(basename(full))) throw new Error(`T3TUI_RESUME names ${file}, which is not a resume file in ${dir}`);
	return full;
};

export const saveResume = (file: string, dir: string, resume: Resume) => {
	const full = requireResumeFile(file, dir);
	mkdirSync(dir, {recursive: true, mode: 0o700});
	writeFileSync(full, JSON.stringify(resume), {mode: 0o600});
};

// What the previous copy left for this one, or null on an ordinary start,
// when there is no file. The file is gone before its contents are looked at.
export const takeResume = (file: string, dir: string): Resume | null => {
	const full = requireResumeFile(file, dir);
	if (!existsSync(full)) return null;
	const text = readFileSync(full, 'utf8');
	unlinkSync(full);
	return parseResume(text, full);
};

// Removes the resume files in `dir` that nothing will pick up: those older
// than RESUME_KEPT_MS whose launcher is gone, left by a restart whose new
// copy never started (it failed first, or the app was opened by hand before
// it reopened itself). `own` is this start's file, which is never touched;
// `alive` says whether a process id is in use. Returns how many it removed.
export const sweepResumes = (dir: string, own: string | null, now: number, alive: (pid: number) => boolean): number => {
	if (!existsSync(dir)) return 0;
	let removed = 0;
	for (const name of readdirSync(dir)) {
		const m = RESUME_NAME.exec(name);
		const file = join(dir, name);
		if (!m || file === own) continue;
		if (now - statSync(file).mtimeMs < RESUME_KEPT_MS || alive(Number(m[1]))) continue;
		unlinkSync(file);
		removed++;
	}
	return removed;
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
	// The nightly update (update/nightly.ts): `offer` is whether to ask about
	// it as t3tui starts, which is while it is neither installed nor declined.
	nightly: {offer: boolean; install: () => Promise<void>; decline: () => Promise<void>};
};

// What the workspace is started with.
export type Session = {
	// What the previous copy left for this one, or null on an ordinary start.
	resume: Resume | null;
	// Null in a dev build, which never updates or restarts itself.
	release: Release | null;
	// What this start could not clear up after the update before it (the
	// previous copy, a half-made one), for you to be told once it is running;
	// null when there was nothing or it all went.
	leftover: string | null;
};
