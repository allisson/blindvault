// Gate D (Phase 5): a sync end to end over the in-memory transport, through the real `Noise_XKpsk3`
// handshake, the summaries, the selection of §8 and the transfer of §9, with both vaults in
// IndexedDB (sync-protocol.md §1, §7 to §9, D6, D56, D222, D223). The app wires sync to the vault
// the same way, with the checks of §6 and `committed` around it.

import { BackupRejectedError, parseBackup, restoreWithPhrase } from '@blindvault/backup';
import {
  type CborMap,
  Keyring,
  MEMLIMIT,
  RECORD_FORMAT_VERSION,
  RecordType,
  type SymmetricKey,
  decodeCbor,
  decodeEnvelope,
  deriveMasterSubkeys,
  derivePrfKek,
  encodeCbor,
  exportTransferKey,
  generateDeviceIdentity,
  generateRecoveryPhrase,
  initCrypto,
  sealRecord,
  verifyRecord,
} from '@blindvault/crypto';
import { VaultDatabase } from '@blindvault/storage';
import {
  type Direction,
  type LiveSession,
  type MemoryPair,
  type Reconnection,
  type ReconnectionKeys,
  type SealedReconnection,
  SyncSession,
  type Transport,
  exchange,
  liveSession,
  memoryDelivery,
  memoryPair,
  receiveReconnection,
  sealReconnection,
  syncHandshake,
} from '@blindvault/sync';
import {
  HISTORY_LIMIT,
  type ItemInput,
  MAINTENANCE_INTERVAL_MS,
  PURGE_DELAY_MS,
  type RecordStore,
  type RejectedRecord,
  type SyncResult,
  SyncRefusedError,
  VaultSession,
  deviceToCbor,
  parseLocalConfig,
} from '@blindvault/vault';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { joined } from './backup-file';

/** The seed of every X-Wing key pair the handshakes draw, to look for on the link (CRYPTO-INV-031). */
const xwingSeeds: Uint8Array[] = [];
// The handshake draws its X-Wing key pair here; the test draws the seed itself, through the public
// API, so it knows the secret key the pair holds. The pair is the one libsodium would give for it.
vi.mock('../packages/crypto/src/xwing', async (actual) => {
  const xwing = await actual<typeof import('../packages/crypto/src/xwing')>();
  // Not through @blindvault/crypto, which imports this module.
  const { randomBytes } = await import('../packages/crypto/src/sodium');
  return {
    ...xwing,
    generateXWingKeyPair: (keyring: Keyring) => {
      const seed = randomBytes(32);
      xwingSeeds.push(seed.slice());
      const pair = xwing.xwingKeyPairFromSeed(keyring, seed);
      seed.fill(0);
      return pair;
    },
  };
});
import { attachment, vaultBlobs } from './blobs';

beforeAll(initCrypto);

const T0 = 1_760_000_000_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const PARAMS = { opslimit: 2, memlimit: MEMLIMIT };

/** A reproducible KEK: a PRF KEK of a fixed output, standing in for Argon2id here. */
function kek(keyring: Keyring, seed: number): SymmetricKey {
  const authenticatorData = new Uint8Array(37);
  authenticatorData[32] = 0x05;
  return derivePrfKek(keyring, { authenticatorData, prfOutput: new Uint8Array(32).fill(seed) });
}

function login(title: string): ItemInput {
  return {
    templateId: 'login',
    templateVersion: 1,
    title,
    fields: [{ type: 'secret', role: 'password', value: 'hunter2-very-secret' }],
    tags: [],
  };
}

const sessions: VaultSession[] = [];
const opened: VaultDatabase[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const s of sessions.splice(0)) s.lock();
  for (const d of opened.splice(0)) d.close();
});

/** A store that opens the vault's database at its first commit, as the app does. */
function lazyStore(factory: IDBFactory): RecordStore {
  let db: VaultDatabase | undefined;
  return {
    records: () => (db ? db.records() : Promise.resolve([])),
    record: (key) => (db ? db.record(key) : Promise.resolve(undefined)),
    blobIds: () => (db ? db.blobIds() : Promise.resolve([])),
    deleteBlobs: (ids) => (db ? db.deleteBlobs(ids) : Promise.resolve()),
    blob: (id) => (db ? db.blob(id) : Promise.resolve(undefined)),
    putBlob: (b) => (db ? db.putBlob(b) : Promise.resolve()),
    commit: async (commit) => {
      if (!db) {
        db = await VaultDatabase.open(parseLocalConfig(commit.localConfig).vaultId, factory);
        opened.push(db);
      }
      await db.commit(commit);
    },
  };
}

/**
 * X created the vault with one item; Y restored its backup; both re-admitted: each holds the other.
 * Y's clock runs `clock.y` ms off X's.
 */
async function peers() {
  const clock = { t: T0, y: 0 };
  const now = () => clock.t;
  const keyring = new Keyring();
  const phrase = generateRecoveryPhrase(keyring);
  const x = await VaultSession.create({
    store: lazyStore(new IDBFactory()),
    keyring,
    kek: kek(keyring, 1),
    recoveryEntropy: phrase.entropy,
    salt: new Uint8Array(16).fill(7),
    kdfParams: PARAMS,
    displayName: 'Laptop',
    now,
  });
  sessions.push(x);
  const shared = await x.createItem(login('Shared'));

  const caller = new Keyring();
  const file = await x.exportBackup({ kek: kek(caller, 1), method: 'password' });
  caller.wipeAll();
  const restoring = new Keyring();
  const y = await VaultSession.restore({
    store: lazyStore(new IDBFactory()),
    keyring: restoring,
    kek: kek(restoring, 2),
    salt: new Uint8Array(16).fill(8),
    kdfParams: PARAMS,
    backup: await restoreWithPhrase(restoring, await parseBackup(joined(file)), phrase.words),
    now: () => clock.t + clock.y,
  });
  sessions.push(y);

  const gx = x.openReadmission();
  const gy = y.openReadmission();
  await gx.admit({ own: false, peer: true }, gy.identity.publicKey, 'Phone', 'Laptop');
  await gy.merge(await gx.records(), gx.identity.publicKey);
  await gx.merge(await gy.records(), gy.identity.publicKey);
  return { clock, x, y, shared, words: phrase.words };
}

/**
 * One sync between `x` and `y` through `Noise_XKpsk3`, the summaries and the transfer; `sent` changes
 * what `x` sends, as a newer app would.
 */
async function sync(
  x: VaultSession,
  y: VaultSession,
  sent: (records: Uint8Array[]) => Uint8Array[] = (records) => records,
  link: MemoryPair = memoryPair(),
  messages?: Uint8Array[],
): Promise<[SyncResult, SyncResult]> {
  const gx = x.openSync(y.deviceId);
  const gy = y.openSync(x.deviceId);
  const payload = (fill: number) => ({
    message: new Uint8Array(140).fill(fill),
    fingerprint: new Uint8Array(32).fill(fill + 1),
  });
  const both = { initiator: payload(0x10), responder: payload(0x30) };
  const [hx, hy] = await Promise.all([
    syncHandshake(link.a, {
      role: 'initiator',
      identity: gx.identity,
      peerPublicKey: gx.peerPublicKey,
      syncPskKey: gx.syncPskKey,
      ...both,
    }),
    syncHandshake(link.b, {
      role: 'responder',
      identity: gy.identity,
      peerPublicKey: gy.peerPublicKey,
      syncPskKey: gy.syncPskKey,
      ...both,
    }),
  ]);
  const sx = new SyncSession(messages ? recording(hx.channel, messages) : hx.channel);
  const sy = new SyncSession(messages ? recording(hy.channel, messages) : hy.channel);
  const run = async (session: SyncSession, grant: typeof gx) =>
    exchange(session, {
      summary: await grant.summary(),
      records: async (selected) =>
        grant === gx ? sent(await grant.records(selected)) : grant.records(selected),
      merge: (records) => grant.merge(records),
      retired: () => Promise.reject(new Error('no retirement here')),
    });
  const results = await Promise.all([run(sx, gx), run(sy, gy)]);
  sx.close();
  sy.close();
  return results;
}

/** `channel`, keeping a copy of every message it sends, before the channel encrypts it. */
function recording(channel: Transport, sent: Uint8Array[]): Transport {
  return {
    send: (message) => {
      sent.push(message.slice());
      return channel.send(message);
    },
    receive: () => channel.receive(),
    close: () => {
      channel.close();
    },
    closed: channel.closed,
    authenticated: () => {
      channel.authenticated();
    },
  };
}

