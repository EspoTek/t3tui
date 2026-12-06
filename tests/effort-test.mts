// Effort levels come from T3's own description of each model, as its agent
// reports them, and the model dialog carries the chosen level from one model
// to another. The descriptors below are shaped like the ones T3 sends.
import {effortsOf, type ServerModel} from '../src/t3/backend.ts';
import {effortFor} from '../src/ui/dialogs.tsx';

let failures = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) failures++;
	console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};
const select = (id: string, levels: string[], extra: Record<string, unknown> = {}) => ({id, label: 'Reasoning', type: 'select' as const, options: levels.map(l => ({id: l, label: l})), ...extra});
const model = (slug: string, ...optionDescriptors: object[]): ServerModel => ({slug, name: slug, capabilities: {optionDescriptors: optionDescriptors as never}});
const serviceTier = select('serviceTier', ['default', 'priority']);

eq(
	'a Codex model that goes up to ultra',
	effortsOf(model('gpt-6.2-sol', select('reasoningEffort', ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']), serviceTier)),
	{efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], effortOption: 'reasoningEffort'},
);
eq('a Codex model that stops at max', effortsOf(model('gpt-6-luna', select('reasoningEffort', ['low', 'medium', 'high', 'xhigh', 'max']))).efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
eq(
	"Claude's ultrathink is added to the prompt, so it isn't a level",
	effortsOf(model('claude-opus-5-5', select('effort', ['low', 'medium', 'high', 'xhigh', 'max', 'ultrathink'], {promptInjectedValues: ['ultrathink']}), {id: 'fastMode', label: 'Fast Mode', type: 'boolean'})),
	{efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effortOption: 'effort'},
);
eq('a Claude model without xhigh', effortsOf(model('claude-opus-4-6', select('effort', ['low', 'medium', 'high', 'max']))).efforts, ['low', 'medium', 'high', 'max']);
eq(
	"Antigravity's thinking level, marked as the reasoning option",
	effortsOf(model('gemini-4-neon', select('thought_level', ['low', 'medium', 'high', 'xhigh'], {role: 'reasoning'}))),
	{efforts: ['low', 'medium', 'high', 'xhigh'], effortOption: 'thought_level'},
);
eq('any option marked as reasoning, whatever its id', effortsOf(model('x', select('thinking_budget', ['a', 'b'], {role: 'reasoning'}))).effortOption, 'thinking_budget');
eq('a model T3 gives no reasoning option has no levels', effortsOf(model('gemini-4-carbon', serviceTier)), {efforts: [], effortOption: null});
eq('nor does one with no options at all', effortsOf({slug: 'gemini-pro-orchestrator', name: 'Orchestrator', capabilities: null}), {efforts: [], effortOption: null});

const codex = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const claude = ['low', 'medium', 'high', 'xhigh', 'max'];
const oldClaude = ['low', 'medium', 'high', 'max'];
const agy = ['low', 'medium', 'high', 'xhigh'];
eq('a model with the chosen level keeps it', effortFor(claude, {level: 'max', index: 3}), 'max');
eq('one without it takes the level in the same place', effortFor(oldClaude, {level: 'xhigh', index: 3}), 'max');
eq('or its top level when the chosen one is past its end', effortFor(agy, {level: 'ultra', index: 5}), 'xhigh');
eq('ultra on Codex, then Claude, is max', effortFor(claude, {level: 'ultra', index: 5}), 'max');
eq('max carries over by name, not by place', effortFor(codex, {level: 'max', index: 3}), 'max');
eq('a model with no levels has no effort', effortFor([], {level: 'high', index: 2}), null);
eq('with nothing chosen, the first level', effortFor(codex, {level: null, index: 0}), 'low');

process.exit(failures ? 1 : 0);
