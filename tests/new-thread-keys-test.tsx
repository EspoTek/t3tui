// How a new thread starts. ⌘N (/new, /clear) is the only way, and it always
// goes where /settings says: whatever was on screen, waiting for that machine
// when it isn't connected instead of starting on another one, with nothing
// typed meanwhile lost. ⌘E (the machine), ⌘P (the project) and ⌘W (the
// worktree) belong to the new-thread screen and only say so in a thread, as a
// thread's keys do there.
// Each step waits for what it changed (workspace.tsx), never a sleep.
//   npx tsx tests/new-thread-keys-test.tsx
import {ON_BOX, check, done, settings, snapshot, start, withoutBox} from './workspace.tsx';
import {copy} from '../src/ui/copy.ts';

const MACHINES = copy.machine.subtitle;
const projectsOn = (machine: string) => copy.project.subtitle(machine).slice(0, 50);
const anyList = (s: string) => s.includes(MACHINES) || s.includes(projectsOn('Mac')) || s.includes(projectsOn('Box'));
const inAlpha = (s: string) => s.includes('Alpha is fixed.');
const onNew = (s: string) => s.includes(copy.newThread.heading);
const ON_BOX_SCREEN = copy.newThread.inScratch('Box');
const WAITING = 'Waiting for Box, your default machine, to connect…';
const drafts = (s: string) => s.split('\n').filter(l => l.slice(0, 34).includes(copy.sidebar.draft)).length;

// ---- the new-thread screen's keys, in a thread --------------------------------------
{
	const ws = await start(snapshot(), 'A');
	await ws.when(inAlpha);
	for (const k of ['e', 'p', 'w']) {
		await ws.chord(k);
		const s = await ws.notice(x => x.includes(copy.newThread.onlyThere(k)));
		check(`in a thread, ⌘${k.toUpperCase()} only says it is for the new-thread screen`, inAlpha(s) && !anyList(s) && s.includes(copy.newThread.onlyThere(k)), s);
	}
	await ws.type('one');
	let s = await ws.when(x => x.includes('❯ one'));
	check('and the keys are still the input’s', inAlpha(s) && s.includes('❯ one'), s);
	await ws.chord('f');
	await ws.when(x => x.includes(copy.search.footer.slice(0, 30)));
	await ws.chord('p');
	await ws.type('alp');
	s = await ws.when(x => x.includes('alp'));
	check('nor do they open a list over a thread’s Search screen', !anyList(s) && s.includes(copy.search.footer.slice(0, 30)), s);
	await ws.chord('f');
	await ws.when(inAlpha);
	// On a busy machine Search may have looked for "alp" before it was closed.
	ws.calls.length = 0;

	// ---- and a thread's keys on the new-thread screen
	await ws.chord('n');
	s = await ws.when(onNew);
	check('⌘N opens the new-thread screen on the default machine, not the thread’s', s.includes(ON_BOX_SCREEN), s);
	for (const [k, says] of [['k', copy.newThread.notStarted.kick], ['s', copy.newThread.notStarted.settle], ['t', copy.newThread.notStarted.terminal]] as const) {
		await ws.chord(k);
		s = await ws.notice(x => x.includes(says));
		check(`there ⌘${k.toUpperCase()} says there is no thread for it yet`, onNew(s) && s.includes(says), s);
	}
	check('and asks T3 for nothing', ws.calls.length === 0, ws.calls);
	await ws.chord('e');
	s = await ws.when(x => x.includes(MACHINES));
	check('⌘E lists the machines', s.includes(MACHINES), s);
	await ws.chord('p');
	s = await ws.when(x => x.includes(projectsOn('Box')));
	check('and ⌘P the projects of the new thread’s machine', s.includes(projectsOn('Box')) && s.includes('shop'), s);
	await ws.chord('1');
	s = await ws.when(x => inAlpha(x) && !anyList(x));
	check('⌘1 with that list open goes to the thread and closes it', inAlpha(s) && !anyList(s), s);

	await ws.chord('n');
	await ws.when(onNew);
	await ws.send('build it');
	await ws.when(x => !onNew(x) && x.includes('build it'));
	await ws.chord('p');
	await ws.chord('e');
	await ws.type('next');
	s = await ws.when(x => x.includes('next'));
	check('nor do they open one in a thread just sent, which T3 is still making', !anyList(s) && s.includes('build it'), s);
	ws.stop();
}

