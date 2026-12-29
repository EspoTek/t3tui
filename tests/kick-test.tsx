// Kicking a thread, which is T3's snooze: when T3's rule says it is over, the times to
// choose from and the ones you can type, and ⌘K and ⌘⇧K on the real Workspace.
//   npx tsx tests/kick-test.tsx
import {check, done, snapshot, start, thread} from './workspace.tsx';
import {kickedUntil} from '../src/t3/backend.ts';
import {copy} from '../src/ui/copy.ts';
import {backAt, kickChoices, timeIn} from '../src/ui/kick.ts';
import {KICKED_FOR_GOOD, type Snapshot} from '../src/ui/model.ts';

// ---- when a thread is kicked -------------------------------------------------------
{
	const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 10, minute)).toISOString();
	const now = Date.parse(at(30));
	const base = {snoozedUntil: at(50), snoozedAt: at(10), status: 'completed', latestRunCompletedAt: at(5), pendingGuestMessageCount: 0};
	const asks = (kind: string, minute: number) => ({id: 'r', kind, createdAt: at(minute)});
	const until = Date.parse(at(50));
	const is = (name: string, got: number | null, want: number | null) => check(name, got === want, `got ${got}, want ${want}`);
	is('a snoozed thread is kicked until its time', kickedUntil(base, 'attention', null, now), until);
	is('also while it works', kickedUntil({...base, status: 'running'}, 'working', null, now), until);
	is('one snoozed for good, for good', kickedUntil({...base, snoozedUntil: '9999-12-31T23:59:59.000Z'}, 'attention', null, now), KICKED_FOR_GOOD);
	is('one that isn’t snoozed isn’t kicked', kickedUntil({...base, snoozedUntil: null, snoozedAt: null}, 'attention', null, now), null);
	is('nor is one whose time has come', kickedUntil(base, 'attention', null, until), null);
	is('a settled one is in Settled', kickedUntil(base, 'settled', null, now), null);
	is('a turn that ended since leaves it kicked', kickedUntil({...base, latestRunCompletedAt: at(20)}, 'attention', null, now), until);
	is('one that failed since brings it back', kickedUntil({...base, status: 'failed', latestRunCompletedAt: at(20)}, 'attention', null, now), null);
	is('one that had failed before doesn’t', kickedUntil({...base, status: 'failed'}, 'attention', null, now), until);
	is('a question asked since brings it back', kickedUntil(base, 'attention', asks('user_input', 20), now), null);
	is('one that was there before doesn’t', kickedUntil(base, 'attention', asks('user_input', 8), now), until);
	is('an approval always does', kickedUntil(base, 'attention', asks('command_approval', 8), now), null);
	is('and so does a guest’s message', kickedUntil({...base, pendingGuestMessageCount: 1}, 'attention', null, now), null);
}

// ---- the times -----------------------------------------------------------------------
{
	const TUESDAY = new Date(2026, 11, 29, 13, 20).getTime();
	const list = (now: number) => kickChoices(now).map(x => `${x.key} ${x.key === 'good' ? '' : backAt(x.until, now)}`.trim()).join(', ');
	const is = (name: string, got: string, want: string) => check(name, got === want, `got ${got}, want ${want}`);
	is('on a Tuesday afternoon', list(TUESDAY), 'hour 14:20, hours 16:20, evening 18:00, tomorrow Wed 09:00, monday Mon 09:00, good');
	is('this evening is in its place among the hours', list(new Date(2026, 11, 29, 16, 30).getTime()), 'hour 17:30, evening 18:00, hours 19:30, tomorrow Wed 09:00, monday Mon 09:00, good');
	is('and gone once it has passed', list(new Date(2026, 11, 29, 20, 0).getTime()), 'hour 21:00, hours 23:00, tomorrow Wed 09:00, monday Mon 09:00, good');
	is('on a Sunday, Monday is only tomorrow', list(new Date(2027, 0, 3, 20, 0).getTime()), 'hour 21:00, hours 23:00, tomorrow Mon 09:00, good');
	is('on a Monday it is the next one', list(new Date(2027, 0, 4, 20, 0).getTime()), 'hour 21:00, hours 23:00, tomorrow Tue 09:00, monday 11 Jan 09:00, good');
	const typed: [string, string][] = [
		['3pm', '15:00'],
		['at 15:00', '15:00'],
		['9am', 'Wed 09:00'],
		['until fri 2pm', 'Fri 14:00'],
		['friday', 'Fri 09:00'],
		['monday morning', 'Mon 09:00'],
		['this evening', '18:00'],
		['tomorrow', 'Wed 09:00'],
		['in 45 min', '14:05'],
		['2h', '15:20'],
		['in 2 days', 'Thu 09:00'],
		['2 jan', 'Sat 09:00'],
		['5/2/2027', '5 Feb 09:00'],
		['5/2/2028', '5 Feb 2028 09:00'],
		['lunch', 'unread'],
		['3', 'unread'],
		['friday lunch', 'unread'],
		['yesterday', 'passed'],
	];
	for (const [text, want] of typed) {
		const r = timeIn(text, TUESDAY);
		is(`"${text}" is read as ${want}`, 'at' in r ? backAt(r.at, TUESDAY) : r.problem, want);
	}
	is('the thread list leaves the time off a date', backAt(new Date(2027, 1, 5, 9).getTime(), TUESDAY, true), '5 Feb');
}

