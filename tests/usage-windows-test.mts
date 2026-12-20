// The agents' usage windows as t3tui shows them (usageOf in src/t3/backend.ts),
// from T3's getConfig as omarchy's T3 0.1.16 gave it on 2026-12-19 and the
// MacBook Pro's T3 0.1.17 on 2026-12-20, which labels Antigravity's windows
// differently (the percentages and times changed), and which of them the statusline shows for
// a thread (windowsOf in src/ui/StatusLine.tsx): Antigravity's by the
// thread's model group, Claude's Fable limit beside the weekly one.
//   npx tsx tests/usage-windows-test.mts
import {usageOf} from '../src/t3/backend.ts';
import {windowsOf} from '../src/ui/StatusLine.tsx';
import {windowName, type UsageWindow} from '../src/ui/model.ts';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
};
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const throws = (name: string, fn: () => unknown, says: string) => {
	try {
		fn();
		check(name, false, 'did not throw');
	} catch (e) {
		check(name, (e as Error).message.includes(says), (e as Error).message);
	}
};

const providers = [
	{
		driver: 'codex',
		instanceId: 'codex',
		usageLimits: {
			windows: [
				{id: 'primary', kind: 'session', label: 'Session', usedPercent: 4, resetsAt: '2026-12-19T12:24:51.000Z'},
				{id: 'secondary', kind: 'weekly', label: 'Weekly', usedPercent: 61, resetsAt: '2026-12-23T23:46:04.000Z'},
			],
		},
	},
	{
		driver: 'claudeAgent',
		instanceId: 'claudeAgent',
		usageLimits: {
			windows: [
				{id: 'seven_day', kind: 'weekly', label: 'Weekly', usedPercent: 22, resetsAt: '2026-12-25T22:00:00.000Z'},
				{id: 'seven_day_fable', kind: 'weekly', label: 'Weekly · Fable', usedPercent: 35, resetsAt: '2026-12-25T22:00:00.000Z'},
			],
		},
	},
	{driver: 'cursor', instanceId: 'cursor'},
	{driver: 'opencode', instanceId: 'opencode', usageLimits: {windows: []}},
	{
		driver: 'antigravity',
		instanceId: 'antigravity',
		usageLimits: {
			windows: [
				{id: 'gemini-5h', kind: 'session', label: 'Gemini Models · 5-hour', usedPercent: 7, resetsAt: '2026-12-19T12:24:33.000Z'},
				{id: 'gemini-weekly', kind: 'weekly', label: 'Gemini Models · Weekly', usedPercent: 98.89714000746608, resetsAt: '2026-12-20T03:11:18.000Z'},
				// A group nothing has used yet has no reset time.
				{id: '3p-5h', kind: 'session', label: 'Claude and GPT models · 5-hour', usedPercent: 0},
				{id: '3p-weekly', kind: 'weekly', label: 'Claude and GPT models · Weekly', usedPercent: 0},
			],
		},
	},
];
const at = (iso: string) => Date.parse(iso);
const usage = usageOf(providers);

same('only agents that report a window are listed', usage.map(u => [u.provider, u.label]), [['codex', 'codex'], ['claude', 'claudeAgent'], ['agy', 'antigravity']]);
same('Codex: its session window is 5h and its weekly one 7d', usage[0]!.windows, [
	{label: '5h', usedPct: 4, resetsAt: at('2026-12-19T12:24:51.000Z'), model: null},
	{label: '7d', usedPct: 61, resetsAt: at('2026-12-23T23:46:04.000Z'), model: null},
]);
same('Claude: the weekly window for every model, and the one for Fable alone', usage[1]!.windows, [
	{label: '7d', usedPct: 22, resetsAt: at('2026-12-25T22:00:00.000Z'), model: null},
	{label: '7d', usedPct: 35, resetsAt: at('2026-12-25T22:00:00.000Z'), model: 'Fable'},
]);
same('Antigravity: each model group’s 5h and 7d, used % whole, an unstarted one without a reset', usage[2]!.windows, [
	{label: '5h', usedPct: 7, resetsAt: at('2026-12-19T12:24:33.000Z'), model: 'Gemini'},
	{label: '7d', usedPct: 99, resetsAt: at('2026-12-20T03:11:18.000Z'), model: 'Gemini'},
	{label: '5h', usedPct: 0, resetsAt: null, model: 'Claude and GPT'},
	{label: '7d', usedPct: 0, resetsAt: null, model: 'Claude and GPT'},
]);
same('names as the statusline and model picker show them', usage.flatMap(u => u.windows.map(windowName)), ['5h', '7d', '7d', '7d Fable', '5h Gemini', '7d Gemini', '5h Claude and GPT', '7d Claude and GPT']);
// T3 0.1.17 calls the Gemini group's windows just Session and Weekly, and
// the other group's "Claude and GPT session"; the group comes from the id.
same(
	'Antigravity as T3 0.1.17 labels it: the same groups, by window id',
	usageOf([
		{
			driver: 'antigravity',
			instanceId: 'antigravity',
			usageLimits: {
				windows: [
					{id: 'gemini-5h', kind: 'session', label: 'Session', usedPercent: 8.093434572219849, resetsAt: '2026-12-20T07:48:09.000Z'},
					{id: 'gemini-weekly', kind: 'weekly', label: 'Weekly', usedPercent: 2.2375285625457764, resetsAt: '2026-12-27T03:11:18.000Z'},
					{id: '3p-5h', kind: 'session', label: 'Claude and GPT session', usedPercent: 0},
					{id: '3p-weekly', kind: 'weekly', label: 'Claude and GPT weekly', usedPercent: 0},
				],
			},
		},
	])[0]!.windows.map(windowName),
	['5h Gemini', '7d Gemini', '5h Claude and GPT', '7d Claude and GPT'],
);
throws(
	'an Antigravity window in no model group t3tui knows is an error',
	() => usageOf([{driver: 'antigravity', instanceId: 'antigravity', usageLimits: {windows: [{id: 'kimi-5h', kind: 'session', label: 'Session', usedPercent: 1}]}}]),
	'T3 reports an Antigravity usage window "kimi-5h"',
);

// What the statusline gets for a thread: [5h, 7d, and a 7d for its model alone].
const shown = (provider: 'claude' | 'codex' | 'agy', modelId: string) => {
	const {five, week, own} = windowsOf({provider, modelId}, usage);
	const name = (w: UsageWindow | undefined) => (w ? `${windowName(w)} ${w.usedPct}%` : null);
	return [name(five), name(week), name(own)];
};
same('an Antigravity thread on Gemini: the Gemini group’s', shown('agy', 'gemini-4-neon'), ['5h Gemini 7%', '7d Gemini 99%', null]);
same('Antigravity’s orchestrator, whose name says no Gemini, goes by its id', shown('agy', 'gemini-pro-orchestrator-neon'), ['5h Gemini 7%', '7d Gemini 99%', null]);
same('Claude through Antigravity: the Claude and GPT group’s', shown('agy', 'claude-opus-5-5'), ['5h Claude and GPT 0%', '7d Claude and GPT 0%', null]);
same('a model in no group of Antigravity’s gets none', shown('agy', 'kimi-k3'), [null, null, null]);
same('Claude on Fable: the weekly window, and Fable’s beside it', shown('claude', 'claude-fable-5-2'), [null, '7d 22%', '7d Fable 35%']);
same('Claude on Opus: the weekly window alone', shown('claude', 'claude-opus-5-5'), [null, '7d 22%', null]);
same('Codex: its 5h and 7d', shown('codex', 'gpt-6.2-sol'), ['5h 4%', '7d 61%', null]);

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