// ---- ⌘N from a new-thread screen moved to another machine ---------------------------
{
	const ws = await start(snapshot(), 'A');
	await ws.when(inAlpha);
	const toMac = async () => {
		await ws.chord('e');
		await ws.when(x => x.includes(MACHINES));
		await ws.key('', {upArrow: true});
		await ws.enter();
		await ws.when(x => x.includes(projectsOn('Mac')));
		// No project, New project…, Import from GitHub…, then proj.
		for (let i = 0; i < 3; i++) await ws.key('', {downArrow: true});
		await ws.enter();
		return ws.when(x => x.includes('proj on Mac'));
	};
	await ws.chord('n');
	await ws.when(onNew);
	let s = await toMac();
	check('⌘E moves a new thread to another machine', s.includes('proj on Mac'), s);
	await ws.chord('n');
	s = await ws.when(x => x.includes(ON_BOX_SCREEN));
	check('⌘N again goes back to the default, with nothing typed in it', s.includes(ON_BOX_SCREEN) && drafts(s) === 1, s);
	await toMac();
	await ws.type('half a thought');
	await ws.chord('n');
	s = await ws.when(x => x.includes(ON_BOX_SCREEN));
	check('and with something typed too, which is kept as a draft', s.includes(ON_BOX_SCREEN) && drafts(s) === 2 && s.includes('half a thought'), s);
	ws.stop();
}

// ---- ⌘N while the default machine isn't connected -------------------------------------
{
	const ws = await start(withoutBox(snapshot()), 'A');
	await ws.when(inAlpha);
	await ws.chord('n');
	let s = await ws.when(x => x.includes(WAITING));
	check('⌘N waits for the default machine and says so, in place of the thread', s.includes(WAITING) && !inAlpha(s) && !onNew(s), s);
	await ws.type('fix the ');
	await ws.enter();
	await ws.chord('k');
	await ws.chord('s');
	await ws.key('', {shift: true, tab: true});
	s = await ws.when(x => x.includes('❯ fix the'));
	check('nothing typed or pressed meanwhile reaches the thread underneath', ws.calls.length === 0 && s.includes('❯ fix the'), ws.calls);
	await ws.escEsc();
	await ws.when(x => !x.includes('❯ fix the'));
	await ws.escEsc();
	s = await ws.when(inAlpha);
	check('Esc Esc goes back to the thread', inAlpha(s) && !s.includes(WAITING), s);

	await ws.chord('n');
	await ws.when(x => x.includes(WAITING));
	await ws.type('fix the bug');
	await ws.chord('2');
	s = await ws.when(x => x.includes('Bravo is fixed.'));
	check('going to a thread while it waits opens that one', s.includes('Bravo is fixed.') && !s.includes(WAITING), s);
	await ws.chord('n');
	s = await ws.when(x => x.includes(WAITING) && x.includes('❯ fix the bug'));
	check('and what you typed is there when you are back', s.includes('❯ fix the bug'), s);
	await ws.change(() => snapshot());
	s = await ws.when(onNew);
	check('once the machine is there the new thread opens on it, with what you typed', s.includes(ON_BOX_SCREEN) && s.includes('❯ fix the bug'), s);
	await ws.escEsc();
	await ws.when(x => !x.includes('❯ fix the bug'));
	await ws.escEsc();
	s = await ws.when(x => x.includes('Bravo is fixed.'));
	check('and Esc Esc still goes back to the thread you came from', s.includes('Bravo is fixed.'), s);

	await ws.change(withoutBox);
	await ws.chord('n');
	await ws.when(x => x.includes(WAITING));
	await ws.chord('e');
	await ws.when(x => x.includes(MACHINES));
	await ws.enter();
	await ws.when(x => x.includes(projectsOn('Mac')));
	for (let i = 0; i < 3; i++) await ws.key('', {downArrow: true});
	await ws.enter();
	s = await ws.when(onNew);
	check('⌘E while it waits picks another machine', s.includes('proj on Mac'), s);
	ws.stop();
}
{
	// A thread T3 is still making, then ⌘N with the default machine gone.
	let refuse!: (e: Error) => void;
	const ws = await start(snapshot(), 'A', {createThread: () => new Promise((_, no) => (refuse = no))});
	await ws.when(inAlpha);
	await ws.chord('n');
	await ws.when(onNew);
	await ws.send('build it');
	await ws.when(x => !onNew(x) && x.includes('build it'));
	await ws.change(withoutBox);
	await ws.chord('n');
	await ws.when(x => x.includes(WAITING));
	await ws.type('and then');
	await ws.change(s => s);
	refuse(new Error('no room'));
	const s = await ws.when(x => x.includes('no room'));
	check('a thread T3 refuses meanwhile is kept as a draft, not put over what you are typing', s.includes(WAITING) && s.includes('❯ and then') && drafts(s) === 1, s);
	await ws.change(() => snapshot());
	const after = await ws.when(onNew);
	check('and the new thread still opens', after.includes('❯ and then') && after.includes(ON_BOX_SCREEN), after);
	ws.stop();
}
{
	const ws = await start(withoutBox({...snapshot(), threads: [], details: {}}), null);
	await ws.when(x => x.includes(WAITING));
	await ws.type('first thing');
	await ws.change(() => snapshot());
	const s = await ws.when(onNew);
	check('what you type at start-up before the machine is there goes into the thread too', s.includes('❯ first thing') && s.includes(ON_BOX_SCREEN), s);
	ws.stop();
}