/** The summary of every synchronized record, comparable across devices. */
async function held(session: VaultSession): Promise<string[]> {
  const peer = session.devices().find((d) => !same(d.deviceId, session.deviceId));
  if (!peer) throw new Error('no peer');
  return (await session.openSync(peer.deviceId).summary())
    .map((e) =>
      JSON.stringify([
        e.recordType,
        [...e.recordId],
        e.hlc.physicalMs,
        e.hlc.counter,
        [...e.hlc.deviceId],
        e.recordFormatVersion,
        e.deleted,
        e.keyEpoch,
      ]),
    )
    .sort();
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function titleOf(session: VaultSession, id: Uint8Array): string | undefined {
  return session.item(id)?.item?.title;
}

async function history(session: VaultSession, id: Uint8Array): Promise<(string | undefined)[]> {
  return (await session.versions(id)).map((v) => v.item?.title);
}

describe('per-item last-write-wins over a sync (sync-protocol.md §1.2, §1.3, §8, D6, D223)', () => {
  it('keeps the newer of two concurrent edits on both, and the loser in the history of both after one sync', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    clock.t = T0 + 2 * MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    const [rx, ry] = await sync(x, y);
    for (const session of [x, y]) {
      expect(titleOf(session, shared)).toBe('Edited on Phone');
      // The loser and the state both edits started from, each once (D6).
      expect((await history(session, shared)).sort()).toEqual(['Edited on Laptop', 'Shared']);
    }
    expect(rx).toMatchObject({ replaced: 1, rejected: [], droppedLosers: [] });
    expect(ry).toMatchObject({ replaced: 0, rejected: [], droppedLosers: [] });
    // The loser is one record with one versionId on both: the devices hold the same records.
    expect(await held(x)).toEqual(await held(y));
  });

  it('converges the same way whichever device edited last', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    clock.t = T0 + 2 * MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    await sync(y, x);
    for (const session of [x, y]) {
      expect(titleOf(session, shared)).toBe('Edited on Laptop');
      expect((await history(session, shared)).sort()).toEqual(['Edited on Phone', 'Shared']);
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('stores a losing trash as a version of the trashed state, and the newer edit restores the item (D56)', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited, then trashed'));
    await x.trashItem(shared);
    clock.t = T0 + 2 * MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    await sync(x, y);
    for (const session of [x, y]) {
      expect(session.item(shared)).toMatchObject({ inTrash: false });
      expect(titleOf(session, shared)).toBe('Edited on Phone');
      // The edit made before the trash exists nowhere else: both keep it.
      expect(await history(session, shared)).toContain('Edited, then trashed');
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('never lets an older copy win: a newer trash stays in the trash on both (CRYPTO-INV-013)', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    clock.t = T0 + 2 * MINUTE;
    await x.trashItem(shared);
    await sync(x, y);
    for (const session of [x, y]) {
      expect(session.item(shared)).toMatchObject({ inTrash: true });
      expect(await history(session, shared)).toContain('Edited on Phone');
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('changes nothing on a second sync once converged', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    clock.t = T0 + 2 * MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    await sync(x, y);
    const before = await held(x);
    const again = await sync(x, y);
    for (const result of again) {
      expect(result).toMatchObject({ added: 0, replaced: 0, versions: 0, rejected: [] });
    }
    expect(await held(x)).toEqual(before);
    expect(await held(y)).toEqual(before);
  });
});

describe('a purged item over a sync (sync-protocol.md §1.4, D137)', () => {
  it('keeps the versions of a restore from the trash at a device that purged the item', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    await x.trashItem(shared);
    await sync(x, y);
    clock.t = T0 + 29 * DAY;
    await x.restoreItem(shared);
    // Y's purge runs at the 30 days of the trash: its tombstone loses its content and history.
    clock.t = T0 + 31 * DAY;
    await vi.advanceTimersByTimeAsync(MAINTENANCE_INTERVAL_MS);
    // The pass commits to IndexedDB, whose timers are real.
    await vi.waitFor(() => {
      expect(y.item(shared)).toBeUndefined();
    });
    expect(await y.versions(shared)).toEqual([]);

    const [, ry] = await sync(x, y);
    expect(ry).toMatchObject({ rejected: [], droppedLosers: [] });
    expect(y.item(shared)).toMatchObject({ inTrash: false });
    expect(titleOf(y, shared)).toBe('Edited on Laptop');
    // Before the edit, before the trash and before the restore, on both.
    expect(await history(x, shared)).toHaveLength(3);
    expect(await history(y, shared)).toEqual(await history(x, shared));
    expect(await held(x)).toEqual(await held(y));
  });
});

describe('the history cut over a sync (sync-protocol.md §1.4, D6, D70)', () => {
  it('cuts both to the same 20 versions in one sync, telling only the device that wrote the dropped loser', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      clock.t = T0 + 2 * MINUTE + i;
      await y.updateItem(shared, login(`Phone ${String(i)}`));
    }
    const [rx, ry] = await sync(x, y);
    expect(rx.droppedLosers).toEqual([{ itemId: shared, title: 'Edited on Laptop' }]);
    expect(ry.droppedLosers).toEqual([]);
    for (const session of [x, y]) {
      expect(titleOf(session, shared)).toBe(`Phone ${String(HISTORY_LIMIT)}`);
      expect(await history(session, shared)).toHaveLength(HISTORY_LIMIT);
      expect(await history(session, shared)).not.toContain('Edited on Laptop');
    }
    expect(await history(x, shared)).toEqual(await history(y, shared));
    expect(await held(x)).toEqual(await held(y));
  });

  it('cuts two histories of fewer than 20 each to the same 20 of their union, with no notice', async () => {
    const { clock, x, y, shared } = await peers();
    const edits = 11;
    for (let i = 0; i < edits; i++) {
      clock.t = T0 + MINUTE + i;
      await x.updateItem(shared, login(`Laptop ${String(i)}`));
    }
    for (let i = 0; i < edits; i++) {
      clock.t = T0 + 2 * MINUTE + i;
      await y.updateItem(shared, login(`Phone ${String(i)}`));
    }
    expect(await history(x, shared)).toHaveLength(edits);
    expect(await history(y, shared)).toHaveLength(edits);
    const results = await sync(x, y);
    for (const result of results) expect(result.droppedLosers).toEqual([]);
    for (const session of [x, y]) {
      expect(await history(session, shared)).toHaveLength(HISTORY_LIMIT);
      // The two oldest of 22 go: the state both started from and the Laptop's first edit.
      expect(await history(session, shared)).not.toContain('Shared');
      expect(await history(session, shared)).not.toContain('Laptop 0');
      // The Laptop's last edit lost, and is kept.
      expect(await history(session, shared)).toContain(`Laptop ${String(edits - 1)}`);
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('brings back nothing the cut dropped on a second sync', async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited on Laptop'));
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      clock.t = T0 + 2 * MINUTE + i;
      await y.updateItem(shared, login(`Phone ${String(i)}`));
    }
    await sync(x, y);
    const before = await held(x);
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, versions: 0, droppedLosers: [] });
    }
    expect(await held(x)).toEqual(before);
    expect(await held(y)).toEqual(before);
  });
});

/** Runs the maintenance pass of every open session (D7), then waits for `check`: it commits to IndexedDB, whose timers are real. */
async function maintenance(check: () => void): Promise<void> {
  await vi.advanceTimersByTimeAsync(MAINTENANCE_INTERVAL_MS);
  await vi.waitFor(check);
}

/** The summary entry of an item, or of a record of `type`, as the session would send it. */
async function entryOf(session: VaultSession, id: Uint8Array, type: RecordType = RecordType.item) {
  const peer = session.devices().find((d) => !same(d.deviceId, session.deviceId));
  if (!peer) throw new Error('no peer');
  return (await session.openSync(peer.deviceId).summary()).find(
    (e) => e.recordType === type && same(e.recordId, id),
  );
}

