// Fake data for the mockups. Every machine, project, person and repo here is
// invented; nothing comes from a real T3 server.

export type Provider = 'claude' | 'codex' | 'agy';

export type Machine = {id: string; name: string; os: 'macOS' | 'Linux'; local: boolean; online: boolean};

export type Project = {
	id: string;
	name: string;
	repo: string | null;
	machine: string;
	path: string;
	defaultBranch: string;
	lastUsed: string;
};

export type Msg =
	| {kind: 'user'; text: string; at: string}
	| {kind: 'assistant'; text: string}
	| {kind: 'tool'; name: string; arg: string; status: 'ok' | 'err' | 'run'; out?: string[]; more?: number}
	| {kind: 'diff'; file: string; summary: string; lines: {n: number; s: ' ' | '+' | '-'; t: string}[]}
	| {kind: 'error'; text: string};

export type Approval = {command: string; cwd: string; reason: string};
export type Question = {header: string; question: string; options: {label: string; description: string}[]};

export type PullRequest = {
	number: number;
	state: 'open' | 'merged' | 'draft';
	checks: 'pass' | 'fail' | 'pending';
	passed: number;
	total: number;
	review: 'approved' | 'changes' | 'waiting' | null;
};

export type Status = 'attention' | 'working' | 'settled';
export type AttentionReason = 'approval' | 'question' | 'finished' | 'error' | 'new';

export type Thread = {
	id: string;
	projectId: string;
	title: string;
	provider: Provider;
	model: string;
	effort: string;
	status: Status;
	reason?: AttentionReason;
	shelved: boolean;
	updated: string;
	branch: string;
	worktree: string | null;
	pr: PullRequest | null;
	ctxUsed: number;
	ctxMax: number;
	// Mock data gives a starting elapsed time; the store turns it into a start time.
	workingFor?: string;
	startedAt?: number;
	messages: Msg[];
	approval?: Approval;
	question?: Question;
};

export const machines: Machine[] = [
	{id: 'macbook', name: 'macbook', os: 'macOS', local: true, online: true},
	{id: 'mini', name: 'mini', os: 'macOS', local: false, online: true},
	{id: 'tower', name: 'tower', os: 'Linux', local: false, online: true},
	{id: 'lab', name: 'lab', os: 'Linux', local: false, online: true},
];

const p = (id: string, machine: string, repo: string | null, lastUsed: string, defaultBranch = 'master'): Project => ({
	id,
	name: id,
	repo,
	machine,
	path: `~/git/${id}`,
	defaultBranch,
	lastUsed,
});

export const projects: Project[] = [
	p('orchard', 'macbook', 'acme/orchard', '2m'),
	p('inventory-api', 'tower', 'acme/inventory-api', '6m'),
	p('pixelforge', 'macbook', 'acme/pixelforge', '9m'),
	p('weatherd', 'lab', 'acme/weatherd', '14m'),
	p('ledger-sync', 'mini', 'acme/ledger-sync', '31m'),
	p('mailroom', 'tower', 'acme/mailroom', '3m'),
	p('atlas-docs', 'macbook', 'acme/atlas-docs', '1m'),
	p('kiln', 'mini', 'acme/kiln', '12m'),
	p('scraper', 'lab', 'acme/scraper', '2d'),
	p('dotfiles', 'macbook', 'acme/dotfiles', '2d'),
	p('field-notes', 'mini', null, '3w'),
	// The same repo checked out on a second machine is a second T3 project.
	{...p('pixelforge', 'tower', 'acme/pixelforge', '5d'), id: 'pixelforge@tower'},
];

export const projectById = (id: string): Project => {
	const found = projects.find(x => x.id === id);
	if (!found) throw new Error(`mockup data: no project with id ${id}`);
	return found;
};

