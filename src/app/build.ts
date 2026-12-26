// What a build knows about itself and where its updates come from.

import type {Build} from '../update/install.ts';

// What a release build was made from, put in by the bundler
// (scripts/build-payload.sh): the commit, and the build's number in the
// order CI made them, which is what the updater compares with the newest
// release's (src/update/manifest.ts). A checkout run with tsx has neither:
// that is a dev build, which never updates itself.
declare const __T3TUI_COMMIT__: string | undefined;
declare const __T3TUI_BUILD__: number | undefined;
export const RELEASE: Build | null = typeof __T3TUI_COMMIT__ === 'string' && typeof __T3TUI_BUILD__ === 'number' ? {commit: __T3TUI_COMMIT__, build: __T3TUI_BUILD__} : null;

// The signed manifest of the newest build of master, which
// .github/workflows/build.yml publishes; the artifacts are beside it.
// scripts/install.sh has the same address, and CI and
// scripts/setup-update-server.sh read it from here.
export const MANIFEST_URL = 'https://updates.56bits.com.au/t3tui/latest.txt';

// The public half of the Ed25519 key CI signs the manifest with (the
// UPDATE_SIGNING_KEY secret). Releases install nothing this key didn't sign,
// so it must never change: scripts/setup-update-signing.sh refuses to go on
// if the key on disk doesn't match it.
export const UPDATE_PUBLIC_KEY = 'd8f111d05c70ea89cc854a266335254f29c9b13d0b3440561738ab47406c9d4e';

// The exit code that tells the launcher (scripts/launcher.sh) to start
// t3tui again, from the files installed by then.
export const RESTART_CODE = 75;
