// Assertions for the composer's editing rules in src/ui/editor.ts.
//   npx tsx tests/editor-test.mts
// Keys are built from real terminal bytes with Ink's own parser, mapped to
// (input, key) the way Ink's useInput does, so these see what the app sees.
import parseKeypress, {nonAlphanumericKeys} from '../node_modules/ink/build/parse-keypress.js';
import type {Key} from 'ink';
import stringWidth from 'string-width';
import * as ed from '../src/ui/editor.ts';
import {copy} from '../src/ui/copy.ts';

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
	if (ok) passed++;
	else failures.push(`${name}${detail ? `: ${detail}` : ''}`);
};
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// Mirrors node_modules/ink/build/hooks/use-input.js for a non-kitty terminal.
const keyOf = (bytes: string, extra: Partial<Key> = {}): [string, Key] => {
	const kp = parseKeypress(bytes);
	const key = {
		upArrow: kp.name === 'up',
		downArrow: kp.name === 'down',
		leftArrow: kp.name === 'left',
		rightArrow: kp.name === 'right',
		pageDown: kp.name === 'pagedown',
		pageUp: kp.name === 'pageup',
		home: kp.name === 'home',
		end: kp.name === 'end',
		return: kp.name === 'return',
		escape: kp.name === 'escape',
		ctrl: kp.ctrl,
		shift: kp.shift,
		tab: kp.name === 'tab',
		backspace: kp.name === 'backspace',
		delete: kp.name === 'delete',
		meta: kp.meta,
		super: false,
		hyper: false,
		capsLock: false,
		numLock: false,
		...extra,
	} as Key;
	let input = kp.ctrl ? (kp.name === 'space' ? ' ' : (kp.name ?? '')) : kp.sequence;
	if (nonAlphanumericKeys.includes(kp.name)) input = '';
	if (input.startsWith('\u001B')) input = input.slice(1);
	if (input.length === 1 && /[A-Z]/.test(input)) key.shift = true;
	return [input, key];
};

const K = {
	left: '\x1b[D',
	right: '\x1b[C',
	up: '\x1b[A',
	down: '\x1b[B',
	optLeft: '\x1b[1;3D',
	optRight: '\x1b[1;3C',
	ctrlLeft: '\x1b[1;5D',
	ctrlRight: '\x1b[1;5C',
	shiftUp: '\x1b[1;2A',
	shiftDown: '\x1b[1;2B',
	escB: '\x1bb',
	escF: '\x1bf',
	escD: '\x1bd',
	escY: '\x1by',
	home: '\x1b[H',
	end: '\x1b[F',
	bs: '\x7f',
	ctrlH: '\x08',
	optBs: '\x1b\x7f',
	del: '\x1b[3~',
	optDel: '\x1b[3;3~',
	enter: '\r',
	optEnter: '\x1b\r',
	ctrlJ: '\n',
	// What the t3tui app's window sends for Ctrl+J, with the kitty keyboard
	// protocol on (keys.tsx): the same CSI u form it was captured sending for
	// Ctrl+C (kitty-keys-test.tsx).
	ctrlJKitty: '\x1b[106;5u',
	pgUp: '\x1b[5~',
	pgDown: '\x1b[6~',
	esc: '\x1b',
	tab: '\t',
	ctrl: (ch: string) => String.fromCharCode(ch.toLowerCase().charCodeAt(0) - 96),
	ctrlUnderscore: '\x1f',
};

// An editor driven by keys, with a clock that moves 10 ms per key.
class Ed {
	s: ed.EditorState;
	now = 1_000_000;
	cols: number;
	constructor(marked = '', cols = Infinity, base: string[] = []) {
		const at = marked.indexOf('‸');
		const value = marked.replace('‸', '');
		this.s = {...ed.createEditor(value, base), cursor: at === -1 ? value.length : at};
		this.cols = cols;
	}
	key(bytes: string, extra: Partial<Key> = {}) {
		const [input, key] = keyOf(bytes, extra);
		return this.raw(input, key);
	}
	redo() {
		return this.key('z', {super: true, shift: true});
	}
	raw(input: string, key: Key) {
		this.now += 10;
		const o = ed.handleKey(this.s, input, key, this.cols, this.now);
		this.s = o.state;
		return o.result;
	}
	type(text: string) {
		for (const ch of text) this.key(ch);
	}
	get marked() {
		return this.s.value.slice(0, this.s.cursor) + '‸' + this.s.value.slice(this.s.cursor);
	}
}
const after = (marked: string, ...keys: string[]) => {
	const e = new Ed(marked);
	for (const k of keys) e.key(k);
	return e.marked;
};
const resetRing = () => (ed.killRing.length = 0);

