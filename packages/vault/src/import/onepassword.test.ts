import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { ImportRejectedError } from '../errors';
import { MAX_ZIP_ENTRIES } from './zip';
import { parseOnePasswordExport } from './onepassword';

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

// Adapted from BlindPass (`apps/web/src/lib/import/__tests__/1password.test.ts`), with the login
// fields as the export writes them: a plain string value and a `designation`.

const pux = (data: unknown) =>
  zipSync({ 'export.attributes': strToU8('{}'), 'export.data': strToU8(JSON.stringify(data)) });

const file = (items: unknown[], vault = '') =>
  pux({ accounts: [{ attrs: { name: 'Me' }, vaults: [{ attrs: { name: vault }, items }] }] });

const one = (item: Record<string, unknown>) => parseOnePasswordExport(file([item])).items[0];

const section = (...fields: unknown[]) => ({ sections: [{ title: 'S', fields }] });

function refused(bytes: Uint8Array, reason: string) {
  expect(() => parseOnePasswordExport(bytes)).toThrow(ImportRejectedError);
  try {
    parseOnePasswordExport(bytes);
  } catch (e) {
    expect((e as ImportRejectedError).reason).toBe(reason);
  }
}

describe('1Password .1pux export', () => {
  it('reads a login with its URLs, TOTP, fields, notes, tags, attachments and vault', () => {
    const bytes = file(
      [
        {
          uuid: 'u1',
          categoryUuid: '001',
          overview: {
            title: 'GitHub',
            url: 'https://github.com',
            urls: [
              { label: '', url: 'https://github.com' },
              { url: 'https://gist.github.com' },
              'x',
            ],
            tags: ['work', 7],
          },
          details: {
            loginFields: [
              { value: 'alice', name: 'login', fieldType: 'T', designation: 'username' },
              { value: 'secret', name: 'pass', fieldType: 'P', designation: 'password' },
              { value: 'blue', name: 'color', fieldType: 'T' },
              { value: 'pw2', id: 'other', fieldType: 'P' },
              { value: 'nameless', fieldType: 'T' },
              'not a field',
            ],
            sections: [
              {
                title: 'Security',
                fields: [
                  {
                    title: 'one-time password',
                    id: 'TOTP_1',
                    value: { totp: 'otpauth://totp/GitHub:alice?secret=JBSW' },
                  },
                  { title: 'Answer', id: 'q1', value: { concealed: 'maiden name' } },
                  { id: 'recovery_code', value: { string: 'R-1' } },
                  { title: 'Empty', id: 'e', value: { string: '' } },
                  { value: { string: 'no key' } },
                  null,
                ],
              },
              { title: 'No fields' },
              'not a section',
            ],
            notesPlain: 'work account',
            passwordHistory: [{ value: 'old', time: 1 }],
          },
          files: [{ fileName: 'recovery.pdf' }, { fileName: '' }, null],
        },
      ],
      'Private',
    );
    expect(parseOnePasswordExport(bytes)).toEqual({
      items: [
        {
          title: 'GitHub',
          template: 'login',
          fields: [
            { key: 'Username', value: 'alice', role: 'username' },
            { key: 'Password', value: 'secret', role: 'password', hidden: true },
            { key: 'Color', value: 'blue' },
            { key: 'Other', value: 'pw2', hidden: true },
            { key: 'URL', value: 'https://github.com', role: 'url' },
            { key: 'URL', value: 'https://gist.github.com' },
            { key: 'one-time password', value: 'otpauth://totp/GitHub:alice?secret=JBSW' },
            { key: 'Answer', value: 'maiden name', hidden: true },
            { key: 'Recovery code', value: 'R-1' },
          ],
          notes: 'work account',
          folder: ['Private'],
          tags: ['work'],
          attachments: ['recovery.pdf'],
        },
      ],
      skipped: 0,
    });
  });

  it('reads a login field still written as a value object, and an item with nothing', () => {
    expect(
      one({
        categoryUuid: '001',
        details: { loginFields: [{ designation: 'username', value: { string: 'bob' } }] },
      })?.fields,
    ).toEqual([{ key: 'Username', value: 'bob', role: 'username' }]);
    expect(one({ categoryUuid: '001' })).toEqual({ title: '', template: 'login', fields: [] });
  });

  it('reads a password item as a login with no username', () => {
    expect(
      one({ categoryUuid: '005', overview: { title: 'PIN' }, details: { password: 'hunter2' } }),
    ).toEqual({
      title: 'PIN',
      template: 'login',
      fields: [{ key: 'Password', value: 'hunter2', role: 'password' }],
    });
  });

  it('reads a card, its month-year expiry as YYYY-MM', () => {
    expect(
      one({
        categoryUuid: '002',
        overview: { title: 'Visa', url: 'https://bank.example' },
        details: section(
          { title: 'cardholder name', id: 'cardholder', value: { string: 'A. Person' } },
          { title: 'type', id: 'type', value: { creditCardType: 'visa' } },
          { title: 'number', id: 'ccnum', value: { creditCardNumber: '4111111111111111' } },
          { title: 'verification number', id: 'cvv', value: { concealed: '123' } },
          { title: 'expiry date', id: 'expiry', value: { monthYear: 202712 } },
          { title: 'valid from', id: 'validFrom', value: { monthYear: 2001 } },
          { title: 'PIN', id: 'pin', value: { concealed: '9999' } },
        ),
      })?.fields,
    ).toEqual([
      { key: 'URL', value: 'https://bank.example' },
      { key: 'cardholder name', value: 'A. Person', role: 'cardholder' },
      { key: 'type', value: 'visa' },
      { key: 'number', value: '4111111111111111', role: 'number' },
      { key: 'verification number', value: '123', role: 'cvv', hidden: true },
      { key: 'expiry date', value: '2027-12', role: 'expiry' },
      { key: 'valid from', value: '2001' },
      { key: 'PIN', value: '9999', role: 'pin', hidden: true },
    ]);
  });

  it('reads a secure note, its text as notes', () => {
    expect(
      one({ categoryUuid: '003', overview: { title: 'Note' }, details: { notesPlain: 'body' } }),
    ).toEqual({ title: 'Note', template: 'secure-note', fields: [], notes: 'body' });
  });

  it('reads an identity: its address on one line, dates as YYYY-MM-DD, emails by address', () => {
    expect(
      one({
        categoryUuid: '004',
        overview: { title: 'Me' },
        details: section(
          { title: 'first name', id: 'firstname', value: { string: 'Alice' } },
          { title: 'last name', id: 'lastname', value: { string: 'Smith' } },
          { title: 'birth date', id: 'birthdate', value: { date: 631152000 } },
          { title: 'odd date', id: 'odd', value: { date: 1e20 } },
          {
            title: 'email',
            id: 'email',
            value: { email: { email_address: 'a@b.com', provider: null } },
          },
          { title: 'default phone', id: 'defphone', value: { phone: '+1 555' } },
          { title: 'cell', id: 'cellphone', value: { phone: '+1 666' } },
          {
            title: 'address',
            id: 'address',
            value: {
              address: { street: '1 Main', city: 'NYC', state: '', zip: '1', country: 'us' },
            },
          },
          { title: 'gender', id: 'sex', value: { gender: null, menu: 'female' } },
          { title: 'unknown', id: 'u', value: { other: { x: 1 } } },
          { title: 'blank', id: 'b', value: {} },
        ),
      })?.fields,
    ).toEqual([
      { key: 'first name', value: 'Alice', role: 'firstName' },
      { key: 'last name', value: 'Smith', role: 'lastName' },
      { key: 'birth date', value: '1990-01-01', role: 'birthDate' },
      { key: 'odd date', value: '100000000000000000000' },
      { key: 'email', value: 'a@b.com', role: 'email' },
      { key: 'default phone', value: '+1 555', role: 'phone' },
      { key: 'cell', value: '+1 666' },
      { key: 'address', value: '1 Main, NYC, 1, us', role: 'address' },
      { key: 'gender', value: 'female' },
    ]);
  });

  it('reads an SSH key and an API credential as developer credentials', () => {
    expect(
      one({
        categoryUuid: '114',
        overview: { title: 'Key' },
        details: section(
          {
            title: 'private key',
            id: 'private_key',
            value: { sshKey: { privateKey: 'PRIV', metadata: { publicKey: 'ssh-ed25519 A' } } },
          },
          { title: 'key type', id: 'key_type', value: { string: 'ed25519' } },
        ),
      }),
    ).toEqual({
      title: 'Key',
      template: 'developer-credential',
      fields: [
        { key: 'private key', value: 'PRIV', role: 'secret' },
        { key: 'key type', value: 'ed25519' },
      ],
    });
    expect(
      one({
        categoryUuid: '112',
        details: section(
          { title: 'credential', id: 'credential', value: { concealed: 'ghp_x' } },
          { title: 'hostname', id: 'hostname', value: { string: 'api.github.com' } },
        ),
      })?.fields,
    ).toEqual([
      { key: 'credential', value: 'ghp_x', role: 'secret', hidden: true },
      { key: 'hostname', value: 'api.github.com' },
    ]);
  });

  it('reads a passport, driver license or SSN as a Document of that kind (D242)', () => {
    expect(
      one({
        categoryUuid: '106',
        overview: { title: 'Passport' },
        details: section(
          { title: 'number', id: 'number', value: { string: 'P1' } },
          { title: 'full name', id: 'fullname', value: { string: 'Alice' } },
          { title: 'issuing authority', id: 'issuing_authority', value: { string: 'USA' } },
          { title: 'issued on', id: 'issue_date', value: { date: 1577836800 } },
          { title: 'expiry date', id: 'expiry_date', value: { date: 1893456000 } },
          { title: 'sex', id: 'sex', value: { string: 'F' } },
        ),
      }),
    ).toEqual({
      title: 'Passport',
      template: 'document',
      fields: [
        { key: 'Document type', value: 'Passport', role: 'documentType' },
        { key: 'number', value: 'P1', role: 'number' },
        { key: 'full name', value: 'Alice', role: 'fullName' },
        { key: 'issuing authority', value: 'USA', role: 'issuer' },
        { key: 'issued on', value: '2020-01-01', role: 'issueDate' },
        { key: 'expiry date', value: '2030-01-01', role: 'expiryDate' },
        { key: 'sex', value: 'F' },
      ],
    });
    expect(
      one({
        categoryUuid: '108',
        details: section({ title: 'name', id: 'name', value: { string: 'Bob' } }),
      })?.fields,
    ).toEqual([
      { key: 'Document type', value: 'Social Security Number', role: 'documentType' },
      { key: 'name', value: 'Bob', role: 'fullName' },
    ]);
    expect(one({ categoryUuid: '103' })?.fields).toEqual([
      { key: 'Document type', value: "Driver's License", role: 'documentType' },
    ]);
  });

  it('keeps any other category under its name, a document with its file as attachment', () => {
    expect(
      one({
        categoryUuid: '101',
        overview: { title: 'Chase' },
        details: section({ title: 'account number', id: 'accountNo', value: { string: '12' } }),
      }),
    ).toEqual({
      title: 'Chase',
      category: 'Bank Account',
      fields: [{ key: 'account number', value: '12' }],
    });
    expect(
      one({
        categoryUuid: '115',
        overview: { title: 'Scan' },
        details: { documentAttributes: { fileName: 'scan.pdf', documentId: 'd' } },
      }),
    ).toEqual({ title: 'Scan', category: 'Document', fields: [], attachments: ['scan.pdf'] });
    expect(one({ categoryUuid: '999' })).toEqual({
      title: '',
      category: '1Password category 999',
      fields: [],
    });
    expect(one({})).toEqual({ title: '', category: '1Password item', fields: [] });
  });

  it('reads every account and vault, and skips and counts an item that is not an object', () => {
    const bytes = pux({
      accounts: [
        { vaults: [{ attrs: { name: 'A' }, items: [{ categoryUuid: '003' }, null] }] },
        { vaults: [{ items: ['x', { categoryUuid: '003' }] }, { items: 'x' }, null] },
        { vaults: 'x' },
        null,
      ],
    });
    expect(parseOnePasswordExport(bytes)).toEqual({
      items: [
        { title: '', template: 'secure-note', fields: [], folder: ['A'] },
        { title: '', template: 'secure-note', fields: [] },
      ],
      skipped: 2,
    });
  });

  it('refuses an archive beyond the entry cap (D130)', () => {
    const files = Object.fromEntries(
      Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => [`f${String(i)}`, new Uint8Array()]),
    );
    refused(zipSync(files), 'too-large');
  });

  it('refuses a file that is not a 1Password export', () => {
    refused(zipSync({ 'export.attributes': strToU8('{}') }), 'not-this-format');
    refused(zipSync({ 'export.data': strToU8('not json') }), 'not-this-format');
    refused(pux({ accounts: 'x' }), 'not-this-format');
    refused(pux(null), 'not-this-format');
    refused(strToU8('{"accounts":[]}'), 'not-this-format');
  });

  it('wipes every entry of a file it refuses', () => {
    refused(
      zipSync({ 'export.data': strToU8('{"accounts":1}'), 'files/d__a.txt': strToU8('a') }),
      'not-this-format',
    );
    expect([...zipped.entries.values()].every((c) => c.every((b) => b === 0))).toBe(true);
  });
});

