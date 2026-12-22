// `t3tui whereami`: for an agent, the machine the user's last message in its
// thread was sent from (see sent-from.ts). It runs on the thread's machine,
// where T3 names the thread in T3CODE_THREAD_ID.
import {localConnection, localToken, readProjection, runningVersion} from '../t3/backend.ts';
import {describeSender} from '../t3/sent-from.ts';

export const whereami = async () => {
	const threadId = process.env['T3CODE_THREAD_ID'];
	if (!threadId) throw new Error('T3CODE_THREAD_ID is not set: run this from an agent in a T3 thread');
	const conn = localConnection(localToken(runningVersion()));
	const {messages} = await readProjection(conn, threadId);
	conn.close();
	console.log(describeSender(messages));
};