const orchardFix: Msg[] = [
	{
		kind: 'user',
		at: '10:42',
		text: 'The checkout discount test fails about one run in five on CI. Find out why and fix it properly, no retries.',
	},
	{kind: 'assistant', text: "I'll read the test, then run it in a loop to see whether it fails locally too."},
	{kind: 'tool', name: 'Read', arg: 'tests/checkout/discount.spec.ts', status: 'ok', out: ['Read 184 lines']},
	{
		kind: 'tool',
		name: 'Bash',
		arg: 'for i in $(seq 20); do npx vitest run tests/checkout/discount.spec.ts || echo FAIL; done | grep -c FAIL',
		status: 'ok',
		out: ['4'],
	},
	{kind: 'assistant', text: 'Four failures in twenty runs, so it reproduces here. It is always the same assertion:'},
	{
		kind: 'tool',
		name: 'Bash',
		arg: 'npx vitest run tests/checkout/discount.spec.ts',
		status: 'err',
		out: [
			' FAIL  tests/checkout/discount.spec.ts > applies member discount after login',
			'AssertionError: expected 4500 to be 4050',
			'  ❯ tests/checkout/discount.spec.ts:96:31',
		],
		more: 22,
	},
	{kind: 'tool', name: 'Read', arg: 'src/cart/discount.ts', status: 'ok', out: ['Read 77 lines']},
	{kind: 'tool', name: 'Grep', arg: '"refreshSession" in src/', status: 'ok', out: ['Found 6 matches across 3 files']},
	{
		kind: 'assistant',
		text: 'The discount cache is keyed on the cart id alone. When the login refresh lands after the first price calculation, the guest price stays cached and the member discount never applies, so the test only passes when the refresh wins the race.',
	},
	{
		kind: 'diff',
		file: 'src/cart/discount.ts',
		summary: 'Updated src/cart/discount.ts with 4 additions and 2 removals',
		lines: [
			{n: 38, s: ' ', t: 'export function discountFor(cart: Cart, session: Session) {'},
			{n: 39, s: '-', t: '  const key = cart.id'},
			{n: 39, s: '+', t: '  const key = `${cart.id}:${session.memberTier ?? "guest"}`'},
			{n: 40, s: ' ', t: '  const hit = cache.get(key)'},
			{n: 41, s: '-', t: '  if (hit) return hit'},
			{n: 41, s: '+', t: '  if (hit && hit.expires > now()) return hit.value'},
			{n: 42, s: '+', t: '  const value = compute(cart, session)'},
			{n: 43, s: '+', t: '  cache.set(key, {value, expires: now() + TTL_MS})'},
		],
	},
	{
		kind: 'tool',
		name: 'Bash',
		arg: 'for i in $(seq 50); do npx vitest run tests/checkout/discount.spec.ts || echo FAIL; done | grep -c FAIL',
		status: 'ok',
		out: ['0'],
	},
	{kind: 'tool', name: 'Bash', arg: 'npm test', status: 'ok', out: ['Test Files  48 passed (48)', '     Tests  612 passed (612)']},
	{
		kind: 'assistant',
		text: 'Fixed. The cache key now includes the member tier, so a login between two price calculations can no longer reuse the guest price, and entries expire after the TTL instead of living for the whole session. Fifty runs in a row pass, and so does the full suite.',
	},
	{kind: 'user', at: '10:58', text: 'Add a regression test that forces the refresh to land late, so this can never come back quietly.'},
	{kind: 'tool', name: 'Update', arg: 'tests/checkout/discount.spec.ts', status: 'ok', out: ['Added 31 lines']},
	{kind: 'tool', name: 'Bash', arg: 'npx vitest run tests/checkout', status: 'ok', out: ['Tests  23 passed (23)']},
	{
		kind: 'assistant',
		text: 'The new test holds the session refresh behind a promise and releases it after the first price calculation, which is exactly the losing order from CI. It fails on the old code and passes on the new one.',
	},
	{kind: 'user', at: '11:06', text: 'Good. Push it and open a PR.'},
	{kind: 'tool', name: 'Bash', arg: 'git push -u origin t3/fix-checkout-discount', status: 'ok', out: ['branch set up to track origin/t3/fix-checkout-discount']},
	{kind: 'tool', name: 'Bash', arg: 'gh pr create --fill', status: 'ok', out: ['https://github.com/acme/orchard/pull/142']},
	{kind: 'assistant', text: 'PR #142 is open and CI is running. I will not merge it; that is your call once the checks are green.'},
];

