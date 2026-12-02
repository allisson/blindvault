import { blobLength, initCrypto, openBlob } from '@blindvault/crypto';
import type { AttachmentValue, PasskeyValue } from '@blindvault/vault';
import { beforeAll, describe, expect, it } from 'vitest';

import BITWARDEN_ZIP from '../../../../tests/fixtures/imports/bitwarden/vaultwarden-web-2026.10.1.zip?inline';

import {
  IMPORT_SOURCES,
  type ImportSource,
  MAX_IMPORT_SIZE,
  importBlobLength,
  readImport,
  wipeImport,
} from './import';

beforeAll(initCrypto);

/** Bitwarden's real zip with attachments (tests/fixtures/imports/bitwarden, D322). */
function realZip(): Uint8Array {
  const base64 = BITWARDEN_ZIP.slice(BITWARDEN_ZIP.indexOf(',') + 1);
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

const bytes = (s: string) => new TextEncoder().encode(s);
const BITWARDEN = JSON.stringify({
  encrypted: false,
  folders: [{ id: 'f', name: 'Work' }],
  items: [{ id: '1', type: 1, name: 'Google', folderId: 'f', login: { password: 'p' } }],
});
/** An encrypted BlindPass export, a source no longer read (D328). */
const SEALED = JSON.stringify({
  version: 1,
  type: 'blindpass-export-encrypted',
  kekSalt: 'ht1882pF5SjMHIB35iyfRQ==',
  nonce: 'gdGrmt11vJbaivGpiOyIxzpRmwwXYYmj',
  ciphertext: 'n0zlPO3ut0kIp0d1Sdmopx9pkT1HXkk/PF+kT/IDwqwnBw7hKEH1qYifO0+XxEVQ',
});

describe('import file (overview §15, D123, D130, D146)', () => {
  it('parses and maps the file of the source named, with its preview counts', async () => {
    const read = await readImport('bitwarden', bytes(BITWARDEN));
    expect(read).toMatchObject({ kind: 'ok', mapped: { skipped: 0, attachments: 0, notes: 0 } });
    if (read.kind !== 'ok') throw new Error(read.kind);
    expect(read.mapped.items.map((i) => [i.item.title, i.folder])).toEqual([['Google', ['Work']]]);
    const csv = await readImport('chrome', bytes('name,url,username,password\nA,,u,p'));
    expect(csv).toMatchObject({ kind: 'ok', mapped: { items: [{ item: { title: 'A' } }] } });
  });

  it('reads Bitwarden’s real zip: its attachments sealed, the ambiguous ones named (D321, D322)', async () => {
    const read = await readImport('bitwarden', realZip());
    if (read.kind !== 'ok') throw new Error(read.kind);
    const { mapped } = read;
    expect(mapped).toMatchObject({
      attachments: 3,
      lostAttachments: { missing: 0, size: 0, ambiguous: 2 },
      unlinked: ['attachments/Twin/twin.txt', 'attachments/Twin_1/twin.txt'],
      passkeys: 1,
    });
    const files = mapped.items.flatMap(({ item }) =>
      item.fields.flatMap((f) =>
        f.type === 'attachment' ? [[item.title, (f.value as AttachmentValue).name]] : [],
      ),
    );
    expect(files.sort()).toEqual([
      ['Bank: A/B', 'scan.png'],
      ['Bank: A/B', 'statement.txt'],
      ['webauthn.io', 'passkey-readme.txt'],
    ]);
    const sizes = mapped.items.flatMap(({ item }) =>
      item.fields.flatMap((f) =>
        f.type === 'attachment' ? [(f.value as AttachmentValue).size] : [],
      ),
    );
    expect(importBlobLength(mapped)).toBe(sizes.reduce((n, s) => n + blobLength(s), 0));
    const bank = mapped.items.find((i) => i.item.title === 'Bank: A/B');
    const statement = bank?.item.fields.find(
      (f) => f.type === 'attachment' && (f.value as AttachmentValue).name === 'statement.txt',
    )?.value as AttachmentValue;
    const blob = bank?.blobs?.find((b) => b.blobId.every((v, j) => v === statement.blobId[j]));
    if (!blob) throw new Error('no blob');
    expect(new TextDecoder().decode(openBlob(statement.key, statement.size, blob.blob))).toMatch(
      /\S/,
    );
  });

  it('wipes every attachment and passkey key of a mapped import', async () => {
    const read = await readImport('bitwarden', realZip());
    if (read.kind !== 'ok') throw new Error(read.kind);
    wipeImport(read.mapped);
    const keys = read.mapped.items.flatMap(({ item }) =>
      item.fields.flatMap((f) =>
        f.type === 'attachment'
          ? [(f.value as AttachmentValue).key]
          : f.type === 'passkey'
            ? [(f.value as PasskeyValue).privateKey]
            : [],
      ),
    );
    expect(keys).toHaveLength(4);
    for (const key of keys) expect(key.every((b) => b === 0)).toBe(true);
  });

  it('wipes the bytes of the file once read, whatever the outcome (D332)', async () => {
    const ok = bytes(BITWARDEN);
    expect(await readImport('bitwarden', ok)).toMatchObject({ kind: 'ok' });
    expect(ok.every((b) => b === 0)).toBe(true);
    const zip = realZip();
    expect(await readImport('bitwarden', zip)).toMatchObject({ kind: 'ok' });
    expect(zip.every((b) => b === 0)).toBe(true);
    const wrong = bytes('not a csv of any source');
    expect(await readImport('bitwarden', wrong)).toMatchObject({ kind: 'rejected' });
    expect(wrong.every((b) => b === 0)).toBe(true);
  });

  it('maps a title ending in U+0085, which once escaped as an encoding error (D332)', async () => {
    const json = JSON.stringify({
      encrypted: false,
      items: [{ id: '1', type: 1, name: 'Bank\u0085', login: { password: 'p' } }],
    });
    const read = await readImport('bitwarden', bytes(json));
    expect(read).toMatchObject({ kind: 'ok', mapped: { items: [{ item: { title: 'Bank' } }] } });
  });

  it('rejects a file above 100 MB before parsing, and a file of another format or encoding', async () => {
    const big = new Uint8Array(MAX_IMPORT_SIZE + 1);
    for (const source of Object.keys(IMPORT_SOURCES) as ImportSource[]) {
      expect(await readImport(source, big)).toEqual({
        kind: 'rejected',
        reason: 'too-large',
      });
      expect(await readImport(source, new Uint8Array([0xff, 0xfe, 0x00]))).toMatchObject({
        kind: 'rejected',
      });
    }
    const latin1 = new Uint8Array([
      ...bytes('name,url,username,password\nA'),
      0xe9,
      ...bytes(',,u,p'),
    ]);
    expect(await readImport('chrome', latin1)).toEqual({
      kind: 'rejected',
      reason: 'not-this-format',
    });
    expect(await readImport('bitwarden', bytes('[1]'))).toEqual({
      kind: 'rejected',
      reason: 'not-this-format',
    });
    expect(await readImport('protonpass', bytes('{}'))).toEqual({
      kind: 'rejected',
      reason: 'not-this-format',
    });
  });

  it('rejects an encrypted Bitwarden or Proton Pass export with its own reason (D146)', async () => {
    const encrypted = () => bytes(JSON.stringify({ encrypted: true, items: [] }));
    for (const source of ['bitwarden', 'protonpass'] as const) {
      expect(await readImport(source, encrypted())).toEqual({
        kind: 'rejected',
        reason: 'encrypted-export',
      });
    }
  });

  it('has no BlindPass source, and reads a .blindpass export under no other (D328)', async () => {
    expect(Object.keys(IMPORT_SOURCES)).not.toContain('blindpass');
    for (const source of Object.keys(IMPORT_SOURCES) as ImportSource[]) {
      expect(await readImport(source, bytes(SEALED))).toMatchObject({ kind: 'rejected' });
    }
  });
});
