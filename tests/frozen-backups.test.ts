// Backups exported by published builds, frozen (backup-format.md §9, D310, review RC-01): each file
// in tests/fixtures/backups restores with its Recovery Phrase and with its export password, onto an
// empty installation, to the vault its manifest summarizes. The vectors of backup-v1.json and
// backup-v2.json are rewritten by the generator and follow the current spec; these files never
// change, so a change made at once to the spec, the generator and the code cannot pass by them.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

import {
  type ValidatedBackup,
  parseBackup,
  restoreWithPassword,
  restoreWithPhrase,
} from '@blindvault/backup';
import {
  Keyring,
  MEMLIMIT,
  derivePrfKek,
  generateRecoveryPhrase,
  initCrypto,
  normalizePassword,
} from '@blindvault/crypto';
import { inProcessKdfPort } from '@blindvault/crypto/testing';
import { VaultDatabase } from '@blindvault/storage';
import { type Field, type Item, VaultSession } from '@blindvault/vault';
import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, describe, expect, it } from 'vitest';

const DIR = new URL('./fixtures/backups/', import.meta.url);

interface Manifest {
  readonly build: string;
  readonly phrase: string;
  readonly exportPassword: string;
  readonly summary?: unknown;
}

/**
 * Every frozen file and its SHA-256, pinned here (D335): a file replaced, removed or added without
 * this list changing fails, and an empty directory restores nothing silently.
 */
const FROZEN: Readonly<Record<string, string>> = {
  'v1.0.0-rc.4': 'e6c30881703b8bd9732e9a1018cf6d5483a5c9cba2e60441046c3a867fa4afae',
  'v1.0.0-rc.12': '1ebe8a5f403e534ded3a1a3b733682c0912d92e62f7ff0ab0b68ee71dfb1f375',
  'v1.0.0': 'f53bacb827a09a71fcc9ee39b591e3587e76bd9484a9816fd5692faaa798aa1c',
};

const fixtures = Object.keys(FROZEN).sort();

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/**
 * A field's value as a manifest holds it: text as is; an attachment opened, by its SHA-256; a
 * passkey by its public parts and the SHA-256 of its private key; other bytes in hex.
 */
async function fieldValue(session: VaultSession, field: Field): Promise<unknown> {
  const { value } = field;
  if (typeof value === 'string') return value;
  if ('blobId' in value) {
    const plaintext = await session.openAttachment(value);
    return {
      name: value.name,
      size: value.size,
      mediaType: value.mediaType,
      sha256: plaintext === undefined ? null : sha256(plaintext),
    };
  }
  if ('privateKey' in value) {
    return {
      rpId: value.rpId,
      userName: value.userName ?? null,
      userHandle: hex(value.userHandle),
      credentialId: hex(value.credentialId),
      privateKeySha256: sha256(value.privateKey),
      createdAt: Number(value.createdAt),
    };
  }
  return JSON.parse(
    JSON.stringify(value, (_key, v: unknown) =>
      v instanceof Uint8Array ? hex(v) : typeof v === 'bigint' ? Number(v) : v,
    ),
  ) as unknown;
}

/** An item's title, tags, notes and field values, as a manifest holds them. */
async function itemValues(session: VaultSession, item: Item | undefined) {
  if (!item) return null;
  return {
    title: item.title,
    tags: [...item.tags],
    notes: item.notes ?? null,
    fields: await Promise.all(
      item.fields.map(async (f) => ({
        type: f.type,
        label: f.label ?? null,
        role: f.role ?? null,
        value: await fieldValue(session, f),
      })),
    ),
  };
}

/** A backup restored onto an empty installation, through IndexedDB, its Master Key under a fixed KEK. */
async function restored(contents: ValidatedBackup) {
  const keyring = new Keyring();
  const authenticatorData = new Uint8Array(37);
  authenticatorData[32] = 0x05;
  const kek = () =>
    derivePrfKek(keyring, { authenticatorData, prfOutput: new Uint8Array(32).fill(1) });
  const db = await VaultDatabase.open(contents.vaultId, new IDBFactory());
  const session = await VaultSession.restore({
    store: {
      records: () => db.records(),
      record: (key) => db.record(key),
      blobIds: () => db.blobIds(),
      deleteBlobs: (ids) => db.deleteBlobs(ids),
      blob: (id) => db.blob(id),
      putBlob: (b) => db.putBlob(b),
      commit: (c) => db.commit(c),
    },
    keyring,
    kek: kek(),
    salt: new Uint8Array(16).fill(9),
    kdfParams: { opslimit: 2, memlimit: MEMLIMIT },
    backup: contents,
    now: () => contents.exportedAt,
  });
  return { session, db, kek };
}

/**
 * What a vault restored onto an empty installation, through IndexedDB, holds, by what a user sees of
 * it: comparable with a manifest.
 */
async function summary(contents: ValidatedBackup) {
  const { session, db } = await restored(contents);
  try {
    const restored = await session.restoreBlobs(contents);
    const items = await Promise.all(
      session.items().map(async (v) => {
        const versions = await session.versions(v.id);
        return {
          title: v.item?.title ?? null,
          templateId: v.item?.templateId ?? null,
          inTrash: v.inTrash,
          fields: (v.item?.fields ?? []).map((f) => f.type),
          versions: versions.length,
          // Added by D335: the values, which the fields above leave unread.
          values: await itemValues(session, v.item),
          history: await Promise.all(versions.map((h) => itemValues(session, h.item))),
        };
      }),
    );
    return {
      items: items.sort((a, b) => String(a.title).localeCompare(String(b.title))),
      folders: session
        .folders()
        .map((f) => f.name)
        .sort(),
      devices: session.devices().length,
      records: contents.records.length,
      blobs: contents.blobIds.length,
      missing: restored.missing.length,
    };
  } finally {
    session.lock();
    db.close();
  }
}

