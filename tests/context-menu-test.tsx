// The right-click menu, end to end in the real Workspace against a fake
// backend, with mouse reports sent through the app's own filter (mouse.ts):
// what a right-click, a Ctrl+click and a ⌥-click open on a web address, a
// file, a code block, an image, the selection and a row of the thread list,
// what each item does, and that a right-click on nothing in particular opens
// nothing. What would be opened, copied and shown in the file manager goes to
// stand-in programs that write it to files, and Downloads is a scratch
// folder. Last, ⌥⇧T and ⌥T switching the terminal pane between a shell
// on this machine and one on the thread's. Each step waits for what it
// changed (acted.mts, until.mts).
//   npx tsx tests/context-menu-test.tsx
import {EMPTY} from '../src/desk/desk.ts';
import {PassThrough} from 'node:stream';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import {KICKED_FOR_GOOD, type Asset, type Backend, type Msg, type Snapshot, type Thread} from '../src/ui/model.ts';
import {acted} from './acted.mts';
import {until} from './until.mts';

// The programs and folders are named before the modules that read them load.
const dir = mkdtempSync(join(tmpdir(), 't3tui-context-menu-'));
const recorder = (name: string, take: string) => {
	mkdirSync(join(dir, name));
	const script = join(dir, `${name}.sh`);
	writeFileSync(script, `#!/bin/sh\nn=$(ls "${dir}/${name}" | wc -l | tr -d ' ')\n${take} > "${dir}/${name}.part" && mv "${dir}/${name}.part" "${dir}/${name}/$n"\n`);
	chmodSync(script, 0o755);
	let taken = 0;
	// What the program was given the next time it ran, or null if it didn't run.
	const next = async () => {
		const file = join(dir, name, String(taken));
		if (!(await until(() => existsSync(file), 5000))) return null;
		taken++;
		return readFileSync(file, 'latin1');
	};
	// Whether it has run since the last `next`.
	const ran = () => existsSync(join(dir, name, String(taken)));
	return {script, next, ran};
};
const opens = recorder('opened', 'printf "%s" "$1"');
const copies = recorder('copied', 'cat');
const reveals = recorder('revealed', 'printf "%s" "$1"');
const downloads = join(dir, 'Downloads');
mkdirSync(downloads);
process.env['T3TUI_OPEN'] = opens.script;
process.env['T3TUI_COPY'] = copies.script;
process.env['T3TUI_REVEAL'] = reveals.script;
process.env['T3TUI_DOWNLOADS'] = downloads;
process.env['T3TUI_SETTINGS'] = join(dir, 'settings.json');
process.env['T3TUI_HISTORY'] = join(dir, 'history.jsonl');
process.env['T3TUI_DESK'] = join(dir, 'desk.json');
delete process.env['SSH_TTY'];
const {Workspace} = await import('../src/ui/Workspace.tsx');
const {BackendContext} = await import('../src/ui/backend.tsx');
const {KeyBusContext, createBus} = await import('../src/ui/keys.tsx');
const {mouseStdin} = await import('../src/ui/mouse.ts');
const {assetLink} = await import('../src/ui/links.ts');

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const thread = (machineId: string, machineName: string): Thread => ({
	id: 'T',
	machineId,
	machineName,
	projectId: 'p',
	projectName: 'proj',
	title: 'Tunnel',
	provider: 'claude',
	model: 'Opus',
	modelId: 'claude-opus-5-5',
	effort: null,
	mode: 'full-access',
	modeNext: null,
	providerInstanceId: 'claudeAgent',
	runId: null,
	status: 'attention',
	reason: 'finished',
	needs: 0, stands: null,
	kickedUntil: null,
	updatedAt: Date.now(),
	lastWroteAt: Date.now(),
	startedAt: null,
	branch: null,
	worktree: null,
	cwd: '/w',
	pr: null,
});
const IMAGE: Asset = {kind: 'attachment', attachmentId: 'att-1', name: 'shot.png', mimeType: 'image/png'};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x10]);
const messages: Msg[] = [
	{kind: 'user', id: 'u', text: 'Set up the tunnel.', at: Date.now()},
	{kind: 'assistant', id: 'a', text: 'Working on it. See [the docs](https://example.com/docs) and [http.ts:42](/w/src/http.ts:42).\n\n```ts\nconst alpha = 1;\nconst beta = 2;\n```\n\nThat is all.'},
	{kind: 'open', id: 'o', what: 'image', title: 'shot.png', target: assetLink(IMAGE)},
];
// Calls the menu makes of the backend, as name and arguments.
const calls: string[] = [];
const fakeBackend = (local: boolean): Backend => {
	const machineId = local ? 'm' : 'r';
	const snap: Snapshot = {
		connection: {state: 'ready', detail: null},
		machines: [{id: machineId, environmentId: `env-${machineId}`, name: local ? 'Mac' : 'omarchy', local, online: true, connecting: false, listed: true}, ...(local ? [] : [{id: 'm', environmentId: 'env-m', name: 'Mac', local: true, online: true, connecting: false, listed: true}])],
		machinesListed: true,
		projects: [{id: 'p', machineId, machineName: local ? 'Mac' : 'omarchy', name: 'proj', path: '~/w', root: '/w', repo: null, lastUsedAt: Date.now(), scratch: false}],
		threads: [thread(machineId, local ? 'Mac' : 'omarchy')],
		details: {T: {messages, requests: [], problem: null, queued: [], context: null, desk: EMPTY, noPage: null}},
		aside: null,
		usage: [],
		models: {},
		modelless: {},
		logins: {},
		outputs: new Map(),
		repos: {[machineId]: {state: 'done', repos: []}},
	};
	// A file fetched through T3 lands in a fresh folder of its own, as fetched.ts puts it.
	const fetchedCopy = (name: string, contents: Buffer) => {
		const file = join(mkdtempSync(join(dir, 'fetched-')), name);
		writeFileSync(file, contents);
		return file;
	};
	const known: Partial<Backend> = {
		snapshot: () => snap,
		subscribe: () => () => {},
		openThread: () => {},
		readOutputs: () => {},
		findRepos: () => {},
		agentCommands: () => [],
		setKicked: async (id, until) => void calls.push(`setKicked ${id} ${until === KICKED_FOR_GOOD ? 'for good' : until}`),
		fetchAsset: async (id, asset) => (calls.push(`fetchAsset ${id} ${asset.name}`), {path: fetchedCopy(asset.name, PNG), copiedFrom: null}),
		localFile: async (id, path) => (calls.push(`localFile ${id} ${path}`), {path: fetchedCopy('http.ts', Buffer.from('export {};\n')), copiedFrom: 'omarchy'}),
		// T3 says which folder it opened the shell in: for the client terminal
		// of a thread on another machine, the home folder here.
		openTerminal: async (id, kind) => {
			calls.push(`openTerminal ${id} ${kind}`);
			return {cwd: kind === 'client' && !local ? '/Users/me' : '/w', write: data => void calls.push(`write ${data}`), resize: () => {}, onData: () => () => {}, close: () => {}};
		},
	};
	return new Proxy(known, {get: (target, name: string) => target[name as keyof Backend] ?? (() => Promise.reject(new Error(`unexpected call: ${name}`)))}) as Backend;
};

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
// Wide enough that the thread list shows.
const W = 130;
const H = 40;
const start = async (local: boolean) => {
	const {bus, dispatch} = createBus();
	const source = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => source, ref: () => source, unref: () => source});
	const out = Object.assign(new PassThrough(), {columns: W, rows: H, isTTY: true});
	const stdin = mouseStdin(source as unknown as NodeJS.ReadStream, out);
	const term = new xterm.Terminal({cols: W, rows: H, allowProposedApi: true, convertEol: true});
	out.on('data', (d: Buffer) => term.write(d));
	let app!: Instance;
	await acted(() => {
		app = render(
			<KeyBusContext.Provider value={bus}>
				<BackendContext.Provider value={fakeBackend(local)}>
					<Workspace width={W} height={H} session={{resume: null, release: null, leftover: null}} />
				</BackendContext.Provider>
			</KeyBusContext.Provider>,
			{stdout: out as unknown as NodeJS.WriteStream, stdin, patchConsole: false, exitOnCtrlC: false},
		);
	});
	const key = async (input: string, k: Partial<Key> = {}) => {
		await acted(() => dispatch(input, {...noKey, ...k}, () => {}));
		await app.waitUntilRenderFlush();
	};
	const report = async (text: string) => {
		await acted(async () => {
			source.write(text);
			await new Promise(done => setImmediate(done));
		});
		await app.waitUntilRenderFlush();
	};
	const cell = (col: number, row: number) => `${col + 1};${row + 1}`;
	const screen = async () => {
		await app.waitUntilRenderFlush();
		await new Promise<void>(done => term.write('', done));
		const lines: string[] = [];
		for (let y = 0; y < H; y++) lines.push(term.buffer.active.getLine(y)!.translateToString(true));
		lastFrame = lines.join('\n');
		return lines;
	};
	await key('1', {meta: true});
	await screen();
	// Where some text is on screen now: its row, and the column it starts at.
	const at = async (text: string) => {
		const lines = await screen();
		const row = lines.findIndex(l => l.includes(text));
		if (row === -1) throw new Error(`not on screen: ${text}\n${lastFrame}`);
		return {row, col: lines[row]!.indexOf(text)};
	};
	const shows = async (text: string) => (await screen()).some(l => l.includes(text));
	return {
		at,
		shows,
		key,
		report,
		// The left button down and up on a cell, with the modifier bits of a report added.
		click: (col: number, row: number, mods = 0) => report(`\x1b[<${mods};${cell(col, row)}M\x1b[<${mods};${cell(col, row)}m`),
		rightClick: (col: number, row: number) => report(`\x1b[<2;${cell(col, row)}M\x1b[<2;${cell(col, row)}m`),
		// The pointer moving with no button held.
		hover: (col: number, row: number) => report(`\x1b[<35;${cell(col, row)}M`),
		drag: async (from: [number, number], to: [number, number]) => {
			await report(`\x1b[<0;${cell(...from)}M`);
			await report(`\x1b[<32;${cell(...to)}M`);
			await report(`\x1b[<0;${cell(...to)}m`);
		},
		stop: () => app.unmount(),
	};
};