describe('1Password files (D321, D325)', () => {
  const document = (title: string, documentId: string, fileName: string) => ({
    categoryUuid: '006',
    overview: { title },
    details: { documentAttributes: { fileName, documentId, decryptedSize: 1 } },
  });
  const attached = (title: string, ...files: [documentId: string, fileName: string][]) => ({
    categoryUuid: '001',
    overview: { title },
    details: section(
      { title: 'note', id: 'n', value: { string: 'kept' } },
      ...files.map(([documentId, fileName]) => ({
        title: '',
        id: documentId,
        value: { file: { fileName, documentId, decryptedSize: 1 } },
      })),
    ),
  });
  const zip = (items: unknown[], files: Record<string, string>) =>
    zipSync({
      'export.attributes': strToU8('{}'),
      'export.data': strToU8(
        JSON.stringify({ accounts: [{ vaults: [{ attrs: { name: 'Personal' }, items }] }] }),
      ),
      'files/': new Uint8Array(0),
      ...Object.fromEntries(Object.entries(files).map(([path, t]) => [path, strToU8(t)])),
    });
  const read = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const held = (items: unknown[], files: Record<string, string>) => {
    const parse = parseOnePasswordExport(zip(items, files));
    return {
      files: parse.items.map((i) => (i.files ?? []).map((f) => `${f.name}=${read(f.bytes)}`)),
      attachments: parse.items.map((i) => i.attachments ?? []),
      unlinked: parse.unlinked ?? [],
    };
  };

  it('gives a Document its file and an item each file field’s, by documentId and two _', () => {
    expect(
      parseOnePasswordExport(zip([document('Doc', 'pq', 'doc.txt')], {})).items[0],
    ).toMatchObject({ title: 'Doc', category: 'Document', fields: [] });
    expect(
      held(
        [
          document('Doc', 'pq', 'doc.txt'),
          attached('Login', ['3r', 'attach.txt'], ['tk', 'relatório final.txt']),
        ],
        {
          'files/pq__doc.txt': 'd',
          'files/3r__attach.txt': 'a',
          'files/tk__relatório final.txt': 'r',
        },
      ),
    ).toEqual({
      files: [['doc.txt=d'], ['attach.txt=a', 'relatório final.txt=r']],
      attachments: [[], []],
      unlinked: [],
    });
  });

  it('keeps the item’s other fields beside its files', () => {
    const parse = parseOnePasswordExport(
      zip([attached('Login', ['3r', 'a.txt'])], { 'files/3r__a.txt': 'a' }),
    );
    expect(parse.items[0]).toMatchObject({
      title: 'Login',
      template: 'login',
      fields: [{ key: 'note', value: 'kept' }],
      folder: ['Personal'],
    });
  });

  it('names in the item a file it cites that the zip does not hold, or holds under another name', () => {
    expect(
      held(
        [
          document('Doc', 'pq', 'doc.txt'),
          attached('Login', ['3r', 'a.txt'], ['', 'b.txt']),
          document('Three', 'xx', 'x.txt'),
        ],
        {
          'files/pq___doc.txt': 'three underscores',
          'files/3r__A.txt': 'case',
          'files/__b.txt': 'no id',
        },
      ),
    ).toEqual({
      files: [[], [], []],
      attachments: [['doc.txt'], ['a.txt', 'b.txt'], ['x.txt']],
      unlinked: ['files/pq___doc.txt', 'files/3r__A.txt', 'files/__b.txt'],
    });
  });

  it('refuses as too-large a file cited by so many items that their copies pass 100 MB (D332)', () => {
    const big = new Uint8Array(10 * 1024 * 1024);
    const items = (n: number) =>
      Array.from({ length: n }, (_, i) => attached(String(i), ['id', 'big.bin']));
    const archive = (n: number) =>
      zipSync({
        'export.attributes': strToU8('{}'),
        'export.data': strToU8(
          JSON.stringify({ accounts: [{ attrs: {}, vaults: [{ attrs: {}, items: items(n) }] }] }),
        ),
        'files/id__big.bin': big,
      });
    refused(archive(11), 'too-large');
    expect([...zipped.entries.values()].every((c) => c.every((x) => x === 0))).toBe(true);
    expect(parseOnePasswordExport(archive(10)).items).toHaveLength(10);
  });

  it('gives each item its own copy of a file two items cite', () => {
    const parse = parseOnePasswordExport(
      zip([attached('One', ['id', 'f.txt']), attached('Two', ['id', 'f.txt'])], {
        'files/id__f.txt': 'f',
      }),
    );
    const [one, two] = parse.items.map((i) => i.files?.[0]?.bytes);
    one?.fill(0);
    expect(two && read(two)).toBe('f');
    expect(parse.unlinked).toBeUndefined();
  });

  it('names every file of files/ that no item cites, and wipes every entry', () => {
    const parse = parseOnePasswordExport(
      zip([document('Doc', 'pq', 'doc.txt')], {
        'files/pq__doc.txt': 'd',
        'files/icon__icon.png': 'i',
        'files/deep/x__y.txt': 'y',
        'outside.txt': 'o',
      }),
    );
    expect(parse.unlinked).toEqual(['files/icon__icon.png', 'files/deep/x__y.txt']);
    expect(read(parse.items[0]?.files?.[0]?.bytes ?? new Uint8Array())).toBe('d');
    expect([...zipped.entries.values()].every((c) => c.every((b) => b === 0))).toBe(true);
  });

  it('takes a file only from a Document or a file field, and only with a name', () => {
    expect(
      held(
        [
          {
            categoryUuid: '001',
            details: {
              documentAttributes: { documentId: 'n' },
              sections: [
                { fields: [{ value: { string: 'files/s__s.txt' } }, { value: { file: null } }] },
              ],
            },
          },
        ],
        { 'files/n__': 'x', 'files/s__s.txt': 's' },
      ),
    ).toEqual({
      files: [[]],
      attachments: [[]],
      unlinked: ['files/n__', 'files/s__s.txt'],
    });
  });
});