// --- Ink delivers what the brief says it does -------------------------------
{
	const [i1, k1] = keyOf(K.ctrlJ);
	check('ctrl+j arrives as \\n with no flags', i1 === '\n' && !k1.return && !k1.ctrl && !k1.meta);
	const [iApp, kApp] = keyOf(K.ctrlJKitty);
	check('ctrl+j in the app window arrives as ctrl+j', iApp === 'j' && kApp.ctrl && !kApp.return && !kApp.meta);
	const [, k2] = keyOf(K.optBs);
	check('opt+backspace arrives as backspace+meta', k2.backspace && k2.meta);
	const [i3, k3] = keyOf(K.ctrlUnderscore);
	check('ctrl+_ arrives as ctrl _', k3.ctrl && i3 === '_');
}

// --- Movement ----------------------------------------------------------------
const thumbs = '👍🏽';
const eAcute = 'é';
eq('left over a plain letter', after('ab‸', K.left), 'a‸b');
eq('left over an emoji with skin tone', after(`a${thumbs}‸b`, K.left), `a‸${thumbs}b`);
eq('right over an emoji with skin tone', after(`a‸${thumbs}b`, K.right), `a${thumbs}‸b`);
eq('left over a combining accent', after(`x${eAcute}‸`, K.left), `x‸${eAcute}`);
eq('ctrl+b is left', after(`a${thumbs}‸`, K.ctrl('b')), `a‸${thumbs}`);
eq('ctrl+f is right', after(`‸${thumbs}a`, K.ctrl('f')), `${thumbs}‸a`);
eq('left at 0 stays', after('‸ab', K.left), '‸ab');
eq('right at end stays', after('ab‸', K.right), 'ab‸');

eq('word-left opt+left from end', after('foo bar baz‸', K.optLeft), 'foo bar ‸baz');
eq('word-left ctrl+left', after('foo bar baz‸', K.ctrlLeft), 'foo bar ‸baz');
eq('word-left esc b', after('foo bar baz‸', K.escB), 'foo bar ‸baz');
eq('word-left inside a word', after('foo ba‸r', K.optLeft), 'foo ‸bar');
eq('word-left after a space', after('foo bar ‸', K.optLeft), 'foo ‸bar ');
eq('word-left at word start goes to previous word', after('foo, ‸bar', K.optLeft), '‸foo, bar');
eq('word-left with no word before goes to 0', after('  ‸foo', K.optLeft), '‸  foo');
eq('word-right opt+right from start', after('‸foo bar', K.optRight), 'foo ‸bar');
eq('word-right ctrl+right', after('fo‸o bar', K.ctrlRight), 'foo ‸bar');
eq('word-right esc f', after('fo‸o bar', K.escF), 'foo ‸bar');
eq('word-right with no next word goes to end', after('foo ba‸r!', K.optRight), 'foo bar!‸');

// Wrapped rows at 10 columns: "aaaa bbbb " then "cccc dddd".
const wrapped = 'aaaa bbbb cccc dddd';
{
	const rows = ed.layout(wrapped, 10);
	eq('wrap at spaces', rows.map(r => wrapped.slice(r.start, r.end)), ['aaaa bbbb ', 'cccc dddd']);
	const e = new Ed('aaaa bbbb cc‸cc dddd', 10);
	e.key(K.ctrl('a'));
	eq('ctrl+a to start of visual row', e.s.cursor, 10);
	e.key(K.ctrl('a'));
	eq('ctrl+a again goes to start of previous visual row', e.s.cursor, 0);
	e.key(K.ctrl('a'));
	eq('ctrl+a at the very start stays', e.s.cursor, 0);
	const h = new Ed('aaaa bbbb cc‸cc dddd', 10);
	h.key(K.home);
	h.key(K.home);
	eq('Home twice behaves like ctrl+a twice', h.s.cursor, 0);
	const m = new Ed('ab\ncd‸');
	m.key(K.ctrl('a'));
	eq('ctrl+a on second logical line', m.s.cursor, 3);
	m.key(K.ctrl('a'));
	eq('ctrl+a again goes up a line', m.s.cursor, 0);
	const en = new Ed('aa‸aa bbbb cccc dddd', 10);
	en.key(K.ctrl('e'));
	eq('ctrl+e on a wrapped row stops on its last cell', en.s.cursor, 9);
	en.key(K.down);
	en.key(K.end);
	eq('End on the last row goes to the end', en.s.cursor, wrapped.length);
	const en2 = new Ed('a‸b\ncd');
	en2.key(K.ctrl('e'));
	eq('ctrl+e on a logical line stops before the newline', en2.s.cursor, 2);
}

