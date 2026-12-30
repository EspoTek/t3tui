import type {Row, Span} from './rows.ts';

// Pixel art (tapir-pixels.ts) as rows. Each terminal cell shows two pixels stacked: the
// upper one as the colour of a ▀ and the lower one as the cell's background, so the
// 17-pixel-tall tapir takes nine rows. Transparent pixels paint nothing. Neighbouring
// cells of one colour share a span.
export const pixelRows = (pixels: string[], palette: Record<string, string>): Row[] => {
	const pixel = (p: string | undefined) => (p && p !== '.' ? palette[p] : undefined);
	const rows: Row[] = [];
	for (let y = 0; y < pixels.length; y += 2) {
		const top = pixels[y]!;
		const bottom = pixels[y + 1] ?? '';
		const row: Row = [];
		for (let x = 0; x < top.length; x++) {
			const up = pixel(top[x]);
			const down = pixel(bottom[x]);
			const cell: Span = up && down ? (up === down ? {text: '█', color: up} : {text: '▀', color: up, backgroundColor: down}) : up ? {text: '▀', color: up} : down ? {text: '▄', color: down} : {text: ' '};
			const last = row.at(-1);
			if (last && last.color === cell.color && last.backgroundColor === cell.backgroundColor) last.text += cell.text;
			else row.push(cell);
		}
		rows.push(row);
	}
	return rows;
};