describe('tombstones over a sync (sync-protocol.md §1.3, §8, D27, CRYPTO-INV-013)', () => {
  it("purges a stale device's older edit with the tombstone, keeping the tombstone on both and telling the writer", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await y.updateItem(shared, login('Edited on Phone'));
    clock.t = T0 + 2 * MINUTE;
    await x.trashItem(shared);
    clock.t = T0 + 32 * DAY;
    await maintenance(() => {
      expect(x.item(shared)).toBeUndefined();
    });

    const [rx, ry] = await sync(x, y);
    expect(ry.droppedLosers).toEqual([{ itemId: shared, title: 'Edited on Phone' }]);
    expect(rx.droppedLosers).toEqual([]);
    for (const session of [x, y]) {
      expect(session.item(shared)).toBeUndefined();
      expect(await session.versions(shared)).toEqual([]);
      expect(await entryOf(session, shared)).toMatchObject({ deleted: true });
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('trashes a folder and its item on both over older edits of either (D27)', async () => {
    const { clock, x, y } = await peers();
    const folder = await x.createFolder('Work');
    const item = await x.createItem({ ...login('In Work'), folderId: folder });
    await sync(x, y);
    clock.t = T0 + MINUTE;
    await y.renameFolder(folder, 'Work on Phone');
    await y.updateItem(item, { ...login('Edited on Phone'), folderId: folder });
    clock.t = T0 + 2 * MINUTE;
    await x.trashFolder(folder);

    await sync(x, y);
    for (const session of [x, y]) {
      expect(session.folder(folder)).toMatchObject({ inTrash: true, name: 'Work' });
      expect(session.item(item)).toMatchObject({ inTrash: true });
      expect(await history(session, item)).toContain('Edited on Phone');
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('keeps a purged tombstone of an item it never held, and nothing changes on a second sync', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { clock, x, y } = await peers();
    const later = await x.createItem(login('Created after the restore'));
    await x.trashItem(later);
    clock.t = T0 + 31 * DAY;
    await maintenance(() => {
      expect(x.item(later)).toBeUndefined();
    });

    const [, ry] = await sync(x, y);
    expect(ry).toMatchObject({ added: 1, rejected: [] });
    expect(y.item(later)).toBeUndefined();
    expect(y.items().map((i) => i.item?.title)).toEqual(['Shared']);
    expect(await entryOf(y, later)).toMatchObject({ deleted: true });
    expect(await held(x)).toEqual(await held(y));
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, versions: 0, rejected: [] });
    }
  });

  it("sends nothing between a purged and an unpurged copy of one tombstone, which converge at the slower device's own purge (§8)", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.trashItem(shared);
    await sync(x, y);
    // X's clock is past the purge date; Y's, an hour behind, is not yet.
    clock.y = -60 * MINUTE;
    clock.t = T0 + MINUTE + 30 * DAY + 30 * MINUTE;
    await maintenance(() => {
      expect(x.item(shared)).toBeUndefined();
    });
    expect(titleOf(y, shared)).toBe('Shared');

    // Identical entries: neither copy is sent (the residual risk of overview §9). Y's version of the
    // item reaches X, which drops it for the purged item (D137).
    expect(await entryOf(x, shared)).toEqual(await entryOf(y, shared));
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, versions: 0 });
    }
    expect(y.item(shared)).toMatchObject({ inTrash: true });

    clock.y = 0;
    await maintenance(() => {
      expect(y.item(shared)).toBeUndefined();
    });
    expect(await held(x)).toEqual(await held(y));
  });
});

describe('the trash and its purge over a sync (sync-protocol.md §1.3, §1.4, D7, D27, D94)', () => {
  it.each(['x', 'y'] as const)(
    'shows the same purge date on both, from the HLC of the tombstone, whichever device trashed (%s)',
    async (trasher) => {
      const { clock, x, y, shared } = await peers();
      // Y's clock runs an hour behind X's: the date comes from the tombstone, not from either clock.
      clock.y = -60 * MINUTE;
      clock.t = T0 + 2 * 60 * MINUTE;
      const from = trasher === 'x' ? x : y;
      await from.trashItem(shared);
      await sync(x, y);
      const tombstone = await entryOf(from, shared);
      for (const session of [x, y]) {
        expect(session.item(shared)).toMatchObject({
          inTrash: true,
          purgeAt: (tombstone?.hlc.physicalMs ?? 0) + PURGE_DELAY_MS,
        });
      }
      expect(await held(x)).toEqual(await held(y));
    },
  );

  it('purges on arrival an item in the trash past its date that the sender has not purged yet, with its history (D137)', async () => {
    const { clock, x, y } = await peers();
    clock.t = T0 + MINUTE;
    const later = await y.createItem(login('Created on Phone'));
    await y.updateItem(later, login('Edited on Phone'));
    await y.trashItem(later);
    // X's clock is past the purge date; Y's, an hour behind, is not yet.
    clock.y = -60 * MINUTE;
    clock.t = T0 + MINUTE + PURGE_DELAY_MS + 30 * MINUTE;
    expect(await history(y, later)).toHaveLength(2);

    const [rx] = await sync(x, y);
    expect(rx).toMatchObject({ added: 1, rejected: [], droppedLosers: [] });
    expect(x.item(later)).toBeUndefined();
    expect(await x.versions(later)).toEqual([]);
    // The tombstone is kept, under the header Y sent.
    expect(await entryOf(x, later)).toMatchObject({ deleted: true });
    expect(await entryOf(x, later)).toEqual(await entryOf(y, later));
    expect(y.item(later)).toMatchObject({ inTrash: true });
  });

  it('purges on arrival a folder in the trash past its date that the sender has not purged yet', async () => {
    const { clock, x, y } = await peers();
    clock.t = T0 + MINUTE;
    const folder = await y.createFolder('Created on Phone');
    await y.trashFolder(folder);
    clock.y = -60 * MINUTE;
    clock.t = T0 + MINUTE + PURGE_DELAY_MS + 30 * MINUTE;

    const [rx] = await sync(x, y);
    expect(rx).toMatchObject({ rejected: [] });
    expect(x.folder(folder)).toBeUndefined();
    expect(await entryOf(x, folder, RecordType.folder)).toMatchObject({ deleted: true });
    expect(await entryOf(x, folder, RecordType.folder)).toEqual(
      await entryOf(y, folder, RecordType.folder),
    );
    expect(y.folder(folder)).toMatchObject({ inTrash: true, name: 'Created on Phone' });
  });
});

/** Regenerates the Recovery Phrase on `session`, whose KEK seed is `seed`; returns the new words. */
async function regenerate(session: VaultSession, seed: number): Promise<string> {
  const caller = new Keyring();
  const next = generateRecoveryPhrase(caller);
  await session.regenerateRecoveryPhrase({
    kek: kek(caller, seed),
    method: 'password',
    entropy: next.entropy,
  });
  caller.wipeAll();
  return next.words;
}

/** Whether a backup `session` exports now opens with `words`. */
async function opensWith(session: VaultSession, seed: number, words: string): Promise<boolean> {
  const caller = new Keyring();
  const file = await session.exportBackup({ kek: kek(caller, seed), method: 'password' });
  caller.wipeAll();
  try {
    await restoreWithPhrase(new Keyring(), await parseBackup(joined(file)), words);
    return true;
  } catch (error) {
    if (error instanceof BackupRejectedError) return false;
    throw error;
  }
}

describe('the Recovery Envelope over a sync (sync-protocol.md §1.3, §1.6, D2, D43, D145, D185)', () => {
  it('brings a regeneration to the other device in one sync, which tells its user once (D43)', async () => {
    const { clock, x, y, words: old } = await peers();
    clock.t = T0 + MINUTE;
    const words = await regenerate(x, 1);
    const current = x.recovery;

    const [rx, ry] = await sync(x, y);
    expect(ry).toMatchObject({ phraseChanged: true, rejected: [] });
    expect(ry.phraseSuperseded).toBeUndefined();
    expect(rx).toMatchObject({ phraseChanged: false });
    expect(rx.phraseSuperseded).toBeUndefined();
    expect(y.recovery).toEqual(current);
    expect(y.lastPhraseId).toEqual(current?.phraseId);
    // A backup Y makes now opens with the new phrase only.
    expect(await opensWith(y, 2, words)).toBe(true);
    expect(await opensWith(y, 2, old)).toBe(false);
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, phraseChanged: false });
      expect(result.phraseSuperseded).toBeUndefined();
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('keeps the later of two concurrent regenerations on both, warning the device whose phrase lost (D145)', async () => {
    const { clock, x, y } = await peers();
    clock.t = T0 + MINUTE;
    await regenerate(x, 1);
    const lost = x.recovery;
    clock.t = T0 + 2 * MINUTE;
    const words = await regenerate(y, 2);
    const kept = y.recovery;

    const [rx, ry] = await sync(x, y);
    expect(rx.phraseSuperseded).toEqual({
      phraseId: lost?.phraseId,
      phraseCreatedAt: lost?.phraseCreatedAt,
    });
    expect(rx).toMatchObject({ phraseChanged: false, replaced: 1, rejected: [] });
    expect(ry).toMatchObject({ phraseChanged: false, replaced: 0, rejected: [] });
    expect(ry.phraseSuperseded).toBeUndefined();
    for (const session of [x, y]) {
      expect(session.recovery).toEqual(kept);
      expect(session.lastPhraseId).toEqual(kept?.phraseId);
    }
    expect(await opensWith(x, 1, words)).toBe(true);
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, phraseChanged: false });
      expect(result.phraseSuperseded).toBeUndefined();
    }
    expect(await held(x)).toEqual(await held(y));
  });

  it('warns the device that wrote the envelope a later regeneration replaced, synced in between (D185)', async () => {
    const { clock, x, y } = await peers();
    clock.t = T0 + MINUTE;
    await regenerate(x, 1);
    const replaced = x.recovery;
    await sync(x, y);
    clock.t = T0 + 2 * MINUTE;
    await regenerate(y, 2);

    const [rx, ry] = await sync(x, y);
    expect(rx.phraseSuperseded).toEqual({
      phraseId: replaced?.phraseId,
      phraseCreatedAt: replaced?.phraseCreatedAt,
    });
    expect(rx.phraseChanged).toBe(false);
    expect(ry.phraseSuperseded).toBeUndefined();
    expect(ry.phraseChanged).toBe(false);
    expect(x.recovery).toEqual(y.recovery);
  });
});

