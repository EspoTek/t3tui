// What crosses a restart, and what must not outlive it (src/app/resume.ts,
// launch.ts, restart-signal.ts): the resume file's path and shape, the files
// no start picked up, the variables the launcher passes, and a request to
// restart that arrives before anything is listening.
//   npx tsx tests/resume-test.mts
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {RESUME_KEPT_MS, parseResume, requireResumeFile, saveResume, sweepResumes, takeResume, type Resume} from '../src/app/resume.ts';
import {ROOT, TSX, check, failed, makeScratch, refused} from './releases.mts';

const scratch = makeScratch('t3tui-resume-test');
const dir = join(scratch, 'resume');
mkdirSync(dir);

// What a restart writes, with a draft and unsent text in two places. Builds
// from before these checks wrote exactly this shape.
const resume: Resume = {
	version: 1,
	currentId: 'thread-1',
	openDraftId: null,
	drafts: [
		{
			id: 'draft-1',
			project: {id: 'p', machineId: 'm', machineName: 'a machine', name: 'a project', path: '~/code/p', root: '/home/someone/code/p', repo: null, lastUsedAt: 1, scratch: false},
			model: {provider: 'claude', providerInstanceId: 'claudeAgent', id: 'a-model', name: 'A model', efforts: ['low', 'high'], effortOption: 'effort'},
			effort: 'high',
			worktree: true,
			mode: 'default',
		},
	],
	draftCount: 1,
	typed: [
		['thread-1', 'half a thought'],
		['draft-1', 'a token: not-for-disk'],
	],
};
const text = JSON.stringify(resume);
const without = (path: string[]) => {
	const copy = JSON.parse(text) as Record<string, unknown>;
	let at: Record<string, unknown> = copy;
	for (const step of path.slice(0, -1)) at = at[step] as Record<string, unknown>;
	delete at[path.at(-1)!];
	return JSON.stringify(copy);
};

// ---- the path

{
	const file = join(dir, '123.json');
	check('a file in the resume folder named for a process is accepted', requireResumeFile(file, dir) === file);
	const outside = join(scratch, 'precious.json');
	writeFileSync(outside, 'yours');
	await refused('a path outside the resume folder is refused', () => takeResume(outside, dir), 'is not a resume file in');
	check('and the file it names is not deleted', readFileSync(outside, 'utf8') === 'yours');
	await refused('a path that leaves the folder is refused', () => takeResume(join(dir, '../precious.json'), dir), 'is not a resume file in');
	await refused('a folder inside the resume folder is refused', () => takeResume(join(dir, 'sub/123.json'), dir), 'is not a resume file in');
	await refused('a name that is not a process id is refused', () => takeResume(join(dir, 'notes.json'), dir), 'is not a resume file in');
	await refused('and nothing is saved outside it either', () => saveResume(outside, dir, resume), 'is not a resume file in');
	check('which is still as it was', readFileSync(outside, 'utf8') === 'yours');
}

// ---- taking it

{
	const file = join(dir, '456.json');
	check('no file is an ordinary start', takeResume(file, dir) === null);
	saveResume(file, dir, resume);
	check('the file is readable only by its owner', (statSync(file).mode & 0o777) === 0o600);
	const taken = takeResume(file, dir);
	check('what was saved comes back', JSON.stringify(taken) === text);
	check('and the file is gone once read', !existsSync(file));

	writeFileSync(file, without(['typed']));
	await refused('a resume with a field missing is an error, not a default', () => takeResume(file, dir), 'resume.typed is missing or not what it should be');
	check('and its file is gone all the same', !existsSync(file));
	await refused('a missing field inside a draft is named', () => parseResume(without(['drafts', '0', 'project', 'root']), file), 'resume.drafts[0].project.root');
	await refused('a field of the wrong type is refused', () => parseResume(text.replace('"draftCount":1', '"draftCount":"1"'), file), 'resume.draftCount');
	await refused('a model from a provider t3tui does not know is refused', () => parseResume(text.replace('"provider":"claude"', '"provider":"someone"'), file), 'resume.drafts[0].model.provider');
	await refused('unsent text that is not text is refused', () => parseResume(text.replace('"half a thought"', '7'), file), 'resume.typed');
	await refused('another version is refused', () => parseResume(text.replace('"version":1', '"version":2'), file), 'resume.version');
	await refused('something that is not JSON is refused', () => parseResume('not json', file), 'is not a resume file');
	await refused('and so is JSON that is not a resume', () => parseResume('[]', file), 'is not a resume file');
}

