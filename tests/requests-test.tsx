// What T3 waits on you for, and the items it sends: every kind of turn item
// mapped to lines, the requests read from a projection, and each prompt
// driven by its keys.
//   npx tsx tests/requests-test.tsx
import React from 'react';
import {PassThrough} from 'node:stream';
import {render, type Instance, type Key} from 'ink';
import xterm from '@xterm/headless';
import {buildItemMsgs, pendingRequests, PLAN_IMPLEMENTATION_PREFIX, type Projection, type RuntimeRequest, type TurnItem} from '../src/t3/backend.ts';
import {fullOutput} from '../src/t3/toolOutput.ts';
import {ARM_MS, ApprovalPrompt, FeedbackPrompt, GuestPrompt, LinkPrompt, PlanPrompt, QuestionPrompt, SecretPrompt} from '../src/ui/prompts.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import {transcriptRows} from '../src/ui/Transcript.tsx';
import {linkTarget, markdownOpens} from '../src/ui/links.ts';
import {lockDownPage} from '../src/t3/fetched.ts';
import {outputKey, type Approval, type FeedbackRequest, type GuestMessage, type LinkCandidate, type LinkRequest, type Msg, type PlanReady, type Question, type QuestionItem, type SecretRequest, type ToolOutput} from '../src/ui/model.ts';
import {killRing} from '../src/ui/editor.ts';
import type {PaneHandle} from '../src/ui/selection.ts';
import {acted} from './acted.mts';

let failures = 0;
let lastFrame = '';
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok && process.env['SHOW']) console.log(lastFrame.trimEnd());
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ---- 2. every kind of turn item ----------------------------------------------

