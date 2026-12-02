import { createPasskey, initCrypto } from '@blindvault/crypto';
import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ImportRejectedError } from '../errors';
import { MAX_ZIP_ENTRIES } from './zip';
import { MAX_SECTION_DEPTH, parseProtonPassJson, parseProtonPassZip } from './protonpass';
import type { SourcePasskeyKey } from './source';

// The entries `readZip` gives, so a test sees the bytes the parser wipes.
const zipped = vi.hoisted(() => ({ entries: new Map<string, Uint8Array>() }));
vi.mock('./zip', async (actual) => {
  const real = await actual<typeof import('./zip')>();
  return {
    ...real,
    readZip: (bytes: Uint8Array) => {
      zipped.entries = real.readZip(bytes);
      return zipped.entries;
    },
  };
});

// Adapted from BlindPass (`apps/web/src/lib/import/__tests__/protonpass.test.ts`).

const file = (items: unknown[], name = 'Personal') =>
  JSON.stringify({
    version: '1.21.2',
    userId: 'u',
    encrypted: false,
    vaults: { v1: { name, items } },
  });

const one = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const [parsed] = parseProtonPassJson(file([{ itemId: 'i', data, ...extra }], '')).items;
  return parsed;
};

describe('Proton Pass sections (D332)', () => {
  const nest = (depth: number): unknown[] =>
    depth === 1
      ? [{ fieldName: 'Leaf', type: 'text', data: { content: 'x' } }]
      : [{ sectionName: 'S', sectionFields: nest(depth - 1) }];

  it('reads sections nested up to 32 deep, and refuses one deeper as not-this-format', () => {
    const at = (depth: number) =>
      file([
        {
          itemId: 'i',
          data: { type: 'note', metadata: { name: 'n' }, content: {}, extraFields: nest(depth) },
        },
      ]);
    expect(parseProtonPassJson(at(MAX_SECTION_DEPTH)).items[0]?.fields).toEqual([
      { key: 'Leaf', value: 'x' },
    ]);
    refused(at(MAX_SECTION_DEPTH + 1), 'not-this-format');
  });
});

function refused(json: string, reason: string) {
  expect(() => parseProtonPassJson(json)).toThrow(ImportRejectedError);
  try {
    parseProtonPassJson(json);
  } catch (e) {
    expect((e as ImportRejectedError).reason).toBe(reason);
  }
}

