// t3tui mockups: run with `npm run mockups` (optionally followed by a screen
// number). Fake data only; nothing talks to a T3 server.

import {useMemo, useState} from 'react';
import {Box, Text, render, useApp, useInput, useWindowSize} from 'ink';
import {c} from './theme.ts';
import {KeyBusContext, createBus} from './keys.tsx';
import {scenes} from './scenes.tsx';
import {pad} from './ui.tsx';

const MIN_COLS = 100;
const MIN_ROWS = 28;

const Index = ({sel, width}: {sel: number; width: number}) => (
	<Box flexDirection="column" paddingX={2} paddingY={1} width={width}>
		<Text color={c.accent} bold>
			t3tui mockups
		</Text>
		<Text color={c.muted}>Fake data throughout. Pick a screen, then use ^X n and ^X p to step through them.</Text>
		<Text color={c.faint}>{UNOFFICIAL}</Text>
		<Text> </Text>
		{scenes.map((s, i) => (
			<Box key={s.title} flexDirection="column" flexShrink={0}>
				<Text>
					<Text color={c.accent}>{i === sel ? '▌' : ' '}</Text>
					<Text color={c.faint}>{String(i + 1).padStart(3)}  </Text>
					<Text color={i === sel ? c.accent : c.text} bold={i === sel}>
						{pad(s.title, width - 12)}
					</Text>
				</Text>
				{i === sel ? <Text color={c.muted}>{'       ' + s.about}</Text> : null}
			</Box>
		))}
		<Text> </Text>
		<Text color={c.faint}>↑↓ choose   enter open   1-9 jump   q quit</Text>
	</Box>
);

const Harness = ({start}: {start: number | null}) => {
	const {exit} = useApp();
	const {columns, rows} = useWindowSize();
	const {bus, dispatch} = useMemo(createBus, []);
	const [screen, setScreen] = useState<number | null>(start);
	const [indexSel, setIndexSel] = useState(start ?? 0);
	const [variant, setVariant] = useState(0);
	const [banner, setBanner] = useState(true);
	const [leader, setLeader] = useState(false);

	const go = (i: number) => {
		const n = (i + scenes.length) % scenes.length;
		setScreen(n);
		setIndexSel(n);
		setVariant(0);
	};

	useInput((input, key) => {
		if (leader) {
			setLeader(false);
			if (input === 'n') return go((screen ?? -1) + 1);
			if (input === 'p') return go((screen ?? 1) - 1);
			if (input === 'v' && screen !== null) return setVariant(v => (v + 1) % scenes[screen]!.variants.length);
			if (input === 'i') return setScreen(null);
			if (input === 'h') return setBanner(b => !b);
			if (input === 'q') return exit();
			if (/^[1-9]$/.test(input)) return go(Number(input) - 1);
			return;
		}
		if (key.ctrl && input === 'x') return setLeader(true);
		if (screen === null) {
			if (key.upArrow || input === 'k') return setIndexSel(s => Math.max(0, s - 1));
			if (key.downArrow || input === 'j') return setIndexSel(s => Math.min(scenes.length - 1, s + 1));
			if (key.return) return go(indexSel);
			if (input === 'q') return exit();
			if (/^[1-9]$/.test(input)) return go(Number(input) - 1);
			return;
		}
		dispatch(input, key);
	});

	if (columns < MIN_COLS || rows < MIN_ROWS) {
		return (
			<Box width={columns} height={rows} flexDirection="column" justifyContent="center" alignItems="center">
				<Text color={c.attention}>
					This window is {columns}×{rows}. The mockups need at least {MIN_COLS}×{MIN_ROWS}.
				</Text>
				<Text color={c.muted}>Make the window bigger (Ctrl+Cmd+F for full screen) and they will appear.</Text>
			</Box>
		);
	}

	const scene = screen === null ? null : scenes[screen]!;
	const bodyH = rows - (banner ? 1 : 0);
	const bannerText = leader
		? ' ^X …   n next   p previous   v variant   1-9 jump   i index   h hide this line   q quit'
		: scene
			? ` MOCKUP ${screen! + 1}/${scenes.length}  ${scene.title}` +
				(scene.variants.length > 1 ? `   variant ${variant + 1}/${scene.variants.length}: ${scene.variants[variant]}  (^X v)` : '') +
				'   ^X n next  ^X i index'
			: ' t3tui mockups';

	return (
		<KeyBusContext.Provider value={bus}>
			<Box width={columns} height={rows} flexDirection="column">
				{banner ? (
					<Text color={leader ? c.accent : c.muted} inverse={leader} wrap="truncate-end">
						{pad(bannerText, columns)}
					</Text>
				) : null}
				{scene ? (
					<Box key={`${screen}-${variant}`} width={columns} height={bodyH}>
						{scene.render(variant, {width: columns, height: bodyH})}
					</Box>
				) : (
					<Index sel={indexSel} width={columns} />
				)}
			</Box>
		</KeyBusContext.Provider>
	);
};

const UNOFFICIAL = 'Unofficial project, not affiliated with or endorsed by T3 Tools, Inc.';

const arg = process.argv[2];
if (arg === '--help' || arg === '-h') {
	console.log(`t3tui mockups\n${UNOFFICIAL}\n\nUsage: npm run mockups [-- <screen number 1-${scenes.length}>]\n\n${scenes.map((s, i) => `  ${String(i + 1).padStart(2)}  ${s.title}`).join('\n')}\n\nIn the mockups: ^X n next, ^X p previous, ^X v variant, ^X i index, ^X q quit.`);
	process.exit(0);
}
const start = arg && /^\d+$/.test(arg) ? Math.min(scenes.length, Math.max(1, Number(arg))) - 1 : null;
render(<Harness start={start} />, {alternateScreen: true, incrementalRendering: true});
