// A made-up page of a thread, for the tests, in the shape its writer has to give it.
import type {Page} from '../src/pages/page.ts';

export const PAGE: Page = {
	settle: {ready: false, until: null, why: 'The new version waits for your yes.'},
	asked: 'Is the scan fast now?',
	answer: 'The scan is fast now: 25 ms, down from four minutes.',
	yours: [
		{kind: 'decide', id: 'deploy', text: 'Shall I deploy it?', why: 'It passed on **both** servers.', answers: [{label: 'Yes, deploy it', detail: 'About a minute.'}, {label: 'Not yet', detail: null}], sides: {for: ['It passed on **both** servers.'], against: ['The night shift is packing until 22:00.']}},
		{kind: 'do', id: 'plug', text: 'Plug the board in', why: 'The timer can’t be tested without it.', how: ['Use the left socket.', 'The light turns green.']},
	],
	results: [
		{show: 'bars', id: 'speed', title: 'How long a scan takes', says: null, folded: false, unit: 'ms', better: 'lower', bars: [{name: 'Map', value: 25, note: null}, {name: 'Scan', value: 1520, note: 'as it was'}]},
		{show: 'times', id: 'next', title: 'What happens next', says: null, folded: false, items: [{when: '03:00', text: 'The nightly job runs with it', state: 'next'}, {when: 'after that', text: 'You read its log', state: 'yours'}]},
		{show: 'text', id: 'how', title: 'How it works', folded: true, markdown: 'It keeps a map of the **parcels**.'},
	],
	corrected: [],
	layout: [['yours', 'speed'], ['next'], ['how']],
};
export const page = (more: Partial<Page> = {}): Page => ({...PAGE, ...more});
export const READY = page({settle: {ready: true, until: null, why: 'It is live, and nothing is running.'}, yours: [], layout: [['speed'], ['next'], ['how']]});