const inventoryApproval: Msg[] = [
	{kind: 'user', at: '11:12', text: 'Add an endpoint to reserve stock for a pending order. Reservations should expire after 15 minutes.'},
	{kind: 'tool', name: 'Read', arg: 'app/models/stock.py', status: 'ok', out: ['Read 142 lines']},
	{kind: 'tool', name: 'Write', arg: 'migrations/versions/0047_stock_reservations.py', status: 'ok', out: ['Wrote 38 lines']},
	{kind: 'tool', name: 'Update', arg: 'app/routes/stock.py', status: 'ok', out: ['Added 64 lines']},
	{
		kind: 'assistant',
		text: 'The model, route and migration are written. I need to apply the migration to the dev database before I can run the tests against it.',
	},
	{kind: 'tool', name: 'Bash', arg: 'alembic upgrade head', status: 'run'},
];

const pixelQuestion: Msg[] = [
	{kind: 'user', at: '10:20', text: 'Waves 8 to 12 feel flat. Tune the enemy spawn curve so the middle of a run has some bite.'},
	{kind: 'tool', name: 'Read', arg: 'src/waves/spawner.ts', status: 'ok', out: ['Read 96 lines']},
	{kind: 'tool', name: 'Bash', arg: 'npm run sim -- --waves 20 --runs 200', status: 'ok', out: ['median clear time per wave: 41s 43s 44s 44s 45s …']},
	{
		kind: 'assistant',
		text: 'The simulation agrees with you: clear times barely move after wave 6 because the spawn count grows linearly while the player upgrades grow faster. There are a few ways to shape it, and they play quite differently.',
	},
];

const weatherError: Msg[] = [
	{kind: 'user', at: '09:51', text: 'Port the config loader from the hand-written parser to serde, keeping the old file format working.'},
	{kind: 'tool', name: 'Update', arg: 'src/config.rs', status: 'ok', out: ['Replaced 212 lines with 74']},
	{kind: 'tool', name: 'Bash', arg: 'cargo test', status: 'err', out: ['test config::tests::legacy_format ... has been running for over 60 seconds']},
	{kind: 'error', text: 'Turn failed: the command ran past the 600 second limit and was stopped.'},
];

const ledgerFinished: Msg[] = [
	{kind: 'user', at: '08:30', text: 'Some payouts show up twice in the reconciliation report. Find out where and fix it.'},
	{kind: 'tool', name: 'Bash', arg: 'python -m ledger.reconcile --since 2026-11-01 --dry-run', status: 'ok', out: ['37 duplicate payout ids']},
	{kind: 'tool', name: 'Update', arg: 'ledger/reconcile.py', status: 'ok', out: ['Added 12 lines, removed 3']},
	{kind: 'tool', name: 'Bash', arg: 'pytest -q', status: 'err', out: ['2 failed, 188 passed in 14.2s']},
	{
		kind: 'assistant',
		text: 'The duplicates come from retried webhooks that arrive with a new event id but the same payout id. I now de-duplicate on the payout id. Two older tests assumed the old behaviour and fail; they need a decision from you before I change them, since they encode what the finance export expects.',
	},
];

const short = (prompt: string, at: string, tool: [string, string, string], reply: string): Msg[] => [
	{kind: 'user', at, text: prompt},
	{kind: 'tool', name: tool[0], arg: tool[1], status: 'ok', out: [tool[2]]},
	{kind: 'assistant', text: reply},
];