const base = (type: string, extra: Record<string, unknown>, id = type): TurnItem => ({id, type, status: 'completed', ordinal: 1, title: null, startedAt: '2026-12-06T00:00:00Z', updatedAt: '2026-12-06T00:00:05Z', threadId: 'T', runId: 'run-1', ...extra});
const request = (extra: Partial<RuntimeRequest>): RuntimeRequest => ({id: 'req', kind: 'command', status: 'resolved', responseCapability: {type: 'live'}, ...extra});
const cases: [string, TurnItem, RuntimeRequest | undefined, (m: Msg[]) => boolean][] = [
	['user message with an image attached', base('user_message', {text: 'look', attachments: [{type: 'image', id: 'att-1', name: 'shot.png', mimeType: 'image/png', sizeBytes: 5}]}), undefined, m => m[0]?.kind === 'user' && m[1]?.kind === 'open' && m[1].what === 'image' && linkTarget(m[1].target)?.kind === 'asset'],
	['assistant message', base('assistant_message', {text: 'hi', streaming: false}), undefined, m => m[0]?.kind === 'assistant'],
	['reasoning', base('reasoning', {text: 'mulling', streaming: false}), undefined, m => m[0]?.kind === 'thinking'],
	['proposed plan', base('proposed_plan', {planId: 'p', markdown: '# Plan\n- one', streaming: false}), undefined, m => m[0]?.kind === 'plan'],
	['todo list', base('todo_list', {planId: 'p', steps: [{id: '1', text: 'Read', status: 'completed'}, {id: '2', text: 'Write', status: 'running'}, {id: '3', text: 'Check', status: 'pending'}], explanation: 'Halfway'}), undefined, m => m[0]?.kind === 'todo' && m[0].steps.length === 3],
	['command', base('command_execution', {input: 'ls', output: 'a\nb', exitCode: 0}), undefined, m => m[0]?.kind === 'tool' && m[0].name === 'Bash'],
	['T3 preparing the workspace (hidden, as in T3)', base('command_execution', {input: 'Preparing workspace'}), undefined, m => m.length === 0],
	['file change', base('file_change', {fileName: '/w/a.ts', additions: 1, deletions: 0, diffStr: '@@ -1 +1 @@\n+x'}), undefined, m => m[0]?.kind === 'diff'],
	['file search', base('file_search', {pattern: '*.ts'}), undefined, m => m[0]?.kind === 'tool'],
	['web search', base('web_search', {patterns: ['t3']}), undefined, m => m[0]?.kind === 'tool'],
	['subagent', base('subagent', {prompt: 'do it', result: 'done'}), undefined, m => m[0]?.kind === 'tool' && m[0].name === 'Agent'],
	['send_to_user', base('dynamic_tool', {toolName: 'mcp__t3-code__send_to_user', input: {}, output: {sentMessage: '**Hi**'}, outputOmitted: true}), undefined, m => m.length === 1 && m[0]?.kind === 'assistant' && m[0].text === '**Hi**'],
	['html_render', base('dynamic_tool', {toolName: 'mcp__t3-code__html_render', input: {}, output: {htmlRender: {attachmentId: 'att-html', title: 'Report', height: 300}}, outputOmitted: true}), undefined, m => {
		const t = m[0]?.kind === 'open' ? linkTarget(m[0].target) : null;
		return m.length === 1 && t?.kind === 'asset' && t.asset.kind === 'attachment' && t.asset.attachmentId === 'att-html' && t.asset.name === 'Report.html';
	}],
	['html_render that failed shows as a tool', base('dynamic_tool', {toolName: 'mcp__t3-code__html_render', input: {}, output: {isError: true, content: [{type: 'text', text: 'nope'}]}}), undefined, m => m[0]?.kind === 'tool'],
	['an image the agent viewed', base('dynamic_tool', {toolName: 'Read', input: {file_path: '/w/a.png'}, viewedImagePath: '/w/a.png'}), undefined, m => m[0]?.kind === 'tool' && m[1]?.kind === 'open' && m[1].target === '/w/a.png'],
	['a tool that returned images (T3 leaves them out, as its own conversation does)', base('dynamic_tool', {toolName: 'mcp__x__shot', input: {}, output: {}, outputOmitted: true}), undefined, m => m.length === 1 && m[0]?.kind === 'tool'],
	['an MCP app', base('dynamic_tool', {toolName: 'mcp__weather__forecast', input: {}, output: {t3McpApp: {attachmentId: 'att-app', server: 'weather', tool: 'forecast'}}}), undefined, m => m[1]?.kind === 'open' && m[1].what === 'app'],
	['ExitPlanMode (shown as the plan)', base('dynamic_tool', {toolName: 'ExitPlanMode', input: {}}), undefined, m => m.length === 0],
	['AskUserQuestion (shown as the answers)', base('dynamic_tool', {toolName: 'AskUserQuestion', input: {}}), undefined, m => m.length === 0],
	['approved', base('approval_request', {requestId: 'req', requestKind: 'command', prompt: 'rm x'}), request({decision: 'accept'}), m => m[0]?.kind === 'event' && m[0].tone === 'ok'],
	['declined', base('approval_request', {requestId: 'req', requestKind: 'command', prompt: 'rm x'}), request({decision: 'decline', feedback: 'no'}), m => m[0]?.kind === 'event' && m[0].tone === 'err'],
	['stopped', base('approval_request', {requestId: 'req', requestKind: 'command', prompt: 'rm x'}), request({decision: 'cancel'}), m => m[0]?.kind === 'event' && m[0].tone === 'err'],
	['approval that ended unanswered', base('approval_request', {requestId: 'req', requestKind: 'command', prompt: 'rm x'}), request({status: 'expired'}), m => m[0]?.kind === 'event' && m[0].tone === 'muted'],
	['approval still waiting (shown as a prompt)', base('approval_request', {requestId: 'req', requestKind: 'command', prompt: 'rm x'}), request({status: 'pending'}), m => m.length === 0],
	['questions answered', base('user_input_request', {requestId: 'req', questions: [{id: 'q', header: 'H', question: 'Which?', options: []}]}), request({kind: 'user_input', answers: {q: ['A', 'B']}}), m => m[0]?.kind === 'event' && m[0].lines[0]!.includes('A, B')],
	['questions unanswered', base('user_input_request', {requestId: 'req', questions: [{id: 'q', header: 'H', question: 'Which?', options: []}]}), request({kind: 'user_input', status: 'cancelled'}), m => m[0]?.kind === 'event'],
	['secret saved', base('secret_request', {label: 'Token', reason: '', secretStatus: 'saved'}), undefined, m => m[0]?.kind === 'event' && m[0].tone === 'ok'],
	['secret declined', base('secret_request', {label: 'Token', reason: '', secretStatus: 'declined'}), undefined, m => m[0]?.kind === 'event'],
	['machine linked', base('link_request', {reason: '', linkStatus: 'linked', linkedLabel: 'Someone’s Studio box', linkedAccess: 'auto'}), undefined, m => m[0]?.kind === 'event' && m[0].title.includes('Studio box') && !m[0].title.includes('’s')],
	['link failed', base('link_request', {reason: '', linkStatus: 'failed', failure: 'refused'}), undefined, m => m[0]?.kind === 'event' && m[0].tone === 'err'],
	['feedback sent', base('feedback_request', {preview: {}, feedbackStatus: 'sent'}), undefined, m => m[0]?.kind === 'event'],
	['interrupt requested', base('run_interrupt_request', {message: 'Stopped by user'}), undefined, m => m[0]?.kind === 'event'],
	['interrupted', base('run_interrupt_result', {message: 'x'}), undefined, m => m[0]?.kind === 'interrupted'],
	['warning notice', base('system_notice', {message: 'Careful\nmore', level: 'warning'}), undefined, m => m[0]?.kind === 'event' && m[0].tone === 'warn' && m[0].lines[0] === 'more'],
	['error notice', base('system_notice', {message: 'Broke', level: 'error'}), undefined, m => m[0]?.kind === 'event' && m[0].tone === 'err'],
	['error with a Google verification link', base('error', {failure: {class: 'permission_error', message: 'Verify', code: null, retryable: null, verificationUrl: 'https://accounts.google.com/signin/continue?x=1'}}), undefined, m => m[0]?.kind === 'error' && m[1]?.kind === 'open' && m[1].what === 'link'],
	['workspace preparation cancelled (hidden, as in T3)', base('error', {status: 'cancelled', failure: {class: 'unknown', message: 'x', code: 'workspace_preparation_failed', retryable: null}}), undefined, m => m.length === 0],
	['compaction', base('compaction', {driver: 'claudeAgent', beforeTokenCount: 75852, afterTokenCount: 18227}), undefined, m => m[0]?.kind === 'event' && m[0].title.includes('75.9k')],
	['handoff', base('handoff', {toModel: 'gpt-6', summary: 'carried over'}), undefined, m => m[0]?.kind === 'event' && m[0].title.includes('gpt-6')],
	['fork', base('fork', {source: {type: 'run', threadId: 't', runId: 'r'}, targetThreadId: 't2'}), undefined, m => m[0]?.kind === 'event'],
	['thread created', base('thread_created', {targetThreadId: 't2', targetRunId: null, targetProviderInstanceId: 'codex', targetModel: 'gpt-6'}), undefined, m => m[0]?.kind === 'event'],
	['notification', base('notification', {source: {kind: 'command'}, outcome: 'failed', summary: 'Build failed', detail: 'exit 1'}), undefined, m => m[0]?.kind === 'event' && m[0].tone === 'err'],
	['checkpoint (hidden, as in T3)', base('checkpoint', {checkpointId: 'c', scopeId: 's', files: []}), undefined, m => m.length === 0],
	['a kind newer than t3tui', base('hologram', {}), undefined, m => m[0]?.kind === 'event' && m[0].title.includes('hologram')],
];
const all: Msg[] = [];
for (const [name, item, req, ok] of cases) {
	const msgs = buildItemMsgs(item, '/w', req);
	all.push(...msgs);
	check(`item: ${name}`, ok(msgs), JSON.stringify(msgs));
}
console.log('\n--- how they are drawn (ctrl+o expanded) ---');
for (const row of transcriptRows({model: 'M', effort: null, machineName: 'here', cwd: '/w', provider: 'claude'}, all, 100, true, 'today', new Map()).slice(9)) console.log(row.map(s => s.text).join(''));

// ---- 3. requests read from a projection ---------------------------------------

