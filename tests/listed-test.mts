// The thread list and Search leave out threads an agent made until you have
// written in one, so a task delegated from another machine doesn't sit in the
// list beside the thread that delegated it.
import {listed} from '../src/t3/backend.ts';

let failures = 0;
const eq = (name: string, got: boolean, want: boolean) => {
	const ok = got === want;
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`);
};

const yours = {createdBy: 'user', latestUserAuthoredMessageAt: null};
const delegated = {createdBy: 'agent', latestUserAuthoredMessageAt: null};
const writtenIn = {createdBy: 'agent', latestUserAuthoredMessageAt: '2026-12-08T05:00:00.000Z'};
const imported = {createdBy: 'system', latestUserAuthoredMessageAt: '2026-10-27T06:36:00.000Z'};

eq('a thread you started is listed, written in or not', listed(yours, false, false), true);
eq('an imported conversation is listed', listed(imported, false, false), true);
eq('a thread an agent made is not', listed(delegated, false, false), false);
eq('one you have written in is', listed(writtenIn, false, false), true);
eq('one that waits on you is, until it no longer does', listed(delegated, true, false), true);
eq('one you have open is, until you open another', listed(delegated, false, true), true);

process.exit(failures ? 1 : 0);