{
	const e = new Ed('abcde‸f\nab\nabcdef');
	e.key(K.down);
	eq('down clamps to a shorter line', e.marked, 'abcdef\nab‸\nabcdef');
	e.key(K.down);
	eq('down keeps the current column', e.marked, 'abcdef\nab\nab‸cdef');
	e.key(K.ctrl('p'));
	e.key(K.ctrl('p'));
	eq('ctrl+p moves up', e.marked, 'ab‸cdef\nab\nabcdef');
	e.key(K.ctrl('n'));
	eq('ctrl+n moves down', e.marked, 'abcdef\nab‸\nabcdef');
	const w = new Ed('漢字漢字\nab‸cd');
	w.key(K.up);
	eq('up by display column over wide characters', w.marked, '漢‸字漢字\nabcd');
	const w2 = new Ed('漢字漢字\nabc‸d');
	w2.key(K.up);
	eq('up never passes the column inside a wide character', w2.marked, '漢‸字漢字\nabcd');
	const w3 = new Ed('漢字‸漢字\nabcdef');
	w3.key(K.down);
	eq('down from a wide-character column', w3.marked, '漢字漢字\nabcd‸ef');
	const v = new Ed('aaaa bbbb cc‸cc dddd', 10);
	v.key(K.up);
	eq('up across a soft wrap', v.s.cursor, 2);
	v.key(K.down);
	eq('down across a soft wrap', v.s.cursor, 12);
	const v2 = new Ed('aaaa bbbb‸ cccc dddd', 10);
	v2.key(K.down);
	eq('down to the end of the last row', v2.s.cursor, 19);
	const v3 = new Ed('aaaa bbbb cccc dddd‸', 10);
	v3.key(K.up);
	eq('up onto a wrapped row stops before its end', v3.s.cursor, 9);
}

// --- Deleting ----------------------------------------------------------------
eq('backspace one grapheme', after(`a${thumbs}‸`, K.bs), 'a‸');
eq('backspace a combining accent as one', after(`x${eAcute}‸`, K.bs), 'x‸');
eq('ctrl+h (0x08) is backspace', after('ab‸', K.ctrlH), 'a‸');
eq('backspace at 0 does nothing', after('‸ab', K.bs), '‸ab');
resetRing();
eq('opt+backspace kills a word', after('foo bar‸', K.optBs), 'foo ‸');
eq('ctrl+w kills a word', after('foo bar ‸', K.ctrl('w')), 'foo ‸');
{
	const e = new Ed('foo bar‸');
	e.key(K.bs, {ctrl: true});
	eq('ctrl+backspace kills a word', e.marked, 'foo ‸');
}
eq('forward delete', after(`a‸${thumbs}c`, K.del), 'a‸c');
eq('ctrl+d deletes forward', after('a‸bc', K.ctrl('d')), 'a‸c');
eq('ctrl+d at the end of text does nothing', after('ab‸', K.ctrl('d')), 'ab‸');
{
	const e = new Ed('');
	const r = e.key(K.ctrl('d'));
	eq('ctrl+d on an empty input is unhandled', r.type, 'unhandled');
}
resetRing();
eq('ctrl+k kills to end of logical line', after('ab‸cd\nef', K.ctrl('k')), 'ab‸\nef');
eq('ctrl+k twice also kills the newline', after('ab‸cd\nef', K.ctrl('k'), K.ctrl('k')), 'ab‸ef');
eq('opt+delete is ctrl+k', after('ab‸cd\nef', K.optDel), 'ab‸\nef');
{
	resetRing();
	const e = new Ed('aa‸aa bbbb cccc dddd', 10);
	e.key(K.ctrl('k'));
	eq('ctrl+k kills to the end of the visual row', e.marked, 'aa‸cccc dddd');
	eq('ctrl+k puts the text on the ring', ed.killRing[0], 'aa bbbb ');
}
{
	resetRing();
	const e = new Ed('ab\ncd‸');
	e.key(K.ctrl('u'));
	eq('ctrl+u kills to start of line', e.marked, 'ab\n‸');
	e.key(K.ctrl('u'));
	eq('ctrl+u then kills the newline', e.marked, 'ab‸');
	e.key(K.ctrl('u'));
	eq('ctrl+u then clears the line above', e.marked, '‸');
	eq('consecutive ctrl+u prepend into one ring entry', ed.killRing, ['ab\ncd']);
	const w = new Ed('aaaa bbbb cc‸cc dddd', 10);
	w.key(K.ctrl('u'));
	w.key(K.ctrl('u'));
	eq('ctrl+u at the start of a wrapped row takes the row above', w.marked, '‸cc dddd');
}
{
	resetRing();
	ed.killRing.push('keep');
	eq('meta+d deletes to word-right', after('‸foo bar', K.escD), '‸bar');
	eq('meta+d does not touch the ring', ed.killRing, ['keep']);
}

