// Which machine a message was sent from. t3tui adds a record to each message
// it sends, in the message context T3 keeps with it. The agent is only given
// the records a message's text links to, so this one costs its context
// nothing and shows in no app; an agent that needs it asks `t3tui whereami`.
import {hostname} from 'node:os';
import type {Told} from '../desk/desk.ts';

const KIND = 't3tui';

export type SentFrom = {host: string; overSsh: boolean};

// The machine t3tui runs on, by the short name `hostname -s` prints. Over ssh
// you are sitting at some other machine, which t3tui can't name.
export const thisClient = (): SentFrom => ({host: hostname().split('.')[0]!, overSsh: process.env['SSH_CONNECTION'] !== undefined});

// T3's OrchestrationMessageContext (its packages/contracts/src/composerContext.ts):
// a kind T3 doesn't know carries its own payload. An answer to something an agent
// needs from you also says what it is to, and what you dismissed is named in the
// next message (see src/desk).
export const sentFromContext = (from: SentFrom, {answers = [], dismissed = []}: Partial<Told> = {}) => ({
	version: 1,
	records: [{version: 1, kind: KIND, contextId: KIND, label: `t3tui on ${from.host}`, payload: {...from, ...(answers.length && {answers}), ...(dismissed.length && {dismissed})}}],
});

export type Message = {role: string; createdBy: string; createdAt: string; context?: {records?: {kind: string; payload?: unknown}[]}};

// Where your last message in a thread came from, as `t3tui whereami` prints
// it. A message sent from anything else, or by a t3tui from before it said
// so, carries no record, and then this fails rather than name an earlier one.
export const describeSender = (messages: Message[]): string => {
	const last = messages.filter(m => m.role === 'user' && m.createdBy === 'user').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
	if (!last) throw new Error('this thread has no message from the user');
	const record = last.context?.records?.find(r => r.kind === KIND);
	if (!record) throw new Error(`the user's last message (${last.createdAt}) doesn't say where it was sent from: it came from another T3 app or an older t3tui`);
	const {host, overSsh} = record.payload as SentFrom;
	return `${host}${overSsh ? ' (over ssh, so the user is at another machine)' : ''}, ${last.createdAt}`;
};
