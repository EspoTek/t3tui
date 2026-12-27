// The thread list keeps its order: a thread moves only when it changes section.
import {sectionOf} from '../src/ui/ui.tsx';
import {navOrder} from '../src/ui/Sidebar.tsx';
import {kicked} from '../src/t3/backend.ts';
import type {Thread} from '../src/ui/model.ts';
const t = (id: string, status: Thread['status'], updatedAt: number, startedAt: number | null = null): Thread =>
	({id, machineId: 'm', machineName: 'M', projectId: 'p', projectName: 'P', title: id, provider: 'claude', model: 'x', modelId: 'x', effort: null, mode: 'auto', modeWaits: false, providerInstanceId: 'c', runId: null, status, reason: null, needs: 0, clear: false, answered: false, shelved: false, updatedAt, lastWroteAt: updatedAt, startedAt, branch: null, worktree: null, cwd: '/', pr: null});
let failures = 0;
const eq = (name: string, got: string, want: string) => { const ok = got === want; if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`); };
const ids = (ts: Thread[]) => navOrder(ts).map(x => x.id).join(' ');
// Three working threads, started at 100, 200, 300; one waiting.
let threads = [t('a', 'working', 1000, 100), t('b', 'working', 1000, 200), t('c', 'working', 1000, 300), t('w', 'attention', 500)];
eq('at first: needs attention, then working by when each started, newest first', ids(threads), 'w c b a');
// T3 updates them in a different order; one starts a queued run (a new startedAt).
threads = [t('a', 'working', 9000, 100), t('b', 'working', 5000, 9999), t('c', 'working', 2000, 300), t('w', 'attention', 500)];
eq('updates and a new run inside the section move nothing', ids(threads), 'w c b a');
// b finishes: it goes to the top of Needs attention.
await new Promise(r => setTimeout(r, 5));
threads = [t('a', 'working', 9500, 100), t('b', 'attention', 9600), t('c', 'working', 9700, 300), t('w', 'attention', 9800)];
eq('a thread that changes section goes to the top of its new one; the rest stay', ids(threads), 'b w c a');
await new Promise(r => setTimeout(r, 5));
threads = [t('a', 'working', 9500, 100), t('b', 'working', 9900, 9900), t('c', 'working', 9700, 300), t('w', 'attention', 9999)];
eq('back to working: top of Working', ids(threads), 'w b c a');
// Kicked holds a thread only while it isn't settled: one kicked and then
// settled, here or anywhere else, keeps T3's tag but is in Settled.
eq('a kicked thread that needs attention is in Kicked', String(kicked('attention', ['shelved'])), 'true');
eq('a kicked thread that is working stays in Kicked', String(kicked('working', ['shelved'])), 'true');
eq('a kicked thread that was settled is not in Kicked', String(kicked('settled', ['shelved'])), 'false');
eq('nor is a settled thread without the tag', String(kicked('settled', [])), 'false');
// What waits on you is in Needs attention, whatever its agent is doing meanwhile.
eq('a thread at work that waits on you is in Needs attention', sectionOf({...t('x', 'working', 1), needs: 1}), 'attention');
eq('one that waits on nobody is in Working', sectionOf(t('x', 'working', 1)), 'working');
eq('and a kicked one stays kicked', sectionOf({...t('x', 'working', 1), needs: 1, shelved: true}), 'shelved');
process.exit(failures ? 1 : 0);
