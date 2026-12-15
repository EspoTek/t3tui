import {Text, type Key} from 'ink';
import stringWidth from 'string-width';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import {POPUP, isCtrl, useKeys} from './keys.tsx';
import {Dialog} from './ui.tsx';

// Finding text in the conversation (⌘⇧F, ⌥⇧F outside the app), in place of
// the input as a dialog opens. The conversation marks every match (see find.ts
// and Transcript) and scrolls to the one you are on. Enter and ↑ go to the
// match above, ↓ to the one below, round from either end; Esc closes it.
export const FindBar = ({
	width,
	query,
	count,
	at,
	folded,
	onType,
	onStep,
	onClose,
	onOther,
}: {
	width: number;
	query: string;
	count: number;
	// The match you are on, from 0, or null while there is none.
	at: number | null;
	// Whether tool output is folded, so some of it isn't searched.
	folded: boolean;
	onType: (input: string, key: Key) => void;
	onStep: (by: number) => void;
	onClose: () => void;
	// Keys the bar has no use for: PgUp/PgDn scroll the conversation.
	onOther: (input: string, key: Key) => void;
}) => {
	useKeys((input, key) => {
		if (key.escape) return onClose();
		// Shift+Enter arrives as ⌥Enter in the app's window (dock/alacritty.toml).
		if (key.return) return onStep(key.shift || key.meta ? 1 : -1);
		if (key.upArrow || isCtrl(input, key, 'p')) return onStep(-1);
		if (key.downArrow || isCtrl(input, key, 'n')) return onStep(1);
		if (key.pageUp || key.pageDown) return onOther(input, key);
		onType(input, key);
	}, POPUP);
	// No position is shown until the conversation has picked the match to start on.
	const status = !query ? '' : count ? (at === null ? '' : copy.find.count(at + 1, count)) : folded ? copy.find.noneFolded : copy.find.none;
	// The count sits at the right of the line, after the query and its cursor.
	const inner = width - 4;
	const typed = `${g.search} ${query}`;
	const gap = Math.max(2, inner - stringWidth(typed) - 1 - stringWidth(status));
	return (
		<Dialog width={width} title={copy.find.title} footer={copy.find.footer} gap={false}>
			<Text wrap="truncate-end">
				<Text color={c.muted}>{g.search} </Text>
				{query ? (
					<>
						<Text>{query}</Text>
						<Text inverse> </Text>
					</>
				) : (
					<>
						<Text color={c.muted} inverse>
							{copy.find.placeholder[0]}
						</Text>
						<Text color={c.muted}>{copy.find.placeholder.slice(1)}</Text>
					</>
				)}
				{status ? <Text color={count ? c.muted : c.err}>{' '.repeat(gap) + status}</Text> : null}
			</Text>
		</Dialog>
	);
};