// --- Kill ring ---------------------------------------------------------------
{
	resetRing();
	const e = new Ed('one two three‸');
	e.key(K.ctrl('w'));
	e.key(K.ctrl('w'));
	eq('consecutive ctrl+w join, prepending', ed.killRing, ['two three']);
	e.key(K.left);
	e.key(K.ctrl('w'));
	eq('a movement key starts a new entry', ed.killRing, ['one', 'two three']);
	resetRing();
	const k = new Ed('‸ab\ncd');
	k.key(K.ctrl('k'));
	k.key(K.ctrl('k'));
	k.key(K.ctrl('k'));
	eq('consecutive ctrl+k join, appending', ed.killRing, ['ab\ncd']);
	resetRing();
	const mix = new Ed('foo bar‸ baz');
	mix.key(K.ctrl('k'));
	mix.key(K.optBs);
	eq('ctrl+k then opt+backspace join (append then prepend)', ed.killRing, ['bar baz']);
}
{
	resetRing();
	for (let i = 0; i < 12; i++) {
		const e = new Ed(`w${i}‸`);
		e.key(K.ctrl('w'));
	}
	eq('ring keeps at most 10 entries, newest first', [ed.killRing.length, ed.killRing[0], ed.killRing[9]], [10, 'w11', 'w2']);
	resetRing();
	ed.killRing.push('c', 'b', 'a');
	const e = new Ed('x‸y');
	e.key(K.ctrl('y'));
	eq('ctrl+y yanks the newest entry', e.marked, 'xc‸y');
	e.key(K.escY);
	eq('meta+y after a yank swaps in the next older', e.marked, 'xb‸y');
	e.key(K.escY);
	eq('meta+y again', e.marked, 'xa‸y');
	e.key(K.escY);
	eq('meta+y cycles round', e.marked, 'xc‸y');
	e.key(K.left);
	e.key(K.escY);
	eq('meta+y after another key does nothing', e.marked, 'x‸cy');
	resetRing();
	const empty = new Ed('ab‸');
	eq('ctrl+y with an empty ring is handled and changes nothing', [empty.key(K.ctrl('y')).type, empty.marked], ['handled', 'ab‸']);
	ed.killRing.push('Z');
	const u = new Ed('ab‸');
	u.key(K.ctrl('y'));
	u.key(K.ctrl('z'));
	eq('undo removes a yank', u.marked, 'ab‸');
}

// --- New lines and sending ---------------------------------------------------
{
	const e = new Ed('abc\\‸');
	eq('backslash-Enter is handled', e.key(K.enter).type, 'handled');
	eq('backslash-Enter becomes a newline', e.marked, 'abc\n‸');
	eq('opt+Enter inserts a newline', after('ab‸', K.optEnter), 'ab\n‸');
	const sh = new Ed('ab‸');
	sh.key(K.enter, {shift: true});
	eq('shift+Enter inserts a newline', sh.marked, 'ab\n‸');
	eq('ctrl+j inserts a newline', after('a‸b', K.ctrlJ), 'a\n‸b');
	eq('ctrl+j inserts a newline in the app window too', after('a‸b', K.ctrlJKitty), 'a\n‸b');
	const s = new Ed('hello there‸');
	const r = s.key(K.enter);
	eq('Enter submits', r, {type: 'submit', text: 'hello there'});
	eq('submit empties the input', s.marked, '‸');
	s.key(K.ctrl('z'));
	eq('submit clears the undo stack', [s.s.value, s.s.notice], ['', copy.composer.nothingToRestore]);
	const ws = new Ed('  \n ‸');
	eq('whitespace-only Enter is handled and keeps the text', [ws.key(K.enter).type, ws.s.value], ['handled', '  \n ']);
	const g = new Ed('');
	eq('glued Enter submits', g.key('hello\r'), {type: 'submit', text: 'hello'});
	const g2 = new Ed('say ‸');
	eq('glued Enter after existing text submits all of it', g2.key('hi\r'), {type: 'submit', text: 'say hi'});
	const c1 = new Ed('');
	c1.key('a\r\nb');
	eq('chunk with CRLF inserts a newline', c1.marked, 'a\nb‸');
	const c2 = new Ed('');
	eq('chunk ending in backslash-CR does not submit', [c2.key('abc\\\r').type, c2.marked], ['handled', 'abc\\\n‸']);
	const c3 = new Ed('');
	eq('chunk with two CRs does not submit', [c3.key('x\ry\r').type, c3.marked], ['handled', 'x\ny\n‸']);
	const c4 = new Ed('');
	c4.raw('\x1b[31mred\x1b[0m', keyOf('x')[1]);
	eq('ANSI is stripped from typed chunks', c4.marked, 'red‸');
}