// ---- the keys --------------------------------------------------------------------------
const inAlpha = (s: string) => s.includes('Alpha is fixed.');
const onList = (s: string) => s.includes(copy.kick.title) && s.includes(copy.kick.hour);
const kicks = (calls: string[]) => calls.filter(x => x.startsWith('setKicked'));
{
	const ws = await start(snapshot(), 'A');
	await ws.when(inAlpha);
	await ws.chord('k');
	let s = await ws.notice(x => x.includes('Kicked "Alpha"'));
	check('⌘K kicks the thread for good at once, and says how to set a time', kicks(ws.calls).join() === `setKicked A ${KICKED_FOR_GOOD}` && s.includes(copy.toasts.kicked('Alpha', null).slice(-30)), {calls: ws.calls, s});
	ws.calls.length = 0;
	const kickUntilKey = () => ws.key('k', {super: true, shift: true});
	await kickUntilKey();
	s = await ws.when(onList);
	check('⌘⇧K lists the times, and kicks nothing yet', onList(s) && s.includes(copy.kick.forGood) && kicks(ws.calls).length === 0, s);
	const before = Date.now();
	await ws.enter();
	await ws.when(x => !onList(x));
	const at = Number(kicks(ws.calls)[0]?.split(' ')[2]);
	check('Enter takes the first, in an hour', kicks(ws.calls).length === 1 && at >= before + 3_500_000 && at <= Date.now() + 3_600_000, ws.calls);
	ws.calls.length = 0;
	await kickUntilKey();
	await ws.when(onList);
	await ws.type('lunch');
	s = await ws.when(x => x.includes(copy.kick.unread));
	await ws.enter();
	check('what isn’t a time says so, and Enter does nothing', s.includes(copy.kick.unread) && kicks(ws.calls).length === 0, s);
	await ws.key('u', {ctrl: true});
	await ws.type('in 2 days');
	s = await ws.when(x => x.includes('Until '));
	const want = timeIn('in 2 days', Date.now());
	if (!('at' in want)) throw new Error('"in 2 days" wasn’t read');
	check('a time you type is shown as it was read', s.includes(copy.kick.typed(backAt(want.at, Date.now()))), s);
	await ws.enter();
	await ws.when(x => !x.includes(copy.kick.title));
	check('and Enter kicks until then', kicks(ws.calls).join() === `setKicked A ${want.at}`, ws.calls);
	ws.calls.length = 0;
	await kickUntilKey();
	await ws.when(onList);
	await ws.key('', {escape: true});
	s = await ws.when(x => !onList(x));
	check('Esc leaves the thread as it is', !onList(s) && kicks(ws.calls).length === 0, ws.calls);
	await ws.chord('f');
	await ws.when(x => x.includes(copy.search.title) && x.includes('Bravo'));
	await ws.type('bravo');
	await ws.when(x => x.includes('❯ Bravo'));
	await kickUntilKey();
	s = await ws.when(onList);
	check('on the search screen it is about the thread highlighted there', onList(s) && s.slice(s.indexOf(copy.kick.title)).includes('Bravo'), s);
	await ws.enter();
	await ws.when(x => !onList(x));
	check('and kicks that one', kicks(ws.calls)[0]?.startsWith('setKicked B ') === true, ws.calls);
}
{
	const friday = Date.now() + 3 * 86_400_000;
	const now = (patch: Parameters<typeof thread>[2]): Snapshot => ({...snapshot(), threads: [thread('A', 'Alpha', patch), thread('B', 'Bravo')]});
	const ws = await start(now({kickedUntil: friday}), 'A');
	let s = await ws.when(x => x.includes(copy.sidebar.back(backAt(friday, Date.now(), true))));
	check('the row of a thread that is kicked until a time says when', s.includes(copy.sidebar.back(backAt(friday, Date.now(), true))), s);
	await ws.chord('k');
	await ws.notice(x => x.includes(copy.toasts.unkicked('Alpha')));
	check('⌘K brings a kicked one back', kicks(ws.calls).join() === 'setKicked A null', ws.calls);
	for (const [why, patch, says] of [
		['waits for an approval', {reason: 'approval'}, copy.toasts.kickApproval('Alpha')],
		['has a guest’s message', {reason: 'guest'}, copy.toasts.kickGuest('Alpha')],
	] as const) {
		const refused = await start(now(patch), 'A');
		await refused.when(inAlpha);
		await refused.chord('k');
		s = await refused.notice(x => x.includes(says.slice(0, 40)));
		check(`one that ${why} isn’t kicked, and it says why`, s.includes(says.slice(0, 40)) && kicks(refused.calls).length === 0, s);
	}
}
done();
