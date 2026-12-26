import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Text, type Key} from 'ink';
import {c, g} from './theme.ts';
import {copy} from './copy.ts';
import type {Login, LoginEnd, Machine, SignIn, Snapshot} from './model.ts';
import {useBackend} from './backend.tsx';
import {POPUP, isCtrl, useKeys} from './keys.tsx';
import {Dialog, dialogChrome, pad, windowAround, wrapText} from './ui.tsx';
import {moveSel, useLine} from './dialogs.tsx';
import {markdownOpens, openOnThisMachine} from './links.ts';
import {copyToClipboard} from './clipboard.ts';
import {PromptRows, type PromptMouse} from './prompts.tsx';
import {plainRows} from './Transcript.tsx';

// The Logins view (⌘L, /login): every agent t3tui starts threads with, on
// every machine, signed in or out as that machine's T3 last checked it, and
// signing one in or out there from here, as T3's own settings page does.
// A machine t3tui isn't connected to says so and nothing more, since what
// its T3 said before may no longer be so.

type Size = {width: number; height: number};

// The agents signed out on the machines t3tui is connected to, for the
// warning on the bottom line. A machine missing from `logins` (not
// connected, or its config not in yet) has nothing said about it.
export const signedOut = (snap: Snapshot): {agent: string; machine: string}[] =>
	snap.machines.flatMap(m => (snap.logins[m.id] ?? []).filter(l => l.status === 'unauthenticated').map(l => ({agent: l.name, machine: m.name})));

export const loginWarning = (snap: Snapshot): string => {
	const out = signedOut(snap);
	if (out.length === 0) return '';
	return out.length === 1 ? copy.logins.warning(out[0]!.agent, out[0]!.machine) : copy.logins.warningMany(out.length);
};

// The sign-ins on those machines that run out within a week, soonest first.
// Claude Code itself warns from three days before the date it gives, but it
// also says the sign-in can end at any time in those three days.
const WARN_BEFORE_MS = 7 * 24 * 60 * 60_000;
const endsSoon = (end: LoginEnd, now: number): end is {at: number} => 'at' in end && end.at - now <= WARN_BEFORE_MS;
const dayOf = (at: number) => new Date(at).toLocaleDateString('en-AU', {day: 'numeric', month: 'short'});

export const endingWarning = (snap: Snapshot, now: number): string => {
	const ending = snap.machines
		.flatMap(m => (snap.logins[m.id] ?? []).flatMap(l => (l.end && endsSoon(l.end, now) ? [{agent: l.name, machine: m.name, at: l.end.at}] : [])))
		.sort((a, b) => a.at - b.at);
	const first = ending[0];
	if (!first) return '';
	return ending.length === 1 ? copy.logins.ending(first.agent, first.machine, dayOf(first.at)) : copy.logins.endingMany(ending.length, dayOf(first.at));
};

type Row = {kind: 'machine'; machine: Machine; note: string | null} | {kind: 'login'; machine: Machine; login: Login};
const rowsOf = (snap: Snapshot): Row[] =>
	[...snap.machines]
		.sort((a, b) => Number(b.local) - Number(a.local))
		.flatMap((m): Row[] => {
			const logins = snap.logins[m.id];
			if (!m.online) return [{kind: 'machine', machine: m, note: m.connecting ? copy.logins.connecting : copy.logins.notConnected}];
			if (!logins) return [{kind: 'machine', machine: m, note: copy.logins.waiting}];
			if (!logins.length) return [{kind: 'machine', machine: m, note: copy.logins.noAgents}];
			return [{kind: 'machine', machine: m, note: null}, ...logins.map(login => ({kind: 'login' as const, machine: m, login}))];
		});

// A sign-in this view started: the latest state T3 sent for the agent, shown
// once it is this sign-in's (T3 sends the agent's last sign-in first, which
// may be an older one's end).
type Flow = {machine: Machine; login: Login; flowId: string | null; latest: SignIn | null; error: string | null};
const UNDER_WAY: SignIn['phase'][] = ['idle', 'starting', 'waiting', 'verifying'];
const stateOf = (f: Flow): SignIn | null => (f.flowId && f.latest?.flowId === f.flowId ? f.latest : null);
// Under way until T3 says it has ended; also before T3 has said anything of it.
const underWay = (f: Flow) => f.error === null && UNDER_WAY.includes(stateOf(f)?.phase ?? 'starting');

type Note = {text: string; color: string};

