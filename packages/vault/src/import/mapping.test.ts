import {
  ITEM_CAP,
  MAX_ATTACHMENT_SIZE,
  blobLength,
  initCrypto,
  itemContentLength,
  openBlob,
  parseOtpauthUri,
  parseTotpSecret,
} from '@blindvault/crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { type AttachmentValue, itemToCbor } from '../item';
import { mapImport } from './mapping';
import type { SourceField, SourceItem } from './source';

// Every key `sealBlob` gives, so a test sees the keys of an item the mapping drops.
const keys = vi.hoisted(() => [] as Uint8Array[]);
vi.mock('@blindvault/crypto', async (actual) => {
  const real = await actual<typeof import('@blindvault/crypto')>();
  return {
    ...real,
    sealBlob: (plaintext: Uint8Array) => {
      const sealed = real.sealBlob(plaintext);
      keys.push(sealed.key);
      return sealed;
    },
  };
});

beforeAll(initCrypto);

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing');
  return value;
}

const URI = 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
const PHRASE = Array.from({ length: 11 }, () => 'abandon').join(' ') + ' about';

function one(source: Partial<SourceItem>) {
  const mapped = mapImport({ items: [{ title: 'T', fields: [], ...source }], skipped: 0 });
  const [first] = mapped.items;
  if (!first) throw new Error('skipped');
  return first.item;
}

const fields = (template: string, ...f: SourceField[]) => one({ template, fields: f }).fields;

