// What `/model <name> [effort]` and `/effort <level>` pick, from the models
// and levels T3 offers. Nothing here names a model: what a name means comes
// from T3, and through it from each agent, so a new model needs no new t3tui.
//
// A name T3 gives a model itself wins: Claude Code's models come with aliases
// from T3's model manifest (`opus` is whichever Opus that names). Otherwise a
// model answers to the words in its name and slug, so `sol` is Codex's Sol and
// `neon` Antigravity's Neon. More words narrow it down (`fable 5.2`, `6.1-sol`),
// and a full slug names one model. When several match, a current model wins
// over an older one T3 marks legacy (`opus 5` is Opus 5.5 rather than Opus 5,
// while `opus 4.8` and `opus-4.8` reach Opus 4.8), then one on its maker's own
// service over a copy another offers (Antigravity also offers Claude Opus),
// then the first in T3's list, which keeps each agent's own order: Codex's
// puts its newest Sol first.
import {copy} from './copy.ts';
import type {ModelChoice, ModelOffer, Provider} from './model.ts';

const wordsOf = (s: string) => s.toLowerCase().split(/[\s\-()]+/).filter(Boolean);

// The service whose own models a slug names, for the services that make them.
const makerOf = (slug: string): Provider | null => (slug.startsWith('claude-') ? 'claude' : slug.startsWith('gpt-') ? 'codex' : slug.startsWith('gemini-') ? 'agy' : null);

export const findModel = (models: ModelOffer[], query: string): ModelOffer => {
	const name = query.trim().toLowerCase();
	const want = wordsOf(name);
	if (!want.length) throw new Error('Name a model, such as /model opus');
	const aliased = (m: ModelOffer) => m.aliases.some(a => a.toLowerCase() === name);
	const rank = (m: ModelOffer) => (aliased(m) ? 0 : 4) + (m.legacy ? 2 : 0) + (makerOf(m.id) === m.provider ? 0 : 1);
	const matches = models.filter(m => {
		if (aliased(m)) return true;
		const has = new Set([...wordsOf(m.name), ...wordsOf(m.id)]);
		return want.every(w => has.has(w));
	});
	const best = matches.reduce<ModelOffer | null>((b, m) => (b === null || rank(m) < rank(b) ? m : b), null);
	if (!best) throw new Error(`No model T3 offers matches “${query.trim()}”; /model lists them`);
	return best;
};

export const findEffort = (model: ModelChoice, query: string): string => {
	const level = model.efforts.find(l => l === query.trim().toLowerCase());
	if (!level) throw new Error(`${model.name} has no “${query.trim()}” effort; its levels are ${model.efforts.join(', ')}`);
	return level;
};

// `/model sol high`: a last word that is an effort level of any model T3
// offers sets the effort too, and the model has to have that level. `effort`
// is null when none is named, and the thread's carries over.
export const findModelAndEffort = (models: ModelOffer[], query: string): {model: ModelOffer; effort: string | null} => {
	const words = query.trim().split(/\s+/);
	const last = words.at(-1)!.toLowerCase();
	if (words.length > 1 && models.some(m => m.efforts.includes(last))) {
		const model = findModel(models, words.slice(0, -1).join(' '));
		if (!model.efforts.length) throw new Error(copy.effort.none(model.name));
		return {model, effort: findEffort(model, last)};
	}
	return {model: findModel(models, query), effort: null};
};
