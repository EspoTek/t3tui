// `t3tui whereami`: for an agent, the machine the user's last message in its
// thread was sent from (see sent-from.ts). It runs on the thread's machine,
// where T3 names the thread in T3CODE_THREAD_ID.
import {localConnection, localToken, runningVersion} from '../t3/backend.ts';
import {describeSender, type Message} from '../t3/sent-from.ts';

export const whereami = async () => {
	const threadId = process.env['T3CODE_THREAD_ID'];
	if (!threadId) throw new Error('T3CODE_THREAD_ID is not set: run this from an agent in a T3 thread');
	const conn = localConnection(localToken(runningVersion()));
	// What T3 sends on opening a thread, which holds all of its messages. The
	// shorter read (getThreadProjection) has only its newest part, and after a
	// long turn the user's last message is no longer in it.
	const messages = await new Promise<Message[]>((resolve, reject) => {
		conn.call('orchestration.subscribeThread', {threadId}, values => {
			for (const v of values as {kind: string; projection?: {messages: Message[]}}[]) if (v.kind === 'snapshot' && v.projection) resolve(v.projection.messages);
		}).catch(reject);
	});
	conn.close();
	console.log(describeSender(messages));
};