describe('import mapping (D124, D131, D133, D242)', () => {
  it('fills the template roles, with no label', () => {
    expect(
      one({
        title: 'GitHub',
        template: 'login',
        fields: [
          { key: 'Username', value: 'alice', role: 'username' },
          { key: 'Password', value: 'hunter2', role: 'password' },
          { key: 'URL', value: 'https://github.com', role: 'url' },
          { key: 'Recovery codes', value: 'a\nb' },
          { key: 'Plan', value: 'pro' },
        ],
      }),
    ).toEqual({
      templateId: 'login',
      templateVersion: 1,
      title: 'GitHub',
      fields: [
        { type: 'text', value: 'alice', role: 'username' },
        { type: 'secret', value: 'hunter2', role: 'password' },
        { type: 'url', value: 'https://github.com', role: 'url' },
        { type: 'long-text', value: 'a\nb', label: 'Recovery codes' },
        { type: 'text', value: 'pro', label: 'Plan' },
      ],
      tags: [],
    });
  });

  it('keeps an otpauth URI as a totp field under any key, a bare secret only under a TOTP key', () => {
    expect(
      fields(
        'login',
        { key: 'TOTP', value: URI },
        { key: 'Password', value: URI, role: 'password' },
        { key: 'One-time password', value: 'jbsw y3dp' },
        { key: '2FA', value: 'JBSWY3DP' },
        { key: 'Password', value: 'JBSWY3DPEHPK3PXP', role: 'password' },
        { key: 'Word', value: 'JBSWY3DP' },
        { key: 'TOTP', value: 'not a secret!' },
        { key: 'Backup otp', value: 'otpauth://totp/x?secret=1' },
      ),
    ).toEqual([
      { type: 'totp', value: parseOtpauthUri(URI), label: 'TOTP' },
      { type: 'totp', value: parseOtpauthUri(URI), label: 'Password' },
      { type: 'totp', value: parseTotpSecret('JBSWY3DP'), label: 'One-time password' },
      { type: 'totp', value: parseTotpSecret('JBSWY3DP'), label: '2FA' },
      { type: 'secret', value: 'JBSWY3DPEHPK3PXP', role: 'password' },
      { type: 'text', value: 'JBSWY3DP', label: 'Word' },
      { type: 'secret', value: 'not a secret!', label: 'TOTP' },
      { type: 'secret', value: 'otpauth://totp/x?secret=1', label: 'Backup otp' },
    ]);
  });

  it('keeps a secret-looking key as a secret field, never dropped', () => {
    const keys = [
      'API secret',
      'recoveryPhrase',
      'Private-Key',
      'Mnemonic',
      'PIN',
      'card_cvc',
      'cvv',
      'totpKey',
    ];
    expect(fields('login', ...keys.map((key) => ({ key, value: 'v' }))).map((f) => f.type)).toEqual(
      keys.map(() => 'secret'),
    );
    expect(fields('login', { key: 'Pinterest', value: 'v' }, { key: 'Spin', value: 'v' })).toEqual([
      { type: 'text', value: 'v', label: 'Pinterest' },
      { type: 'text', value: 'v', label: 'Spin' },
    ]);
  });

  it('keeps a hidden field as a secret, a role only when the role is masked (D242)', () => {
    expect(
      fields(
        'card',
        { key: 'Badge', value: 'B-1', hidden: true },
        { key: 'Cardholder', value: 'Alice', role: 'cardholder', hidden: true },
        { key: 'CVV', value: '123', role: 'cvv', hidden: true },
      ),
    ).toEqual([
      { type: 'secret', value: 'B-1', label: 'Badge' },
      { type: 'secret', value: 'Alice', label: 'Cardholder' },
      { type: 'secret', value: '123', role: 'cvv' },
    ]);
  });

  it('keeps a value that fails its role as a field under its source label (D242)', () => {
    expect(
      fields(
        'identity',
        { key: 'Email', value: 'a@b.com\nc@d.com', role: 'email' },
        { key: 'Birthday', value: '31/12/1990', role: 'birthDate' },
        { key: 'Birth date', value: '1990-12-31', role: 'birthDate' },
        { key: 'Phone', value: '1', role: 'phone' },
        { key: 'Phone', value: '2', role: 'phone' },
        { key: 'Password', value: 'p', role: 'nope' },
        { key: 'Address', value: '1 Main\nNYC', role: 'address' },
      ),
    ).toEqual([
      { type: 'long-text', value: 'a@b.com\nc@d.com', label: 'Email' },
      { type: 'text', value: '31/12/1990', label: 'Birthday' },
      { type: 'date', value: '1990-12-31', role: 'birthDate' },
      { type: 'phone', value: '1', role: 'phone' },
      { type: 'text', value: '2', label: 'Phone' },
      { type: 'secret', value: 'p', label: 'Password' },
      { type: 'long-text', value: '1 Main\nNYC', role: 'address' },
    ]);
    expect(
      fields(
        'card',
        { key: 'Expiry', value: '2027-03-01', role: 'expiry' },
        { key: 'Expiry', value: '2027-03', role: 'expiry' },
      ),
    ).toEqual([
      { type: 'text', value: '2027-03-01', label: 'Expiry' },
      { type: 'date', value: '2027-03', role: 'expiry' },
    ]);
  });

  it('keeps a seed phrase outside the word list as a secret, and normalizes a valid one', () => {
    expect(
      fields(
        'crypto-wallet',
        { key: 'Words', value: 'abandon ability able', role: 'seedPhrase' },
        {
          key: 'Words',
          value: `  ${PHRASE.toUpperCase().replace(/ /g, '\n')} `,
          role: 'seedPhrase',
        },
      ),
    ).toEqual([
      { type: 'secret', value: 'abandon ability able', label: 'Words' },
      { type: 'seed-phrase', value: PHRASE, role: 'seedPhrase' },
    ]);
  });

  it('turns a category with no template into a Secure Note titled [Category] Title', () => {
    const mapped = mapImport({
      items: [
        {
          title: 'Chase',
          category: 'Bank Account',
          fields: [{ key: 'Number', value: '12', role: 'number' }],
          folder: ['Bank'],
        },
        { title: ' ', category: 'Wifi', fields: [] },
        { title: 'Odd', template: 'unknown', fields: [] },
        { title: 'Login', template: 'login', fields: [], folder: [' ', `${'f'.repeat(300)}\nx`] },
      ],
      skipped: 2,
    });
    expect(mapped.items[0]).toEqual({
      item: {
        templateId: 'secure-note',
        templateVersion: 1,
        title: '[Bank Account] Chase',
        fields: [{ type: 'text', value: '12', label: 'Number' }],
        tags: [],
      },
      folder: ['Bank'],
    });
    expect(mapped.items.map((m) => [m.item.templateId, m.item.title, m.folder])).toEqual([
      ['secure-note', '[Bank Account] Chase', ['Bank']],
      ['secure-note', '[Wifi] Untitled', []],
      ['secure-note', 'Odd', []],
      ['login', 'Login', ['f'.repeat(256)]],
    ]);
    expect(mapped).toMatchObject({ skipped: 2, attachments: 0, notes: 3 });
  });

  it('keeps a passport category matched by its parser as a Document (D242)', () => {
    expect(
      fields(
        'document',
        { key: 'Document type', value: 'Passport', role: 'documentType' },
        { key: 'Expiration date', value: 'never', role: 'expiryDate' },
      ),
    ).toEqual([
      { type: 'text', value: 'Passport', role: 'documentType' },
      { type: 'text', value: 'never', label: 'Expiration date' },
    ]);
  });

  it('cuts a title or label to its limit, and gives blank ones a name (D242)', () => {
    const long = '😀'.repeat(600);
    const item = one({
      title: ` ${long}\nmore `,
      template: 'login',
      fields: [
        { key: 'é'.repeat(200), value: 'v' },
        { key: ' \n ', value: 'v' },
        { key: 'a\r\nb ', value: 'v' },
      ],
    });
    expect(item.title).toBe('😀'.repeat(512));
    expect(item.fields.map((f) => f.label)).toEqual(['é'.repeat(128), 'Field', 'a b']);
    expect(one({ title: '\n' }).title).toBe('Untitled');
    expect(one({ title: 'x', category: 'c'.repeat(600) }).title).toBe(`[${'c'.repeat(511)}`);
  });

  it('keeps the first 32 valid tags, naming the rest and the invalid ones in the notes', () => {
    const tags = Array.from({ length: 34 }, (_, i) => `t${String(i).padStart(2, '0')}`);
    const item = one({
      tags: [...tags, 'T00', ' ', 'x'.repeat(65), 'a\nb'],
      notes: 'mine',
    });
    expect(item.tags).toEqual(tags.slice(0, 32));
    expect(item.notes).toBe(`mine\n\n[More tags: ${'x'.repeat(65)}, a\nb, t32, t33]`);
  });

  it('drops attachments, counts them and names them in the notes (D124)', () => {
    const mapped = mapImport({
      items: [
        {
          title: 'a',
          template: 'login',
          fields: [],
          attachments: ['x.pdf', 'y.png'],
          tags: ['z'.repeat(65)],
        },
        { title: 'b', template: 'login', fields: [], attachments: ['c.txt'], notes: 'n' },
      ],
      skipped: 0,
    });
    expect(mapped.items.map((m) => m.item.notes)).toEqual([
      `[Lost attachments: x.pdf, y.png]\n\n[More tags: ${'z'.repeat(65)}]`,
      'n\n\n[Lost attachments: c.txt]',
    ]);
    expect(mapped).toMatchObject({
      attachments: 0,
      lostAttachments: { missing: 3, size: 0, ambiguous: 0 },
      notes: 0,
    });
  });

  it('skips and counts an item above the item cap, with its landing folder ID (D129, D139)', () => {
    const at = (notes: string): SourceItem => ({
      title: 'T',
      template: 'login',
      fields: [],
      notes,
    });
    const size = (n: number) =>
      itemContentLength(
        itemToCbor(
          {
            ...{ templateId: 'login', templateVersion: 1, title: 'T', fields: [], tags: [] },
            notes: 'x'.repeat(n),
            folderId: new Uint8Array(16),
          },
          false,
        ),
      );
    // The longest notes that keep the placed item at the cap.
    let n = ITEM_CAP - (size(1000) - 1000);
    n -= size(n) - ITEM_CAP;
    expect(size(n)).toBe(ITEM_CAP);
    const edge = mapImport({
      items: [at('x'.repeat(n)), at('x'.repeat(n + 1))],
      skipped: 1,
    });
    expect(edge.items).toHaveLength(1);
    expect(edge).toMatchObject({ skipped: 2, lostAttachments: { missing: 0 } });
    const lost = mapImport({
      items: [{ ...at('x'.repeat(ITEM_CAP)), category: 'c', attachments: ['a'] }],
      skipped: 0,
    });
    expect(lost).toMatchObject({
      items: [],
      skipped: 1,
      lostAttachments: { missing: 0 },
      notes: 0,
    });
  });

  it('seals each file as an attachment field with its blob, and wipes its bytes (D321)', () => {
    const bytes = Uint8Array.from([1, 2, 3]);
    const mapped = mapImport({
      items: [
        {
          title: 'a',
          template: 'login',
          fields: [{ key: 'Username', value: 'alice', role: 'username' }],
          files: [{ name: 'scan\n.png', bytes }],
        },
      ],
      skipped: 0,
    });
    const [first] = mapped.items;
    const fieldsOf = first?.item.fields ?? [];
    expect(fieldsOf.map((f) => f.type)).toEqual(['text', 'attachment']);
    const value = fieldsOf[1]?.value as AttachmentValue;
    expect(value).toMatchObject({
      name: 'scan .png',
      size: 3,
      mediaType: 'application/octet-stream',
    });
    expect(first?.blobs).toHaveLength(1);
    expect(first?.blobs?.[0]?.blobId).toEqual(value.blobId);
    expect(first?.blobs?.[0]?.blob).toHaveLength(blobLength(3));
    expect(openBlob(value.key, 3, must(first?.blobs?.[0]).blob)).toEqual(
      Uint8Array.from([1, 2, 3]),
    );
    expect(bytes.every((b) => b === 0)).toBe(true);
    expect(mapped).toMatchObject({
      attachments: 1,
      lostAttachments: { missing: 0, size: 0, ambiguous: 0 },
      unlinked: [],
    });
  });

  it('names an empty file and one above 10 MiB in the notes, counted by size, and wipes them', () => {
    const big = new Uint8Array(MAX_ATTACHMENT_SIZE + 1).fill(7);
    const mapped = mapImport({
      items: [
        {
          title: 'a',
          template: 'login',
          fields: [],
          attachments: ['gone.pdf'],
          files: [
            { name: 'empty.txt', bytes: new Uint8Array(0) },
            { name: 'big.iso', bytes: big },
            { name: 'max.bin', bytes: new Uint8Array(MAX_ATTACHMENT_SIZE).fill(1) },
          ],
        },
      ],
      skipped: 0,
    });
    const [first] = mapped.items;
    expect(first?.item.notes).toBe('[Lost attachments: gone.pdf, empty.txt, big.iso]');
    expect(first?.item.fields.map((f) => f.type)).toEqual(['attachment']);
    expect(big.every((b) => b === 0)).toBe(true);
    expect(mapped).toMatchObject({
      attachments: 1,
      lostAttachments: { missing: 1, size: 2, ambiguous: 0 },
    });
  });

  it('counts the files linked to no one item as ambiguous and keeps their paths', () => {
    const mapped = mapImport({ items: [], skipped: 0, unlinked: ['attachments/Twin/twin.txt'] });
    expect(mapped).toMatchObject({
      lostAttachments: { missing: 0, size: 0, ambiguous: 1 },
      unlinked: ['attachments/Twin/twin.txt'],
    });
  });

  it('wipes the attachment keys of an item above the item cap, and counts none', () => {
    const bytes = Uint8Array.from([5]);
    keys.length = 0;
    const mapped = mapImport({
      items: [
        {
          title: 'T',
          template: 'login',
          fields: [],
          notes: 'x'.repeat(ITEM_CAP),
          files: [{ name: 'a.txt', bytes }],
        },
      ],
      skipped: 0,
    });
    expect(mapped).toMatchObject({ items: [], skipped: 1, attachments: 0 });
    expect(keys).toHaveLength(1);
    expect(keys[0]?.every((b) => b === 0)).toBe(true);
    expect(bytes.every((b) => b === 0)).toBe(true);
  });

  it('trims every White_Space a title, label or folder name ends with, U+0085 included (D332)', () => {
    const mapped = mapImport({
      items: [
        {
          title: '\u0085Bank\u0085',
          fields: [{ key: 'PIN\u0085', value: '1' }],
          folder: ['\u2003Work\u0085'],
        },
      ],
      skipped: 0,
    });
    expect(mapped.items[0]?.item.title).toBe('Bank');
    expect(mapped.items[0]?.item.fields[0]).toMatchObject({ label: 'PIN' });
    expect(mapped.items[0]?.folder).toEqual(['Work']);
  });

  it('wipes every key and file of the parse when an item throws, and rethrows (D332)', () => {
    keys.length = 0;
    const privateKey = Uint8Array.from([1, 2, 3]);
    const later = Uint8Array.from([9]);
    const passkey = {
      privateKey,
      credentialId: Uint8Array.from([1]),
      rpId: 'a.com',
      userHandle: Uint8Array.from([1]),
      createdAt: 0,
    };
    expect(() =>
      mapImport({
        items: [
          { title: 'A', fields: [], files: [{ name: 'a.txt', bytes: Uint8Array.from([5]) }] },
          // A key in no layout fails the item's encoding.
          {
            title: 'B',
            template: 'login',
            fields: [],
            passkeys: [{ rpId: 'a.com', kind: 'rewritten', value: passkey }],
          },
          { title: 'C', fields: [], files: [{ name: 'c.txt', bytes: later }] },
        ],
        skipped: 0,
      }),
    ).toThrow();
    expect(keys).toHaveLength(1);
    expect(keys[0]?.every((b) => b === 0)).toBe(true);
    expect(privateKey.every((b) => b === 0)).toBe(true);
    expect(later.every((b) => b === 0)).toBe(true);
  });

  it('leaves out an empty value', () => {
    expect(fields('login', { key: 'Username', value: '', role: 'username' })).toEqual([]);
  });
});
