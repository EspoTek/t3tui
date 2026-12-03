import {Text} from 'ink';

// t3tui's mascot: a Malayan tapir (dark front and rump, pale saddle) facing
// left, drawn on a pixel grid and packed two pixels per character with
// half blocks. '#' is body, 'w' saddle, 'e' the eye (left empty), '.' empty.
const pixels = [
	'......########..',
	'...##.#########.',
	'.######wwww#####',
	'##e####wwww#####',
	'#...##......##..',
	'....##......##..',
];

type Cell = {ch: string; saddle: boolean};

const rows: Cell[][] = [];
for (let y = 0; y < pixels.length; y += 2) {
	const top = pixels[y]!;
	const bottom = pixels[y + 1]!;
	const row: Cell[] = [];
	for (let x = 0; x < top.length; x++) {
		const t = top[x]!;
		const b = bottom[x]!;
		const on = (p: string) => p !== '.' && p !== 'e';
		const ch = on(t) && on(b) ? '█' : on(t) ? '▀' : on(b) ? '▄' : ' ';
		row.push({ch, saddle: t === 'w' || b === 'w'});
	}
	rows.push(row);
}

export const tapirWidth = pixels[0]!.length;
export const tapirHeight = rows.length;

// Body in the terminal's grey, saddle in its default colour, so the tapir
// follows the profile like everything else.
export const Tapir = () => (
	<>
		{rows.map((row, i) => (
			<Text key={i}>
				{row.map((cell, x) => (
					<Text key={x} color={cell.saddle ? undefined : 'gray'}>
						{cell.ch}
					</Text>
				))}
			</Text>
		))}
	</>
);