const working = (prompt: string, at: string, tool: [string, string]): Msg[] => [
	{kind: 'user', at, text: prompt},
	{kind: 'tool', name: 'Read', arg: tool[0], status: 'ok', out: ['Read 120 lines']},
	{kind: 'tool', name: 'Bash', arg: tool[1], status: 'run'},
];

const t = (x: Omit<Thread, 'shelved' | 'ctxUsed' | 'ctxMax' | 'worktree' | 'pr'> & Partial<Thread>): Thread => ({
	shelved: false,
	ctxUsed: 48_000,
	ctxMax: 1_000_000,
	worktree: null,
	pr: null,
	...x,
});

export const initialThreads: Thread[] = [
	t({
		id: 't1',
		projectId: 'orchard',
		title: 'Fix flaky checkout discount test',
		provider: 'claude',
		model: 'Opus 5.5',
		effort: 'xhigh',
		status: 'attention',
		reason: 'finished',
		updated: '2m',
		branch: 't3/fix-checkout-discount',
		worktree: '~/.t3/worktrees/orchard/fix-checkout-discount',
		pr: {number: 142, state: 'open', checks: 'pending', passed: 9, total: 12, review: 'waiting'},
		ctxUsed: 144_000,
		messages: orchardFix,
	}),
	t({
		id: 't2',
		projectId: 'inventory-api',
		title: 'Add stock reservation endpoint',
		provider: 'codex',
		model: 'GPT-6.1 Sol',
		effort: 'high',
		status: 'attention',
		reason: 'approval',
		updated: '1m',
		branch: 't3/stock-reservations',
		worktree: '~/.t3/worktrees/inventory-api/stock-reservations',
		ctxUsed: 61_000,
		ctxMax: 400_000,
		messages: inventoryApproval,
		approval: {
			command: 'alembic upgrade head',
			cwd: '~/.t3/worktrees/inventory-api/stock-reservations',
			reason: 'Apply migration 0047_stock_reservations to the dev database',
		},
	}),
	t({
		id: 't3',
		projectId: 'pixelforge',
		title: 'Tune enemy spawn curve',
		provider: 'claude',
		model: 'Fable 5.2',
		effort: 'high',
		status: 'attention',
		reason: 'question',
		updated: '9m',
		branch: 'master',
		ctxUsed: 212_000,
		messages: pixelQuestion,
		question: {
			header: 'Spawn curve',
			question: 'Which shape should the difficulty follow from wave 6 onwards?',
			options: [
				{label: 'Logistic', description: 'Ramps hard through waves 6 to 12, then levels off at the arena cap'},
				{label: 'Sawtooth', description: 'Builds for four waves, then drops back for a breather wave'},
				{label: 'Linear, steeper', description: 'Keep the current shape with +3 enemies a wave instead of +2'},
			],
		},
	}),
	t({
		id: 't4',
		projectId: 'weatherd',
		title: 'Port config loader to serde',
		provider: 'codex',
		model: 'GPT-6.1 Sol',
		effort: 'medium',
		status: 'attention',
		reason: 'error',
		updated: '14m',
		branch: 't3/serde-config',
		worktree: '~/.t3/worktrees/weatherd/serde-config',
		ctxUsed: 88_000,
		ctxMax: 400_000,
		messages: weatherError,
	}),
	t({
		id: 't5',
		projectId: 'ledger-sync',
		title: 'Reconcile duplicate payouts',
		provider: 'claude',
		model: 'Opus 5.5',
		effort: 'high',
		status: 'attention',
		reason: 'finished',
		updated: '31m',
		branch: 't3/dedupe-payouts',
		worktree: '~/.t3/worktrees/ledger-sync/dedupe-payouts',
		pr: {number: 87, state: 'open', checks: 'fail', passed: 10, total: 12, review: 'changes'},
		ctxUsed: 97_000,
		messages: ledgerFinished,
	}),
	t({
		id: 't6',
		projectId: 'mailroom',
		title: 'Soft-bounce retry handling',
		provider: 'claude',
		model: 'Sonnet 5.5',
		effort: 'medium',
		status: 'working',
		updated: 'now',
		workingFor: '3m 12s',
		branch: 't3/soft-bounces',
		worktree: '~/.t3/worktrees/mailroom/soft-bounces',
		messages: working('Retry soft bounces with backoff instead of marking the address dead.', '11:20', [
			'mailroom/bounces.py',
			'pytest tests/test_bounces.py -q',
		]),
	}),
	t({
		id: 't7',
		projectId: 'atlas-docs',
		title: 'Rewrite the getting-started guide',
		provider: 'agy',
		model: 'Gemini 4 Neon',
		effort: 'high',
		status: 'working',
		updated: 'now',
		workingFor: '58s',
		branch: 'master',
		ctxUsed: 22_000,
		messages: working('Rewrite the getting-started guide for people who have never used a terminal.', '11:22', [
			'docs/getting-started.md',
			'npm run docs:build',
		]),
	}),
	t({
		id: 't8',
		projectId: 'kiln',
		title: 'Bootloader CRC check',
		provider: 'codex',
		model: 'GPT-6.1 Sol',
		effort: 'xhigh',
		status: 'working',
		updated: 'now',
		workingFor: '12m 40s',
		branch: 't3/boot-crc',
		worktree: '~/.t3/worktrees/kiln/boot-crc',
		ctxMax: 400_000,
		messages: working('Verify the application image CRC in the bootloader before jumping to it.', '11:10', [
			'boot/main.c',
			'make test-boot',
		]),
	}),
	t({
		id: 't9',
		projectId: 'scraper',
		title: 'Rotate proxies on 429',
		provider: 'claude',
		model: 'Opus 5.5',
		effort: 'high',
		status: 'attention',
		reason: 'finished',
		shelved: true,
		updated: '2d',
		branch: 't3/proxy-rotation',
		worktree: '~/.t3/worktrees/scraper/proxy-rotation',
		messages: short('Rotate to the next proxy when a site answers 429.', 'Mon', ['Update', 'scraper/fetch.py', 'Added 22 lines'], 'Done, with a cool-down per proxy so a banned one is not retried for ten minutes.'),
	}),
	t({
		id: 't10',
		projectId: 'orchard',
		title: 'Investigate slow image uploads',
		provider: 'claude',
		model: 'Fable 5.2',
		effort: 'xhigh',
		status: 'attention',
		reason: 'question',
		shelved: true,
		updated: '5d',
		branch: 'master',
		messages: short('Image uploads take ten seconds on the product editor. Why?', 'Fri', ['Bash', 'npm run trace:upload', 'p50 9.8s, 8.1s of it in resize'], 'Most of the time is spent resizing on the main thread. Do you want it moved to a worker, or resized in the browser before upload?'),
	}),
	t({
		id: 't11',
		projectId: 'inventory-api',
		title: 'Upgrade to Postgres 18',
		provider: 'codex',
		model: 'GPT-6.1 Sol',
		effort: 'high',
		status: 'attention',
		reason: 'finished',
		shelved: true,
		updated: '1w',
		branch: 't3/pg18',
		messages: short('Check what breaks if we move to Postgres 18.', '26 Nov', ['Bash', 'docker compose -f pg18.yml run tests', '3 failures'], 'Three tests rely on the old default for an empty array cast. The fix is small; the rollout plan is the real work.'),
	}),
	t({
		id: 't12',
		projectId: 'orchard',
		title: 'Add express wallet button',
		provider: 'claude',
		model: 'Opus 5.5',
		effort: 'high',
		status: 'settled',
		updated: '1d',
		branch: 't3/wallet-button',
		pr: {number: 139, state: 'merged', checks: 'pass', passed: 12, total: 12, review: 'approved'},
		messages: short('Add the express wallet button to the cart page.', 'Tue', ['Update', 'src/cart/CartPage.tsx', 'Added 18 lines'], 'Added and merged in #139.'),
	}),
	t({
		id: 't13',
		projectId: 'dotfiles',
		title: 'zsh prompt tweaks',
		provider: 'codex',
		model: 'GPT-6 Luna',
		effort: 'low',
		status: 'settled',
		updated: '2d',
		branch: 'master',
		messages: short('Show the git branch in the prompt only inside repos.', 'Mon', ['Update', 'zsh/prompt.zsh', 'Added 6 lines'], 'Done.'),
	}),
	t({
		id: 't14',
		projectId: 'ledger-sync',
		title: 'Nightly export to object storage',
		provider: 'claude',
		model: 'Sonnet 5.5',
		effort: 'medium',
		status: 'settled',
		updated: '3d',
		branch: 't3/nightly-export',
		pr: {number: 84, state: 'open', checks: 'pass', passed: 12, total: 12, review: 'approved'},
		messages: short('Export the ledger nightly to object storage.', 'Sun', ['Write', 'jobs/export.py', 'Wrote 88 lines'], 'The job runs at 02:00 and keeps thirty days.'),
	}),
	t({
		id: 't15',
		projectId: 'pixelforge',
		title: 'Sprite atlas packing',
		provider: 'agy',
		model: 'Gemini 4 Neon',
		effort: 'high',
		status: 'settled',
		updated: '4d',
		branch: 'master',
		messages: short('Pack the sprites into one atlas at build time.', 'Sat', ['Write', 'tools/pack-atlas.ts', 'Wrote 140 lines'], 'One 2048px atlas now replaces 212 separate images.'),
	}),
	t({
		id: 't16',
		projectId: 'weatherd',
		title: 'Fix DST bug in cron schedule',
		provider: 'claude',
		model: 'Opus 5.5',
		effort: 'high',
		status: 'settled',
		updated: '6d',
		branch: 'master',
		messages: short('The 02:30 job ran twice on the DST change. Fix it.', '27 Nov', ['Update', 'src/schedule.rs', 'Added 9 lines'], 'Schedules now resolve in UTC and skip the repeated local hour.'),
	}),
];