const item = (type: string, extra: Record<string, unknown>, id: string, ordinal: number, visibility = 'local') => ({item: base(type, {...extra, status: 'waiting'}, id), visibility, ordinal});
const projection = {
	thread: {id: 'T', interactionMode: 'default', guestShare: {guestName: 'Ana', messages: [{id: 'g1', text: 'from a guest', status: 'pending'}, {id: 'g0', text: 'old', status: 'sent'}]}},
	runs: [],
	plans: [],
	messages: [],
	runtimeRequests: [
		{id: 'a1', kind: 'command', status: 'pending', responseCapability: {type: 'live', supportsFeedback: true}},
		{id: 'a2', kind: 'permission', status: 'pending', responseCapability: {type: 'not_resumable', reason: 'gone'}},
		{id: 'q1', kind: 'user_input', status: 'pending', responseCapability: {type: 'message'}},
		{id: 'r0', kind: 'command', status: 'resolved', responseCapability: {type: 'live'}},
	],
	visibleTurnItems: [
		item('approval_request', {requestId: 'a1', requestKind: 'command', prompt: 'ls', options: [{decision: 'acceptAlways', label: 'Always', warning: 'Risky'}, {decision: 'decline', label: 'No'}]}, 'i1', 1),
		item('approval_request', {requestId: 'a2', requestKind: 'permission', prompt: 'x', fullAccessOverride: 'ask_rule'}, 'i2', 2),
		item('user_input_request', {requestId: 'q1', responseMode: 'message', questions: [{id: 'q', header: 'H', question: 'Q?', options: [{label: ' Yes ', description: 'd', preview: 'p'}], multiSelect: true}]}, 'i3', 3),
		item('approval_request', {requestId: 'r0', requestKind: 'command', prompt: 'old'}, 'i4', 4),
		item('secret_request', {label: 'Key', reason: 'r', secretStatus: 'pending', placeholder: 'sk-'}, 'i5', 5),
		item('link_request', {reason: 'r', hint: 'vps', linkStatus: 'pending'}, 'i6', 6),
		item('feedback_request', {preview: {kind: 'other', subject: 'general', expected: 'e', actual: 'a', workaround: 'w', trace: {turns: 2}}, conversationTrace: {}, feedbackStatus: 'pending'}, 'i7', 7),
		item('secret_request', {label: 'Inherited', reason: 'r', secretStatus: 'pending'}, 'i8', 8, 'inherited'),
	].map(({item: it, visibility, ordinal}) => ({item: {...it, ordinal}, visibility})),
} as unknown as Projection;
const found = pendingRequests(projection, null);
same('requests come out oldest first, guests last, inherited cards left out', found.map(r => r.kind), ['approval', 'approval', 'question', 'secret', 'link', 'feedback', 'guest']);
const a1 = found[0] as Approval;
check('an agent’s own approval choices keep their labels and warnings', a1.options[0]?.decision === 'acceptAlways' && a1.options[0].warning === 'Risky' && a1.feedback && a1.live);
const a2 = found[1] as Approval;
check('an approval whose session has gone is not live, and says why full access asks', !a2.live && a2.whyAsked !== null && a2.options.length === 4);
const q1 = found[2] as Question;
check('a question asked while the agent kept working can be dismissed', q1.dismissible && q1.live && q1.items[0]!.options[0]!.value === 'Yes' && q1.items[0]!.options[0]!.preview === 'p' && q1.items[0]!.multiSelect);
check('a secret request with no fields asks for one value', found[3]?.kind === 'secret' && found[3].single && found[3].fields[0]!.placeholder === 'sk-');
check('a feedback report can carry the conversation', found[5]?.kind === 'feedback' && found[5].canIncludeConversation && found[5].report.turns === 2);
check('a guest’s pending message is asked about, with the guest’s name', found[6]?.kind === 'guest' && found[6].guest === 'Ana' && found[6].text === 'from a guest');

// A plan in plan mode, once the agent has stopped: the newest one still active.
const planned = (mode: string, runs: {status: string}[], status = 'active') =>
	pendingRequests(
		{
			thread: {id: 'T', interactionMode: mode, guestShare: null},
			runs,
			plans: [{id: 'p-old', kind: 'proposed_plan', status: 'superseded'}, {id: 'p-new', kind: 'proposed_plan', status}],
			messages: [],
			runtimeRequests: [],
			visibleTurnItems: [
				{item: base('proposed_plan', {planId: 'p-old', markdown: 'old plan'}, 'pi1'), visibility: 'local'},
				{item: base('proposed_plan', {planId: 'p-new', markdown: '# New plan'}, 'pi2'), visibility: 'local'},
			],
		} as unknown as Projection,
		null,
	);
same('plan: a plan ready in plan mode is asked about, the newest active one', planned('plan', [{status: 'completed'}]).map(r => (r.kind === 'plan' ? [r.planId, r.markdown] : r.kind)), [['p-new', '# New plan']]);
same('plan: not while the agent is still working', planned('plan', [{status: 'running'}]), []);
same('plan: not out of plan mode', planned('default', []), []);
same('plan: not once the plan is carried out', planned('plan', [], 'completed'), []);
const approvedMsgs = buildItemMsgs(base('user_message', {text: `${PLAN_IMPLEMENTATION_PREFIX}# New plan`, attachments: []}), '/w', undefined);
check('plan: the message that carries a plan out is shown as your approval', approvedMsgs.length === 1 && approvedMsgs[0]!.kind === 'event' && approvedMsgs[0]!.tone === 'ok');

// ---- whole tool outputs ----------------------------------------------------------