/**
 * One sync between `x` and `y` that stays live (§10, D225): each side reports its local writes from
 * its summary on, and pushes them once it has sent `committed`, as the app does. `during` runs on
 * `x` between its summary and its selection; `tamper` changes each message `x` sends, before the
 * channel encrypts it. Each side asks for the blobs it lacks and answers the peer's (§10.1).
 */
async function liveSync(
  x: VaultSession,
  y: VaultSession,
  during?: () => Promise<void>,
  link: MemoryPair = memoryPair(),
  tamper?: (message: Uint8Array) => Uint8Array,
) {
  const gx = x.openSync(y.deviceId);
  const gy = y.openSync(x.deviceId);
  const payload = (fill: number) => ({
    message: new Uint8Array(140).fill(fill),
    fingerprint: new Uint8Array(32).fill(fill + 1),
  });
  const both = { initiator: payload(0x10), responder: payload(0x30) };
  const [hx, hy] = await Promise.all([
    syncHandshake(link.a, {
      role: 'initiator',
      identity: gx.identity,
      peerPublicKey: gx.peerPublicKey,
      syncPskKey: gx.syncPskKey,
      ...both,
    }),
    syncHandshake(link.b, {
      role: 'responder',
      identity: gy.identity,
      peerPublicKey: gy.peerPublicKey,
      syncPskKey: gy.syncPskKey,
      ...both,
    }),
  ]);
  const merges = { x: [] as SyncResult[], y: [] as SyncResult[] };
  const rejected = { x: [] as RejectedRecord[], y: [] as RejectedRecord[] };
  const open = async (
    session: SyncSession,
    grant: typeof gx,
    merged: SyncResult[],
    blobsRejected: RejectedRecord[],
    hook?: () => Promise<void>,
  ) => {
    const pending: (readonly Uint8Array[])[] = [];
    let live: LiveSession | undefined = undefined;
    const stop = grant.watch((envelopes) => {
      if (live) live.push(envelopes).catch(() => undefined);
      else pending.push(envelopes);
    });
    await exchange(session, {
      summary: await grant.summary(),
      records: async (selected) => {
        await hook?.();
        return grant.records(selected);
      },
      merge: (records) => grant.merge(records),
      retired: () => Promise.reject(new Error('no retirement here')),
    });
    await session.send({ t: 'committed' });
    live = liveSession(session, {
      live: () => undefined,
      merge: (records) => grant.mergeLive(records),
      merged: (result) => {
        merged.push(result);
        return Promise.resolve();
      },
      retired: () => Promise.reject(new Error('no retirement here')),
      blobs: { store: vaultBlobs(() => grant.blobs, blobsRejected) },
    });
    for (const envelopes of pending.splice(0)) live.push(envelopes).catch(() => undefined);
    live.done.catch(() => undefined);
    return stop;
  };
  const channel: Transport = tamper
    ? { ...hx.channel, send: (message) => hx.channel.send(tamper(message)) }
    : hx.channel;
  const sx = new SyncSession(channel);
  const sy = new SyncSession(hy.channel);
  const stops = await Promise.all([
    open(sx, gx, merges.x, rejected.x, during),
    open(sy, gy, merges.y, rejected.y),
  ]);
  return {
    merges,
    rejected,
    end: async () => {
      for (const stop of stops) stop();
      await sx.abort('ended');
    },
  };
}

describe('the live session (sync-protocol.md §10, D225)', () => {
  it('brings an edit, a trash and a regeneration made on either device to the other, with no new sync', async () => {
    const { clock, x, y, shared } = await peers();
    const live = await liveSync(x, y);
    clock.t = T0 + MINUTE;
    await x.updateItem(shared, login('Edited live on Laptop'));
    await vi.waitFor(() => {
      expect(titleOf(y, shared)).toBe('Edited live on Laptop');
    });
    // The Item Version of the state before the edit came with it.
    expect(await history(y, shared)).toEqual(await history(x, shared));

    clock.t = T0 + 2 * MINUTE;
    const folder = await y.createFolder('Made on Phone');
    await y.trashItem(shared);
    await vi.waitFor(() => {
      expect(x.item(shared)).toMatchObject({ inTrash: true });
      expect(x.folder(folder)).toMatchObject({ name: 'Made on Phone' });
    });

    clock.t = T0 + 3 * MINUTE;
    await regenerate(x, 1);
    await vi.waitFor(() => {
      expect(y.recovery).toEqual(x.recovery);
    });
    expect(live.merges.y.some((r) => r.phraseChanged)).toBe(true);
    expect(await held(x)).toEqual(await held(y));
    await live.end();

    // Nothing was left for a sync to bring.
    for (const result of await sync(x, y)) {
      expect(result).toMatchObject({ added: 0, replaced: 0, versions: 0 });
    }
  });

  it('brings a record created between the summary and the selection, which neither carries', async () => {
    const { x, y } = await peers();
    let made: Uint8Array | undefined;
    const live = await liveSync(x, y, async () => {
      made ??= await x.createItem(login('Made during the exchange'));
    });
    await vi.waitFor(() => {
      expect(made && titleOf(y, made)).toBe('Made during the exchange');
    });
    expect(await held(x)).toEqual(await held(y));
    await live.end();
  });

  it('sends nothing for a merge, the purge or the history cut', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.trashItem(shared);
    await sync(x, y);
    const live = await liveSync(x, y);
    clock.t = T0 + 31 * DAY;
    await maintenance(() => {
      expect(x.item(shared)).toBeUndefined();
      expect(y.item(shared)).toBeUndefined();
    });
    // Each purged on its own clock: nothing crossed.
    expect(live.merges.x).toEqual([]);
    expect(live.merges.y).toEqual([]);
    await live.end();
  });
});

describe('attachments over a sync (attachments.md §6, sync-protocol.md §10.1, D278)', () => {
  /** The blob of `blobId` as `session` stores it. */
  function stored(session: VaultSession, blobId: Uint8Array) {
    return session.blobGrant().read(blobId);
  }

  // A blob over one chunk of the wire takes seconds under coverage instrumentation.
  it(
    'ends with both devices holding the same blobs, and drops a blob no record cites',
    { timeout: 30_000 },
    async () => {
      const { clock, x, y } = await peers();
      // One blob of more than one chunk of the wire (§10.1).
      const a = attachment('Passport', 1, 1_500_000);
      const b = attachment('Visa', 2);
      const stray = attachment('Nothing cites it', 3);
      await x.createItem(a.item, [a.stored]);
      await y.createItem(b.item, [b.stored]);
      await y.blobGrant().write(stray.blobId, stray.blob);
      const live = await liveSync(x, y);
      // Polled on the IDs lacked: reading the large blob back on each poll would slow the transfer.
      await vi.waitFor(async () => {
        expect(await y.blobGrant().lacking()).toEqual([]);
        expect(await x.blobGrant().lacking()).toEqual([]);
      });
      expect(await stored(y, a.blobId)).toEqual(a.blob);
      expect(await stored(x, b.blobId)).toEqual(b.blob);
      // The merge on Y collected it; X never held it, nor asked for it.
      expect(await stored(y, stray.blobId)).toBeUndefined();
      expect(await stored(x, stray.blobId)).toBeUndefined();

      // A blob added once live comes with its item's transfer.
      clock.t = T0 + MINUTE;
      const c = attachment('Licence', 4);
      await y.createItem(c.item, [c.stored]);
      await vi.waitFor(async () => {
        expect(await stored(x, c.blobId)).toEqual(c.blob);
      });
      for (const session of [x, y]) expect(await session.blobGrant().lacking()).toEqual([]);
      expect(live.rejected).toEqual({ x: [], y: [] });
      await live.end();
    },
  );

  it('refuses a blob that does not match its blobId, reports its item, and goes on', async () => {
    const { clock, x, y } = await peers();
    const a = attachment('Passport', 1);
    const b = attachment('Visa', 2);
    const passport = await x.createItem(a.item, [a.stored]);
    await x.createItem(b.item, [b.stored]);
    // One byte of A's blob changed in its chunk, under the channel's encryption.
    const header = a.blob.subarray(0, 24);
    const tamper = (message: Uint8Array) => {
      const at = Buffer.from(message).indexOf(Buffer.from(header));
      if (at < 0) return message;
      const changed = message.slice();
      changed[at + 30] = (changed[at + 30] ?? 0) ^ 1;
      return changed;
    };
    const live = await liveSync(x, y, undefined, memoryPair(), tamper);
    await vi.waitFor(async () => {
      expect(await stored(y, b.blobId)).toEqual(b.blob);
    });
    expect(await stored(y, a.blobId)).toBeUndefined();
    expect(live.rejected.y).toEqual([
      {
        reason: 'verification-failed',
        record: { recordType: RecordType.item, recordId: passport },
      },
    ]);
    // The session goes on: a later edit still arrives.
    clock.t = T0 + MINUTE;
    await x.updateItem(passport, { ...a.item, title: 'Passport, renewed' });
    await vi.waitFor(() => {
      expect(titleOf(y, passport)).toBe('Passport, renewed');
    });
    // Still lacked, so asked for again at the next sync.
    expect((await y.blobGrant().lacking()).map((id) => [...id])).toEqual([[...a.blobId]]);
    await live.end();
  });
});