// ---- a thread on this machine ----------------------------------------------------

{
	const ws = await start(true);
	const docs = await ws.at('the docs');

	// A web address.
	await ws.rightClick(docs.col + 2, docs.row);
	check('a right-click on a web address opens its menu', (await ws.shows('Open in your browser')) && (await ws.shows('Copy address')));
	check('headed with the address', await ws.shows('https://example.com/docs'));
	await ws.key('', {downArrow: true});
	await ws.key('\r', {return: true});
	same('↓ and Enter choose Copy address, which copies it', await copies.next(), 'https://example.com/docs');
	check('and the menu closes', !(await ws.shows('Open in your browser')));
	// Said once the copy program has exited, a moment after it has written what
	// it was given (which is all copies.next waits for), so this waits too.
	check('and says so', await until(() => ws.shows('Copied the address')));

	await ws.click(docs.col + 2, docs.row, 16);
	check('a Ctrl+click opens the same menu', await ws.shows('Open in your browser'));
	await ws.key('\r', {return: true});
	same('Enter on its first item opens the address', await opens.next(), 'https://example.com/docs');

	// Choosing with the mouse.
	await ws.rightClick(docs.col + 2, docs.row);
	const item = await ws.at('Copy address');
	await ws.hover(item.col + 2, item.row);
	await ws.key('\r', {return: true});
	same('the pointer chooses the item it is over', await copies.next(), 'https://example.com/docs');
	await ws.rightClick(docs.col + 2, docs.row);
	const again = await ws.at('Copy address');
	await ws.click(again.col + 2, again.row);
	same('a click on an item does it', await copies.next(), 'https://example.com/docs');

	// Closing it without doing anything.
	await ws.rightClick(docs.col + 2, docs.row);
	await ws.key('', {escape: true});
	check('Esc closes it', !(await ws.shows('Open in your browser')));
	await ws.rightClick(docs.col + 2, docs.row);
	const that = await ws.at('That is all');
	await ws.click(that.col + 2, that.row);
	check('so does a click outside it', !(await ws.shows('Open in your browser')));
	const docsNow = await ws.at('the docs');
	await ws.rightClick(docsNow.col + 2, docsNow.row);
	await ws.click(W - 3, docsNow.row - 2 >= 0 ? docsNow.row - 2 : docsNow.row + 2);
	check('and that click does nothing else: no link opens', !opens.ran());

	// Nothing in particular.
	await ws.rightClick(that.col + 2, that.row);
	check('a right-click on plain text opens no menu', !(await ws.shows('Copy')) && !(await ws.shows('╭')));

	// ⌥-click: ⌥ adds 8 to the button in a mouse report.
	await ws.click(docs.col + 2, docs.row, 8);
	check('a ⌥-click opens the menu', await ws.shows('Open in your browser'));
	check('and no link opens', !opens.ran());
	await ws.key('', {escape: true});
	// Another cell, or the two clicks would be a double click.
	await ws.click(docs.col + 4, docs.row);
	same('a plain click still opens the link', await opens.next(), 'https://example.com/docs');
	const all = await ws.at('That is all');
	await ws.report(`\x1b[<8;${all.col + 1};${all.row + 1}M`);
	await ws.report(`\x1b[<40;${all.col + 4};${all.row + 1}M`);
	await ws.report(`\x1b[<8;${all.col + 4};${all.row + 1}m`);
	check('a ⌥-drag opens no menu', !(await ws.shows('╭')));
	await ws.key('c', {meta: true});
	same('and still selects, as a rectangle', await copies.next(), 'That');

	// A file on this machine.
	const file = await ws.at('http.ts:42');
	await ws.rightClick(file.col + 2, file.row);
	check('a file on this machine: Open, Show, Edit at the cited line, Copy path', (await ws.shows('Open')) && (await ws.shows('Show in')) && (await ws.shows('Edit at line 42 in the terminal')) && (await ws.shows('Copy path')));
	check('but no Save to Downloads, since it is here already', !(await ws.shows('Save to Downloads')));
	const show = await ws.at('Show in');
	await ws.click(show.col + 2, show.row);
	same('Show in Finder shows the file', await reveals.next(), '/w/src/http.ts');
	await ws.rightClick(file.col + 2, file.row);
	const edit = await ws.at('Edit at line 42');
	await ws.click(edit.col + 2, edit.row);
	check('Edit opens a terminal of its own on the thread’s machine', await until(() => calls.includes('openTerminal T command'), 5000), JSON.stringify(calls));
	check('which runs $EDITOR at the cited line', await until(() => calls.includes("write exec ${EDITOR:?is not set, so there is no editor to open the file in} +42 '/w/src/http.ts'\r"), 5000), JSON.stringify(calls));
	// ⌥T, as outside the app's window, hides the terminal again.
	await ws.key('t', {meta: true});
	check('and the terminal can be hidden again', !(await ws.shows('terminal  Mac')));
	await ws.rightClick(file.col + 2, file.row);
	const path = await ws.at('Copy path');
	await ws.click(path.col + 2, path.row);
	same('Copy path copies the path without the line', await copies.next(), '/w/src/http.ts');

	// A code block.
	const code = await ws.at('const beta');
	await ws.rightClick(code.col + 3, code.row);
	check('a code block has a menu of its own', (await ws.shows('Code block')) && (await ws.shows('Copy code')));
	await ws.key('\r', {return: true});
	same('Copy code copies the whole block', await copies.next(), 'const alpha = 1;\nconst beta = 2;');

	// The selection.
	const working = await ws.at('Working on it');
	await ws.drag([working.col, working.row], [working.col + 12, working.row]);
	await ws.rightClick(working.col + 4, working.row);
	check('a right-click in the selection offers it', (await ws.shows('Selected text')) && (await ws.shows('Quote in your message')));
	await ws.key('', {escape: true});
	await ws.click(working.col + 4, working.row, 8);
	check('so does a ⌥-click, which leaves the selection in place for it', await ws.shows('Selected text'));
	await ws.key('\r', {return: true});
	same('Copy copies it', await copies.next(), 'Working on it');
	await ws.rightClick(working.col + 4, working.row);
	const quote = await ws.at('Quote in your message');
	await ws.click(quote.col + 2, quote.row);
	check('Quote in your message puts it in the input as a quote', await ws.shows('> Working on it'));
	const docsSel = await ws.at('the docs');
	await ws.rightClick(docsSel.col + 2, docsSel.row);
	check('a right-click outside the selection offers only what is there', (await ws.shows('Open in your browser')) && !(await ws.shows('Selected text')));
	await ws.key('', {escape: true});

	// An image the agent gave.
	const shot = await ws.at('shot.png');
	await ws.rightClick(shot.col + 2, shot.row);
	check('an image: Open, Save to Downloads, Copy image', (await ws.shows('Save to Downloads')) && (await ws.shows('Copy image')));
	const save = await ws.at('Save to Downloads');
	await ws.click(save.col + 2, save.row);
	check('Save to Downloads puts it there under its own name', await until(() => existsSync(join(downloads, 'shot.png')), 5000));
	check('with its contents', existsSync(join(downloads, 'shot.png')) && readFileSync(join(downloads, 'shot.png')).equals(PNG));
	// The scratch folder's path can be longer than the line (macOS's /var/folders/…), so only its start is sure to show.
	check('and says where', await until(async () => ws.shows(`Saved shot.png as ${join(downloads, 'shot.png').slice(0, 20)}`), 5000));
	await ws.rightClick(shot.col + 2, shot.row);
	await ws.click(save.col + 2, save.row);
	check('a second save takes the next free name, as a browser does', await until(() => existsSync(join(downloads, 'shot (1).png')), 5000));
	await ws.rightClick(shot.col + 2, shot.row);
	const copyImage = await ws.at('Copy image');
	await ws.click(copyImage.col + 2, copyImage.row);
	same('Copy image hands over the image itself', Buffer.from((await copies.next()) ?? '', 'latin1').toString('hex'), PNG.toString('hex'));

	// A thread in the thread list.
	const row = await ws.at('Tunnel');
	await ws.rightClick(row.col + 1, row.row);
	check('a thread in the list: Settle, Kick, Copy link', (await ws.shows('Settle')) && (await ws.shows('Kick')) && (await ws.shows('Copy link')));
	check('but not Open, for the thread that is open', !(await ws.shows('│ Open')) && !(await ws.shows('❯ Open ')));
	const link = await ws.at('Copy link');
	await ws.click(link.col + 2, link.row);
	same('Copy link copies T3’s link to the thread', await copies.next(), 't3-thread://v2/env-m/T');
	await ws.rightClick(row.col + 1, row.row);
	const kick = await ws.at('Kick');
	await ws.click(kick.col + 2, kick.row);
	check('Kick kicks it', await until(() => calls.includes('setKicked T for good'), 5000), JSON.stringify(calls));
	const title = await ws.at(' t3tui ');
	await ws.rightClick(title.col + 2, title.row);
	check('a right-click on the list’s title opens no menu', !(await ws.shows('Copy link')));
	ws.stop();
}

