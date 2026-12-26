import {createHash, createPublicKey, verify} from 'node:crypto';
import {createReadStream} from 'node:fs';

// The trust anchor of the self-updater. The host the files come from is NOT
// trusted: latest.txt is a manifest signed in CI with an Ed25519 key whose
// public half is a constant in the source (src/app/build.ts), and it carries
// the SHA-512 of every artifact and the build's number. Nothing is installed
// by /update unless the signature and the hash both pass and the number is
// higher than the running build's. So whoever controls the update server can
// withhold an update, or go on serving an old manifest, which a build that
// is already newer ignores; they cannot ship code or roll a copy back.
// (scripts/install.sh, which makes the first install, can't check the
// signature and trusts the host it comes from; see its header.)
//
// The manifest, as .github/workflows/build.yml writes it, in ASCII:
//
//     <40-hex commit SHA>\n
//     <128-hex SHA-512>  build-<number>\n          (the build line)
//     <128-hex SHA-512>  <artifact file name>\n    (sha512sum output, 1+ lines)
//     signature <128-hex Ed25519 signature>\n
//
// For each kind of release there are three artifacts (install.ts, Platform):
// the whole release, the same release without its runtime (slim), and its
// runtime listing. /update compares the listing's SHA-512 here with that of
// the listing in the installed copy, to tell whether the slim archive will
// do. Every manifest from here on must list all three, or the builds that
// read it can't update. Builds from before the slim archive look only for
// the whole release, so they update as they always have.
//
// The build number is the workflow's run number: it goes up by one with
// every run, so a later build always has a higher one, and a second build of
// the same commit counts as newer. A client offers and installs only a
// manifest whose number is higher than its own.
//
// The build line has the shape of the artifact lines because the builds made
// before there was a number read every line after the first as one of those,
// and they must still be able to read a manifest to update to a build that
// knows the number. Its hash is the SHA-512 of the number in decimal and a
// line feed, which is what sha512sum prints for a file build-<number>
// holding just that; a line whose hash is anything else is refused.
//
// The signature covers every byte before the "signature " line, exactly as
// served. It is one file, so a new manifest can never be paired with an old
// signature.

export type Manifest = {
	commit: string; // 40 lowercase hex characters
	build: number; // the build's number, 1 or more
	sha512: ReadonlyMap<string, string>; // artifact name -> 128 hex characters
};

const COMMIT = /^[0-9a-f]{40}$/;
const HASH_LINE = /^([0-9a-f]{128}) [ *]([A-Za-z0-9._-]+)$/;
const BUILD_LINE = /^([0-9a-f]{128})  build-([1-9][0-9]{0,14})$/;
const SIGNATURE_LINE = /^signature ([0-9a-f]{128})$/;
// The fixed start of a DER-encoded Ed25519 public key; the 32 key bytes follow.
const ED25519_SPKI = '302a300506032b6570032100';

// Parses a manifest, as the bytes that were served, and checks its signature
// against a 64-hex Ed25519 public key. Throws on a bad signature or any
// malformed line; nothing in it is believed before the signature has verified.
export const parseSignedManifest = (bytes: Buffer, publicKeyHex: string): Manifest => {
	if (!/^[0-9a-f]{64}$/.test(publicKeyHex)) throw new Error('the update public key is not 64 hex characters');
	const at = bytes.lastIndexOf('\nsignature ');
	if (at === -1) throw new Error('the update manifest has no signature line');
	// The signed bytes, untouched: decoding them as text and encoding them
	// again would verify something other than what was signed.
	const body = bytes.subarray(0, at + 1);
	// latin1 keeps every byte as it is; the line must match as ASCII below.
	const tail = bytes.subarray(at + 1).toString('latin1');
	if (!tail.endsWith('\n') || tail.indexOf('\n') !== tail.length - 1) throw new Error('the update manifest has text after its signature');
	const signature = SIGNATURE_LINE.exec(tail.slice(0, -1));
	if (!signature) throw new Error("the update manifest's signature line is malformed");
	const key = createPublicKey({key: Buffer.from(ED25519_SPKI + publicKeyHex, 'hex'), format: 'der', type: 'spki'});
	if (!verify(null, body, key, Buffer.from(signature[1]!, 'hex'))) throw new Error("the update manifest's signature does not verify");
	if (body.some(byte => byte >= 0x80)) throw new Error('the update manifest is not ASCII');

	const lines = body.toString('ascii').split('\n');
	if (lines.pop() !== '') throw new Error('the update manifest does not end its last line');
	const commit = lines.shift();
	if (commit === undefined || !COMMIT.test(commit)) throw new Error("the update manifest's first line is not a commit SHA");
	const buildLine = lines.shift();
	const numbered = buildLine === undefined ? null : BUILD_LINE.exec(buildLine);
	if (!numbered) throw new Error("the update manifest's second line does not give a build number");
	if (createHash('sha512').update(`${numbered[2]}\n`).digest('hex') !== numbered[1]) throw new Error(`the update manifest's build line does not carry the hash of ${numbered[2]}`);
	const build = Number(numbered[2]);
	if (!lines.length) throw new Error('the update manifest lists no artifacts');
	const sha512 = new Map<string, string>();
	for (const line of lines) {
		const m = HASH_LINE.exec(line);
		if (!m || m[2]!.startsWith('build-')) throw new Error(`the update manifest has a malformed line: ${JSON.stringify(line.slice(0, 80))}`);
		if (sha512.has(m[2]!)) throw new Error(`the update manifest lists ${m[2]} twice`);
		sha512.set(m[2]!, m[1]!);
	}
	return {commit, build, sha512};
};

// Lowercase hex SHA-512 of a file.
export const fileSha512 = (path: string): Promise<string> =>
	new Promise((resolve, reject) => {
		const hash = createHash('sha512');
		createReadStream(path)
			.on('data', chunk => hash.update(chunk))
			.on('error', reject)
			.on('end', () => resolve(hash.digest('hex')));
	});

// Throws unless the file at `path` hashes to what the manifest lists for `asset`.
export const requireAsset = async (manifest: Manifest, asset: string, path: string) => {
	const want = manifest.sha512.get(asset);
	if (want === undefined) throw new Error(`the update manifest for ${manifest.commit.slice(0, 7)} does not list ${asset}`);
	const got = await fileSha512(path);
	if (got !== want) throw new Error(`${asset} does not match the SHA-512 in the signed manifest (got ${got.slice(0, 16)}…, want ${want.slice(0, 16)}…)`);
};
