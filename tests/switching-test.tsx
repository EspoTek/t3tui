// Going from one thread to another. A dialog goes with the thread it was
// opened on, however the thread on screen changes, so that no answer to it
// reaches a different one. A click on a row of the thread list opens it, and
// Enter on an empty input does nothing.
// Each step waits for what it changed (workspace.tsx), never a sleep.
//   npx tsx tests/switching-test.tsx
import {check, done, said, snapshot, start, thread} from './workspace.tsx';
import {copy} from '../src/ui/copy.ts';

const inAlpha = (s: string) => s.includes('Alpha is fixed.');
const inBravo = (s: string) => s.includes('Bravo is fixed.');

// ---- a dialog open, then another thread ----------------------------------------------
const dialogs: [string, (ws: Awaited<ReturnType<typeof start>>) => Promise<unknown>, string][] = [
	['/rewind', ws => ws.send('/rewind'), copy.rewind.footer],
	['/move', ws => ws.send('/move'), 'shop'],
	['⌘M', ws => ws.chord('m'), 'Sonnet'],
	['⌘U', ws => ws.chord('u'), 'no machine to read on'],
	['/settings', ws => ws.send('/settings'), copy.settings.machine],
];
for (const [name, open, shows] of dialogs) {
	const ws = await start(snapshot(), 'A', {
		moveTargets: async () => [{name: 'Box', kind: 'into', machineId: 'box', projectId: 'q', projectName: 'shop'}],
		usageReader: () => {
			throw new Error('no machine to read on');
		},
		refreshUsage: async () => [],
	});
	await ws.when(inAlpha);
	await open(ws);
	const up = await ws.when(s => s.includes(shows));
	check(`${name} opens`, up.includes(shows), up);
	const before = ws.calls.length;
	await ws.chord('2');
	const s = await ws.when(x => inBravo(x) && !x.includes(shows));
	check(`${name}: ⌘2 goes to the other thread and closes it`, inBravo(s) && !s.includes(shows), s);
	await ws.enter();
	await ws.type('hi');
	const after = await ws.when(x => x.includes('❯ hi'));
	check(`${name}: and Enter then does nothing to that thread`, after.includes('❯ hi') && ws.calls.slice(before).every(c => !/^(rewind|moveThread|setModel)/.test(c)), ws.calls);
	ws.stop();
}
{
	let forked!: (id: string) => void;
	const ws = await start(snapshot(), 'A', {fork: () => new Promise(ok => (forked = ok))});
	await ws.when(inAlpha);
	await ws.send('/fork');
	await ws.send('/rewind');
	await ws.when(s => s.includes(copy.rewind.footer));
	await ws.change(s => ({...s, threads: [...s.threads, thread('F', 'Alpha again')], details: {...s.details, F: said('The fork.')}}));
	forked('F');
	const s = await ws.when(x => x.includes('The fork.') && !x.includes(copy.rewind.footer));
	check('a fork that comes up by itself closes a dialog about the thread before it', s.includes('The fork.') && !s.includes(copy.rewind.footer), s);
	ws.stop();
}

// ---- a click in the thread list ---------------------------------------------------------
{
	const ws = await start(snapshot(), 'A', {checkFinished: () => ({finished: false, known: true, why: 'It is open.'})});
	await ws.when(inAlpha);
	await ws.type('for Alpha');
	await ws.click('Bravo');
	let s = await ws.when(inBravo);
	check('a click on a thread in the list opens it', inBravo(s) && !s.includes('for Alpha'), s);
	await ws.click('Alpha');
	s = await ws.when(inAlpha);
	check('and what you typed in the other one is still there', s.includes('❯ for Alpha'), s);
	await ws.click(copy.sections.attention.toUpperCase());
	await ws.type('!');
	s = await ws.when(x => x.includes('❯ for Alpha!'));
	check('a click on a heading does nothing', inAlpha(s), s);
	await ws.chord('n');
	await ws.when(x => x.includes(copy.newThread.heading));
	await ws.type('a draft');
	await ws.click('Bravo');
	await ws.when(inBravo);
	await ws.click(copy.sidebar.draft);
	s = await ws.when(x => x.includes(copy.newThread.heading));
	check('a click on a New Thread draft opens that', s.includes('❯ a draft'), s);
	await ws.click('Bravo');
	await ws.when(inBravo);
	await ws.chord('s');
	await ws.when(x => x.includes(copy.settleCheck.title));
	await ws.click('Alpha');
	s = await ws.screen();
	check('while it asks whether to settle a thread a click moves nothing', s.includes(copy.settleCheck.title) && inBravo(s), s);
	ws.stop();
}

// ---- Enter on an empty input --------------------------------------------------------------
{
	const page = snapshot();
	page.details['A'] = {...page.details['A']!, messages: [...page.details['A']!.messages, {kind: 'open', id: 'o', what: 'image', title: 'shot.png', target: '/w/shot.png'}]};
	const ws = await start(page, 'A');
	await ws.when(s => s.includes('shot.png'));
	await ws.enter();
	await ws.type('x');
	await ws.when(s => s.includes('❯ x'));
	check('Enter on an empty input opens nothing and sends nothing', ws.calls.length === 0, ws.calls);
	await ws.click('shot.png');
	await ws.when(() => ws.calls.length > 0);
	check('a click on the image still opens it', ws.calls[0] === 'localFile A /w/shot.png', ws.calls);
	ws.stop();
}
done();