// ---- a thread on another machine ---------------------------------------------------

{
	const ws = await start(false);
	const file = await ws.at('http.ts:42');
	await ws.rightClick(file.col + 2, file.row);
	check('a file on another machine: Open a copy, Save to Downloads', (await ws.shows('Open a copy here')) && (await ws.shows('Save to Downloads')));
	check('headed with the machine it is on', await ws.shows('http.ts:42 on omarchy'));
	check('and no Show in Finder, since it isn’t here', !(await ws.shows('Show in')));
	const save = await ws.at('Save to Downloads');
	await ws.click(save.col + 2, save.row);
	check('Save to Downloads fetches it and puts it there', await until(() => existsSync(join(downloads, 'http.ts')), 5000));
	check('fetched through T3 from its own machine', calls.includes('localFile T /w/src/http.ts'), JSON.stringify(calls));
	same('with its contents', existsSync(join(downloads, 'http.ts')) ? readFileSync(join(downloads, 'http.ts'), 'utf8') : null, 'export {};\n');

	// ⌥⇧T (⌘⇧T in the app): a shell on this machine, not the thread's.
	await ws.key('T', {meta: true, shift: true});
	check('⌥⇧T opens the thread’s client terminal', await until(() => calls.includes('openTerminal T client'), 5000), JSON.stringify(calls));
	check('titled with this machine and the folder T3 opened it in', await until(() => ws.shows('terminal  Mac  /Users/me'), 5000));
	check('and hidden with the same key', await ws.shows('opt+shift+t hides it'));
	await ws.key('t', {meta: true});
	check('⌥T then shows the shell on the thread’s machine in its place', await until(() => calls.includes('openTerminal T shell'), 5000), JSON.stringify(calls));
	check('titled with that machine', await until(() => ws.shows('terminal  omarchy  /w'), 5000));
	await ws.key('T', {meta: true, shift: true});
	check('⌥⇧T goes back to the client terminal', await until(() => ws.shows('terminal  Mac  /Users/me'), 5000));
	await ws.key('T', {meta: true, shift: true});
	check('and pressed again hides it', !(await ws.shows('terminal  ')));
	ws.stop();
}

rmSync(dir, {recursive: true});
console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