describe('records in a newer format over a sync (sync-protocol.md §9, D68, D81, D115, D227)', () => {
  /** A copy of `envelope` in a record format version this app does not know. */
  function newer(envelope: Uint8Array): Uint8Array {
    const map = decodeCbor(envelope) as CborMap;
    map.set('v', RECORD_FORMAT_VERSION + 1);
    return encodeCbor(map);
  }

  it('warns at export until a later sync with that peer brings no such record, merging the rest', async () => {
    const { x, y } = await peers();
    await x.createItem(login('Made on X'));
    const [, toY] = await sync(x, y, (records) => [...records, ...records.slice(0, 1).map(newer)]);
    expect(toY.rejected).toEqual([{ reason: 'unsupported-format' }]);
    expect(
      y
        .items()
        .map((i) => i.item?.title)
        .sort(),
    ).toEqual(['Made on X', 'Shared']);
    expect(y.backupMayBeIncomplete).toBe(true);
    expect(y.rejectedPeers).toEqual([x.deviceId]);
    // X's side: nothing rejected, nothing recorded.
    expect(x.backupMayBeIncomplete).toBe(false);

    // The peer updated, or no longer holds it: the next sync clears the warning.
    const [, again] = await sync(x, y);
    expect(again.rejected).toEqual([]);
    expect(y.backupMayBeIncomplete).toBe(false);
    expect(y.rejectedPeers).toEqual([]);
  });
});

/**
 * A link that breaks at the `at`-th message sent in `direction` from the moment `armed` returns
 * true, the handshake's included, delivering neither that message nor any after it.
 */
function cutAt(direction: Direction, at: number, armed: () => boolean = () => true) {
  let seen = 0;
  let cut = false;
  const link: MemoryPair = memoryPair({
    intercept: (d, message) => {
      if (cut) return [];
      if (d === direction && armed() && ++seen === at) {
        cut = true;
        link.breakLink();
        return [];
      }
      return [message];
    },
  });
  return { link, cut: () => cut };
}

function titles(session: VaultSession): string[] {
  return session
    .items()
    .map((i) => i.item?.title ?? '')
    .sort();
}

describe('an interrupted connection (sync-protocol.md §9, §10, §12, Gate D)', () => {
  it.each(['a-to-b', 'b-to-a'] as const)(
    'cut at each message %s in turn, its receiver commits nothing, the sender all or nothing, and the next sync converges',
    async (direction) => {
      const { x, y } = await peers();
      for (let at = 1; ; at++) {
        for (const [name, session] of [
          ['Laptop', x],
          ['Phone', y],
        ] as const) {
          for (const n of [1, 2, 3]) {
            await session.createItem(login(`${name} ${direction} ${String(at)}.${String(n)}`));
          }
        }
        const before = { x: titles(x), y: titles(y) };
        const union = [...new Set([...before.x, ...before.y])].sort();
        const { link, cut } = cutAt(direction, at);
        const outcome = await sync(x, y, undefined, link).then(
          () => 'synced',
          () => 'cut',
        );
        if (!cut()) {
          // Past the last message: the sync ran whole.
          expect(outcome).toBe('synced');
          expect(at).toBeGreaterThan(3);
          break;
        }
        // Every message cut in `direction` comes before or is the sender's records-end: its
        // receiver commits nothing (§9). The sender, one commit per transfer, all or nothing.
        const [receiver, sender] =
          direction === 'a-to-b' ? (['y', 'x'] as const) : (['x', 'y'] as const);
        const now = { x: titles(x), y: titles(y) };
        expect(now[receiver]).toEqual(before[receiver]);
        expect([before[sender], union]).toContainEqual(now[sender]);

        await sync(x, y);
        expect(titles(x)).toEqual(union);
        expect(titles(y)).toEqual(union);
        expect(await held(x)).toEqual(await held(y));
      }
    },
  );

  it('a live transfer cut at any message is not merged, and the next sync brings it (§10)', async () => {
    const { clock, x, y, shared } = await peers();
    for (let at = 1; ; at++) {
      let editing = false;
      const { link, cut } = cutAt('a-to-b', at, () => editing);
      const live = await liveSync(x, y, undefined, link);
      const title = `Edited live ${String(at)}`;
      const before = titleOf(y, shared);
      editing = true;
      clock.t = T0 + at * MINUTE;
      await x.updateItem(shared, login(title));
      // The transfer leaves after the commit: either it arrives whole, or the link breaks.
      await vi.waitFor(() => {
        expect(cut() || titleOf(y, shared) === title).toBe(true);
      });
      if (!cut()) {
        expect(await held(x)).toEqual(await held(y));
        await live.end();
        expect(at).toBeGreaterThan(2);
        break;
      }
      await link.b.closed;
      expect(live.merges.y).toEqual([]);
      expect(titleOf(y, shared)).toBe(before);
      expect(await history(y, shared)).not.toContain(title);

      const [, ry] = await sync(x, y);
      expect(ry).toMatchObject({ rejected: [] });
      expect(titleOf(y, shared)).toBe(title);
      expect(await history(y, shared)).toEqual(await history(x, shared));
      expect(await held(x)).toEqual(await held(y));
    }
  });
});

/** Every folder and item of the displayed tree as its path from the root, in display order. */
function paths(session: VaultSession): string[] {
  const out: string[] = [];
  const walk = (node: ReturnType<VaultSession['tree']>, prefix: string) => {
    for (const child of node.folders) {
      const path = `${prefix}${child.folder?.name ?? ''}/`;
      out.push(path);
      walk(child, path);
    }
    for (const item of node.items) out.push(`${prefix}${item.name}`);
  };
  walk(session.tree(), '');
  return out;
}

describe('concurrent moves creating a cycle (overview §9.3, D14, D171, Gate D)', () => {
  it.each([
    ['the Phone moves B into A', 'B/', 'B/A/', 'B/A/In A'],
    ['the Laptop moves A into B', 'A/', 'A/B/', 'A/In A'],
  ])(
    'shows the same tree on both when %s last: the folder of the cycle with the greater hlc at the root',
    async (last, ...expected) => {
      const { clock, x, y } = await peers();
      const a = await x.createFolder('A');
      const b = await x.createFolder('B');
      await x.createItem({ ...login('In A'), folderId: a });
      await sync(x, y);
      // Neither move makes a cycle on its own device (D171); together they do.
      const laptop = () => x.moveFolder(a, b);
      const phone = () => y.moveFolder(b, a);
      const [first, second] = last.startsWith('the Phone') ? [laptop, phone] : [phone, laptop];
      clock.t = T0 + MINUTE;
      await first();
      clock.t = T0 + 2 * MINUTE;
      await second();
      await sync(x, y);
      for (const session of [x, y]) expect(paths(session)).toEqual([...expected, 'Shared']);
      expect(await held(x)).toEqual(await held(y));
    },
  );

  it('breaks a cycle of three folders written on two devices at the one with the greatest hlc', async () => {
    const { clock, x, y } = await peers();
    const a = await x.createFolder('A');
    const b = await x.createFolder('B');
    const c = await x.createFolder('C');
    await sync(x, y);
    clock.t = T0 + MINUTE;
    await x.moveFolder(a, b);
    clock.t = T0 + 2 * MINUTE;
    await y.moveFolder(c, a);
    clock.t = T0 + 3 * MINUTE;
    await x.moveFolder(b, c);
    // A in B, B in C, C in A: B moved last, so B is at the root, A in B and C in A.
    await sync(y, x);
    for (const session of [x, y]) {
      expect(paths(session)).toEqual(['B/', 'B/A/', 'B/A/C/', 'Shared']);
    }
    expect(await held(x)).toEqual(await held(y));
  });
});

