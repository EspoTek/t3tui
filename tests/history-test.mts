// Reading a thread again keeps the part T3 left out of the read. Opening a
// thread sends all of it, and every later read only its newest items (77 in
// T3 Code 0.1.12), which used to leave long threads unable to scroll to the top.
import {settled, type Projection, type TurnItem} from '../src/t3/backend.ts';

const item = (n: number, text = `item ${n}`): TurnItem => ({id: `i${n}`, type: 'agent_message', status: 'completed', ordinal: n, title: null, startedAt: null, updatedAt: '', text});
const thread = (items: TurnItem[]) => ({runs: [], messages: [], runtimeRequests: [], visibleTurnItems: items.map(item => ({item, visibility: 'local'}))}) as unknown as Projection;
const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => item(from + i));
const ids = (p: Projection) => p.visibleTurnItems.map(v => v.item.id).join(' ');

let failures = 0;
const eq = (name: string, got: string, want: string) => {
	const ok = got === want;
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`);
};

const opened = settled(undefined, thread(range(1, 200)));
const reread = settled(opened, thread(range(124, 200)));
eq('a reread of the newest 77 items keeps the 123 before them', ids(reread), ids(thread(range(1, 200))));
eq('the kept items are the objects already held', String(reread.visibleTurnItems.slice(0, 123).every((v, i) => v === opened.visibleTurnItems[i])), 'true');

const grown = settled(reread, thread([...range(126, 200), item(201)]));
eq('a reread after a new item keeps everything before its window', ids(grown), ids(thread(range(1, 201))));

const edited = settled(grown, thread([...range(126, 199), item(200, 'changed'), item(201)]));
eq('an item the reread changed is the new version', String(edited.visibleTurnItems[199]!.item['text']), 'changed');

const rewound = settled(edited, thread(range(30, 100)));
eq('a rewind keeps what came before it and drops what came after', ids(rewound), ids(thread(range(1, 100))));

const reopened = settled(rewound, thread(range(1, 100)));
eq('opening the thread again takes the whole of it, once', ids(reopened), ids(thread(range(1, 100))));

eq('a read with no items leaves none', ids(settled(rewound, thread([]))), '');

process.exit(failures ? 1 : 0);