// Shapes T3 0.1.12 stored for real calls (orchestration.getTurnItem), with the
// image bytes T3 keeps elsewhere left out, as T3 leaves them out.
const longReport = Array.from({length: 300}, (_, i) => `Report line ${i + 1}: all systems nominal`).join('\n');
const reportOut = fullOutput(base('dynamic_tool', {toolName: 'mcp__demo__long_report', output: [{type: 'text', text: longReport}]}));
check('output: long text comes back whole', reportOut.text === longReport && reportOut.images.length === 0);
const shotOut = fullOutput(base('dynamic_tool', {toolName: 'mcp__demo__screenshot', output: [{type: 'text', text: 'Screenshot of the demo screen'}, {type: 'image', mimeType: 'image/png'}, {type: 'text', text: '[Image: source: /x]'}]}));
same('output: a screenshot gives its text and one image, with no [image] marker', [shotOut.text, shotOut.images], ['Screenshot of the demo screen\n[Image: source: /x]', [{mimeType: 'image/png'}]]);
const readOut = fullOutput(base('dynamic_tool', {toolName: 'Read', viewedImagePath: '/w/a.png', output: {content: [{type: 'image', mimeType: 'image/png'}], structuredContent: {type: 'image', file: {type: 'image/png'}}}}));
check('output: a picture the agent viewed isn’t listed twice', readOut.images.length === 0 && !String(readOut.text).includes('[image]'));
same('output: JSON is laid out', fullOutput(base('dynamic_tool', {toolName: 'x', output: {content: [{type: 'text', text: '{"a":1,"b":[2]}'}]}})).text, '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
same('output: an SVG isn’t an image', fullOutput(base('dynamic_tool', {toolName: 'x', output: [{type: 'image', mimeType: 'image/svg+xml'}]})).images, []);
same('output: a command’s whole output', fullOutput(base('command_execution', {input: 'ls', output: 'a\nb'})).text, 'a\nb');
const trimmed = buildItemMsgs(base('dynamic_tool', {toolName: 'mcp__demo__screenshot', input: {}, output: null, outputOmitted: true}), '/w', undefined)[0]!;
const running = buildItemMsgs(base('dynamic_tool', {toolName: 'mcp__demo__screenshot', status: 'running', input: {}, outputOmitted: true}), '/w', undefined)[0]!;
check('output: a trimmed tool names where its whole output is read', trimmed.kind === 'tool' && trimmed.full?.itemId === 'dynamic_tool' && trimmed.full.revision === '2026-12-06T00:00:05Z');
check('output: a running tool is read under one revision until it finishes', running.kind === 'tool' && running.full?.revision === 'live');
check('output: an untrimmed tool needs no reading', (buildItemMsgs(base('command_execution', {input: 'ls', output: 'a'}), '/w', undefined)[0] as {full: unknown}).full === null);
const rowsWith = (output: ToolOutput | undefined) => {
	const map = new Map<string, ToolOutput>();
	if (output && trimmed.kind === 'tool') map.set(outputKey(trimmed.full!), output);
	return transcriptRows({model: 'M', effort: null, machineName: 'here', cwd: '/w', provider: 'claude'}, [trimmed], 100, true, 'today', map).slice(9);
};
const text = (rows: ReturnType<typeof rowsWith>) => rows.map(r => r.map(s => s.text).join('')).join('\n');
check('output: while it is read, the expanded view says so', text(rowsWith(undefined)).includes('Loading the full output'));
const ok = rowsWith({state: 'ok', lines: ['first', 'second'], images: [{mimeType: 'image/png'}]});
const imageLink = ok.flat().find(s => s.link)?.link;
const imageTarget = imageLink ? linkTarget(imageLink) : null;
check('output: the whole text, then an image line a click opens', text(ok).includes('first') && text(ok).includes('second') && imageTarget?.kind === 'asset' && imageTarget.asset.kind === 'tool-image' && imageTarget.asset.index === 0 && imageTarget.asset.name.endsWith('.png'));
check('output: a failed read says so', text(rowsWith({state: 'error', message: 'gone'})).includes('gone'));
check('output: folded, the trimmed line stays as it was', !text(transcriptRows({model: 'M', effort: null, machineName: 'here', cwd: '/w', provider: 'claude'}, [trimmed], 100, false, 'today', new Map())).includes('Loading'));

// ---- 4. each prompt, driven by its keys ----------------------------------------

const noKey: Key = {upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false, super: false, hyper: false, capsLock: false, numLock: false};
const K = (k: Partial<Key>) => ({...noKey, ...k});
const keyOf: Record<string, [string, Key]> = {enter: ['', K({return: true})], esc: ['', K({escape: true})], down: ['', K({downArrow: true})], up: ['', K({upArrow: true})], tab: ['', K({tab: true})], left: ['', K({leftArrow: true})], right: ['', K({rightArrow: true})], space: [' ', noKey]};
// A prompt answers to nothing until it has had the keyboard for ARM_MS with no
// key pressed, timed with Date.now (prompts.tsx). Each prompt moves that clock
// on by ARM_MS instead of waiting it out, which would be most of a minute
// over every prompt here.
let skipped = 0;
const realNow = Date.now;
Date.now = () => realNow() + skipped;
// Renders a prompt, presses `keys` (a name above, text typed as it is, or
// "paste:" and text pasted whole), and returns the last frame.
// With `burst`, the keys arrive together, as one read of the terminal can
// bring them, without a redraw between them. `look` runs while the prompt is
// still on screen, for a check that reads its pane.
const drive = async (element: React.ReactElement, keys: string[], width = 100, burst = false, look?: () => void) => {
	const {bus, dispatch, paste} = createBus();
	const stdin = Object.assign(new PassThrough(), {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin, setEncoding: () => stdin});
	const out = Object.assign(new PassThrough(), {columns: width, rows: 60, isTTY: true});
	// Ink redraws only what changed, so the screen is read from a terminal.
	const screen = new xterm.Terminal({cols: width, rows: 60, allowProposedApi: true, convertEol: true});
	const chunks: string[] = [];
	out.on('data', (d: Buffer) => chunks.push(d.toString()));
	let app!: Instance;
	// Once its effects have run (acted.mts), the prompt has the keyboard and
	// has started its wait, which the clock then skips.
	await acted(() => {
		app = render(<KeyBusContext.Provider value={bus}>{element}</KeyBusContext.Provider>, {stdout: out as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, patchConsole: false, exitOnCtrlC: false});
	});
	skipped += ARM_MS;
	const press = (k: string) => {
		const named = keyOf[k];
		if (named) dispatch(named[0], named[1], () => {});
		else if (k.startsWith('paste:')) paste(k.slice('paste:'.length));
		else for (const ch of k) dispatch(ch, noKey, () => {});
	};
	if (burst) await acted(() => keys.forEach(press));
	else for (const k of keys) await acted(() => press(k));
	await app.waitUntilRenderFlush();
	await new Promise<void>(done => screen.write(chunks.join(''), done));
	look?.();
	app.unmount();
	const lines: string[] = [];
	for (let y = 0; y < screen.buffer.active.length; y++) lines.push(screen.buffer.active.getLine(y)!.translateToString(true));
	lastFrame = lines.join('\n');
	return lastFrame;
};
const never = () => {
	throw new Error('not expected');
};
const asked = {threadId: 'T', from: null};
const approval: Approval = {...asked, kind: 'approval', requestId: 'r', requestKind: 'command', prompt: 'rm -rf build', reason: '', options: (['cancel', 'decline', 'acceptForSession', 'accept'] as const).map(decision => ({decision, label: null, warning: null})), feedback: true, live: true, whyAsked: null};
const answers: unknown[] = [];
const take = (...a: unknown[]) => answers.push(a);
// No mouse in these checks: nothing selected, and a handle nobody reads.
const promptProps = {more: 0, width: 100, active: true, onOther: () => false, mouse: {pane: {current: null}, selected: null, onChanged: () => {}}};

answers.length = 0;
let frame = await drive(<ApprovalPrompt {...promptProps} request={approval} onAnswer={take} onRedirect={never} />, ['enter']);
same('approval: T3’s choices in Claude Code’s order, Enter on the first approves', answers, [['accept', null]]);
check('approval: the choices are worded as in Claude Code', frame.indexOf('1. Yes') < frame.indexOf("2. Yes, and don't ask") && frame.includes('3. No, and tell the agent') && frame.includes('4. No, and stop'));
answers.length = 0;
await drive(<ApprovalPrompt {...promptProps} request={approval} onAnswer={take} onRedirect={never} />, ['down', 'down', 'use printf', 'enter']);
same('approval: what you type under No goes with the decline as feedback', answers, [['decline', 'use printf']]);
answers.length = 0;
await drive(<ApprovalPrompt {...promptProps} request={{...approval, feedback: false}} onAnswer={never} onRedirect={take} />, ['down', 'down', 'do this instead', 'enter']);
same('approval: without feedback, it declines and sends what you typed as a message', answers, [['do this instead']]);
answers.length = 0;
await drive(<ApprovalPrompt {...promptProps} request={approval} onAnswer={take} onRedirect={never} />, ['esc']);
same('approval: Esc stops the agent (T3’s cancel)', answers, [['cancel', null]]);
answers.length = 0;
frame = await drive(<ApprovalPrompt {...promptProps} request={{...approval, options: [{decision: 'acceptAlways', label: 'Allow always', warning: 'Applies everywhere'}, {decision: 'decline', label: 'Nope', warning: null}]}} onAnswer={take} onRedirect={never} />, ['esc']);
same('approval: with no cancel offered, Esc declines', answers, [['decline', null]]);
check('approval: the agent’s own labels and warnings are shown', frame.includes('1. Allow always') && frame.includes('Applies everywhere') && frame.includes('2. Nope'));

const question = (items: QuestionItem[], extra: Partial<Question> = {}): Question => ({...asked, kind: 'question', requestId: 'q', items, live: true, dismissible: false, ...extra});
const preview = {id: 'layout', header: 'Layout', question: 'Which layout?', options: [{label: 'Sidebar', description: 'Left nav', value: 'Sidebar', preview: 'SIDEBAR-PREVIEW'}, {label: 'Top', description: 'Top nav', value: 'Top', preview: 'TOP-PREVIEW'}], multiSelect: false, allowCustom: true, initialAnswer: null, required: null};
answers.length = 0;
frame = await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['down']);
check('question: the highlighted option’s preview is shown beside it', frame.includes('TOP-PREVIEW') && !frame.includes('SIDEBAR-PREVIEW'));
frame = await drive(<QuestionPrompt {...promptProps} width={70} request={question([preview])} onSubmit={take} onCancel={never} />, []);
check('question: in a narrow window the preview goes under the options', frame.includes('SIDEBAR-PREVIEW') && frame.indexOf('SIDEBAR-PREVIEW') > frame.indexOf('Top nav'));
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['2']);
same('question: one single-choice question is sent as soon as you pick', answers, [[{layout: 'Top'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['something else', 'enter']);
same('question: typing gives your own answer', answers, [[{layout: 'something else'}]]);
const multi = {id: 'tops', header: 'Toppings', question: 'Which?', options: [{label: 'Cheese', description: '', value: 'Cheese', preview: null}, {label: 'Olives', description: '', value: 'Olives', preview: null}, {label: 'Basil', description: '', value: 'Basil', preview: null}], multiSelect: true, allowCustom: true, initialAnswer: null, required: null};
answers.length = 0;
frame = await drive(<QuestionPrompt {...promptProps} request={question([multi, preview])} onSubmit={take} onCancel={never} />, ['space', 'down', 'down', 'space', 'tab', 'down', 'enter', 'enter']);
same('question: several questions, ticks and a choice, sent together from the review', answers, [[{tops: ['Cheese', 'Basil'], layout: 'Top'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([multi])} onSubmit={take} onCancel={never} />, ['space', 'down', 'down', 'down', '  ', 'enter', 'enter']);
same('question: a blank typed answer leaves the ticks alone (T3’s rule)', answers, [[{tops: ['Cheese']}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([multi])} onSubmit={take} onCancel={never} />, ['space', 'down', 'down', 'down', 'extra', 'enter', 'enter']);
same('question: ticks with a typed note go as one line, the ticks and then the note', answers, [[{tops: 'Cheese — extra'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['keep it tidy', 'up', 'enter']);
same('question: a note typed before choosing goes with the choice', answers, [[{layout: 'Top — keep it tidy'}]]);
answers.length = 0;
frame = await drive(<QuestionPrompt {...promptProps} request={question([preview, multi])} onSubmit={take} onCancel={never} />, ['2', 'left', 'note', 'tab', 'tab', 'enter']);
same('question: a note typed after coming back to a choice goes with it', answers, [[{layout: 'Top — note', tops: []}]]);
frame = await drive(<QuestionPrompt {...promptProps} request={question([preview, multi])} onSubmit={never} onCancel={never} />, ['2', 'left']);
check('question: coming back to a single choice shows which option is chosen', frame.includes('( ) Sidebar') && frame.includes('(•) Top'));
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview, multi])} onSubmit={take} onCancel={never} />, ['2', 'left', '2', 'just text', 'tab', 'tab', 'enter']);
same('question: choosing a chosen option again takes it back, leaving the typed answer alone', answers, [[{layout: 'just text', tops: []}]]);
// The typed answer edits as the input does (editor.ts).
const ctrl = (letter: string): [string, Key] => [letter, K({ctrl: true})];
Object.assign(keyOf, {backspace: ['', K({backspace: true})], 'ctrl+a': ctrl('a'), 'ctrl+e': ctrl('e'), 'ctrl+k': ctrl('k'), 'opt+left': ['', K({leftArrow: true, meta: true})]});
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['helo', 'left', 'l', 'enter']);
same('question: ← moves the cursor through a typed answer', answers, [[{layout: 'hello'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['two three', 'ctrl+a', 'one ', 'ctrl+e', '!', 'opt+left', 'left', 'backspace', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', '?', 'enter']);
same('question: Ctrl+A, Ctrl+E, ⌥←, → and Backspace edit a typed answer where the cursor is', answers, [[{layout: 'one tw three!?'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['keep this cut', 'opt+left', 'ctrl+k', 'backspace', 'enter']);
same('question: Ctrl+K cuts a typed answer from the cursor to its end', answers, [[{layout: 'keep this'}]]);
frame = await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={never} onCancel={never} />, ['abc', 'left', 'left']);
check('question: the cursor is drawn where it is in a typed answer', /3\. abc\s*$/m.test(frame));
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([multi, preview])} onSubmit={take} onCancel={never} />, ['down', 'down', 'down', 'ac', 'left', 'b', 'right', 'right', 'tab', 'down', 'enter', 'enter']);
same('question: with several questions, ← and → stay in a typed answer and Tab still switches', answers, [[{tops: 'abc', layout: 'Top'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([multi, preview])} onSubmit={take} onCancel={never} />, ['down', 'down', 'down', 'right', 'down', 'enter', 'enter']);
same('question: → on an empty typed answer still switches questions', answers, [[{tops: [], layout: 'Top'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={never} onCancel={() => take('cancel')} />, ['esc']);
same('question: Esc cancels', answers, [['cancel']]);
frame = await drive(<QuestionPrompt {...promptProps} request={question([preview], {dismissible: true})} onSubmit={never} onCancel={never} />, []);
check('question: one the agent kept working past says Esc dismisses it', frame.includes('Esc to dismiss'));

const link: LinkRequest = {...asked, kind: 'link', itemId: 'L', reason: 'Testing', url: null, environmentId: null, hint: 'mini', requestedAccess: null};
const machines: LinkCandidate[] = [
	{environmentId: 'e-mini', label: 'Studio box', linked: false, connected: true, urls: ['https://mini.example']},
	{environmentId: 'e-air', label: 'Travel laptop', linked: true, connected: true, urls: []},
];
answers.length = 0;
frame = await drive(<LinkPrompt {...promptProps} request={link} load={async () => machines} onAnswer={take} />, ['enter', 'enter']);
same('link: a connected machine links with Supervised access and a code t3tui gets itself', answers, [[{type: 'link', environmentId: 'e-mini', label: 'Studio box', urls: ['https://mini.example'], access: 'approval-required', pairingCode: null}, 'Studio box']]);
answers.length = 0;
await drive(<LinkPrompt {...promptProps} request={link} load={async () => machines} onAnswer={take} />, ['down', 'enter']);
same('link: a machine already linked is used as it is', answers, [[{type: 'use-existing', environmentId: 'e-air'}, 'Travel laptop']]);
answers.length = 0;
await drive(<LinkPrompt {...promptProps} request={link} load={async () => machines} onAnswer={take} />, ['down', 'down', 'enter', 'down', 'down', 'down', 'enter', 'https://vps.example', 'tab', 'CODE123', 'enter']);
same('link: another address, with full access and a pasted code', answers, [[{type: 'link', environmentId: null, label: null, urls: ['https://vps.example'], access: 'full-access', pairingCode: 'CODE123'}, 'https://vps.example']]);
answers.length = 0;
await drive(<LinkPrompt {...promptProps} request={link} load={async () => machines} onAnswer={take} />, ['esc']);
same('link: Esc declines', answers, [[{type: 'decline'}, '']]);

const feedback: FeedbackRequest = {...asked, kind: 'feedback', itemId: 'F', report: {kind: 'other', subject: 'general', expected: 'e', actual: 'a', workaround: 'w', turns: 3}, canIncludeConversation: true};
answers.length = 0;
frame = await drive(<FeedbackPrompt {...promptProps} request={feedback} onAnswer={take} />, ['2']);
same('feedback: the second choice sends it with the conversation', answers, [[true, true]]);
check('feedback: the report and its outline are shown', frame.includes('What happened') && frame.includes('last 3 turns'));
answers.length = 0;
await drive(<FeedbackPrompt {...promptProps} request={feedback} onAnswer={take} />, ['esc']);
same('feedback: Esc doesn’t send it', answers, [[false, false]]);

const guest: GuestMessage = {...asked, kind: 'guest', messageId: 'G', guest: 'Ana', text: 'please add tests'};
answers.length = 0;
frame = await drive(<GuestPrompt {...promptProps} request={guest} onAnswer={take} onLater={never} />, ['enter']);
same('guest: Enter sends the message', answers, [[true]]);
check('guest: the guest and their message are shown', frame.includes('Ana suggests a message') && frame.includes('please add tests'));
answers.length = 0;
await drive(<GuestPrompt {...promptProps} request={guest} onAnswer={take} onLater={never} />, ['2']);
same('guest: 2 dismisses it', answers, [[false]]);
answers.length = 0;
await drive(<GuestPrompt {...promptProps} request={guest} onAnswer={never} onLater={() => take('later')} />, ['esc']);
same('guest: Esc leaves it for later', answers, [['later']]);

// The secret prompt. Each request is a secret_request item with the fields T3
// 0.1.12 stores (label, reason, url, delivery, then either a placeholder for
// one value or fields with a name, a label, a placeholder and whether to hide
// it), with made-up values, read the way a waiting one is.
const secretOf = (extra: Record<string, unknown>) =>
	pendingRequests({thread: {id: 'T', interactionMode: 'default', guestShare: null}, runs: [], plans: [], messages: [], runtimeRequests: [], visibleTurnItems: [{item: base('secret_request', {label: 'Token for the deploy', reason: 'Used once, never printed.', delivery: 'file', secretStatus: 'pending', status: 'waiting', ...extra}, 'S'), visibility: 'local'}]} as unknown as Projection, null)[0] as SecretRequest;
const oneValue = secretOf({placeholder: 'sk-...'});
const confirm = secretOf({fields: [{name: 'confirm', label: 'Type done after authorising', placeholder: 'done', secret: false}]});
const pair = secretOf({fields: [{name: 'address', label: 'Address on the pairing screen', placeholder: '192.168.1.2:4000', secret: false}, {name: 'code', label: 'Pairing code', placeholder: '123456'}]});
Object.assign(keyOf, {'opt+backspace': ['', K({backspace: true, meta: true})], 'ctrl+u': ctrl('u'), 'ctrl+w': ctrl('w'), delete: ['', K({delete: true})]});
answers.length = 0;
frame = await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['hunter2']);
check('secret: one value is typed as dots, under the request’s own words', frame.includes('Token for the deploy') && frame.includes('Used once, never printed.') && frame.includes('•••••••') && !frame.includes('hunter2'));
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['hunter2', 'enter']);
same('secret: Enter sends the one value', answers, [[{'': 'hunter2'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['esc']);
same('secret: Esc declines', answers, [[null]]);
frame = await drive(<SecretPrompt {...promptProps} request={confirm} onAnswer={never} />, ['ok']);
check('secret: a request with one field of its own names it, and shows what isn’t hidden', frame.includes('Type done after authorising') && /authorising\s+ok/.test(frame));
frame = await drive(<SecretPrompt {...promptProps} request={pair} onAnswer={never} />, []);
check('secret: every field is named, with its own placeholder', frame.includes('Address on the pairing screen') && frame.includes('192.168.1.2:4000') && frame.includes('Pairing code') && frame.includes('123456'));
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={pair} onAnswer={take} />, ['10.0.0.9:1', 'enter', '4242', 'enter']);
same('secret: Enter moves to the field still empty, then sends them all', answers, [[{address: '10.0.0.9:1', code: '4242'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={pair} onAnswer={take} />, ['tab', '4242', 'up', '10.0.0.9:1', 'enter']);
same('secret: Tab and ↑ move between the fields', answers, [[{address: '10.0.0.9:1', code: '4242'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={confirm} onAnswer={take} />, ['two three', 'ctrl+a', 'one ', 'ctrl+e', '!', 'opt+left', 'left', 'backspace', 'ctrl+a', 'delete', 'enter']);
same('secret: a field is edited as the input is, where the cursor is', answers, [[{confirm: 'ne tw three!'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={confirm} onAnswer={take} />, ['one two', 'opt+backspace', 'three', 'enter']);
same('secret: ⌥⌫ takes a word, not the whole field', answers, [[{confirm: 'one three'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['paste:  tok-123 \n', 'enter']);
same('secret: a paste is sent without the blanks and line break around it (T3’s rule)', answers, [[{'': 'tok-123'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['paste:ab\ncd', 'enter']);
same('secret: a line break inside a pasted secret is dropped', answers, [[{'': 'abcd'}]]);
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['   ', 'enter']);
same('secret: blanks alone are no answer', answers, []);
killRing.splice(0, killRing.length, 'cut from a message');
answers.length = 0;
await drive(<SecretPrompt {...promptProps} request={oneValue} onAnswer={take} />, ['hunter2 again', 'ctrl+w', 'ctrl+u', 'x', 'enter']);
same('secret: what Ctrl+W and Ctrl+U cut never reaches the kill ring the input pastes from', [answers, killRing], [[[{'': 'x'}]], ['cut from a message']]);
killRing.length = 0;
// The address a request carries is a link, as wide as the prompt or wider.
const ADDRESS = `https://dash.example.com/authorise?aud=&callback=https%3A%2F%2Flogin.example.org%2F${'k3Y'.repeat(20)}%3D`;
const paneOf = () => ({current: null as PaneHandle | null});
// The pane's rows as text, and the target of the link at each cell of a row.
const paneRows = (pane: PaneHandle) => {
	const rows: string[] = [];
	for (let r = 0; pane.line(r); r++) rows.push(pane.line(r)!.parts.map(part => part.text).join(''));
	return rows;
};
const linksOn = (pane: PaneHandle, row: number, width: number) => Array.from({length: width}, (_, col) => pane.link!({row, col}));
{
	const pane = paneOf();
	let rows: string[] = [];
	let first: (string | null)[] = [];
	let second: (string | null)[] = [];
	let reason: (string | null)[] = [];
	let join: string | null | undefined;
	frame = await drive(<SecretPrompt {...promptProps} mouse={{...promptProps.mouse, pane}} request={secretOf({url: ADDRESS, placeholder: 'done'})} onAnswer={never} />, [], 100, false, () => {
		rows = paneRows(pane.current!);
		const at = rows.findIndex(r => r.includes('https://dash.example.com'));
		first = linksOn(pane.current!, at, 100);
		second = linksOn(pane.current!, at + 1, 100);
		reason = linksOn(pane.current!, at - 1, 100);
		join = pane.current!.line(at)!.join;
	});
	const at = rows.findIndex(r => r.includes('https://dash.example.com'));
	check('secret: the address is drawn whole, on as many rows as it takes', rows[at]!.trim() + rows[at + 1]!.trim() === ADDRESS && frame.includes(ADDRESS.slice(-20)) && !frame.includes('…'));
	check('secret: every cell of the address, on both rows, is a link to it', first.slice(1, 99).every(t => t === ADDRESS) && second.slice(1, 1 + ADDRESS.length - 98).every(t => t === ADDRESS));
	check('secret: nothing beside the address is a link', first[0] === null && second[1 + ADDRESS.length - 98] === null && reason.every(t => t === null));
	same('secret: the two rows of the address copy as one line', join, '');
}
{
	const pane = paneOf();
	let links: (string | null)[] = [];
	const asset = `t3tui-asset:${encodeURIComponent(JSON.stringify({kind: 'attachment', attachmentId: 'x', name: 'x.html'}))}`;
	frame = await drive(<SecretPrompt {...promptProps} mouse={{...promptProps.mouse, pane}} request={secretOf({url: asset, placeholder: 'done'})} onAnswer={never} />, [], 100, false, () => {
		const rows = paneRows(pane.current!);
		links = rows.flatMap((_, row) => linksOn(pane.current!, row, 100));
	});
	check('secret: an address under t3tui’s own scheme is text, never a link', frame.includes('t3tui-asset:') && links.every(t => t === null));
}

// ---- 5. keys that arrive together, and things an agent could send to break it

answers.length = 0;
await drive(<ApprovalPrompt {...promptProps} request={approval} onAnswer={take} onRedirect={never} />, ['down', 'down', 'enter'], 100, true);
same('burst: ↓↓Enter on an approval declines, not approves', answers, [['decline', null]]);
answers.length = 0;
await drive(<ApprovalPrompt {...promptProps} request={approval} onAnswer={take} onRedirect={never} />, ['down', 'down', 'try again', 'enter'], 100, true);
same('burst: typed feedback arrives whole', answers, [['decline', 'try again']]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([preview])} onSubmit={take} onCancel={never} />, ['down', 'enter'], 100, true);
same('burst: ↓Enter on a question picks the second option', answers, [[{layout: 'Top'}]]);
answers.length = 0;
await drive(<QuestionPrompt {...promptProps} request={question([multi, preview])} onSubmit={take} onCancel={never} />, ['space', 'down', 'down', 'space', 'tab', 'down', 'enter', 'enter'], 100, true);
same('burst: several questions answered in one go', answers, [[{tops: ['Cheese', 'Basil'], layout: 'Top'}]]);
answers.length = 0;
await drive(<FeedbackPrompt {...promptProps} request={feedback} onAnswer={take} />, ['down', 'down', 'enter'], 100, true);
same('burst: ↓↓Enter on a report doesn’t send it', answers, [[false, false]]);
answers.length = 0;
await drive(<GuestPrompt {...promptProps} request={guest} onAnswer={take} onLater={never} />, ['down', 'enter'], 100, true);
same('burst: ↓Enter on a guest’s message dismisses it', answers, [[false]]);
answers.length = 0;
await drive(<LinkPrompt {...promptProps} request={link} load={async () => machines} onAnswer={take} />, ['down', 'enter'], 100, true);
same('burst: ↓Enter on the link card uses the existing link', answers, [[{type: 'use-existing', environmentId: 'e-air'}, 'Travel laptop']]);
answers.length = 0;
const noAddress: LinkCandidate[] = [{environmentId: 'e-box', label: 'Box', linked: false, connected: false, urls: []}];
await drive(<LinkPrompt {...promptProps} request={link} load={async () => noAddress} onAnswer={take} />, ['enter', 'enter', 'https://box.example', 'tab', 'CODE9', 'enter']);
same('link: a listed machine with no address another machine can reach asks for one', answers, [[{type: 'link', environmentId: 'e-box', label: 'Box', urls: ['https://box.example'], access: 'approval-required', pairingCode: 'CODE9'}, 'Box']]);
answers.length = 0;
const nothing = {id: 'n', header: 'H', question: 'Nothing?', options: [], multiSelect: false, allowCustom: false, initialAnswer: null, required: null};
await drive(<QuestionPrompt {...promptProps} request={question([nothing])} onSubmit={take} onCancel={never} />, ['enter', 'space', '1']);
same('question: one with nothing to choose or type ignores Enter instead of crashing', answers, []);
check('a malformed t3tui-asset link in Markdown is plain text and doesn’t throw', !markdownOpens('t3tui-asset:%ZZ') && !markdownOpens('t3tui-asset:not json') && markdownOpens('https://example.com') && markdownOpens('/a/b.ts:3'));
const locked = lockDownPage(Buffer.from('<!doctype html><title>x</title><script>fetch("http://127.0.0.1:3773")</script>')).toString();
check('a page from an agent gets its policy first, after the doctype', /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*connect-src 'none'/.test(locked) && locked.endsWith('</script>'));
check('a page without a doctype gets its policy first too', lockDownPage(Buffer.from('<p>hi</p>')).toString().startsWith('<meta http-equiv="Content-Security-Policy"'));

const plan: PlanReady = {...asked, kind: 'plan', planId: 'P', markdown: Array.from({length: 30}, (_, i) => `- step ${i + 1}`).join('\n')};
answers.length = 0;
frame = await drive(<PlanPrompt {...promptProps} request={plan} maxRows={6} onImplement={() => take('yes')} onKeepPlanning={() => take('keep')} />, ['enter']);
same('plan: Enter on the first choice carries the plan out', answers, [['yes']]);
check('plan: Claude Code’s question over the plan, cut to fit with a line saying so', frame.includes('Ready to code?') && frame.includes('step 1') && !frame.includes('step 30') && frame.includes('+24 more lines') && frame.includes('1. Yes, implement it') && frame.includes('2. No, keep planning'));
answers.length = 0;
await drive(<PlanPrompt {...promptProps} request={plan} maxRows={6} onImplement={never} onKeepPlanning={() => take('keep')} />, ['down', 'enter'], 100, true);
same('plan: ↓Enter keeps planning', answers, [['keep']]);
answers.length = 0;
await drive(<PlanPrompt {...promptProps} request={plan} maxRows={6} onImplement={never} onKeepPlanning={() => take('keep')} />, ['esc']);
same('plan: Esc keeps planning', answers, [['keep']]);

console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
