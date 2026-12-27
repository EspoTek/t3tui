// The mode line under the input. While a Claude thread is at work T3 can't
// change its mode, so the line names the mode the agent is in, and after it
// the one you chose, which waits (Thread.modeNext; mode-test.mts has when T3
// is sent it).
//   npx tsx tests/mode-line-test.tsx
import {check, done, snapshot, start, thread} from './workspace.tsx';
import {copy} from '../src/ui/copy.ts';
import type {Snapshot, Thread} from '../src/ui/model.ts';

const AUTO = copy.modes['auto']!;
const BYPASS = copy.modes['full-access']!;
const NEXT = '· switches to bypass permissions when it stops';
const withAlpha = (patch: Partial<Thread>): Snapshot => ({...snapshot(), threads: [thread('A', 'Alpha', patch)]});
const lineOf = (screen: string) => screen.split('\n').find(l => l.includes(AUTO) || l.includes(BYPASS)) ?? screen;
const working: Partial<Thread> = {mode: 'auto', status: 'working', reason: null, startedAt: Date.now()};

const ws = await start(withAlpha(working), 'A', {setMode: async () => {}});
let line = lineOf(await ws.when(s => s.includes(copy.interrupt)));
check('at work with nothing waiting: the mode, and Esc', line.includes(`${AUTO} · ${copy.interrupt}`), line);

ws.change(() => withAlpha({...working, modeNext: 'full-access'}));
line = lineOf(await ws.when(s => s.includes(NEXT)));
console.log(line);
check('bypass waiting: the line still says auto, then the switch to bypass when it stops', line.includes(`${AUTO} ${NEXT}`) && !line.includes(BYPASS), line);
check('and Esc still shows', line.includes(copy.interrupt), line);

// With the thread list put away there is room to say how to have it now.
await ws.chord('b');
line = lineOf(await ws.when(s => s.includes(copy.modeNow)));
console.log(line);
check('with room: how to have it now as well', line.includes(`${AUTO} ${NEXT} ${copy.modeNow} · ${copy.interrupt}`), line);

await ws.key('', {tab: true, shift: true});
check('Shift+Tab goes on from the mode that waits, not the one it is in', ws.calls.filter(c => c.startsWith('setMode')).join() === 'setMode A auto', ws.calls);

ws.change(() => withAlpha({mode: 'full-access'}));
line = lineOf(await ws.when(s => s.includes(BYPASS)));
check('once T3 has it: bypass is on, and nothing waits', line.includes(`${BYPASS} ${copy.modeHint}`) && !line.includes('when it stops'), line);
ws.stop();
done();