// --- Paste -------------------------------------------------------------------
{
	const e = new Ed('<‸>');
	e.s = ed.paste(e.s, 'short');
	eq('short paste is literal', e.marked, '<short‸>');
	e.s = ed.paste(ed.setValue(e.s, ''), 'a\r\nb');
	eq('two-line paste is literal, CRLF normalised', e.marked, 'a\nb‸');
	e.s = ed.paste(ed.setValue(e.s, ''), '\tx\x1b[1my\x1b[0m');
	eq('paste turns tabs into four spaces and strips ANSI', e.marked, '    xy‸');
	const p = new Ed('see ‸');
	p.s = ed.paste(p.s, 'l1\nl2\nl3');
	eq('three-line paste becomes a placeholder', p.marked, 'see [Pasted text #1 +2 lines]‸');
	eq('placeholder expands in text', ed.text(p.s), 'see l1\nl2\nl3');
	p.s = ed.paste(p.s, 'y'.repeat(800));
	eq('800 characters is still literal', p.s.value.length, 'see [Pasted text #1 +2 lines]'.length + 800);
	p.s = ed.paste(p.s, 'z'.repeat(801));
	eq('801 characters becomes a placeholder without a line count', p.s.value.endsWith('[Pasted text #2]'), true);
	eq('both placeholders expand', ed.text(p.s), 'see l1\nl2\nl3' + 'y'.repeat(800) + 'z'.repeat(801));
	p.key(K.bs);
	eq('backspace after a placeholder removes all of it', p.s.value.endsWith('y'), true);
	eq('and forgets its content', [...p.s.pastes.keys()], ['[Pasted text #1 +2 lines]']);
	// ⌘⇧V: the same cleaning, but in whole however long.
	const w = new Ed('see ‸');
	w.s = ed.paste(w.s, 'l1\r\n\tl2\nl3' + 'z'.repeat(801), true);
	eq('a whole paste goes in as it is, however long', w.marked, 'see l1\n    l2\nl3' + 'z'.repeat(801) + '‸');
	eq('and leaves no placeholder', [w.s.pastes.size, w.s.pasteCount], [0, 0]);
	const sub = new Ed('');
	sub.s = ed.paste(sub.s, 'a\nb\nc');
	sub.type(' ok');
	eq('submit sends the expanded text', sub.key(K.enter), {type: 'submit', text: 'a\nb\nc ok'});
	eq('submit forgets pastes', sub.s.pastes.size, 0);
	const sp = new Ed('');
	sp.s = ed.paste(sp.s, 'a\nb\nc');
	eq('set() forgets pastes', ed.setValue(sp.s, 'x').pastes.size, 0);
	eq('clear() forgets pastes', ed.clear(sp.s, false).pastes.size, 0);
	eq('undo after clear brings pastes back', ed.text(ed.handleKey(ed.clear(sp.s, false), 'z', keyOf(K.ctrl('z'))[1], Infinity, 0).state), 'a\nb\nc');
	const u = new Ed('x‸');
	u.s = ed.paste(u.s, 'a\nb\nc');
	u.key(K.ctrl('z'));
	eq('undo removes a paste', [u.marked, u.s.pastes.size], ['x‸', 0]);
	u.redo();
	eq('redo restores the placeholder and its contents', [u.marked, ed.text(u.s)], ['x[Pasted text #1 +2 lines]‸', 'xa\nb\nc']);
	const crlf = new Ed('');
	crlf.s = ed.paste(crlf.s, 'a\r\nb\rc');
	eq('paste with CR and CRLF counts lines after normalising', crlf.s.value, '[Pasted text #1 +2 lines]');
}

// --- Pasted images -------------------------------------------------------------
{
	ed.pastedImages.clear();
	const png = {mimeType: 'image/png', data: Buffer.from('png')};
	const one = ed.keepImage(png);
	eq('an image is kept under its label, with a file name', [one.label, one.name], ['[Image #1]', 'image-1.png']);
	eq('a JPEG is named .jpg', ed.keepImage({mimeType: 'image/jpeg', data: Buffer.from('jpg')}).name, 'image-2.jpg');
	const e = new Ed('look ‸here');
	e.s = ed.attachImage(e.s, one);
	eq('the label goes in at the cursor, with a space after it', e.marked, 'look [Image #1] ‸here');
	const w = new Ed('in‸');
	w.s = ed.attachImage(w.s, one);
	eq('and a space before it when it would run into a word', w.marked, 'in [Image #1] ‸');
	w.key(K.ctrlUnderscore);
	w.redo();
	eq('redo reattaches the same image', ed.imagesIn(ed.text(w.s)), [one]);
	eq('the label is drawn as a placeholder', ed.pasteRanges(e.s.value, e.s.pastes), [[5, 15]]);
	eq('it is sent as written', ed.text(e.s), 'look [Image #1] here');
	e.key(K.bs);
	e.key(K.bs);
	eq('backspace after the label removes all of it', e.marked, 'look ‸here');
	e.key(K.ctrl('z'));
	eq('undo brings the label back whole', e.s.value, 'look [Image #1]here');
	const three = ed.keepImage(png);
	eq('labels never repeat', three.label, '[Image #3]');
	eq('a text carries the images whose labels are in it, in order', ed.imagesIn(`${three.label} then ${one.label} and ${one.label}`).map(i => i.label), ['[Image #3]', '[Image #1]']);
	eq('a label that was never pasted carries nothing', ed.imagesIn('[Image #9]'), []);
	eq('[Image #1] is not found inside [Image #10]', ed.imagesIn('[Image #10]').length, 0);
	const sub = new Ed('');
	sub.s = ed.attachImage(sub.s, one);
	sub.type('what is this?');
	eq('submit sends the label in the text', sub.key(K.enter), {type: 'submit', text: '[Image #1] what is this?'});
	eq('a label set into the input by hand is drawn too', ed.pasteRanges(ed.setValue(sub.s, 'x [Image #3]').value, new Map()), [[2, 12]]);
	ed.pastedImages.clear();
}

