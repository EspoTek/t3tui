import {createHash, createPublicKey, verify} from 'node:crypto';
import {createReadStream} from 'node:fs';

// The trust anchor of the self-updater. The host the files come from is NOT
// trusted: latest.txt is a manifest signed in CI with an Ed25519 key whose
// public half is a constant in the source (src/app/build.ts), and it carries
// the SHA-512 of every artifact. Nothing is installed unless both checks
// pass, so whoever controls the release page can withhold an update but
// cannot ship code.
//
// The manifest, as .github/workflows/build.yml writes it:
//
//     <40-hex commit SHA>\n
//     <128-hex SHA-512>  <artifact file name>\n      (sha512sum output, 1+ lines)
//     signature <128-hex Ed25519 signature>\n
//
// The signature covers every byte before the "signature " line. It is one
// file, so a new manifest can never be paired with an old signature.

export type Manifest = {
	commit: string; // 40 lowercase hex characters
	sha512: ReadonlyMap<string, string>; // artifact name -> 128 hex characters
};

const COMMIT = /^[0-9a-f]{40}$/;
const HASH_LINE = /^([0-9a-f]{128}) [ *]([A-Za-z0-9._-]+)$/;
const SIGNATURE_LINE = /^signature ([0-9a-f]{128})$/;
// The fixed start of a DER-encoded Ed25519 public key; the 32 key bytes follow.
const ED25519_SPKI = '302a300506032b6570032100';

// Parses a manifest and checks its signature against a 64-hex Ed25519 public
// key. Throws on a bad signature or any malformed line; nothing in the text
// is believed before the signature has verified.
export const parseSignedManifest = (text: string, publicKeyHex: string): Manifest => {
	if (!/^[0-9a-f]{64}$/.test(publicKeyHex)) throw new Error('the update public key is not 64 hex characters');
	const at = text.lastIndexOf('signature ');
	if (at === -1 || (at > 0 && text[at - 1] !== '\n')) throw new Error('the update manifest has no signature line');
	const body = text.slice(0, at);
	const tail = text.slice(at);
	if (!tail.endsWith('\n') || tail.indexOf('\n') !== tail.length - 1) throw new Error('the update manifest has text after its signature');
	const signature = SIGNATURE_LINE.exec(tail.slice(0, -1));
	if (!signature) throw new Error("the update manifest's signature line is malformed");
	const key = createPublicKey({key: Buffer.from(ED25519_SPKI + publicKeyHex, 'hex'), format: 'der', type: 'spki'});
	if (!verify(null, Buffer.from(body, 'utf8'), key, Buffer.from(signature[1]!, 'hex'))) throw new Error("the update manifest's signature does not verify");

	const lines = body.split('\n');
	if (lines.pop() !== '') throw new Error('the update manifest does not end its last line');
	const commit = lines.shift();
	if (commit === undefined || !COMMIT.test(commit)) throw new Error("the update manifest's first line is not a commit SHA");
	if (!lines.length) throw new Error('the update manifest lists no artifacts');
	const sha512 = new Map<string, string>();
	for (const line of lines) {
		const m = HASH_LINE.exec(line);
		if (!m) throw new Error(`the update manifest has a malformed line: ${JSON.stringify(line.slice(0, 80))}`);
		if (sha512.has(m[2]!)) throw new Error(`the update manifest lists ${m[2]} twice`);
		sha512.set(m[2]!, m[1]!);
	}
	return {commit, sha512};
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