// ---- /new and /clear --------------------------------------------------------------------
for (const command of ['/new', '/clear']) {
	const ws = await start(snapshot(), 'A');
	await ws.when(inAlpha);
	await ws.send(command);
	let s = await ws.when(onNew);
	check(`${command} opens the new-thread screen on the default machine`, s.includes(ON_BOX_SCREEN), s);
	await ws.chord('1');
	await ws.when(inAlpha);
	await ws.send(`${command} fix the login bug`);
	s = await ws.when(onNew);
	check(`${command} with a message puts it in the new thread’s input, and sends the agent nothing`, s.includes('❯ fix the login bug') && ws.calls.length === 0, ws.calls);
	ws.stop();
}

// ---- the permission mode ------------------------------------------------------------------
{
	const sentIn = async (s: Record<string, unknown>) => {
		settings({...ON_BOX, ...s});
		const ws = await start(snapshot(), 'A');
		await ws.when(inAlpha);
		await ws.chord('n');
		await ws.when(onNew);
		await ws.send('go');
		await ws.when(x => !onNew(x));
		ws.stop();
		return /"mode":"([^"]*)"/.exec(ws.calls[0] ?? '')?.[1];
	};
	const last = await sentIn({});
	check('with no default mode, a new thread takes that of the thread you were in', last === 'full-access', last);
	const auto = await sentIn({defaultMode: 'auto'});
	check('with one, it starts in that, whatever thread you were in', auto === 'auto', auto);
	settings(ON_BOX);
}

// ---- no thread and no projects ------------------------------------------------------------
{
	settings({defaultMachine: 'last', defaultProject: 'last'});
	const ws = await start({...snapshot(), projects: [], threads: [], details: {}}, null);
	await ws.when(s => s.includes(copy.connection.empty));
	await ws.chord('p');
	const s = await ws.when(anyList);
	check('with no projects and so no new-thread screen, ⌘P still offers to make one', s.includes(copy.project.newProject), s);
	ws.stop();
}
done();
