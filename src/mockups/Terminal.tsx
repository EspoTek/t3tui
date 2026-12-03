import {useState} from 'react';
import {Box, Text} from 'ink';
import {c} from './theme.ts';
import {copy} from './copy.ts';
import {useKeys} from './keys.tsx';
import {trunc} from './ui.tsx';

// A stand-in for a T3 server-side terminal (terminal.open/attach/write). The
// real one is a PTY on the thread's machine; this one answers a few commands
// from canned output so the pane can be judged for size, focus and feel.

const canned: Record<string, string[]> = {
	ls: ['README.md  package.json  src  tests  tsconfig.json'],
	'git status': ['On branch t3/fix-checkout-discount', "Your branch is up to date with 'origin/t3/fix-checkout-discount'.", '', 'nothing to commit, working tree clean'],
	pwd: ['/home/dev/.t3/worktrees/orchard/fix-checkout-discount'],
	'git log --oneline -3': ['9f2c1ab fix(cart): key discount cache on member tier', '41d07e2 test(cart): regression test for late session refresh', 'c3e9a10 Merge pull request #139 from acme/wallet-button'],
};

export const TerminalPane = ({
	machine,
	path,
	width,
	height,
	focused,
	onBlur,
	onExit,
}: {
	machine: string;
	path: string;
	width: number;
	height: number;
	focused: boolean;
	onBlur: () => void;
	onExit: () => void;
}) => {
	const prompt = `${machine}:${path.replace(/^.*\//, '')} $ `;
	const [lines, setLines] = useState<string[]>([prompt + 'npx vitest run tests/checkout', ' ✓ tests/checkout/discount.spec.ts (23 tests) 412ms', ' Test Files  1 passed (1)', '      Tests  23 passed (23)']);
	const [input, setInput] = useState('');
	useKeys(
		(ch, key) => {
			if (key.ctrl && ch === 't') return onBlur();
			if (key.return) {
				const cmd = input.trim();
				if (cmd === 'exit') return onExit();
				if (cmd === 'clear') {
					setLines([]);
					setInput('');
					return;
				}
				setLines(l => [...l, prompt + input, ...(cmd ? (canned[cmd] ?? [copy.terminal.notRun(cmd)]) : [])]);
				setInput('');
				return;
			}
			if (key.backspace || key.delete) return setInput(v => v.slice(0, -1));
			if (key.ctrl && ch === 'u') return setInput('');
			if (key.ctrl && ch === 'l') return setLines([]);
			if (ch && !key.ctrl && !key.meta && !key.escape && !key.tab) setInput(v => v + ch);
		},
		5,
		focused,
	);
	const body = height - 1;
	const shown = [...lines, prompt + input].slice(-body);
	const hint = focused ? copy.terminal.focusHint : copy.terminal.blurHint;
	// Shorten a long path in the middle so the ^T hint always stays in view.
	const room = Math.max(12, width - hint.length - 8 - copy.terminal.title(machine, '').length);
	const shortPath = path.length > room ? path.slice(0, Math.ceil(room / 2) - 1) + '…' + path.slice(path.length - Math.floor(room / 2)) : path;
	const title = copy.terminal.title(machine, shortPath);
	const ruleLen = Math.max(0, width - title.length - hint.length - 6);
	return (
		<Box width={width} height={height} flexDirection="column" flexShrink={0} overflow="hidden">
			<Text wrap="truncate-end">
				<Text color={focused ? c.accent : c.faint}>{'── '}</Text>
				<Text color={focused ? c.accent : c.muted} bold={focused}>
					{title}
				</Text>
				<Text color={focused ? c.accent : c.faint}>{' ' + '─'.repeat(ruleLen) + ' '}</Text>
				<Text color={c.faint}>{hint}</Text>
			</Text>
			{shown.map((l, i) => {
				const isLast = i === shown.length - 1;
				return (
					<Text key={i} wrap="truncate-end">
						<Text color={l.startsWith(prompt) ? c.branch : c.text}>{l.startsWith(prompt) ? prompt : ''}</Text>
						<Text color={c.text}>{trunc(l.startsWith(prompt) ? l.slice(prompt.length) : l, width - 2)}</Text>
						{isLast && focused ? <Text inverse> </Text> : null}
					</Text>
				);
			})}
		</Box>
	);
};