// --- Undo and redo -----------------------------------------------------------
{
	const e = new Ed('');
	e.type('abc');
	e.key(K.ctrl('z'));
	eq('a run of typing undoes in one step', e.marked, '‸');
	const p = new Ed('');
	p.type('ab');
	p.now += 1500;
	p.type('cd');
	p.key(K.ctrlUnderscore);
	eq('a pause of over 1 s starts a new group (ctrl+_)', p.marked, 'ab‸');
	p.key(K.ctrl('z'));
	eq('then the first group', p.marked, '‸');
	p.redo();
	eq('redo replays the first typing group', p.marked, 'ab‸');
	p.key(K.left);
	p.redo();
	eq('moving the cursor preserves the next redo', p.marked, 'abcd‸');
	p.key(K.ctrlUnderscore);
	eq('undo after redo returns to the cursor position before redo', p.marked, 'a‸b');
	p.type('X');
	p.redo();
	eq('a new edit discards redo', [p.marked, p.s.notice], ['aX‸b', copy.composer.nothingToRedo]);
	const m = new Ed('');
	m.type('ab');
	m.key(K.left);
	m.type('X');
	m.key(K.ctrl('z'));
	eq('another key ends the typing run', m.marked, 'a‸b');
	const d = new Ed('abcd‸');
	d.key(K.bs);
	d.key(K.bs);
	d.key(K.ctrl('z'));
	eq('each delete is its own step', d.marked, 'abc‸');
	eq('undo that brings text back says so', d.s.notice, copy.composer.restored(1));
	d.type('x');
	eq('an edit clears the notice', d.s.notice, null);
	const lim = new Ed('');
	for (let i = 0; i < 60; i++) lim.key(K.optEnter);
	for (let i = 0; i < 50; i++) lim.key(K.ctrl('z'));
	eq('50 undo steps are kept', lim.s.value, '\n'.repeat(10));
	lim.key(K.ctrl('z'));
	eq('then nothing to restore', [lim.s.value.length, lim.s.notice], [10, copy.composer.nothingToRestore]);
	const cl = new Ed('hello');
	cl.s = ed.clear(cl.s, true);
	eq('clear(true) notice', cl.s.notice, copy.composer.cleared(5));
	cl.key(K.ctrl('z'));
	eq('undo after clear restores', [cl.s.value, cl.s.notice], ['hello', copy.composer.restored(5)]);
	cl.redo();
	eq('redo clears the text again', [cl.marked, cl.s.notice], ['‸', null]);
	for (const action of ['submit', 'replace', 'recall'] as const) {
		const draft = new Ed('draft', Infinity, ['earlier']);
		draft.type(' extra');
		draft.key(K.ctrlUnderscore);
		if (action === 'submit') draft.key(K.enter);
		if (action === 'replace') draft.s = ed.setValue(draft.s, 'other thread');
		if (action === 'recall') draft.key(K.up);
		const before = draft.marked;
		draft.redo();
		eq(`${action} discards pending redo`, [draft.marked, draft.s.notice], [before, copy.composer.nothingToRedo]);
	}
	const typed = new Ed('');
	typed.type('ab');
	typed.key(K.ctrl('z'));
	eq('undoing typing shows no restored notice', typed.s.notice, null);
}