describe('a folder trashed while an item is added to it (overview §9.3, D14, Gate D)', () => {
  it.each([
    ['before', MINUTE, 2 * MINUTE],
    ['after', 2 * MINUTE, MINUTE],
  ])(
    'shows the new item at the root on both when the trash comes %s the item',
    async (_, trashAt, addAt) => {
      const { clock, x, y } = await peers();
      const folder = await x.createFolder('Work');
      const old = await x.createItem({ ...login('In Work'), folderId: folder });
      await sync(x, y);
      clock.t = T0 + trashAt;
      await x.trashFolder(folder);
      clock.t = T0 + addAt;
      const added = await y.createItem({ ...login('Added on Phone'), folderId: folder });

      await sync(x, y);
      for (const session of [x, y]) {
        expect(session.folder(folder)).toMatchObject({ inTrash: true });
        expect(session.item(old)).toMatchObject({ inTrash: true });
        // Not in the trash operation, the new item stays out of the trash, its parent a tombstone.
        expect(session.item(added)).toMatchObject({ inTrash: false });
        expect(paths(session)).toEqual(['Added on Phone', 'Shared']);
      }
      expect(await held(x)).toEqual(await held(y));

      // Restored from the trash, the folder is live again and the new item shows inside it.
      clock.t = T0 + 3 * MINUTE;
      await y.restoreFolder(folder);
      await sync(x, y);
      for (const session of [x, y]) {
        expect(paths(session)).toEqual(['Work/', 'Work/Added on Phone', 'Work/In Work', 'Shared']);
      }
      expect(await held(x)).toEqual(await held(y));
    },
  );
});

describe('a child received before its parent (overview §9.3, D14, Gate D)', () => {
  it('shows a folder and an item at the root until their parent folder arrives, then under it', async () => {
    const { x, y } = await peers();
    const parent = await x.createFolder('Parent');
    await x.createFolder('Child', parent);
    await x.createItem({ ...login('In Parent'), folderId: parent });
    // The first sync carries the children but not their parent, as a cut transfer or a later
    // write of the parent would.
    const withoutParent = (records: Uint8Array[]) =>
      records.filter((r) => !same(decodeEnvelope(r).header.recordId, parent));
    const [, first] = await sync(x, y, withoutParent);
    expect(first).toMatchObject({ added: 2, rejected: [] });
    expect(y.folder(parent)).toBeUndefined();
    expect(paths(y)).toEqual(['Child/', 'In Parent', 'Shared']);

    const [, second] = await sync(x, y);
    expect(second).toMatchObject({ added: 1, rejected: [] });
    for (const session of [x, y]) {
      expect(paths(session)).toEqual(['Parent/', 'Parent/Child/', 'Parent/In Parent', 'Shared']);
    }
    expect(await held(x)).toEqual(await held(y));
  });
});

describe('identical vaults, one-way and bidirectional changes (sync-protocol.md §7 to §9, Gate D)', () => {
  /** `sync(from, to)`, counting the records `from` sends but Device records, which always go (D261). */
  async function counted(from: VaultSession, to: VaultSession) {
    let sent = -1;
    const results = await sync(from, to, (records) => {
      sent = records.filter(
        (r) => decodeEnvelope(r).header.recordType !== (RecordType.device as number),
      ).length;
      return records;
    });
    return { sent, results };
  }

  const nothing = { added: 0, replaced: 0, versions: 0, rejected: [] };

  it('sends and changes nothing between identical vaults, either way', async () => {
    const { x, y } = await peers();
    const before = await held(x);
    expect(await held(y)).toEqual(before);
    for (const [from, to] of [
      [x, y],
      [y, x],
    ] as const) {
      const { sent, results } = await counted(from, to);
      expect(sent).toBe(0);
      for (const result of results) expect(result).toMatchObject(nothing);
    }
    expect(await held(x)).toEqual(before);
    expect(await held(y)).toEqual(before);
  });

  it("brings one device's changes to the other, whose older copy of the edited item changes nothing back (D223)", async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    const work = await x.createFolder('Work');
    await x.createItem({ ...login('In Work'), folderId: work });
    await x.updateItem(shared, login('Edited on Laptop'));
    const gone = await x.createItem(login('Gone'));
    await x.trashItem(gone);

    const { sent, results } = await counted(y, x);
    // Y holds only an older copy of the edited item, sent so both store the same loser (§8).
    expect(sent).toBe(1);
    const [toY, toX] = results;
    // Work, In Work and Gone added; Shared replaced; the versions of Shared and of Gone untrashed.
    expect(toY).toMatchObject({ added: 3, replaced: 1, versions: 2, rejected: [] });
    expect(toX).toMatchObject(nothing);
    for (const session of [x, y]) {
      expect(paths(session)).toEqual(['Work/', 'Work/In Work', 'Edited on Laptop']);
      expect(session.item(gone)).toMatchObject({ inTrash: true });
      expect(await history(session, shared)).toEqual(['Shared']);
    }
    expect(await held(x)).toEqual(await held(y));
    expect((await counted(x, y)).sent).toBe(0);
  });

  it("brings each device's changes to the other in one sync", async () => {
    const { clock, x, y, shared } = await peers();
    clock.t = T0 + MINUTE;
    await x.createItem(login('Made on Laptop'));
    const work = await x.createFolder('Work');
    clock.t = T0 + 2 * MINUTE;
    await y.createItem(login('Made on Phone'));
    await y.updateItem(shared, login('Edited on Phone'));
    await y.createFolder('Home');

    const { results } = await counted(x, y);
    // Each adds the other's new item and folder; only X replaces Shared and keeps its old state.
    expect(results[0]).toMatchObject({ added: 2, replaced: 1, versions: 1, rejected: [] });
    expect(results[1]).toMatchObject({ added: 2, replaced: 0, versions: 0, rejected: [] });
    for (const session of [x, y]) {
      expect(paths(session)).toEqual([
        'Home/',
        'Work/',
        'Edited on Phone',
        'Made on Laptop',
        'Made on Phone',
      ]);
      expect(session.folder(work)).toMatchObject({ name: 'Work' });
    }
    expect(await held(x)).toEqual(await held(y));
    expect((await counted(x, y)).sent).toBe(0);
    expect((await counted(y, x)).sent).toBe(0);
  });
});

describe('duplicate, out-of-order and repeated messages (sync-protocol.md §10, §12, Gate D)', () => {
  /** Peers where X has changes for Y: a folder with an item, and an edit of Shared. */
  async function changed() {
    const p = await peers();
    p.clock.t = T0 + MINUTE;
    const work = await p.x.createFolder('Work');
    await p.x.createItem({ ...login('In Work'), folderId: work });
    await p.x.updateItem(p.shared, login('Edited on Laptop'));
    return p;
  }

  it('merges a transfer in reverse order as the plain one (§2.1)', async () => {
    const plain = await changed();
    const [, inOrder] = await sync(plain.x, plain.y);
    const { x, y } = await changed();
    const [, reversed] = await sync(x, y, (records) => [...records].reverse());
    // Two vaults: the envelopes written differ in their bytes, but not in what they hold.
    const { written: writtenReversed, ...rest } = reversed;
    const { written: writtenInOrder, ...expected } = inOrder;
    expect(rest).toEqual(expected);
    expect(writtenReversed).toHaveLength(writtenInOrder.length);
    expect(paths(y)).toEqual(paths(plain.y));
    expect(await held(x)).toEqual(await held(y));
  });

  it('aborts a transfer holding one record twice, Y writing nothing, then converges (§2.1, D158)', async () => {
    const { x, y } = await changed();
    const before = await held(y);
    await expect(
      sync(x, y, (records) => [...records, ...records.slice(0, 1)]),
    ).rejects.toMatchObject({ reason: 'protocol-error' });
    expect(await held(y)).toEqual(before);
    await sync(x, y);
    expect(await held(x)).toEqual(await held(y));
  });

  it('changes nothing when a later session sends the same records again', async () => {
    const { x, y } = await changed();
    let first: Uint8Array[] = [];
    await sync(x, y, (records) => {
      first = records;
      return records;
    });
    const before = await held(y);
    const [, again] = await sync(x, y, () => first);
    expect(first.length).toBeGreaterThan(0);
    expect(again).toMatchObject({ added: 0, replaced: 0, versions: 0, rejected: [] });
    expect(await held(y)).toEqual(before);
  });

  type Fault = 'duplicate' | 'reorder' | 'replay';

  /**
   * A link that, at the `at`-th message from X to Y, delivers it twice, holds it back until after
   * the next one, or delivers the first message of the session again after it.
   */
  function faulty(fault: Fault, at: number): MemoryPair {
    let seen = 0;
    let first: Uint8Array | undefined;
    let withheld: Uint8Array | undefined;
    return memoryPair({
      intercept: (direction, message) => {
        if (direction !== 'a-to-b') return [message];
        seen += 1;
        first ??= message;
        if (withheld) {
          const late = withheld;
          withheld = undefined;
          return [message, late];
        }
        if (seen !== at) return [message];
        if (fault === 'duplicate') return [message, message];
        if (fault === 'replay') return [message, first];
        withheld = message;
        return [];
      },
    });
  }

  it.each(['duplicate', 'reorder', 'replay'] as const)(
    'ends the session on a %s message from X, Y merging nothing before the last, then converges',
    async (fault) => {
      let total = 0;
      const counting = await changed();
      await sync(
        counting.x,
        counting.y,
        (records) => records,
        memoryPair({
          intercept: (direction, message) => {
            if (direction === 'a-to-b') total += 1;
            return [message];
          },
        }),
      );
      // The third message from X is its first after Noise_XKpsk3; a reorder needs a next message,
      // and X sends one without waiting for Y only from there.
      const from = fault === 'duplicate' ? 1 : 3;
      const to = fault === 'reorder' ? total - 1 : total;
      expect(to - from).toBeGreaterThan(3);
      for (let at = from; at <= to; at++) {
        const { x, y } = await changed();
        const before = await held(y);
        const ended = await sync(x, y, (records) => records, faulty(fault, at)).then(
          () => false,
          () => true,
        );
        const now = await held(y);
        await sync(x, y);
        const after = await held(y);
        expect(await held(x)).toEqual(after);
        if (at < total) {
          expect(ended).toBe(true);
          expect(now).toEqual(before);
        } else {
          // The last message: Y may have merged the whole transfer before the fault reached it.
          expect([before, after]).toContainEqual(now);
        }
      }
    },
  );
});