describe('Proton Pass JSON export', () => {
  it('reads a login with its URLs, TOTP, extra fields, notes and vault as folder', () => {
    const json = file([
      {
        itemId: 'i1',
        aliasEmail: null,
        data: {
          type: 'login',
          metadata: { name: 'GitHub', note: 'work account', itemUuid: 'x' },
          content: {
            itemUsername: 'alice',
            itemEmail: 'alice@example.com',
            password: 'secret',
            urls: ['https://github.com', '', 'https://gist.github.com'],
            totpUri: 'otpauth://totp/GitHub:alice?secret=JBSW&issuer=GitHub',
            passkeys: [{ keyId: 'k', content: 'c' }],
          },
          extraFields: [
            { fieldName: 'Security answer', type: 'hidden', data: { content: 'maiden name' } },
            {
              fieldName: 'Backup 2FA',
              type: 'totp',
              data: { totpUri: 'otpauth://totp/B?secret=AB' },
            },
            { fieldName: 'Note', type: 'text', data: { content: 'plain' } },
            { fieldName: '', type: 'text', data: { content: 'nameless' } },
            { fieldName: 'No data', type: 'text' },
            'not a field',
          ],
        },
      },
    ]);
    expect(parseProtonPassJson(json)).toEqual({
      items: [
        {
          title: 'GitHub',
          template: 'login',
          fields: [
            { key: 'Username', value: 'alice', role: 'username' },
            { key: 'Email', value: 'alice@example.com' },
            { key: 'Password', value: 'secret', role: 'password' },
            { key: 'URL', value: 'https://github.com', role: 'url' },
            { key: 'URL', value: 'https://gist.github.com' },
            { key: 'TOTP', value: 'otpauth://totp/GitHub:alice?secret=JBSW&issuer=GitHub' },
            { key: 'Security answer', value: 'maiden name', hidden: true },
            { key: 'Backup 2FA', value: 'otpauth://totp/B?secret=AB' },
            { key: 'Note', value: 'plain' },
          ],
          notes: 'work account',
          folder: ['Personal'],
          // A passkey whose content does not read is named, never dropped in silence (D321).
          passkeys: [{ rpId: '', kind: 'lost', reason: 'format' }],
        },
      ],
      skipped: 0,
    });
  });

  it('takes the email as username when there is no username, and reads a login with no content', () => {
    expect(
      one({ type: 'login', metadata: { name: 'X' }, content: { itemEmail: 'a@b.com', urls: 'x' } })
        ?.fields,
    ).toEqual([{ key: 'Username', value: 'a@b.com', role: 'username' }]);
    expect(one({ type: 'login' })).toEqual({ title: '', template: 'login', fields: [] });
  });

  it('reads a note, its text as notes', () => {
    expect(one({ type: 'note', metadata: { name: 'My Note', note: 'body' }, content: {} })).toEqual(
      {
        title: 'My Note',
        template: 'secure-note',
        fields: [],
        notes: 'body',
      },
    );
  });

  it('reads a card, its expiry as YYYY-MM from either form', () => {
    expect(
      one({
        type: 'creditCard',
        metadata: { name: 'Visa' },
        content: {
          cardholderName: 'A. Person',
          cardType: 0,
          number: '4111111111111111',
          verificationNumber: '123',
          expirationDate: '2027-3',
          pin: '9999',
        },
      })?.fields,
    ).toEqual([
      { key: 'Cardholder', value: 'A. Person', role: 'cardholder' },
      { key: 'Number', value: '4111111111111111', role: 'number' },
      { key: 'Expiry', value: '2027-03', role: 'expiry' },
      { key: 'CVV', value: '123', role: 'cvv' },
      { key: 'PIN', value: '9999', role: 'pin' },
    ]);
    const expiry = (expirationDate: string) =>
      one({ type: 'creditCard', content: { expirationDate } })?.fields;
    expect(expiry('03/2030')).toEqual([{ key: 'Expiry', value: '2030-03', role: 'expiry' }]);
    expect(expiry('3 / 30')).toEqual([{ key: 'Expiry', value: '2030-03', role: 'expiry' }]);
    expect(expiry('NEVER')).toEqual([{ key: 'Expiry', value: 'NEVER' }]);
    expect(expiry('')).toEqual([]);
  });

  it('reads an identity, keeping every other key and the section fields', () => {
    expect(
      one({
        type: 'identity',
        metadata: { name: 'Me' },
        content: {
          fullName: 'Alice Smith',
          firstName: 'Alice',
          lastName: 'Smith',
          email: 'a@b.com',
          phoneNumber: '+1 555',
          streetAddress: '1 Main St',
          city: 'NYC',
          socialSecurityNumber: '123',
          extraPersonalDetails: [{ fieldName: 'Pet', type: 'text', data: { content: 'Rex' } }],
          extraSections: [
            {
              sectionName: 'Work',
              sectionFields: [{ fieldName: 'Badge', type: 'hidden', data: { content: 'B-1' } }],
            },
          ],
        },
      })?.fields,
    ).toEqual([
      { key: 'First name', value: 'Alice', role: 'firstName' },
      { key: 'Last name', value: 'Smith', role: 'lastName' },
      { key: 'Email', value: 'a@b.com', role: 'email' },
      { key: 'Phone', value: '+1 555', role: 'phone' },
      { key: 'Address', value: '1 Main St', role: 'address' },
      { key: 'Full Name', value: 'Alice Smith' },
      { key: 'City', value: 'NYC' },
      { key: 'Social Security Number', value: '123' },
      { key: 'Pet', value: 'Rex' },
      { key: 'Badge', value: 'B-1', hidden: true },
    ]);
  });

  it('reads an SSH key as a developer credential', () => {
    expect(
      one({
        type: 'sshKey',
        metadata: { name: 'Key' },
        content: { privateKey: 'PRIV', publicKey: 'ssh-ed25519 AAAA', comment: 'laptop' },
      })?.fields,
    ).toEqual([
      { key: 'Private key', value: 'PRIV', role: 'secret' },
      { key: 'Public key', value: 'ssh-ed25519 AAAA' },
      { key: 'Comment', value: 'laptop' },
    ]);
  });

  it('keeps an alias, with its address, and any other type, under its category name', () => {
    expect(
      one(
        { type: 'alias', metadata: { name: 'a@proton.me' }, content: {} },
        { aliasEmail: 'a@proton.me' },
      ),
    ).toEqual({
      title: 'a@proton.me',
      category: 'Proton alias',
      fields: [{ key: 'Alias', value: 'a@proton.me' }],
    });
    expect(
      one({
        type: 'wifi',
        metadata: { name: 'Home' },
        content: { ssid: 'net', password: 'pw', security: 1 },
      }),
    ).toEqual({
      title: 'Home',
      category: 'Proton wifi',
      fields: [
        { key: 'Ssid', value: 'net' },
        { key: 'Password', value: 'pw' },
      ],
    });
    expect(one({ metadata: { name: 'Typeless' } })).toEqual({
      title: 'Typeless',
      category: 'Proton item',
      fields: [],
    });
  });

  it('reads every vault, and skips and counts an entry with no data object', () => {
    const json = JSON.stringify({
      vaults: {
        v1: {
          name: 'A',
          items: [{ data: { type: 'note', metadata: { name: 'a' } } }, { itemId: 'x' }],
        },
        v2: { name: 'B', items: [null, { data: { type: 'note', metadata: { name: 'b' } } }] },
        v3: { name: 'C', items: 'x' },
        v4: null,
      },
    });
    expect(parseProtonPassJson(json)).toEqual({
      items: [
        { title: 'a', template: 'secure-note', fields: [], folder: ['A'] },
        { title: 'b', template: 'secure-note', fields: [], folder: ['B'] },
      ],
      skipped: 2,
    });
  });

  it('refuses a PGP-encrypted export (D146)', () => {
    refused(
      '\n-----BEGIN PGP MESSAGE-----\n\nwcBMA...\n-----END PGP MESSAGE-----\n',
      'encrypted-export',
    );
    refused(JSON.stringify({ encrypted: true, vaults: {} }), 'encrypted-export');
  });

  it('refuses a file that is not a Proton Pass JSON export', () => {
    refused('not json', 'not-this-format');
    refused('null', 'not-this-format');
    refused('{}', 'not-this-format');
    refused('{"vaults":[]}', 'not-this-format');
  });
});