// --- History -----------------------------------------------------------------
{
	const e = new Ed('dr‸aft', Infinity, ['one', 'two']);
	e.key(K.up);
	eq('up recalls the newest entry with the cursor at its end', e.marked, 'two‸');
	e.key(K.ctrl('p'));
	eq('ctrl+p recalls the next older', e.marked, 'one‸');
	eq('up past the oldest is handled and stays', [e.key(K.up).type, e.marked], ['handled', 'one‸']);
	e.key(K.down);
	eq('down goes newer', e.marked, 'two‸');
	e.key(K.ctrl('n'));
	eq('down past the newest brings the draft back', e.marked, 'dr‸aft');
	eq('down again on the last line is unhandled', e.key(K.down).type, 'unhandled');
	const none = new Ed('x‸');
	eq('up with no history is handled and changes nothing', [none.key(K.up).type, none.marked], ['handled', 'x‸']);
	const s = new Ed('', Infinity, ['one', 'two']);
	s.type('three');
	s.key(K.enter);
	s.type('one');
	s.key(K.enter);
	eq('session entries follow the base, skipping ones already there', ed.historyEntries(s.s), ['one', 'two', 'three']);
	const dup = new Ed('', Infinity, ['a', 'a', 'b']);
	eq('consecutive duplicates are skipped', ed.historyEntries(dup.s), ['a', 'b']);
	const leave = new Ed('', Infinity, ['one', 'two']);
	leave.key(K.up);
	leave.type('x');
	eq('editing leaves history mode', [leave.s.historyIndex, leave.key(K.down).type, leave.marked], [null, 'unhandled', 'twox‸']);
	const ml = new Ed('', Infinity, ['old', 'l1\nl2']);
	ml.key(K.up);
	eq('a multi-line entry shows with the cursor at its end', ml.marked, 'l1\nl2‸');
	ml.key(K.up);
	eq('up inside the entry moves a line first', ml.marked, 'l1‸\nl2');
	ml.key(K.up);
	eq('then up recalls the older entry', ml.marked, 'old‸');
	const same = ed.createEditor('', ['a', 'b']);
	check('setHistory with an equal list returns the same state', ed.setHistory(same, '', ['a', 'b']) === same);
	check('setHistory with a new list returns a new state', ed.setHistory(same, '', ['a', 'c']) !== same);
	const two = new Ed('');
	two.s = ed.setHistory(two.s, 'A', ['sent in A']);
	two.type('cleared in A');
	two.s = ed.clear(two.s, false);
	two.s = ed.setHistory(two.s, 'B', ['sent in B']);
	eq('another thread has only its own history', ed.historyEntries(two.s), ['sent in B']);
	two.type('cleared in B');
	two.s = ed.clear(two.s, false);
	two.s = ed.setHistory(two.s, 'A', ['sent in A']);
	eq('and going back finds the first one as it was', ed.historyEntries(two.s), ['sent in A', 'cleared in A']);
	const pastes = new Ed('');
	pastes.s = ed.paste(pastes.s, 'a\nb\nc');
	pastes.s = ed.setHistory(pastes.s, '', ['h']);
	pastes.key(K.up);
	pastes.key(K.down);
	eq('draft restore keeps its pastes', ed.text(pastes.s), 'a\nb\nc');
}

// --- Wrapping round trips ----------------------------------------------------
{
	let seed = 42;
	const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
	const pool = ['a', 'b', 'c', 'word', ' ', ' ', '  ', '\n', '漢', '字', thumbs, '👨‍👩‍👧', eAcute, 'xxxxxxxxxxxxxxxxxxxxxxxx', '-', '.'];
	let roundTrips = 0;
	let bad = 0;
	for (let t = 0; t < 400; t++) {
		let v = '';
		const len = rand(40);
		for (let i = 0; i < len; i++) v += pool[rand(pool.length)];
		for (const cols of [1, 2, 3, 5, 8, 13, 20, 37, 80]) {
			const rows = ed.layout(v, cols);
			const joined = rows.map(r => v.slice(r.start, r.end) + (r.nl ? '\n' : '')).join('');
			if (joined !== v) {
				bad++;
				failures.push(`wrap join cols=${cols} ${JSON.stringify(v)}`);
				continue;
			}
			for (let i = 0; i < rows.length; i++) {
				const r = rows[i]!;
				const text = v.slice(r.start, r.end);
				const w = stringWidth(text);
				const wrappedRow = !r.nl && i < rows.length - 1;
				const hung = wrappedRow && text.endsWith(' ') ? 1 : 0;
				const single = [...new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)].length === 1;
				if (w > cols + hung && !single) {
					bad++;
					failures.push(`row too wide cols=${cols} row=${JSON.stringify(text)}`);
				}
				if (i > 0 && r.start !== rows[i - 1]!.end + (rows[i - 1]!.nl ? 1 : 0)) {
					bad++;
					failures.push(`rows not contiguous at ${i} in ${JSON.stringify(v)}`);
				}
			}
			const seg = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
			const offsets = [0, ...[...seg.segment(v)].map(g => g.index + g.segment.length)];
			for (const off of offsets) {
				const {row, col} = ed.locate(v, rows, off);
				const back = ed.offsetAt(v, rows, row, col);
				roundTrips++;
				if (back !== off) {
					bad++;
					if (bad < 10) failures.push(`round trip cols=${cols} off=${off} -> (${row},${col}) -> ${back} in ${JSON.stringify(v)}`);
				}
			}
		}
	}
	check(`wrap: ${roundTrips} offset round trips and joins over 400 random strings at 9 widths`, bad === 0, `${bad} bad`);
	eq('hard break of a long word', ed.layout('abcdefghij', 4).map(r => [r.start, r.end]), [[0, 4], [4, 8], [8, 10]]);
	eq('wide characters wrap by columns', ed.layout('漢字漢字漢', 4).map(r => [r.start, r.end]), [[0, 2], [2, 4], [4, 5]]);
	eq('emoji counts two columns', ed.locate(`${thumbs}a`, ed.layout(`${thumbs}a`, 80), thumbs.length).col, 2);
	eq('a space that ends the line is not hung', ed.layout('aaaa ', 4).map(r => [r.start, r.end]), [[0, 4], [4, 5]]);
	eq('empty lines are rows', ed.layout('a\n\nb', 10).map(r => [r.start, r.end, r.nl]), [[0, 1, true], [2, 2, true], [3, 4, false]]);
	eq('textColumns keeps the prompt and one column free', ed.textColumns(40), 37);
}

