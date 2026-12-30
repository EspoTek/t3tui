#!/usr/bin/env tsx
// Plays every thread-settled celebration one after another in the current
// terminal, or a single named celebration, using the same SettledPanel
// component the app renders.
//   npx tsx scripts/celebrate.tsx
//   npx tsx scripts/celebrate.tsx settle-the-bill
//   npx tsx scripts/celebrate.tsx --width 49
//   npx tsx scripts/celebrate.tsx --list
import {useCallback, useMemo, useState} from 'react';
import {Box, Text, render, useApp, useInput} from 'ink';
import {CELEBRATIONS, celebrationByName, type Celebration} from '../src/ui/celebrations/index.ts';
import {SettledPanel} from '../src/ui/dialogs.tsx';
import {KeyBusContext, createBus} from '../src/ui/keys.tsx';
import {c} from '../src/ui/theme.ts';

const parseArgs = (argv: string[]): {list: boolean; name: string | null; width: number} => {
	let list = false;
	let name: string | null = null;
	let width = Math.max(49, Math.min(220, process.stdout.columns || 80));
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === '--list' || arg === '-l') {
			list = true;
		} else if (arg === '--width' || arg === '-w') {
			const raw = argv[++i];
			const parsed = Number(raw);
			if (!raw || !Number.isInteger(parsed) || parsed < 49 || parsed > 220) {
				throw new Error(`--width expects an integer between 49 and 220, got "${raw ?? ''}"`);
			}
			width = parsed;
		} else if (!arg.startsWith('-')) {
			name = arg;
		} else {
			throw new Error(`Unknown option: ${arg}`);
		}
	}
	return {list, name, width};
};

const Preview = ({items, width}: {items: readonly Celebration[]; width: number}) => {
	const {exit} = useApp();
	const [index, setIndex] = useState(0);
	const {bus, dispatch} = useMemo(() => createBus(), []);

	const advance = useCallback(() => {
		setIndex(i => {
			if (i + 1 >= items.length) {
				setTimeout(() => exit(), 0);
				return i;
			}
			return i + 1;
		});
	}, [items.length, exit]);

	useInput((input, key) => {
		if (input === 'q' || (key.ctrl && input === 'c') || key.escape) {
			exit();
			return;
		}
		dispatch(input, key, exit);
	});

	const current = items[index]!;
	return (
		<KeyBusContext.Provider value={bus}>
			<Box flexDirection="column" width={width}>
				<Text color={c.muted} wrap="truncate-end">
					{`[${index + 1}/${items.length}] ${current.name} — ${current.description}  (any key: next, q/Esc: quit)`}
				</Text>
				<SettledPanel
					key={`${index}:${current.name}`}
					width={width}
					threadId={`preview-${current.name}`}
					thread={current.name}
					celebration={current}
					onDone={advance}
				/>
			</Box>
		</KeyBusContext.Provider>
	);
};

const {list, name, width} = parseArgs(process.argv.slice(2));
if (list) {
	for (const [i, item] of CELEBRATIONS.entries()) {
		console.log(`${String(i + 1).padStart(2, ' ')}. ${item.name.padEnd(22, ' ')} ${item.description}`);
	}
	process.exit(0);
}

const items: readonly Celebration[] = name ? [celebrationByName(name)] : CELEBRATIONS;
render(<Preview items={items} width={width} />, {exitOnCtrlC: true});
