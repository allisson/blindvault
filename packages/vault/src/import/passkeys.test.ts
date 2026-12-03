import { ITEM_CAP, createPasskey, initCrypto } from '@blindvault/crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import { type PasskeyValue, readItem, itemToCbor } from '../item';
import { mapImport } from './mapping';
import { rewritePasskeys } from './passkeys';
import type { SourceItem, SourcePasskey, SourcePasskeyKey } from './source';

beforeAll(initCrypto);

const NOW = Date.UTC(2026, 11, 1);

async function read(change: Partial<Extract<SourcePasskey, { kind: 'read' }>> = {}) {
  const created = await createPasskey('webauthn.io', 'ES256');
  return {
    rpId: 'webauthn.io',
    userName: 'alice',
    kind: 'read' as const,
    key: { format: 'pkcs8' as const, bytes: created.privateKey },
    credentialId: Uint8Array.from([1, 2, 3]),
    userHandle: Uint8Array.from([4, 5]),
    createdAt: NOW,
    ...change,
  };
}

const pkcs8 = (p: { key: SourcePasskeyKey }) =>
  p.key.format === 'pkcs8' ? p.key.bytes : new Uint8Array(1);

const login = (passkeys: SourcePasskey[], more: Partial<SourceItem> = {}): SourceItem => ({
  title: 'webauthn.io',
  template: 'login',
  fields: [],
  passkeys,
  ...more,
});

async function rewritten(p: SourcePasskey): Promise<SourcePasskey | undefined> {
  const parse = await rewritePasskeys({ items: [login([p])], skipped: 0 });
  return parse.items[0]?.passkeys?.[0];
}

describe('rewritePasskeys (record-content.md §4, D321, CRYPTO-INV-030)', () => {
  it('rewrites the key in its layout, wipes the source bytes and keeps the other values', async () => {
    const source = await read();
    const before = pkcs8(source).slice();
    const p = await rewritten(source);
    expect(p).toMatchObject({ kind: 'rewritten', rpId: 'webauthn.io', userName: 'alice' });
    const value = (p as { value: PasskeyValue }).value;
    expect(value).toEqual({
      privateKey: before,
      credentialId: Uint8Array.from([1, 2, 3]),
      rpId: 'webauthn.io',
      userHandle: Uint8Array.from([4, 5]),
      userName: 'alice',
      createdAt: NOW,
    });
    expect(value.privateKey).not.toBe(pkcs8(source));
    expect(pkcs8(source).every((b) => b === 0)).toBe(true);
  });

  it('writes the user name as a site gives it: line breaks as spaces, cut to 255', async () => {
    const p = await rewritten(await read({ userName: `a\nb${'c'.repeat(300)}` }));
    expect((p as { value: PasskeyValue }).value.userName).toBe(`a b${'c'.repeat(252)}`);
    const base = await read();
    const none = await rewritten({
      rpId: base.rpId,
      kind: 'read',
      key: base.key,
      credentialId: base.credentialId,
      userHandle: base.userHandle,
      createdAt: base.createdAt,
    });
    expect((none as { value: PasskeyValue }).value).not.toHaveProperty('userName');
  });

  it('names a key that does not rewrite as a format not read, and wipes it', async () => {
    const source = await read({
      key: { format: 'pkcs8', bytes: Uint8Array.from([0x30, 0x03, 2, 1, 0]) },
    });
    expect(await rewritten(source)).toEqual({
      rpId: 'webauthn.io',
      userName: 'alice',
      kind: 'lost',
      reason: 'format',
    });
    expect(pkcs8(source).every((b) => b === 0)).toBe(true);
  });

  it('rewrites a COSE key, EC2 or OKP, in its layout and wipes its values (D324)', async () => {
    for (const algorithm of ['ES256', 'EdDSA'] as const) {
      const created = await createPasskey('webauthn.io', algorithm);
      const pk = created.privateKey;
      const key: SourcePasskeyKey =
        algorithm === 'ES256'
          ? {
              format: 'cose',
              algorithm,
              d: pk.slice(36, 68),
              x: pk.slice(-64, -32),
              y: pk.slice(-32),
            }
          : { format: 'cose', algorithm, seed: pk.slice(16), x: created.publicKey.slice(-32) };
      const p = await rewritten(await read({ key }));
      expect((p as { value: PasskeyValue }).value.privateKey).toEqual(pk);
      expect(Object.values(key).filter((v) => v instanceof Uint8Array)).toHaveLength(
        algorithm === 'ES256' ? 3 : 2,
      );
      for (const v of Object.values(key)) {
        if (v instanceof Uint8Array) expect(v.every((b) => b === 0)).toBe(true);
      }
    }
  });

  it('names a COSE key whose public key does not match as a format not read, and wipes it', async () => {
    const created = await createPasskey('webauthn.io', 'EdDSA');
    const key = {
      format: 'cose',
      algorithm: 'EdDSA',
      seed: created.privateKey.slice(16),
      x: new Uint8Array(32).fill(7),
    } as const;
    expect(await rewritten(await read({ key }))).toMatchObject({ kind: 'lost', reason: 'format' });
    expect(key.seed.every((b) => b === 0)).toBe(true);
  });

  it.each([
    ['an empty rpId', { rpId: '' }],
    ['an rpId of 254 code points', { rpId: 'a'.repeat(254) }],
    ['an rpId with a line break', { rpId: 'a\nb' }],
    ['a user handle of 65 bytes', { userHandle: new Uint8Array(65) }],
    ['an empty credential ID', { credentialId: new Uint8Array(0) }],
    ['a credential ID of 1,024 bytes', { credentialId: new Uint8Array(1024) }],
  ])('names a passkey with %s as a format not read', async (_, change) => {
    expect(await rewritten(await read(change))).toMatchObject({ kind: 'lost', reason: 'format' });
  });

  it('leaves items without passkeys, and passkeys already lost, as they are', async () => {
    const lost: SourcePasskey = { rpId: 'a.com', kind: 'lost', reason: 'counter' };
    const plain: SourceItem = { title: 'n', fields: [] };
    const parse = await rewritePasskeys({ items: [plain, login([lost])], skipped: 2 });
    expect(parse.skipped).toBe(2);
    expect(parse.items[0]).toBe(plain);
    expect(parse.items[1]?.passkeys?.[0]).toBe(lost);
  });
});

