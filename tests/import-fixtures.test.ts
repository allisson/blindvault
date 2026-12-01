// Real exports of other managers (tests/fixtures/imports, D321, D322): each file as its source
// wrote it, parsed, rewritten and mapped as the app does it.

import { readFileSync } from 'node:fs';

import { initCrypto, openBlob, signPasskeyAssertion } from '@blindvault/crypto';
import {
  type AttachmentValue,
  type PasskeyValue,
  mapImport,
  parseBitwardenJson,
  parseBitwardenZip,
  rewritePasskeys,
} from '@blindvault/vault';
import { beforeAll, describe, expect, it } from 'vitest';

// WebCrypto, to the extent this test verifies with it.
interface VerifySubtle {
  importKey(
    format: 'spki',
    key: Uint8Array,
    algorithm: { name: 'ECDSA'; namedCurve: 'P-256' },
    extractable: false,
    usages: ['verify'],
  ): Promise<unknown>;
  verify(
    algorithm: { name: 'ECDSA'; hash: 'SHA-256' },
    key: unknown,
    signature: Uint8Array,
    data: Uint8Array,
  ): Promise<boolean>;
  digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
}
declare const crypto: { readonly subtle: VerifySubtle };

beforeAll(initCrypto);

const BITWARDEN = new URL(
  './fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.json',
  import.meta.url,
);
const BITWARDEN_ZIP = new URL(
  './fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.zip',
  import.meta.url,
);

function base64url(value: string): Uint8Array {
  return Uint8Array.from(Buffer.from(value, 'base64url'));
}

/** DER `Ecdsa-Sig-Value` as WebCrypto's 64-byte `r ‖ s`. */
function derToRaw(der: Uint8Array): Uint8Array {
  const out = new Uint8Array(64);
  let at = 2;
  for (const half of [0, 32]) {
    const length = der[at + 1] ?? 0;
    const value = der.subarray(at + 2, at + 2 + length);
    const trimmed = value.length > 32 ? value.subarray(value.length - 32) : value;
    out.set(trimmed, half + 32 - trimmed.length);
    at += 2 + length;
  }
  return out;
}

describe('Bitwarden real export (D322)', () => {
  const json = readFileSync(BITWARDEN, 'utf8');
  const source = (
    JSON.parse(json) as {
      items: { name: string; login?: { fido2Credentials: Record<string, string>[] } }[];
    }
  ).items.find((i) => i.name === 'webauthn.io')?.login?.fido2Credentials[0];

  it('imports its passkey as a passkey field, the credential ID from its GUID', async () => {
    const mapped = mapImport(await rewritePasskeys(parseBitwardenJson(json)));
    expect(mapped.items.map((m) => m.item.title)).toEqual([
      'Bank: A/B',
      'Twin',
      'Twin',
      'webauthn.io',
    ]);
    expect(mapped).toMatchObject({
      passkeys: 1,
      lostPasskeys: { counter: 0, 'user-handle': 0, format: 0 },
    });
    const item = mapped.items.find((m) => m.item.title === 'webauthn.io')?.item;
    const field = item?.fields.find((f) => f.type === 'passkey');
    const value = field?.value as PasskeyValue;
    expect(value).toMatchObject({
      rpId: 'webauthn.io',
      userName: 'bv-fixture-bw-bsgbo4',
      userHandle: base64url(source?.userHandle ?? ''),
      createdAt: Date.parse('2026-12-01T19:36:25.280Z'),
    });
    expect(Buffer.from(value.credentialId).toString('hex')).toBe(
      'e24177a3a22543708c73a62c00bb60e1',
    );
    expect(item?.notes).toBeUndefined();
  });

  it('signs an assertion that the public key of the source verifies', async () => {
    const mapped = mapImport(await rewritePasskeys(parseBitwardenJson(json)));
    const value = mapped.items.flatMap((m) => m.item.fields).find((f) => f.type === 'passkey')
      ?.value as PasskeyValue;
    const sourceKey = base64url(source?.keyValue ?? '');
    const spki = Uint8Array.from([
      ...Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'),
      ...sourceKey.subarray(sourceKey.length - 65),
    ]);
    const clientDataJSON = new TextEncoder().encode('{"type":"webauthn.get"}');
    const { authenticatorData, signature } = await signPasskeyAssertion(
      value.privateKey,
      'webauthn.io',
      clientDataJSON,
    );
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
    const key = await crypto.subtle.importKey(
      'spki',
      spki,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const signed = Uint8Array.from([...authenticatorData, ...hash]);
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        derToRaw(signature),
        signed,
      ),
    ).toBe(true);
  });
});

describe('Bitwarden real zip with attachments (D322)', () => {
  const zip = () => new Uint8Array(readFileSync(BITWARDEN_ZIP));

  it('reads data.json as the .json export, and gives each linked file to its item', () => {
    const parse = parseBitwardenZip(zip());
    const json = parseBitwardenJson(readFileSync(BITWARDEN, 'utf8'));
    // toEqual passes over a key whose value is undefined.
    expect(parse.items.map((item) => ({ ...item, files: undefined }))).toEqual(json.items);
    expect(parse.items.map((i) => [i.title, (i.files ?? []).map((f) => f.name)])).toEqual([
      ['Bank: A/B', ['statement.txt', 'scan.png']],
      ['Twin', []],
      ['Twin', []],
      ['webauthn.io', ['passkey-readme.txt']],
    ]);
    expect(parse.unlinked).toEqual(['attachments/Twin/twin.txt', 'attachments/Twin_1/twin.txt']);
  });

  it('seals each file as an attachment that opens to its bytes in the export', async () => {
    const bank = parseBitwardenZip(zip()).items[0]?.files?.map((f) => f.bytes.slice());
    const mapped = mapImport(await rewritePasskeys(parseBitwardenZip(zip())));
    const item = mapped.items.find((m) => m.item.title === 'Bank: A/B');
    const files = (item?.item.fields ?? []).filter((f) => f.type === 'attachment');
    const opened = files.map((f) => {
      const value = f.value as AttachmentValue;
      const blob = item?.blobs?.find((b) => Buffer.from(b.blobId).equals(value.blobId));
      if (!blob) throw new Error('no blob');
      return openBlob(value.key, value.size, blob.blob);
    });
    expect(opened).toEqual(bank);
    expect(mapped).toMatchObject({
      attachments: 3,
      lostAttachments: { missing: 0, size: 0, ambiguous: 2 },
    });
  });
});