describe('Proton Pass zip export', () => {
  const zipRefused = (bytes: Uint8Array, reason: string) => {
    expect(() => parseProtonPassZip(bytes)).toThrow(ImportRejectedError);
    try {
      parseProtonPassZip(bytes);
    } catch (e) {
      expect((e as ImportRejectedError).reason).toBe(reason);
    }
  };

  it('reads its data.json', () => {
    const bytes = zipSync({
      'Proton Pass/data.json': strToU8(file([{ data: { type: 'note', metadata: { name: 'n' } } }])),
    });
    expect(parseProtonPassZip(bytes)).toEqual({
      items: [{ title: 'n', template: 'secure-note', fields: [], folder: ['Personal'] }],
      skipped: 0,
    });
  });

  it('refuses the encrypted export, its data.pgp (D146)', () => {
    zipRefused(
      zipSync({ 'Proton Pass/data.pgp': strToU8('-----BEGIN PGP MESSAGE-----') }),
      'encrypted-export',
    );
  });

  it('refuses an archive beyond the entry cap (D130)', () => {
    const files = Object.fromEntries(
      Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => [`f${String(i)}`, new Uint8Array()]),
    );
    zipRefused(zipSync(files), 'too-large');
  });

  it('refuses a zip with no data.json, and a file that is not a zip', () => {
    zipRefused(zipSync({ 'Proton Pass/other.json': strToU8('{}') }), 'not-this-format');
    zipRefused(strToU8(file([])), 'not-this-format');
  });
});

// The MessagePack of a Proton Pass passkey's `content` (D324), as its real export writes it.
type Pack = null | number | string | Pack[] | Map<string, Pack>;