export const usage = {
	claude: {fiveHour: 34, week: 86},
	codex: {fiveHour: null as number | null, week: 12},
	agy: {fiveHour: 11, week: 21},
};

export const models: {provider: Provider; name: string; efforts: string[]}[] = [
	{provider: 'claude', name: 'Fable 5.2', efforts: ['low', 'medium', 'high', 'xhigh', 'max']},
	{provider: 'claude', name: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max']},
	{provider: 'claude', name: 'Sonnet 5.5', efforts: ['low', 'medium', 'high']},
	{provider: 'codex', name: 'GPT-6.1 Sol', efforts: ['low', 'medium', 'high', 'xhigh']},
	{provider: 'codex', name: 'GPT-6 Luna', efforts: ['low', 'medium', 'high']},
	{provider: 'agy', name: 'Gemini 4 Neon', efforts: ['low', 'high']},
];

export const importScan = [
	{machine: 'macbook', imported: ['field-guide', 'tilemap-tools'], attached: [['orchard-pr151', 'orchard']], skipped: ['notes.txt', 'old-backup.zip', 'scratch (not a git repo)'], known: 5},
	{machine: 'mini', imported: ['sensor-hub'], attached: [['kiln-wt', 'kiln']], skipped: ['downloads (not a git repo)'], known: 3},
	{machine: 'tower', imported: ['billing-worker', 'cron-jobs', 'label-printer'], attached: [], skipped: ['dump.sql'], known: 3},
	{machine: 'lab', imported: [], attached: [['weatherd-bench', 'weatherd']], skipped: [], known: 2},
];