describe('import mapping of passkeys (D321)', () => {
  it('writes each rewritten passkey as a passkey field of its item, which then reads valid', async () => {
    const parse = await rewritePasskeys({
      items: [
        login([await read(), await read({ userName: 'bob' })], {
          fields: [{ key: 'Username', value: 'alice', role: 'username' }],
        }),
      ],
      skipped: 0,
    });
    const mapped = mapImport(parse);
    const [first] = mapped.items;
    expect(first?.item.fields.map((f) => f.type)).toEqual(['text', 'passkey', 'passkey']);
    expect(mapped).toMatchObject({
      passkeys: 2,
      lostPasskeys: { counter: 0, 'user-handle': 0, format: 0 },
    });
    if (!first) throw new Error('skipped');
    const placed = itemToCbor({ ...first.item, folderId: new Uint8Array(16) }, false);
    expect(readItem(placed, false).readOnly).toBe(false);
  });

  it('names every passkey not imported in its notes and counts it by reason', () => {
    const mapped = mapImport({
      items: [
        login(
          [
            { rpId: 'a.com', userName: 'bob', kind: 'lost', reason: 'counter' },
            { rpId: 'b.com', kind: 'lost', reason: 'user-handle' },
          ],
          { attachments: ['x.pdf'], notes: 'mine' },
        ),
        login([{ rpId: 'c.com', userName: 'eve', kind: 'lost', reason: 'format' }]),
      ],
      skipped: 0,
    });
    expect(mapped.items.map((m) => m.item.notes)).toEqual([
      'mine\n\n[Lost attachments: x.pdf]\n\n[Passkeys not imported: a.com (bob), b.com]',
      '[Passkeys not imported: c.com (eve)]',
    ]);
    expect(mapped.items.map((m) => m.item.fields)).toEqual([[], []]);
    expect(mapped).toMatchObject({
      passkeys: 0,
      lostPasskeys: { counter: 1, 'user-handle': 1, format: 1 },
    });
  });

  it('loses as format a passkey whose rpId no site can ask for, its key wiped (D332)', async () => {
    for (const rpId of [
      'com',
      'co.uk',
      'Example.COM',
      'a b',
      '192.168.0.1',
      '[::1]',
      'localhost',
      '',
    ]) {
      const source = await read({ rpId });
      expect(await rewritten(source)).toMatchObject({ rpId, kind: 'lost', reason: 'format' });
      expect(pkcs8(source).every((b) => b === 0)).toBe(true);
    }
    for (const rpId of ['webauthn.io', 'login.example.co.uk', 'xn--bcher-kva.example']) {
      expect(await rewritten(await read({ rpId }))).toMatchObject({ kind: 'rewritten' });
    }
  });

  it('wipes the passkey keys of an item above the item cap (D332)', async () => {
    const parse = await rewritePasskeys({
      items: [login([await read()], { notes: 'x'.repeat(ITEM_CAP) })],
      skipped: 0,
    });
    const p = parse.items[0]?.passkeys?.[0];
    if (p?.kind !== 'rewritten') throw new Error('not rewritten');
    expect(mapImport(parse)).toMatchObject({ items: [], skipped: 1 });
    expect(p.value.privateKey.every((b) => b === 0)).toBe(true);
  });

  it('refuses a passkey that reached it with its source key', () => {
    expect(() =>
      mapImport({
        items: [
          login([
            {
              rpId: 'a.com',
              kind: 'read',
              key: { format: 'pkcs8', bytes: new Uint8Array(1) },
              credentialId: new Uint8Array(1),
              userHandle: new Uint8Array(1),
              createdAt: 0,
            },
          ]),
        ],
        skipped: 0,
      }),
    ).toThrow('source key');
  });
});
