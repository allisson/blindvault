// Real exports of other managers (tests/fixtures/imports, D321, D322, D324, D325): each file as its
// source wrote it, parsed, rewritten and mapped as the app does it.

import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { initCrypto, openBlob, signPasskeyAssertion } from '@blindvault/crypto';
import {
  type AttachmentValue,
  type PasskeyValue,
  mapImport,
  parseBitwardenJson,
  parseBitwardenZip,
  parseOnePasswordExport,
  parseProtonPassZip,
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

const PROTON_PASS_ZIP = new URL(
  './fixtures/imports/protonpass/proton-pass-web-1.44.0.zip',
  import.meta.url,
);

const ONE_PASSWORD = new URL(
  './fixtures/imports/onepassword/1password-mac-8.12.48.1pux',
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

describe('1Password real export (D325)', () => {
  const pux = () => new Uint8Array(readFileSync(ONE_PASSWORD));
  const TEXTS = {
    'bv-fixture-1p-doc.txt': 'BlindVault 1Password fixture: the Document item bv-fixture-1p-doc.\n',
    'bv-fixture-1p-attach.txt':
      'BlindVault 1Password fixture: an attachment of the Login bv-fixture-1p-login.\n',
    'relatório final.txt':
      'BlindVault 1Password fixture: a second attachment, its name with a space and an accent.\n',
  };
  const read = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  it('gives the Document its file and the Login its two, by documentId, and nothing unlinked', () => {
    const parse = parseOnePasswordExport(pux());
    expect(
      parse.items.map((i) => [
        i.title,
        i.category ?? i.template,
        (i.files ?? []).map((f) => f.name),
      ]),
    ).toEqual([
      ['bv-fixture-1p-doc', 'Document', ['bv-fixture-1p-doc.txt']],
      ['bv-fixture-1p-login', 'login', ['bv-fixture-1p-attach.txt', 'relatório final.txt']],
      ['webauthn.io', 'login', []],
    ]);
    expect(parse.items.flatMap((i) => i.files ?? []).map((f) => [f.name, read(f.bytes)])).toEqual(
      Object.entries(TEXTS),
    );
    expect(parse.items.every((i) => i.attachments === undefined)).toBe(true);
    expect(parse.unlinked).toBeUndefined();
    expect(parse.skipped).toBe(0);
  });

  it('carries no passkey: the item that holds one in 1Password comes as its username only', () => {
    const item = parseOnePasswordExport(pux()).items.find((i) => i.title === 'webauthn.io');
    expect(item).toEqual({
      title: 'webauthn.io',
      template: 'login',
      fields: [
        { key: 'Username', value: 'bv-fixture-1p-pk', role: 'username' },
        { key: 'URL', value: 'https://webauthn.io', role: 'url' },
      ],
      folder: ['Personal'],
    });
  });

  it('seals each file as an attachment that opens to its bytes in the export', async () => {
    const mapped = mapImport(await rewritePasskeys(parseOnePasswordExport(pux())));
    expect(mapped).toMatchObject({
      attachments: 3,
      lostAttachments: { missing: 0, size: 0, ambiguous: 0 },
      unlinked: [],
    });
    const opened = mapped.items.flatMap((m) =>
      m.item.fields
        .filter((f) => f.type === 'attachment')
        .map((f) => {
          const value = f.value as AttachmentValue;
          const blob = m.blobs?.find((b) => Buffer.from(b.blobId).equals(value.blobId));
          if (!blob) throw new Error('no blob');
          return [value.name, read(openBlob(value.key, value.size, blob.blob))];
        }),
    );
    expect(opened).toEqual(Object.entries(TEXTS));
    expect(mapped.items.map((m) => m.item.title)).toEqual([
      '[Document] bv-fixture-1p-doc',
      'bv-fixture-1p-login',
      'webauthn.io',
    ]);
  });
});

describe('Proton Pass real export (D324)', () => {
  const zip = () => new Uint8Array(readFileSync(PROTON_PASS_ZIP));
  // The public keys the export's COSE keys give: x of the Ed25519 key, x and y of the P-256 one.
  const ED25519_X = 'd8d7734e38d1ec8195de1a40c6e8f35f69aaacae7a09258928bdc0e4372d92a5';
  const P256_XY =
    '2cff8d6d101e39da2358d00252156b41933d035911432397f57a2662f2995239' +
    '400437be6b2eb48dc9413540cb7556bc4dcda1c6b6e836e5f4a6f9ba176480bd';

  async function passkeys(): Promise<PasskeyValue[]> {
    const mapped = mapImport(await rewritePasskeys(parseProtonPassZip(zip())));
    expect(mapped).toMatchObject({
      passkeys: 2,
      lostPasskeys: { counter: 0, 'user-handle': 0, format: 0 },
    });
    return mapped.items.flatMap((m) =>
      m.item.fields.filter((f) => f.type === 'passkey').map((f) => f.value as PasskeyValue),
    );
  }

  it('imports both passkeys, Ed25519 and P-256, as passkey fields of their items', async () => {
    const mapped = mapImport(await rewritePasskeys(parseProtonPassZip(zip())));
    expect(mapped.items.map((m) => [m.item.title, m.item.notes])).toEqual([
      ['webauthn.io', 'Autosaved on https://webauthn.io/'],
      ['webauthn.io', 'Autosaved on https://webauthn.io/'],
    ]);
    const values = await passkeys();
    expect(
      values.map((v) => [v.rpId, v.userName, Buffer.from(v.credentialId).toString('hex')]),
    ).toEqual([
      ['webauthn.io', 'bv-fixture-pp-k7q2m9', '3cfc99ab9106f45ed8f84c3ddad82c0e'],
      ['webauthn.io', 'bv-fixture-pp-es256', '10a2011bea14a06c9fbbe3b784451ac4'],
    ]);
    expect(values.map((v) => new TextDecoder().decode(v.userHandle))).toEqual([
      'webauthnio-bv-fixture-pp-k7q2m9',
      'webauthnio-bv-fixture-pp-es256',
    ]);
    expect(values.map((v) => v.createdAt)).toEqual([1796162287000, 1796162760000]);
    expect(values.map((v) => v.privateKey.length)).toEqual([48, 138]);
  });

  it('signs assertions that the public keys of the source verify', async () => {
    const [ed, es] = await passkeys();
    if (!ed || !es) throw new Error('no passkeys');
    const clientDataJSON = new TextEncoder().encode('{"type":"webauthn.get"}');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));

    const edSigned = await signPasskeyAssertion(ed.privateKey, 'webauthn.io', clientDataJSON);
    const edKey = createPublicKey({
      key: Buffer.from(`302a300506032b6570032100${ED25519_X}`, 'hex'),
      format: 'der',
      type: 'spki',
    });
    expect(
      verify(
        null,
        Uint8Array.from([...edSigned.authenticatorData, ...hash]),
        edKey,
        edSigned.signature,
      ),
    ).toBe(true);

    const esSigned = await signPasskeyAssertion(es.privateKey, 'webauthn.io', clientDataJSON);
    const spki = Uint8Array.from(
      Buffer.from(`3059301306072a8648ce3d020106082a8648ce3d03010703420004${P256_XY}`, 'hex'),
    );
    const key = await crypto.subtle.importKey(
      'spki',
      spki,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    expect(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        derToRaw(esSigned.signature),
        Uint8Array.from([...esSigned.authenticatorData, ...hash]),
      ),
    ).toBe(true);
  });
});
