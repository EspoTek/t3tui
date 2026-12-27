// Money on the user's screen says whose it is. An agent knows whether a price came
// from a shop in dollars of one country or another, and whoever reads "$4.53" in a
// table later doesn't; "¥" is yen and yuan alike.

const CODES = 'USD|AUD|NZD|CAD|SGD|HKD|TWD|MXN|BRL|CNY|RMB|JPY';
const BEFORE = new RegExp(`(?:[A-Za-z]|\\b(?:${CODES})\\s)$`);
const AFTER = new RegExp(`^\\s?-?[\\d.,]*\\s?[kKmMbB]?\\s?(?:${CODES})\\b`);
// The first amount, or sign for one, that several countries' money could be: "$4.53"
// or "$ each", but not "US$4.53", "$4.53 USD", "£4", `$HOME` or anything in code.
export const unclearMoney = (text: string): string | null => {
	const words = text.replace(/`[^`]*`/g, ' ');
	for (const m of words.matchAll(/[$¥¢]/g)) {
		const rest = words.slice(m.index + 1);
		if (/^[A-Za-z_{(]/.test(rest) || BEFORE.test(words.slice(0, m.index)) || AFTER.test(rest)) continue;
		const amount = /^\s?-?\d[\d.,]*/.exec(rest)?.[0].replace(/[.,]$/, '') ?? '';
		return m[0] === '¢' ? `${/[\d.]+\s?$/.exec(words.slice(0, m.index))?.[0] ?? ''}¢` : `${m[0]}${amount}`;
	}
	return null;
};
// One way to write each, whichever way the agent did.
export const oneMoney = (text: string): string =>
	text
		.replace(/\b(?:A|AUD)\s?\$\s?(?=\d)/g, 'AU$')
		.replace(/\bUSD?\s?\$\s?(?=\d)/g, 'US$')
		.replace(/\bNZD\s?\$\s?(?=\d)/g, 'NZ$')
		.replace(/\b(?:CNY|RMB)\s?¥?\s?(?=\d)/g, 'CN¥')
		.replace(/\bJPY\s?¥?\s?(?=\d)/g, 'JP¥');
