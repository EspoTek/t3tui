import {Box, Text} from 'ink';
import stringWidth from 'string-width';
import {c, g} from './theme.ts';
import {POPUP, useKeys} from './keys.tsx';
import {moveSel} from './dialogs.tsx';
import {pad, trunc} from './ui.tsx';

// The menu a right-click opens (a Ctrl+click or ⌥-click too; see mouse.ts
// and the workspace's mouse buttons) on whatever is under the pointer. What it offers depends
// on what that is, and the workspace puts it together (menuAt in Workspace):
// a link (a file, a web address, a page or image an agent gave you, a thread),
// a code block, the selected text, or a thread in the thread list. Where none
// of those is under the pointer, no menu opens.
//
// The menu is drawn over everything else, next to where you clicked, in a
// rounded box: each part under a grey heading naming what it is about. ↑/↓
// (or the pointer) move through it, Enter (or a click) does the one chosen,
// and Esc or a click anywhere else closes it.

export type MenuItem = {label: string; run: () => void};
export type MenuSection = {title: string; items: MenuItem[]};
// A menu and the cell that was clicked to open it.
export type Menu = {x: number; y: number; sections: MenuSection[]};

// Never wider than this, so a long path in a heading doesn't take the window.
const MAX_WIDTH = 56;

// Where the menu goes and what is on each of its rows. It opens below and to
// the right of the cell that was clicked, and on the other side of it when
// it would run off the window there. `rows` are the rows inside the border,
// top to bottom: a heading, or the item at that index of the whole list.
export const menuLayout = (menu: Menu, W: number, H: number) => {
	const rows: ({heading: string} | {item: number})[] = [];
	let n = 0;
	for (const s of menu.sections) {
		rows.push({heading: s.title});
		for (const _ of s.items) rows.push({item: n++});
	}
	const labels = menu.sections.flatMap(s => [s.title, ...s.items.map(i => `${g.prompt} ${i.label}`)]);
	const width = Math.min(W, MAX_WIDTH, Math.max(...labels.map(l => stringWidth(l))) + 4);
	const height = Math.min(H, rows.length + 2);
	const left = menu.x + width <= W ? menu.x : Math.max(0, W - width);
	const top = menu.y + 1 + height <= H ? menu.y + 1 : menu.y - height >= 0 ? menu.y - height : Math.max(0, H - height);
	return {left, top, width, height, rows: rows.slice(0, height - 2), count: n};
};

// The item under a cell of the screen, or null where there is none (a
// heading, the border, or outside the menu).
export const itemAt = (menu: Menu, W: number, H: number, x: number, y: number): number | null => {
	const {left, top, width, rows} = menuLayout(menu, W, H);
	if (x <= left || x >= left + width - 1) return null;
	const row = rows[y - top - 1];
	return row && 'item' in row ? row.item : null;
};

// Whether a cell of the screen is inside the menu, its border included.
export const insideMenu = (menu: Menu, W: number, H: number, x: number, y: number) => {
	const {left, top, width, height} = menuLayout(menu, W, H);
	return x >= left && x < left + width && y >= top && y < top + height;
};

export const ContextMenu = ({menu, width: W, height: H, sel, onSel, onPick, onClose}: {menu: Menu; width: number; height: number; sel: number; onSel: (i: number) => void; onPick: (item: MenuItem) => void; onClose: () => void}) => {
	const {left, top, width, rows, count} = menuLayout(menu, W, H);
	const items = menu.sections.flatMap(s => s.items);
	useKeys((input, key) => {
		if (key.escape) return onClose();
		if (key.return) return onPick(items[sel]!);
		onSel(moveSel(input, key, sel, count, true));
	}, POPUP);
	// Every row is padded to the box's inner width, so nothing drawn under the
	// menu shows through it.
	const inner = width - 2;
	return (
		<Box position="absolute" left={left} top={top} width={width} flexDirection="column" borderStyle="round" borderColor={c.accent}>
			{rows.map((row, i) =>
				'heading' in row ? (
					<Text key={i} color={c.muted} wrap="truncate-end">
						{pad(` ${trunc(row.heading, inner - 2)}`, inner)}
					</Text>
				) : (
					<Text key={i} wrap="truncate-end">
						<Text color={c.accent}>{row.item === sel ? ` ${g.prompt} ` : '   '}</Text>
						<Text color={row.item === sel ? c.accent : undefined}>{pad(trunc(items[row.item]!.label, inner - 4), inner - 3)}</Text>
					</Text>
				),
			)}
		</Box>
	);
};