// --- Keys left alone ---------------------------------------------------------
{
	const cases: [string, string, Partial<Key>][] = [
		['cmd+k (super)', 'k', {super: true}],
		['escape', K.esc, {}],
		['tab', K.tab, {}],
		['page up', K.pgUp, {}],
		['page down', K.pgDown, {}],
		['shift+up', K.shiftUp, {}],
		['shift+down', K.shiftDown, {}],
		['meta+x', '\x1bx', {}],
		['meta+p', '\x1bp', {}],
		['meta+.', '\x1b.', {}],
		...'colrstgxvq'.split('').map(ch => [`ctrl+${ch}`, K.ctrl(ch), {}] as [string, string, Partial<Key>]),
	];
	for (const [name, bytes, extra] of cases) {
		const e = new Ed('some te‸xt\nmore', Infinity, ['h']);
		const before = e.s;
		const r = e.key(bytes, extra);
		check(`${name} is unhandled and changes nothing`, r.type === 'unhandled' && e.s === before, `got ${r.type}`);
	}
	const run = new Ed('');
	run.type('ab');
	run.key(K.esc);
	run.type('c');
	run.key(K.ctrl('z'));
	eq('an unhandled key does not end a typing run', run.marked, '‸');
}

// --- Nothing typed is lost -----------------------------------------------------
{
	const a = new Ed('a long draft‸', Infinity, ['old']);
	a.key(K.up);
	eq('up over a draft says how to get back', [a.marked, a.s.notice], ['old‸', copy.composer.draftKept]);
	a.key(K.down);
	eq('down returns to the draft', a.marked, 'a long draft‸');
	a.key(K.up);
	a.key(K.ctrl('z'));
	eq('ctrl+z undoes a recall', a.marked, 'a long draft‸');
	a.key(K.up);
	a.type('x');
	eq('editing a recalled message keeps the draft as the newest history entry', ed.historyEntries(a.s), ['old', 'a long draft']);
	a.s = ed.clear(a.s, false);
	a.key(K.up);
	eq('up after that finds the edited text, which was cleared without being sent', a.marked, 'oldx‸');
	a.key(K.up);
	eq('and then the draft', a.marked, 'a long draft‸');
	const c = new Ed('typed and cleared‸', Infinity, []);
	c.s = ed.clear(c.s, true);
	eq('cleared text joins the history', ed.historyEntries(c.s), ['typed and cleared']);
	c.key(K.ctrl('z'));
	eq('and ctrl+z still restores it', c.marked, 'typed and cleared‸');
	const r = new Ed('about to be replaced‸', Infinity, []);
	r.s = ed.setValue(r.s, 'rewound message', true);
	eq('replacing keeps what was there', [r.s.value, ed.historyEntries(r.s)], ['rewound message', ['about to be replaced']]);
	const p = new Ed('stays with its thread‸', Infinity, []);
	p.s = ed.setValue(p.s, 'another thread');
	eq('a plain set adds nothing (the text is kept with its thread)', ed.historyEntries(p.s), []);
	const sent = new Ed('', Infinity, []);
	sent.type('one');
	sent.key(K.enter);
	sent.type('two');
	sent.key(K.enter);
	sent.type('one');
	sent.key(K.enter);
	eq('a message sent again moves to the newest place', ed.historyEntries(sent.s), ['two', 'one']);
	const empty = new Ed('‸', Infinity, ['old']);
	empty.key(K.up);
	eq('up from an empty input shows no notice', empty.s.notice, null);
}

if (failures.length) {
	console.error(`${failures.length} FAILED:\n  ${failures.join('\n  ')}`);
	console.error(`${passed} passed`);
	process.exit(1);
}
console.log(`all ${passed} checks passed`);
