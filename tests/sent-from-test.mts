// `t3tui whereami` names the machine the user's last message came from, and
// fails when that message doesn't say, never naming an earlier message's.
import {describeSender, sentFromContext} from '../src/t3/sent-from.ts';

let failures = 0;
const eq = (name: string, got: string, want: string) => {
	const ok = got === want;
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${got}, want ${want}`);
};
const said = (messages: Parameters<typeof describeSender>[0]) => {
	try {
		return describeSender(messages);
	} catch (error) {
		return `failed: ${(error as Error).message}`;
	}
};
const at = (minute: number) => `2026-12-22T08:${String(minute).padStart(2, '0')}:00.000Z`;
const user = (minute: number, context?: object) => ({role: 'user', createdBy: 'user', createdAt: at(minute), ...(context ? {context} : {})});
const air = sentFromContext({host: 'air', overSsh: false});
const pro = sentFromContext({host: 'pro', overSsh: false});

eq('the last message counts', said([user(1, air), user(2, pro)]), `pro, ${at(2)}`);
eq('in whatever order T3 lists them', said([user(2, pro), user(1, air)]), `pro, ${at(2)}`);
eq('over ssh it says the user is elsewhere', said([user(1, sentFromContext({host: 'pro', overSsh: true}))]), `pro (over ssh, so the user is at another machine), ${at(1)}`);
eq("an agent's message is not the user's", said([user(1, air), {...user(2), createdBy: 'agent'}]), `air, ${at(1)}`);
eq(
	'a last message from elsewhere fails instead of naming the one before',
	said([user(1, air), user(2)]),
	`failed: the user's last message (${at(2)}) doesn't say where it was sent from: it came from another T3 app or an older t3tui`,
);
eq('so does one with other context only', said([user(2, {version: 1, records: [{kind: 'mention'}]})]).slice(0, 7), 'failed:');
eq('and a thread with no message from the user', said([]), 'failed: the part of this thread T3 returned has no message from the user');

process.exit(failures ? 1 : 0);