function pack(v: Pack): number[] {
  if (v === null) return [0xc0];
  if (typeof v === 'number') {
    if (v >= 0 && v <= 0x7f) return [v];
    if (v < 0 && v >= -32) return [0x100 + v];
    if (v >= 0 && v <= 0xff) return [0xcc, v];
    if (v >= 0 && v <= 0xffff) return [0xcd, v >> 8, v & 0xff];
    return [0xce, (v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  }
  if (typeof v === 'string') {
    const b = [...new TextEncoder().encode(v)];
    return b.length < 32 ? [0xa0 | b.length, ...b] : [0xd9, b.length, ...b];
  }
  if (Array.isArray(v)) {
    const head = v.length < 16 ? [0x90 | v.length] : [0xdc, v.length >> 8, v.length & 0xff];
    return [...head, ...v.flatMap(pack)];
  }
  return [0x80 | v.size, ...[...v].flatMap(([k, x]) => [...pack(k), ...pack(x)])];
}

const tag = (t: string, c: Pack) =>
  new Map<string, Pack>([
    ['t', t],
    ['c', c],
  ]);
const int = (n: number) => tag('int', n);
const raw = (b: Uint8Array) => tag('bytes', [...b]);
const curve = (n: number) =>
  tag('int', new Map<string, Pack>([['inner', [n, ...Array<number>(15).fill(0)]]]));

interface Key {
  kty: string;
  alg: string;
  par: Pack[];
}

async function keyOf(
  algorithm: 'ES256' | 'EdDSA',
): Promise<{ key: Key; layout: Uint8Array; x: Uint8Array }> {
  const created = await createPasskey('webauthn.io', algorithm);
  const pk = created.privateKey;
  if (algorithm === 'ES256') {
    const par = [
      [int(-1), curve(1)],
      [int(-2), raw(pk.slice(-64, -32))],
      [int(-3), raw(pk.slice(-32))],
      [int(-4), raw(pk.slice(36, 68))],
    ];
    return { key: { kty: 'EC2', alg: 'ES256', par }, layout: pk, x: pk.slice(-64, -32) };
  }
  const par = [
    [int(-1), curve(6)],
    [int(-2), raw(created.publicKey.slice(-32))],
    [int(-4), raw(pk.slice(16))],
  ];
  return { key: { kty: 'OKP', alg: 'EdDSA', par }, layout: pk, x: created.publicKey.slice(-32) };
}

const CID = Uint8Array.from([0x3c, 0xfc, 0x99, 0xab]);
const UHD = new TextEncoder().encode('webauthnio-alice');
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

function content(key: Key, inner: Record<string, Pack> = {}, v: Pack = 1): string {
  const map = new Map<string, Pack>([
    [
      'key',
      new Map<string, Pack>([
        ['kty', tag('assign', key.kty)],
        ['kid', []],
        ['alg', tag('assign', key.alg)],
        ['kops', []],
        ['biv', []],
        ['par', key.par],
      ]),
    ],
    ['cid', [...CID]],
    ['rid', 'webauthn.io'],
    ['uhd', [...UHD]],
    ['cnt', null],
    ['ext', new Map<string, Pack>([['hmac_secret', null]])],
    ['udn', 'alice'],
    ['un', 'alice'],
  ]);
  for (const [k, x] of Object.entries(inner)) map.set(k, x);
  const outer = new Map<string, Pack>([
    ['c', pack(map)],
    ['v', v],
  ]);
  return b64(Uint8Array.from(pack(outer)));
}

const passkeyEntry = (key: Key, change: Record<string, unknown> = {}) => ({
  keyId: 'PPyZqw',
  content: content(key),
  domain: 'webauthn.io',
  rpId: 'webauthn.io',
  rpName: 'webauthn.io',
  userName: 'alice',
  userDisplayName: 'alice',
  userId: b64(UHD),
  createTime: 1796162287,
  note: '',
  credentialId: b64(CID),
  userHandle: b64(UHD),
  ...change,
});

const passkeysOf = (...passkeys: unknown[]) =>
  one({
    type: 'login',
    metadata: { name: 'webauthn.io' },
    content: { itemUsername: 'alice', passkeys },
  })?.passkeys;

describe('Proton Pass passkeys (D321, D324)', () => {
  beforeAll(initCrypto);

  it('reads an Ed25519 and a P-256 passkey as its real export writes them', async () => {
    for (const algorithm of ['EdDSA', 'ES256'] as const) {
      const { key, layout, x } = await keyOf(algorithm);
      const [p] = passkeysOf(passkeyEntry(key)) ?? [];
      expect(p).toMatchObject({
        rpId: 'webauthn.io',
        userName: 'alice',
        kind: 'read',
        credentialId: CID,
        userHandle: UHD,
        createdAt: 1796162287000,
      });
      const read = (p as { key: SourcePasskeyKey }).key;
      expect(read).toEqual(
        algorithm === 'ES256'
          ? {
              format: 'cose',
              algorithm,
              d: layout.slice(36, 68),
              x: layout.slice(-64, -32),
              y: layout.slice(-32),
            }
          : { format: 'cose', algorithm, seed: layout.slice(16), x },
      );
    }
  });

  it('takes a counter of 0 as no counter is taken', async () => {
    const { key } = await keyOf('EdDSA');
    const [p] = passkeysOf(passkeyEntry(key, { content: content(key, { cnt: 0 }) })) ?? [];
    expect(p).toMatchObject({ kind: 'read' });
  });

  it('leaves out a passkey whose counter is in use, and one with no user handle', async () => {
    const { key } = await keyOf('EdDSA');
    expect(
      passkeysOf(
        passkeyEntry(key, { content: content(key, { cnt: 5 }) }),
        passkeyEntry(key, { content: content(key, { cnt: 70000 }) }),
        passkeyEntry(key, { userHandle: '' }),
      ),
    ).toEqual([
      { rpId: 'webauthn.io', userName: 'alice', kind: 'lost', reason: 'counter' },
      { rpId: 'webauthn.io', userName: 'alice', kind: 'lost', reason: 'counter' },
      { rpId: 'webauthn.io', userName: 'alice', kind: 'lost', reason: 'user-handle' },
    ]);
  });

  it('names a passkey that is not an object as a format not read', () => {
    expect(passkeysOf('x')).toEqual([{ rpId: '', kind: 'lost', reason: 'format' }]);
  });

  const okp = async () => (await keyOf('EdDSA')).key;
  const swap = (key: Key, label: number, value: Pack): Key => ({
    ...key,
    par: key.par.map((p) =>
      ((p as Pack[])[0] as Map<string, Pack>).get('c') === label ? [int(label), value] : p,
    ),
  });

  it.each<[string, (key: Key) => Record<string, unknown>]>([
    ['content that is not base64', () => ({ content: '!!!' })],
    ['content that is not MessagePack', () => ({ content: b64(Uint8Array.from([0xc1])) })],
    [
      'content with trailing bytes',
      (k) => ({
        content: b64(
          Uint8Array.from([...Uint8Array.from(atob(content(k)), (c) => c.charCodeAt(0)), 0]),
        ),
      }),
    ],
    ['a content version other than 1', (k) => ({ content: content(k, {}, 2) })],
    ['a counter that is not a number', (k) => ({ content: content(k, { cnt: 'x' }) })],
    ['a negative counter', (k) => ({ content: content(k, { cnt: -1 }) })],
    ['a counter that is a list', (k) => ({ content: content(k, { cnt: [] }) })],
    ['a cid other than credentialId', (k) => ({ content: content(k, { cid: [1, 2, 3] }) })],
    ['a uhd other than userHandle', (k) => ({ content: content(k, { uhd: [1] }) })],
    ['a rid other than rpId', (k) => ({ content: content(k, { rid: 'other.io' }) })],
    ['a cid byte above 255', (k) => ({ content: content(k, { cid: [...CID.slice(0, 3), 256] }) })],
    ['a credentialId that is not base64', () => ({ credentialId: 'PPyZq5EG9F7Y-Ew92tgsDg' })],
    ['a userHandle that is not base64', () => ({ userHandle: 'a' })],
    ['no createTime', () => ({ createTime: undefined })],
    ['a createTime in text', () => ({ createTime: '1796162287' })],
    ['a negative createTime', () => ({ createTime: -1 })],
    ['an OKP key with the ES256 algorithm', (k) => ({ content: content({ ...k, alg: 'ES256' }) })],
    ['a key type other than OKP or EC2', (k) => ({ content: content({ ...k, kty: 'RSA' }) })],
    [
      'a kty without its tag',
      (k) => ({ content: content(k, { key: new Map<string, Pack>([['kty', 'OKP']]) }) }),
    ],
    ['an OKP curve of P-256', (k) => ({ content: content(swap(k, -1, curve(1))) })],
    [
      'a curve of more than one byte',
      (k) => ({
        content: content(
          swap(
            k,
            -1,
            tag('int', new Map<string, Pack>([['inner', [6, 1, ...Array<number>(14).fill(0)]]])),
          ),
        ),
      }),
    ],
    ['a seed of 31 bytes', (k) => ({ content: content(swap(k, -4, raw(new Uint8Array(31)))) })],
    ['a seed tagged as an int', (k) => ({ content: content(swap(k, -4, int(1))) })],
    ['no seed', (k) => ({ content: content({ ...k, par: k.par.slice(0, 2) }) })],
    [
      'a label given twice',
      (k) => ({ content: content({ ...k, par: [...k.par, k.par[1] ?? null] }) }),
    ],
    [
      'a label no key of its type takes',
      (k) => ({ content: content({ ...k, par: [...k.par, [int(-3), raw(new Uint8Array(32))]] }) }),
    ],
    [
      'a parameter that is not a pair',
      (k) => ({ content: content({ ...k, par: [...k.par, [int(-5)]] }) }),
    ],
  ])('names a passkey with %s as a format not read', async (_, change) => {
    const key = await okp();
    expect(passkeysOf(passkeyEntry(key, change(key)))).toEqual([
      { rpId: 'webauthn.io', userName: 'alice', kind: 'lost', reason: 'format' },
    ]);
  });

  it('names a P-256 key with no y as a format not read', async () => {
    const { key } = await keyOf('ES256');
    const noY = { ...key, par: key.par.filter((_, i) => i !== 2) };
    expect(passkeysOf(passkeyEntry(noY, { content: content(noY) }))).toMatchObject([
      { kind: 'lost', reason: 'format' },
    ]);
  });

  it('reads passkeys of logins only, and none from an item with none', () => {
    expect(passkeysOf()).toBeUndefined();
    const note = one({ type: 'note', metadata: { name: 'n' }, content: { passkeys: ['x'] } });
    expect(note?.passkeys).toBeUndefined();
  });
});

describe('Proton Pass attachments (D321, D327)', () => {
  const note = (name: string, files?: unknown) => ({
    itemId: name,
    data: { type: 'note', metadata: { name, note: '' }, content: {} },
    ...(files === undefined ? {} : { files }),
  });
  const zip = (items: unknown[], entries: Record<string, string> = {}) =>
    zipSync({
      'Proton Pass/data.json': strToU8(file(items)),
      ...Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])),
    });
  const read = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
  const refusedZip = (bytes: Uint8Array, reason: string) => {
    expect(() => parseProtonPassZip(bytes)).toThrow(
      expect.objectContaining({ reason }) as ImportRejectedError,
    );
  };
  const wiped = () => [...zipped.entries.values()].every((c) => c.every((b) => b === 0));

  it('imports each file an item lists from files/ beside data.json, named as listed', () => {
    const parse = parseProtonPassZip(
      zip([note('A', ['document.1c40ad017a1e32ce.pdf', 'ar.tar.1c40ad017a1e32ce.gz'])], {
        'Proton Pass/files/document.1c40ad017a1e32ce.pdf': 'pdf',
        'Proton Pass/files/ar.tar.1c40ad017a1e32ce.gz': 'gz',
      }),
    );
    const [a] = parse.items;
    expect(a?.files?.map((f) => [f.name, read(f.bytes)])).toEqual([
      ['document.1c40ad017a1e32ce.pdf', 'pdf'],
      ['ar.tar.1c40ad017a1e32ce.gz', 'gz'],
    ]);
    expect(a).not.toHaveProperty('attachments');
    expect(parse).not.toHaveProperty('unlinked');
    expect(wiped()).toBe(true);
  });

  it("finds a name with / or \\ or spaces at its ends as Proton's sanitizeFileName writes it", () => {
    const [a] = parseProtonPassZip(
      zip([note('A', [' a/b\\c.1f.txt '])], { 'Proton Pass/files/a_b_c.1f.txt': 'x' }),
    ).items;
    expect(a?.files?.map((f) => [f.name, read(f.bytes)])).toEqual([[' a/b\\c.1f.txt ', 'x']]);
  });

  it('reads files/ beside data.json wherever the zip puts it', () => {
    const bytes = zipSync({
      'data.json': strToU8(file([note('A', ['a.1f.txt'])])),
      'files/a.1f.txt': strToU8('root'),
      'Proton Pass/files/a.1f.txt': strToU8('elsewhere'),
    });
    const parse = parseProtonPassZip(bytes);
    expect(read(parse.items[0]?.files?.[0]?.bytes)).toBe('root');
    expect(parse.unlinked).toBeUndefined();
  });

  it('names a listed file the zip does not hold, and keeps the files it does', () => {
    const [a] = parseProtonPassZip(
      zip([note('A', ['here.1f.txt', 'gone.1f.pdf'])], { 'Proton Pass/files/here.1f.txt': 'h' }),
    ).items;
    expect(a?.files?.map((f) => f.name)).toEqual(['here.1f.txt']);
    expect(a?.attachments).toEqual(['gone.1f.pdf']);
  });

  it('refuses as too-large a file listed by so many items that their copies pass 100 MB (D332)', () => {
    const big = new Uint8Array(10 * 1024 * 1024);
    const items = Array.from({ length: 11 }, (_, i) => note(String(i), ['big.1f.bin']));
    const bytes = zipSync({
      'Proton Pass/data.json': strToU8(file(items)),
      'Proton Pass/files/big.1f.bin': big,
    });
    refusedZip(bytes, 'too-large');
    expect(wiped()).toBe(true);
    // Ten copies fit.
    const ten = zipSync({
      'Proton Pass/data.json': strToU8(file(items.slice(1))),
      'Proton Pass/files/big.1f.bin': big,
    });
    expect(parseProtonPassZip(ten).items).toHaveLength(10);
  });

  it('gives a file two items list to each as its own copy', () => {
    const [a, b] = parseProtonPassZip(
      zip([note('A', ['s.1f.txt']), note('B', ['s.1f.txt'])], {
        'Proton Pass/files/s.1f.txt': 's',
      }),
    ).items;
    expect(read(a?.files?.[0]?.bytes)).toBe('s');
    expect(read(b?.files?.[0]?.bytes)).toBe('s');
    expect(a?.files?.[0]?.bytes).not.toBe(b?.files?.[0]?.bytes);
    expect(wiped()).toBe(true);
  });

  it('names every file of files/ that no item lists, and wipes every entry', () => {
    const parse = parseProtonPassZip(
      zip([note('A', ['a.1f.txt'])], {
        'Proton Pass/files/a.1f.txt': 'a',
        'Proton Pass/files/orphan.1f.txt': 'o',
        'Proton Pass/files/deep/x.txt': 'x',
        'Proton Pass/other.txt': 'n',
      }),
    );
    expect(parse.unlinked).toEqual([
      'Proton Pass/files/orphan.1f.txt',
      'Proton Pass/files/deep/x.txt',
    ]);
    expect(wiped()).toBe(true);
  });

  it('names every file of a JSON export, which carries none', () => {
    const [a] = parseProtonPassJson(file([note('A', ['a.1f.txt', 'b.1f.pdf'])])).items;
    expect(a?.attachments).toEqual(['a.1f.txt', 'b.1f.pdf']);
    expect(a).not.toHaveProperty('files');
  });

  it('names nothing for an empty list, no list, or entries that are not names', () => {
    const parse = (files?: unknown) => parseProtonPassJson(file([note('A', files)])).items[0];
    expect(parse([])).not.toHaveProperty('attachments');
    expect(parse()).not.toHaveProperty('attachments');
    expect(parse('a.pdf')).not.toHaveProperty('attachments');
    expect(parse([null, 3, '', { name: 'a.pdf' }, 'b.pdf'])).toMatchObject({
      attachments: ['b.pdf'],
    });
  });

  it('wipes every entry of a zip it refuses', () => {
    refusedZip(
      zipSync({ 'Proton Pass/data.json': strToU8('[]'), 'Proton Pass/files/a.txt': strToU8('a') }),
      'not-this-format',
    );
    expect(wiped()).toBe(true);
    refusedZip(
      zipSync({ 'Proton Pass/data.pgp': strToU8('x'), 'Proton Pass/files/a.txt': strToU8('a') }),
      'encrypted-export',
    );
    expect(wiped()).toBe(true);
  });
});