beforeAll(initCrypto);

describe('backups exported by published builds (D310)', () => {
  it('holds exactly the pinned files, each unchanged, each with its manifest (D335)', () => {
    const named = (extension: string) =>
      readdirSync(DIR)
        .filter((f) => f.endsWith(extension))
        .map((f) => f.slice(0, -extension.length))
        .sort();
    expect(fixtures.length).toBeGreaterThan(0);
    expect(named('.bvault')).toEqual(fixtures);
    expect(named('.json')).toEqual(fixtures);
    for (const name of fixtures) {
      expect(sha256(readFileSync(new URL(`${name}.bvault`, DIR)))).toBe(FROZEN[name]);
    }
  });

  it.each(fixtures)(
    'restores %s with its phrase and its password, as the manifest says',
    async (name) => {
      const file = new Uint8Array(readFileSync(new URL(`${name}.bvault`, DIR)));
      const manifest = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8')) as Manifest;
      expect(manifest.build).toBe(name);
      const byPhrase = await summary(
        await restoreWithPhrase(new Keyring(), await parseBackup(file), manifest.phrase),
      );
      const byPassword = await summary(
        await restoreWithPassword(
          new Keyring(),
          inProcessKdfPort(),
          await parseBackup(file),
          normalizePassword(manifest.exportPassword),
        ),
      );
      expect(byPassword).toEqual(byPhrase);
      if (manifest.summary === undefined) {
        throw new Error(
          `${name}.json has no summary; check this one and add it:\n${JSON.stringify(byPhrase, null, 2)}`,
        );
      }
      expect(byPhrase).toEqual(manifest.summary);
    },
    120_000,
  );
});

describe('a backup exported by the first published build of D337 (D337)', () => {
  it('is a version-3 file whose recovery keyslot is X-Wing, and keeps it after a restore', async () => {
    const name = 'v1.0.0-rc.12';
    const file = new Uint8Array(readFileSync(new URL(`${name}.bvault`, DIR)));
    const manifest = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8')) as Manifest;
    const parsed = await parseBackup(file);
    expect(parsed.version).toBe(3);
    const [recovery, password] = parsed.header.keyslots;
    expect(recovery.kind).toBe('xwing');
    expect(password?.type).toBe('password');
    const { session, db, kek } = await restored(
      await restoreWithPhrase(new Keyring(), parsed, manifest.phrase),
    );
    try {
      expect(session.recovery?.keyslot.kind).toBe('xwing');
      expect(session.checkRecoveryPhrase(manifest.phrase)).toBe('opens');
      const again = await session.exportBackup({ kek: kek(), method: 'password' });
      expect(again.recoveryKeyslot).toBe('xwing');
      await restoreWithPhrase(
        new Keyring(),
        await parseBackup(concat(again.parts)),
        manifest.phrase,
      );
    } finally {
      session.lock();
      db.close();
    }
  }, 120_000);
});

describe('a vault from before D337, restored from a frozen backup (D337)', () => {
  it('keeps its X25519 keyslot until the phrase is regenerated, then exports an X-Wing one', async () => {
    const name = 'v1.0.0-rc.4';
    const file = new Uint8Array(readFileSync(new URL(`${name}.bvault`, DIR)));
    const manifest = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8')) as Manifest;
    const { session, db, kek } = await restored(
      await restoreWithPhrase(new Keyring(), await parseBackup(file), manifest.phrase),
    );
    try {
      expect(session.recovery?.keyslot.kind).toBe('x25519');
      expect(session.checkRecoveryPhrase(manifest.phrase)).toBe('opens');

      // An export for this envelope writes an X25519 keyslot in a version-3 file, and says so.
      const before = await session.exportBackup({ kek: kek(), method: 'password' });
      expect(before.recoveryKeyslot).toBe('x25519');
      const reopened = await parseBackup(concat(before.parts));
      expect(reopened.version).toBe(3);
      expect(reopened.header.keyslots[0].kind).toBe('x25519');
      await restoreWithPhrase(new Keyring(), reopened, manifest.phrase);

      // Regeneration writes an X-Wing key; the next export is X-Wing, for the new phrase only.
      const keyring = new Keyring();
      const phrase = generateRecoveryPhrase(keyring);
      await session.regenerateRecoveryPhrase({
        kek: kek(),
        method: 'password',
        entropy: phrase.entropy,
      });
      expect(session.recovery?.keyslot.kind).toBe('xwing');
      expect(session.checkRecoveryPhrase(phrase.words)).toBe('opens');
      const after = await session.exportBackup({ kek: kek(), method: 'password' });
      expect(after.recoveryKeyslot).toBe('xwing');
      const regenerated = await parseBackup(concat(after.parts));
      expect(regenerated.header.keyslots[0].kind).toBe('xwing');
      await restoreWithPhrase(new Keyring(), regenerated, phrase.words);
      await expect(
        restoreWithPhrase(new Keyring(), regenerated, manifest.phrase),
      ).rejects.toMatchObject({ reason: 'wrong-secret' });
    } finally {
      session.lock();
      db.close();
    }
  }, 120_000);
});

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