export const LoginsDialog = ({size, snapshot, mouse, onError, onClose}: {size: Size; snapshot: Snapshot; mouse: PromptMouse; onError: (e: Error) => void; onClose: () => void}) => {
	const backend = useBackend();
	const rows = rowsOf(snapshot);
	const picks = rows.flatMap((r, i) => (r.kind === 'login' ? [i] : []));
	const loginAt = (p: number) => rows[picks[p]!] as Extract<Row, {kind: 'login'}>;
	const keyOf = (r: Extract<Row, {kind: 'login'}>) => `${r.machine.id}\n${r.login.providerInstanceId}`;
	// The selection is a login, not a row: machines report while the view is
	// open, which moves the rows under it. Until you move it, it is the first
	// signed-out agent, so it lands on one that reports late.
	const [chosen, setChosen] = useState<string | null>(null);
	const found = chosen === null ? -1 : picks.findIndex((_, p) => keyOf(loginAt(p)) === chosen);
	const s = found >= 0 ? found : Math.max(0, picks.findIndex((_, p) => loginAt(p).login.status === 'unauthenticated'));
	const at = picks.length ? loginAt(s) : null;
	const [confirm, setConfirm] = useState<{machine: Machine; login: Login} | null>(null);
	const [note, setNote] = useState<Note | null>(null);
	const [flow, setFlow] = useState<Flow | null>(null);
	const code = useLine('');
	const fail = (e: Error) => setNote({text: e.message, color: c.err});

	// The flow's agent is followed while the flow is open.
	const following = flow ? `${flow.machine.id}\n${flow.login.providerInstanceId}` : null;
	useEffect(() => {
		if (!flow) return;
		return backend.followSignIn(flow.machine.id, flow.login.providerInstanceId, latest => setFlow(f => f && {...f, latest}));
	}, [following]);

	// Once it has worked, T3 checks the agent again so the list shows it.
	const state = flow ? stateOf(flow) : null;
	useEffect(() => {
		if (!flow || state?.phase !== 'succeeded') return;
		backend.checkLogin(flow.machine.id, flow.login.providerInstanceId).catch(fail);
	}, [state?.flowId, state?.phase]);

	// Closing the view, or leaving a sign-in, ends a sign-in still under way,
	// so none is left waiting on the machine.
	const cancel = (f: Flow, report: (e: Error) => void) => {
		if (!underWay(f)) return;
		if (f.flowId) backend.cancelSignIn(f.machine.id, f.login.providerInstanceId, f.flowId).catch(report);
		else cancelOnStart.current = true;
	};
	const cancelOnStart = useRef(false);
	const flowRef = useRef(flow);
	flowRef.current = flow;
	useEffect(() => () => void (flowRef.current && cancel(flowRef.current, onError)), []);

	const start = (machine: Machine, login: Login) => {
		cancelOnStart.current = false;
		code.setValue('');
		setNote(null);
		setFlow(f => ({machine, login, flowId: null, latest: f?.latest ?? null, error: null}));
		backend.startSignIn(machine.id, login.providerInstanceId).then(
			flowId => {
				if (cancelOnStart.current) return void backend.cancelSignIn(machine.id, login.providerInstanceId, flowId).catch(onError);
				setFlow(f => f && {...f, flowId});
			},
			(e: Error) => setFlow(f => f && {...f, error: e.message}),
		);
	};

	const step = state?.phase === 'waiting' ? state.step : null;
	const page = step?.kind === 'browser' || step?.kind === 'deviceCode' ? step : null;
	const form = step?.kind === 'form' ? step : null;
	// The page to open: the step's own, or the one beside a form.
	const pageUrl = page?.url ?? form?.url ?? null;
	// A form's fields are asked for one at a time; those already given are
	// kept here, for the step they belong to, until the last is given and
	// they all go to T3 together.
	const [given, setGiven] = useState<{stepId: string; values: Record<string, string>} | null>(null);
	const values = form && given?.stepId === form.id ? given.values : {};
	const field = form ? form.fields[Object.keys(values).length]! : null;
	const openPage = () => {
		if (!flow?.flowId || pageUrl === null) return;
		const accept = page?.kind === 'browser' && page.consent ? backend.acceptSignIn(flow.machine.id, flow.login.providerInstanceId, flow.flowId, page.id) : Promise.resolve();
		accept.then(() => openOnThisMachine(pageUrl)).then(() => setNote({text: copy.logins.opened, color: c.muted}), fail);
	};

	const flowKeys = (f: Flow, input: string, key: Key) => {
		const st = stateOf(f);
		if (key.escape) {
			cancel(f, fail);
			setFlow(null);
			setNote(null);
			return;
		}
		if (!underWay(f)) {
			if (key.return) {
				if (f.error !== null || st?.phase === 'failed') return start(f.machine, f.login);
				setFlow(null);
				setNote(null);
			}
			return;
		}
		if (pageUrl !== null && key.tab) return openPage();
		if (pageUrl !== null && isCtrl(input, key, 'y')) return void copyToClipboard(pageUrl).then(() => setNote({text: copy.logins.copied, color: c.muted}), fail);
		const typed = code.value.trim();
		if (form && field) {
			if (key.return && typed && f.flowId) {
				const next = {...values, [field.name]: typed};
				if (Object.keys(next).length < form.fields.length) {
					setGiven({stepId: form.id, values: next});
					code.setValue('');
					return;
				}
				backend.fillSignIn(f.machine.id, f.login.providerInstanceId, f.flowId, form.id, next).then(() => code.setValue(''), fail);
				return;
			}
			return code.handle(input, key);
		}
		if (page?.kind !== 'browser' || !page.pasteCode) return;
		if (key.return && typed && f.flowId) {
			backend.finishSignIn(f.machine.id, f.login.providerInstanceId, f.flowId, typed).then(() => code.setValue(''), fail);
			return;
		}
		code.handle(input, key);
	};

	useKeys(
		(input, key) => {
			if (flow) return flowKeys(flow, input, key);
			if (confirm) {
				setConfirm(null);
				if (input === 'y' && !key.ctrl && !key.meta)
					backend.signOut(confirm.machine.id, confirm.login.providerInstanceId).then(() => setNote({text: copy.logins.signedOut(confirm.login.name, confirm.machine.name), color: c.muted}), fail);
				return;
			}
			if (key.escape) return onClose();
			if (key.return && at) {
				if (!at.login.canSignIn) return setNote({text: copy.logins.cantSignIn(at.login.name, at.machine.name), color: c.warn});
				return start(at.machine, at.login);
			}
			if (input === 'x' && at && !key.ctrl && !key.meta) {
				if (at.login.canSignOut) return setConfirm({machine: at.machine, login: at.login});
				if (at.login.status === 'authenticated') setNote({text: copy.logins.cantSignOut(at.login.name), color: c.warn});
				return;
			}
			const next = moveSel(input, key, s, picks.length, true);
			if (next === s || !picks.length) return;
			setNote(null);
			setChosen(keyOf(loginAt(next)));
		},
		POPUP,
		true,
		false,
		text => {
			if (flow && ((page?.kind === 'browser' && page.pasteCode) || field)) code.setValue(v => v + text.trim());
		},
	);

	const inner = size.width - 4;
	const noteLines = (n: Note | null) => (n ? wrapText(n.text, inner).map((l, i) => <Text key={`n${i}`} color={n.color}>{l}</Text>) : null);

	if (flow) {
		const st = state;
		const failed = flow.error !== null || st?.phase === 'failed';
		const status =
			flow.error !== null
				? {text: flow.error, color: c.err}
				: st === null || st.phase === 'starting' || st.phase === 'idle'
					? {text: copy.logins.starting, color: c.muted}
					: st.phase === 'verifying'
						? {text: copy.logins.verifying, color: c.muted}
						: st.phase === 'succeeded'
							? {text: copy.logins.succeeded, color: c.ok}
							: st.phase === 'cancelled'
								? {text: copy.logins.cancelled, color: c.muted}
								: st.phase === 'failed'
									? {text: st.message ? `${copy.logins.failed} ${st.message}` : copy.logins.failed, color: c.err}
									: null;
		const body: ReactNode[] = [];
		if (status) body.push(...wrapText(status.text, inner).map((l, i) => <Text key={`s${i}`} color={status.color}>{l}</Text>));
		if (st?.phase === 'waiting') {
			if (pageUrl !== null) {
				body.push(<Text key="open">{copy.logins.openPage}</Text>);
				// Drawn as a pane of rows, as a prompt's address is, so a click on
				// any row of it opens the whole address. Wrapped by the terminal
				// itself, it would find only the row clicked.
				body.push(<PromptRows key="url" rows={plainRows(pageUrl, inner, markdownOpens(pageUrl) ? {color: c.accent, underline: true, link: pageUrl} : {color: c.accent})} width={inner} mouse={mouse} />);
			}
			if (page) {
				if (page.kind === 'deviceCode') body.push(<Text key="dc" bold>{copy.logins.deviceCode(page.userCode)}</Text>);
				if (page.kind === 'browser' && page.consent) body.push(<Text key="consent" color={c.muted}>{copy.logins.consent}</Text>);
				if (page.kind === 'browser' && page.pasteCode) {
					// Claude's page ends with a code, the others' with a localhost
					// address, as T3's own page tells them apart.
					const claude = flow.login.provider === 'claude';
					body.push(<Text key="gap"> </Text>);
					body.push(
						<Text key="code" wrap="truncate-end">
							<Text color={c.accent}>{`${g.prompt} `}</Text>
							<Text color={c.muted}>{pad(claude ? copy.logins.pasteCode : copy.logins.pasteAddress, 9)}</Text>
							{/* A code is a password to T3's page too, so it isn't shown. */}
							<Text>{claude ? '•'.repeat(code.value.length) : code.value}</Text>
							<Text inverse> </Text>
							{code.value ? null : <Text color={c.muted}>{' ' + (claude ? copy.logins.pasteCodeHint : copy.logins.pasteAddressHint)}</Text>}
						</Text>,
					);
				}
			} else if (form && field) {
				if (form.url !== null) body.push(<Text key="gap"> </Text>);
				// T3 names each field ("Code from the Antigravity page") and says
				// which are secret, which are hidden as its own form hides them.
				body.push(
					<Text key="field" wrap="truncate-end">
						<Text color={c.accent}>{`${g.prompt} `}</Text>
						<Text color={c.muted}>{`${field.label} `}</Text>
						<Text>{field.secret ? '•'.repeat(code.value.length) : code.value}</Text>
						<Text inverse> </Text>
					</Text>,
				);
			} else if (st.step?.kind === 'elsewhere') {
				body.push(...wrapText(copy.logins.elsewhere(flow.machine.name), inner).map((l, i) => <Text key={`e${i}`} color={c.warn}>{l}</Text>));
			} else {
				body.push(<Text key="w" color={c.muted}>{copy.logins.waitingPage}</Text>);
			}
		}
		const footer = !underWay(flow)
			? failed
				? copy.logins.flowFooter.failed
				: copy.logins.flowFooter.done
			: form && field
				? copy.logins.flowFooter.form(form.url !== null, Object.keys(values).length < form.fields.length - 1)
				: page?.kind === 'browser' && page.pasteCode
					? copy.logins.flowFooter.paste
					: page
						? copy.logins.flowFooter.wait
						: copy.logins.flowFooter.busy;
		return (
			<Dialog width={size.width} title={copy.logins.flowTitle(flow.login.name, flow.machine.name)} footer={footer}>
				{body}
				{note ? <Text> </Text> : null}
				{noteLines(note)}
			</Dialog>
		);
	}

	const below = confirm ? wrapText(copy.logins.confirmSignOut(confirm.login.name, confirm.machine.name), inner) : note ? wrapText(note.text, inner) : [];
	const room = Math.max(1, size.height - dialogChrome(copy.logins.subtitle, size.width) - (below.length ? below.length + 1 : 0));
	const shown = windowAround(rows, picks[s] ?? 0, room);
	const nameW = Math.max(...rows.map(r => (r.kind === 'login' ? r.login.name.length : 0)), 6) + 2;
	return (
		<Dialog width={size.width} title={copy.logins.title} subtitle={copy.logins.subtitle} footer={copy.logins.footer}>
			{shown.items.map((r, i) => {
				if (r.kind === 'machine')
					return (
						<Text key={`m-${r.machine.id}`} wrap="truncate-end">
							<Text bold>{`  ${r.machine.name}`}</Text>
							{r.machine.local ? <Text color={c.muted}>{` · ${copy.logins.thisMachine}`}</Text> : null}
							{r.note ? <Text color={c.muted}>{` · ${r.note}`}</Text> : null}
						</Text>
					);
				const selected = shown.start + i === picks[s];
				const l = r.login;
				const [glyph, color] = l.status === 'authenticated' ? [g.tick, c.ok] : l.status === 'unauthenticated' ? [g.cross, c.err] : [g.dot, c.muted];
				return (
					<Text key={`l-${r.machine.id}-${l.providerInstanceId}`} wrap="truncate-end">
						<Text color={c.accent}>{selected ? `  ${g.prompt} ` : '    '}</Text>
						<Text color={selected ? c.accent : undefined}>{pad(l.name, nameW)}</Text>
						<Text color={color}>{`${glyph} ${copy.logins.status[l.status]}`}</Text>
						{l.account ? <Text color={c.muted}>{` · ${l.account}`}</Text> : null}
						{l.end ? <Text color={endsSoon(l.end, Date.now()) ? c.warn : c.muted}>{` · ${'at' in l.end ? copy.logins.runsOut(dayOf(l.end.at)) : copy.logins.endUnread(l.end.error)}`}</Text> : null}
					</Text>
				);
			})}
			{below.length ? <Text> </Text> : null}
			{below.map((line, i) => (
				<Text key={`b${i}`} color={confirm ? c.warn : note!.color}>
					{line}
				</Text>
			))}
		</Dialog>
	);
};