describe('the Master Key over a sync (overview §17, CRYPTO-INV-002, Gate D)', () => {
  it('no message of a sync, nor any frame on the link, carries the Master Key, K_syncPsk or the X-Wing secret key, either way', async () => {
    const { x, y, words } = await peers();
    const keyring = new Keyring();
    const caller = new Keyring();
    const file = await x.exportBackup({ kek: kek(caller, 1), method: 'password' });
    caller.wipeAll();
    const backup = await restoreWithPhrase(keyring, await parseBackup(joined(file)), words);
    const masterKey = exportTransferKey(backup.masterKey);
    const syncPsk = exportTransferKey(deriveMasterSubkeys(keyring, backup.masterKey).syncPsk);
    keyring.wipeAll();
    xwingSeeds.length = 0;

    await x.createItem(login('From X'));
    await y.createItem(login('From Y'));
    const frames: Uint8Array[] = [];
    const messages: Uint8Array[] = [];
    const link = memoryPair({
      intercept: (_direction, frame) => {
        frames.push(frame.slice());
        return [frame];
      },
    });
    await sync(x, y, (records) => records, link, messages);
    expect(titles(x)).toEqual(['From X', 'From Y', 'Shared']);
    expect(titles(y)).toEqual(titles(x));

    const holds = (bytes: Uint8Array) => Buffer.from(bytes).includes(Buffer.from(masterKey));
    expect(messages.length).toBeGreaterThan(2);
    expect(messages.some(holds)).toBe(false);
    expect(frames.length).toBeGreaterThan(messages.length);
    expect(frames.some(holds)).toBe(false);
    masterKey.fill(0);
    // Nor K_syncPsk, nor the secret key of the X-Wing pair X drew for Noise_XKpsk3 (CRYPTO-INV-031).
    expect(xwingSeeds).toHaveLength(1);
    expect(frames[0]?.length).toBe(1264);
    for (const secret of [syncPsk, ...xwingSeeds]) {
      expect(frames.some((f) => Buffer.from(f).includes(Buffer.from(secret)))).toBe(false);
    }
    syncPsk.fill(0);
  });
});

function retiredOf(session: VaultSession, id: Uint8Array): boolean | undefined {
  return session.devices().find((d) => same(d.deviceId, id))?.device.retired;
}

/**
 * X and Y hold a third device, the Tablet; `forge` seals a Tablet Device record with the vault's
 * keys, as anyone holding the vault could.
 */
async function withTablet() {
  const { clock, x, y, words } = await peers();
  const keyring = new Keyring();
  const caller = new Keyring();
  const file = await x.exportBackup({ kek: kek(caller, 1), method: 'password' });
  caller.wipeAll();
  const backup = await restoreWithPhrase(keyring, await parseBackup(joined(file)), words);
  const subkeys = deriveMasterSubkeys(keyring, backup.masterKey);
  const wrapped = backup.records.find((r) => r.recordType === RecordType.vaultKey);
  const { vaultKey } = verifyRecord(keyring, wrapped?.envelope ?? new Uint8Array(0), {
    vaultId: backup.vaultId,
    vaultKey: () => undefined,
    vaultKeyWrapKey: subkeys.vaultKeyWrap,
    versionIdKey: subkeys.versionId,
  });
  if (!vaultKey) throw new Error('no vault key');
  const tablet = generateDeviceIdentity(new Keyring());
  const forge = (physicalMs: number, writer: Uint8Array, retired: boolean) =>
    sealRecord(
      {
        recordFormatVersion: RECORD_FORMAT_VERSION,
        recordType: RecordType.device,
        recordId: tablet.deviceId,
        keyEpoch: 1,
        hlc: { physicalMs, counter: 0, deviceId: writer },
        deleted: false,
      },
      { vaultId: backup.vaultId, versionIdKey: subkeys.versionId },
      vaultKey,
      deviceToCbor({
        publicKey: tablet.publicKey,
        displayName: 'Tablet',
        retired,
        registeredAt: T0,
      }),
    );
  const registered = forge(T0 + 1, x.deviceId, false);
  // Y gets it from X's transfer, then X from Y's own selection.
  await sync(x, y, (records) => [...records, registered]);
  await sync(y, x);
  expect([retiredOf(x, tablet.deviceId), retiredOf(y, tablet.deviceId)]).toEqual([false, false]);
  return { clock, x, y, tablet: tablet.deviceId, tabletIdentity: tablet, forge };
}

describe('a retired peer (overview §10, D31, D41, D45, CRYPTO-INV-015, Gate D)', () => {
  function refusal(open: () => unknown): string | undefined {
    try {
      open();
    } catch (error) {
      if (error instanceof SyncRefusedError) return error.reason;
      throw error;
    }
    return undefined;
  }

  it('refuses a sync either way once X retired Y and told it so', async () => {
    const { x, y } = await peers();
    await x.retireDevice(y.deviceId);
    expect(refusal(() => x.openSync(y.deviceId))).toBe('retired-peer');
    // X tells Y, sending nothing but its retired record (D45); Y merges it.
    const notice = await x.openSync(y.deviceId, 'retirement').peerRetirement();
    await y.openSync(x.deviceId).mergeOwnRetirement(notice ?? new Uint8Array(0));
    expect(y.retired).toBe(true);
    expect(refusal(() => y.openSync(x.deviceId))).toBe('retired');
    expect(refusal(() => x.openSync(y.deviceId))).toBe('retired-peer');
  });

  it.each([
    ['the Tablet', 'tablet'],
    ['X, which retired it', 'x'],
    ['Y', 'y'],
  ] as const)(
    'never un-retires the Tablet for a forged newer non-retired record claiming the hlc of %s',
    async (_, claimed) => {
      const { clock, x, y, tablet, forge } = await withTablet();
      clock.t = T0 + MINUTE;
      await x.retireDevice(tablet);
      await sync(x, y);
      const retirement = x.devices().find((d) => same(d.deviceId, tablet))?.hlc;
      const writer = { tablet, x: x.deviceId, y: y.deviceId }[claimed];
      const forged = forge(T0 + DAY, writer, false);
      // In place of the sender's own copy, which every sync sends (D261).
      const replaced = (records: Uint8Array[]) => [
        ...records.filter((r) => !same(decodeEnvelope(r).header.recordId, tablet)),
        forged,
      ];
      // Sent to X by Y, then to Y by X, each holding the retirement.
      const [, toX] = await sync(y, x, replaced);
      const [, toY] = await sync(x, y, replaced);
      // Each keeps its copy: nothing replaced, no device announced.
      for (const result of [toX, toY]) {
        expect(result).toMatchObject({ added: 0, replaced: 0, newDevices: [], retiredDevices: [] });
      }
      for (const session of [x, y]) {
        expect(retiredOf(session, tablet)).toBe(true);
        expect(session.devices().find((d) => same(d.deviceId, tablet))?.hlc).toEqual(retirement);
      }
      expect(refusal(() => x.openSync(tablet))).toBe('retired-peer');
      expect(refusal(() => y.openSync(tablet))).toBe('retired-peer');
    },
  );

  it('retires the Tablet at Y even when the forged record reached Y before the older retirement', async () => {
    const { clock, x, y, tablet, forge } = await withTablet();
    clock.t = T0 + MINUTE;
    await x.retireDevice(tablet);
    // Y holds the forged copy, newer than the retirement, when the retirement arrives.
    await sync(x, y, () => [forge(T0 + DAY, y.deviceId, false)]);
    expect(retiredOf(y, tablet)).toBe(false);
    await sync(x, y);
    for (const session of [x, y]) expect(retiredOf(session, tablet)).toBe(true);
    expect(refusal(() => y.openSync(tablet))).toBe('retired-peer');
  });
});

