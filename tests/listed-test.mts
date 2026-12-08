// The thread list and Search leave out a task delegated from another machine
// until you have written in it, so it doesn't sit in the list beside the
// thread that delegated it. A thread an agent launched because you asked for
// one is listed like a thread you started.
import {listed} from '../src/t3/backend.ts';

let failures = 0;
const eq = (name: string, got: boolean, want: boolean) => {
	const ok = got === want;
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`);
};

// The fields `listed` reads, as T3 Code 0.1.12 reported them on 2026-12-09.
// "Audit auctionman for hidden dependencies (new AGENTS.md rule)", which an
// agent launched when asked for a new thread, nobody having written in it yet:
const launched = {delegatedFrom: null, latestUserAuthoredMessageAt: null};
// "reemail: import Mailspring accounts (MacBook Pro)", a task delegated from
// the Mac mini to the MacBook Pro:
const delegated = {
	delegatedFrom: {environmentId: 'eff4209c-5f1e-4681-99a8-18bb701581cd', threadId: '742ffd13-064d-46dc-823e-e249fe14efee', title: 'Low Overload Email Client UI'},
	latestUserAuthoredMessageAt: null,
};
// "56bits.com.au email migration from Zoho", an imported conversation:
const imported = {delegatedFrom: null, latestUserAuthoredMessageAt: '2026-10-27T06:36:07.364Z'};
// No delegate had been written in yet, so this one is the delegate above
// with a message of yours in it.
const delegatedWrittenIn = {...delegated, latestUserAuthoredMessageAt: '2026-12-09T01:00:00.000Z'};

eq('a thread an agent launched is listed before anyone writes in it', listed(launched, false, false), true);
eq('an imported conversation is listed', listed(imported, false, false), true);
eq('a delegated task is not', listed(delegated, false, false), false);
eq('one you have written in is', listed(delegatedWrittenIn, false, false), true);
eq('one that waits on you is, until it no longer does', listed(delegated, true, false), true);
eq('one you have open is, until you open another', listed(delegated, false, true), true);

process.exit(failures ? 1 : 0);