// ---- files no start picked up

{
	const now = Date.now();
	const old = new Date(now - RESUME_KEPT_MS - 60_000);
	const file = (name: string, aged: boolean) => {
		writeFileSync(join(dir, name), text);
		if (aged) utimesSync(join(dir, name), old, old);
		return join(dir, name);
	};
	// 11 and 13 are processes that are gone; 12 is running.
	const alive = (pid: number) => pid === 12;
	file('11.json', true);
	file('12.json', true);
	file('13.json', false);
	const own = file('14.json', true);
	file('notes.txt', true);
	const removed = sweepResumes(dir, own, now, alive);
	check('an old file whose launcher is gone is removed', removed === 1 && !existsSync(join(dir, '11.json')));
	check('one whose launcher is running is kept', existsSync(join(dir, '12.json')));
	check('one written a moment ago is kept for the start that is coming', existsSync(join(dir, '13.json')));
	check("this start's own file is never touched", existsSync(own));
	check('anything else in the folder is left alone', readdirSync(dir).includes('notes.txt'));
	check('a folder that is not there has nothing to sweep', sweepResumes(join(scratch, 'none'), null, now, alive) === 0);
}

// ---- the launcher's variables

{
	const probe = join(scratch, 'probe.mts');
	writeFileSync(
		probe,
		`const launch = await import(${JSON.stringify(join(ROOT, 'src/app/launch.ts'))});\nconsole.log(JSON.stringify({launch: {...launch}, left: ['T3TUI_RESUME', 'T3TUI_DOCK', 'T3TUI_APP_PID'].filter(name => name in process.env)}));\n`,
	);
	const run = spawnSync(TSX, [probe], {encoding: 'utf8', env: {...process.env, T3TUI_RESUME: '/somewhere/1.json', T3TUI_DOCK: '1', T3TUI_APP_PID: '77'}});
	const out = JSON.parse(run.stdout) as {launch: {RESUME_FILE: string | null; DOCK: boolean; APP_PID: string | null}; left: string[]};
	check('what the launcher passes is read', out.launch.RESUME_FILE === '/somewhere/1.json' && out.launch.DOCK === true && out.launch.APP_PID === '77', run.stdout + run.stderr);
	check('and is then gone from the environment that children inherit', out.left.length === 0, out.left.join());
	const bare = spawnSync(TSX, [probe], {encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('T3TUI_')))});
	const none = JSON.parse(bare.stdout) as typeof out;
	check('without them there is no resume file, no app window', none.launch.RESUME_FILE === null && none.launch.DOCK === false && none.launch.APP_PID === null, bare.stdout + bare.stderr);
}

// ---- a request to restart that comes early

{
	// Only a release build listens, so this is bundled the way a release is,
	// with a commit and a build number put in.
	const entry = join(scratch, 'early.mts');
	const bundle = join(scratch, 'early.mjs');
	writeFileSync(
		entry,
		`import {onRestartAsked} from ${JSON.stringify(join(ROOT, 'src/app/restart-signal.ts'))};
// Asked before anything listens, as when the installer finds t3tui still starting.
process.kill(process.pid, 'SIGUSR2');
setTimeout(() => {
	let heard = 0;
	onRestartAsked(() => heard++);
	setTimeout(() => {
		console.log('early request heard: ' + heard);
		process.kill(process.pid, 'SIGUSR2');
		setTimeout(() => console.log('later request heard: ' + (heard - 1)), 100);
	}, 100);
}, 200);
`,
	);
	const built = spawnSync(join(ROOT, 'node_modules/.bin/esbuild'), [entry, '--bundle', '--platform=node', '--format=esm', `--outfile=${bundle}`, '--log-level=warning', `--define:__T3TUI_COMMIT__="${'1'.repeat(40)}"`, '--define:__T3TUI_BUILD__=1'], {encoding: 'utf8'});
	const run = spawnSync(process.execPath, [bundle], {encoding: 'utf8'});
	check('a request to restart before anything listens does not end t3tui', built.status === 0 && run.status === 0 && run.signal === null, `${built.stderr}${run.status} ${run.signal} ${run.stderr}`);
	check('and is acted on once the workspace is listening', run.stdout.includes('early request heard: 1'), run.stdout);
	check('as is one that comes later', run.stdout.includes('later request heard: 1'), run.stdout);
}

rmSync(scratch, {recursive: true, force: true});
process.exit(failed() ? 1 : 0);