describe('a reconnection payload of another session or to another device (sync-protocol.md §4, §5, Gate D)', () => {
  type Grant = ReturnType<VaultSession['openSync']>;
  type Role = Reconnection['role'];

  const keys = (grant: Grant): ReconnectionKeys => ({
    identity: grant.identity,
    peerPublicKey: grant.peerPublicKey,
    syncPskKey: grant.syncPskKey,
    vaultId: grant.vaultId,
  });

  let gathered = 0;
  /** One side's link fields, as the connection gathers them: new for every payload. */
  function link(role: Role, sessionId: Uint8Array): Reconnection {
    gathered += 1;
    return {
      role,
      setup: role === 'initiator' ? 'actpass' : 'active',
      sessionId,
      fingerprint: new Uint8Array(32).fill(gathered),
      ufrag: `ufrag${String(gathered)}`,
      pwd: 'p'.repeat(24),
      candidates: [
        { kind: 'host-ipv4', address: new Uint8Array([192, 168, 1, gathered]), port: 50_000 },
      ],
    };
  }

  function seal(grant: Grant, role: Role, sessionId: Uint8Array) {
    const fields = link(role, sessionId);
    return { ...sealReconnection(fields, keys(grant)), fingerprint: fields.fingerprint };
  }

  /**
   * The payloads `delivered` to a device, in order, then the delivery closes: the first that opens,
   * and the reasons of those refused before it.
   */
  async function receive(
    grant: Grant | ReconnectionKeys,
    expected: { role: 'initiator' } | { role: 'responder'; sessionId: Uint8Array },
    delivered: readonly SealedReconnection[],
  ) {
    const delivery = memoryDelivery();
    for (const payload of delivered) delivery.inject('a-to-b', payload.bytes);
    delivery.b.close();
    const refused: string[] = [];
    const opened = await receiveReconnection(
      delivery.b,
      'identity' in grant && 'peerName' in grant ? keys(grant) : grant,
      expected,
      (error) => refused.push(error.reason),
    );
    return { message: opened?.message, refused };
  }

  interface Bound {
    message: Uint8Array;
    fingerprint: Uint8Array;
  }
  /** `Noise_XKpsk3` with what each side bound: its own payload and the peer's it took. */
  async function handshake(
    gi: Grant,
    gr: Grant,
    atI: { initiator: Bound; responder: Bound },
    atR: { initiator: Bound; responder: Bound },
  ) {
    const pipe = memoryPair();
    const results = await Promise.allSettled([
      syncHandshake(pipe.a, {
        role: 'initiator',
        identity: gi.identity,
        peerPublicKey: gi.peerPublicKey,
        syncPskKey: gi.syncPskKey,
        ...atI,
      }),
      syncHandshake(pipe.b, {
        role: 'responder',
        identity: gr.identity,
        peerPublicKey: gr.peerPublicKey,
        syncPskKey: gr.syncPskKey,
        ...atR,
      }),
    ]);
    for (const r of results) if (r.status === 'fulfilled') r.value.channel.close();
    return results.map((r) => r.status);
  }

  const sessionId = () => crypto.getRandomValues(new Uint8Array(16));

  it("connects from this session's payloads, each side taking the other's (control)", async () => {
    const { x, y } = await peers();
    const gx = x.openSync(y.deviceId);
    const gy = y.openSync(x.deviceId);
    const id = sessionId();
    const offer = seal(gx, 'initiator', id);
    const atY = await receive(gy, { role: 'initiator' }, [offer]);
    expect(atY).toEqual({ message: offer.message, refused: [] });
    const answer = seal(gy, 'responder', id);
    const atX = await receive(gx, { role: 'responder', sessionId: id }, [answer]);
    expect(atX).toEqual({ message: answer.message, refused: [] });
    const both = { initiator: offer, responder: answer };
    expect(await handshake(gx, gy, both, both)).toEqual(['fulfilled', 'fulfilled']);
  });

  it("refuses Y's answer of an earlier session (malformed), then takes this session's", async () => {
    const { x, y } = await peers();
    const gx = x.openSync(y.deviceId);
    const gy = y.openSync(x.deviceId);
    const earlier = sessionId();
    seal(gx, 'initiator', earlier);
    const old = seal(gy, 'responder', earlier);
    const id = sessionId();
    const offer = seal(gx, 'initiator', id);
    const answer = seal(gy, 'responder', id);
    const atX = await receive(gx, { role: 'responder', sessionId: id }, [old, answer]);
    expect(atX).toEqual({ message: answer.message, refused: ['malformed'] });
    const both = { initiator: offer, responder: answer };
    expect(await handshake(gx, gy, both, both)).toEqual(['fulfilled', 'fulfilled']);
  });

  it("opens X's offer of an earlier session at Y, whose answer X refuses, and Noise_XKpsk3 fails on it", async () => {
    const { x, y } = await peers();
    const gx = x.openSync(y.deviceId);
    const gy = y.openSync(x.deviceId);
    const earlier = sessionId();
    const old = seal(gx, 'initiator', earlier);
    const id = sessionId();
    const offer = seal(gx, 'initiator', id);
    // The old offer, replayed, reaches Y first: it opens, since Noise_Kpsk0 gives no replay protection.
    const atY = await receive(gy, { role: 'initiator' }, [old, offer]);
    expect(atY).toEqual({ message: old.message, refused: [] });
    const answer = seal(gy, 'responder', earlier);
    // X waits for an answer to this session: Y's is for the old one.
    const atX = await receive(gx, { role: 'responder', sessionId: id }, [answer]);
    expect(atX).toEqual({ message: undefined, refused: ['malformed'] });
    // Connected anyway, each binds a different offer: Noise_XKpsk3 fails on both sides.
    expect(
      await handshake(
        gx,
        gy,
        { initiator: offer, responder: answer },
        { initiator: old, responder: answer },
      ),
    ).toEqual(['rejected', 'rejected']);
  });

  it('refuses a payload addressed to another device (not-from-peer), each way, then takes its own', async () => {
    const { x, y, tablet, tabletIdentity } = await withTablet();
    const gx = x.openSync(y.deviceId);
    const gy = y.openSync(x.deviceId);
    const id = sessionId();
    // X's offer to the Tablet reaches Y before X's offer to Y.
    const toTablet = seal(x.openSync(tablet), 'initiator', id);
    const offer = seal(gx, 'initiator', id);
    const atY = await receive(gy, { role: 'initiator' }, [toTablet, offer]);
    expect(atY).toEqual({ message: offer.message, refused: ['not-from-peer'] });
    // The Tablet opens it: it was sealed to the Tablet, not broken.
    const atTablet = await receive(
      {
        identity: tabletIdentity,
        peerPublicKey: gx.identity.publicKey,
        vaultId: gx.vaultId,
        syncPskKey: gx.syncPskKey,
      },
      { role: 'initiator' },
      [toTablet],
    );
    expect(atTablet).toEqual({ message: toTablet.message, refused: [] });
    // Y's answer to the Tablet reaches X before Y's answer to X.
    const answerToTablet = seal(y.openSync(tablet), 'responder', id);
    const answer = seal(gy, 'responder', id);
    const atX = await receive(gx, { role: 'responder', sessionId: id }, [answerToTablet, answer]);
    expect(atX).toEqual({ message: answer.message, refused: ['not-from-peer'] });
  });
});

// The load measurement of D347: opt-in, since building 42,000 records takes minutes. Run it with
// `BV_LOAD_TEST=1 pnpm --filter @blindvault/tests exec vitest run sync.test.ts -t 'in bulk'`.
describe.skipIf(!process.env.BV_LOAD_TEST)('a bulk action on a large vault (D347)', () => {
  const ITEMS = 2000;

  it(
    'brings a bulk trash of 2,000 items × 20 versions to the other device in one live transfer',
    async () => {
      const { clock, x, y, shared } = await peers();
      const ids = [shared];
      for (let i = 1; i < ITEMS; i++) ids.push(await x.createItem(login(`Item ${String(i)}`)));
      // Each bulk tag stores one Item Version of every item: 20 of them fill every history.
      for (let i = 0; i < HISTORY_LIMIT; i++) {
        clock.t += MINUTE;
        expect(await x.addTag(ids, `t${String(i)}`)).toBe(ITEMS);
      }
      for (const id of ids.slice(0, 3)) expect(await history(x, id)).toHaveLength(HISTORY_LIMIT);
      await sync(x, y);
      expect(await held(y)).toEqual(await held(x));

      const live = await liveSync(x, y);
      clock.t += MINUTE;
      const start = performance.now();
      await x.trashItems(ids);
      const committed = performance.now() - start;
      await vi.waitFor(
        () => {
          expect(ids.every((id) => y.item(id)?.inTrash)).toBe(true);
        },
        { timeout: 10 * MINUTE, interval: 50 },
      );
      const arrived = performance.now() - start;
      expect(await held(y)).toEqual(await held(x));
      await live.end();
      console.log(
        `[load] node, fake-indexeddb: bulk trash of ${String(ITEMS)} items committed in ${String(Math.round(committed))} ms, merged on the other device after ${String(Math.round(arrived))} ms`,
      );
    },
    30 * MINUTE,
  );
});
