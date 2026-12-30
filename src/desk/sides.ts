import * as z from 'zod/v4';

// What speaks for and against a decision, for whoever has to make it. Both sides are about
// one answer, the first of those there are to pick from, which is the recommended one. The
// angel Shifty has the one side and the devil the other (src/ui/sidesRows.ts).
const point = z.string().min(1).max(130);
export const sidesShape = z.object({
	for: z.array(point).max(4).describe('What speaks for the first answer, the weightiest first: one argument each, in a sentence of up to 15 words, with its figure. Markdown.'),
	against: z
		.array(point)
		.max(4)
		.describe('What speaks against it, as someone who wants another answer would honestly put it: what it costs, what can go wrong, what is unchecked, what another answer has over it. Never a weak one to fill it up: [] when nothing does.'),
});
export type Sides = z.output<typeof sidesShape>;

// As Markdown, for where they are read as text.
export const sidesText = (sides: Sides, names: {for: string; against: string}): string =>
	(['for', 'against'] as const)
		.filter(side => sides[side].length)
		.map(side => `**${names[side]}:**\n${sides[side].map(x => `- ${x}`).join('\n')}`)
		.join('\n\n');
