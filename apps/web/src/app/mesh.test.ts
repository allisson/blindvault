// Automatic sync over an in-memory relay (D349): three devices of one vault, each with its own
// IndexedDB, its own mesh and a port in place of WebRTC that can keep a pair from connecting. The
// router is tested in `packages/sync` (the cap, the echo, the crossing rule); here, what the mesh
// adds: one session per pair, edits reaching every device, forwarding across a pair that cannot
// connect and stopping at a record held, the retired peer told through the relay, and reconnection.

import { parseBackup, restoreWithPhrase } from '@blindvault/backup';
import {
  Keyring,
  MEMLIMIT,
  type SymmetricKey,
  derivePrfKek,
  generateRecoveryPhrase,
  initCrypto,
  randomBytes,
} from '@blindvault/crypto';
import { VaultDatabase } from '@blindvault/storage';
import {
  type MemoryPair,
  type MemoryRelay,
  type MemoryRelayOptions,
  SESSION_TIMEOUT_MS,
  memoryPair,
  memoryRelay,
} from '@blindvault/sync';
import {
  type BackupFile,
  type ItemInput,
  type RecordStore,
  type SyncGrant,
  VaultSession,
  parseLocalConfig,
} from '@blindvault/vault';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { MESH_RETRY_MS, Mesh, addMeshResult } from './mesh';
import { NO_RESULT, type SyncPort } from './sync';

beforeAll(initCrypto);

// Node's, which fake-indexeddb runs on and the fake timers leave alone; the app's types have none.
declare function setImmediate(callback: () => void): void;

const PARAMS = { opslimit: 2, memlimit: MEMLIMIT };
const DESCRIPTION = {
  ufrag: 'abcd',
  pwd: 'a'.repeat(22),
  candidates: [{ kind: 'host-ipv4', address: Uint8Array.of(192, 168, 1, 2), port: 5000 }],
} as const;

const sessions: VaultSession[] = [];
const databases: VaultDatabase[] = [];
const meshes: Mesh[] = [];

afterEach(() => {
  for (const m of meshes.splice(0)) m.end();
  for (const s of sessions.splice(0)) s.lock();
  for (const d of databases.splice(0)) d.close();
  vi.useRealTimers();
});

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

function kek(keyring: Keyring, seed: number): SymmetricKey {
  const authenticatorData = new Uint8Array(37);
  authenticatorData[32] = 0x05;
  return derivePrfKek(keyring, { authenticatorData, prfOutput: new Uint8Array(32).fill(seed) });
}

function login(title: string): ItemInput {
  return { templateId: 'login', templateVersion: 1, title, fields: [], tags: [] };
}

function joined(file: BackupFile): Uint8Array {
  const bytes = new Uint8Array(file.parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of file.parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return bytes;
}

function lazyStore(): RecordStore {
  const factory = new IDBFactory();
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
        databases.push(db);
      }
      await db.commit(commit);
    },
  };
}

/** X created the vault; Y and Z restored it and were re-admitted by X; each holds the other two. */
async function vault() {
  const keyring = new Keyring();
  const phrase = generateRecoveryPhrase(keyring);
  const x = await VaultSession.create({
    store: lazyStore(),
    keyring,
    kek: kek(keyring, 1),
    recoveryEntropy: phrase.entropy,
    salt: new Uint8Array(16).fill(7),
    kdfParams: PARAMS,
    displayName: 'X',
  });
  sessions.push(x);
  await x.createItem(login('Shared'));
  const caller = new Keyring();
  const file = joined(await x.exportBackup({ kek: kek(caller, 1), method: 'password' }));
  caller.wipeAll();
  const restore = async (seed: number, name: string) => {
    const restoring = new Keyring();
    const session = await VaultSession.restore({
      store: lazyStore(),
      keyring: restoring,
      kek: kek(restoring, seed),
      salt: new Uint8Array(16).fill(seed),
      kdfParams: PARAMS,
      backup: await restoreWithPhrase(restoring, await parseBackup(file), phrase.words),
    });
    sessions.push(session);
    const gx = x.openReadmission();
    const gs = session.openReadmission();
    await gx.admit({ own: false, peer: true }, gs.identity.publicKey, name, 'X');
    await gs.merge(await gx.records(), gx.identity.publicKey);
    await gx.merge(await gs.records(), gs.identity.publicKey);
    return session;
  };
  const y = await restore(2, 'Y');
  const z = await restore(3, 'Z');
  // Y and Z learn of each other from X.
  for (const s of [y, z]) {
    const fromX = x.openSync(s.deviceId);
    await s.openSync(x.deviceId).merge(await fromX.records(await fromX.summary()));
  }
  return { x, y, z };
}

/** WebRTC replaced by one in-memory link per session; a blocked pair never connects. */
function network() {
  const links = new Map<
    string,
    { pair: MemoryPair; from: string; open: () => void; opened: Promise<void> }
  >();
  const blocked = new Set<string>();
  const pairOf = (a: string, b: string) => [a, b].sort().join('');
  const connected: MemoryPair[] = [];
  const offers: string[] = [];
  const port = (name: string): SyncPort => ({
    offerLink: (sessionId) => {
      let open!: () => void;
      const opened = new Promise<void>((resolve) => {
        open = resolve;
      });
      const pair = memoryPair();
      offers.push(name);
      links.set(hex(sessionId), { pair, from: name, open, opened });
      return Promise.resolve({
        link: {
          role: 'initiator',
          setup: 'actpass',
          fingerprint: new Uint8Array(32).fill(0x10),
          ...DESCRIPTION,
          sessionId: sessionId.slice(),
        },
        accept: () => {
          open();
          connected.push(pair);
          return Promise.resolve(pair.a);
        },
        close: () => {
          pair.a.close();
        },
      });
    },
    answerLink: (offer) => {
      const link = links.get(hex(offer.sessionId));
      if (!link || blocked.has(pairOf(link.from, name))) {
        return Promise.reject(new Error('unreachable'));
      }
      return Promise.resolve({
        link: {
          role: 'responder',
          setup: 'active',
          fingerprint: new Uint8Array(32).fill(0x30),
          ...DESCRIPTION,
          sessionId: offer.sessionId.slice(),
        },
        transport: link.opened.then(() => link.pair.b),
        close: () => {
          link.pair.b.close();
        },
      });
    },
  });
  return {
    port,
    connected,
    offers,
    block: (a: string, b: string) => blocked.add(pairOf(a, b)),
  };
}

/** Every live transfer a device merged, by the peer it came from, and what it wrote. */
type Merges = { from: string; written: number }[];

function online(
  session: VaultSession,
  name: string,
  relay: MemoryRelay,
  net: ReturnType<typeof network>,
  names: Map<string, string>,
) {
  const merges: Merges = [];
  const mailbox = relay.mailbox();
  const mesh = new Mesh({
    port: net.port(name),
    mailbox,
    grant: session.openMesh(),
    openSync: (peer, purpose): SyncGrant => {
      const grant = session.openSync(peer, purpose);
      const from = names.get(hex(peer)) ?? '?';
      return {
        ...grant,
        mergeLive: async (envelopes) => {
          const result = await grant.mergeLive(envelopes);
          merges.push({ from, written: result.written.length });
          return result;
        },
      };
    },
    stun: { kind: 'default' },
    onChange: () => undefined,
  });
  meshes.push(mesh);
  mesh.start();
  return { mesh, merges, mailbox };
}

async function mesh3(options: MemoryRelayOptions = {}) {
  const { x, y, z } = await vault();
  const names = new Map([
    [hex(x.deviceId), 'X'],
    [hex(y.deviceId), 'Y'],
    [hex(z.deviceId), 'Z'],
  ]);
  const relay = memoryRelay(options);
  const net = network();
  const start = (session: VaultSession, name: string) => online(session, name, relay, net, names);
  return { x, y, z, relay, net, start };
}

const titles = (session: VaultSession) =>
  session
    .items()
    .map((v) => v.item?.title)
    .sort();

const live = (mesh: Mesh) =>
  mesh.sessions.filter((s) => s.stage.kind === 'synced' && s.stage.live).map((s) => s.peer.name);

/** The sessions with `name`: an offer to a device not online waits for its answer meanwhile. */
const withPeer = (mesh: Mesh, name: string) => mesh.sessions.filter((s) => s.peer.name === name);

const WAIT = { timeout: 10_000 };

/**
 * Under fake timers, which `vi.waitFor` would move: lets the in-memory links and IndexedDB run,
 * without moving the clock, until `check` passes.
 */
async function until(check: () => void): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      check();
      return;
    } catch (error) {
      if (i > 5_000) throw error;
    }
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  }
}

describe('automatic sync over a relay (D349)', { timeout: 60_000 }, () => {
  it('connects every pair once, crossing offers included, and an edit reaches the other two', async () => {
    const { x, y, z, net, start } = await mesh3();
    // All three online at once: every pair's offers cross, and each keeps one session.
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    const mz = start(z, 'Z');
    await vi.waitFor(() => {
      expect(live(mx.mesh).sort()).toEqual(['Y', 'Z']);
      expect(live(my.mesh).sort()).toEqual(['X', 'Z']);
      expect(live(mz.mesh).sort()).toEqual(['X', 'Y']);
    }, WAIT);
    expect(net.connected).toHaveLength(3);

    await x.createItem(login('Edit on X'));
    await vi.waitFor(() => {
      expect(titles(y)).toContain('Edit on X');
      expect(titles(z)).toContain('Edit on X');
    }, WAIT);
    // Each got it straight from X; the copy Y or Z then forwarded to the other wrote nothing, so
    // forwarding stopped there.
    await vi.waitFor(() => {
      expect(my.merges.filter((m) => m.from === 'X')).toEqual([{ from: 'X', written: 1 }]);
      expect(mz.merges.filter((m) => m.from === 'X')).toEqual([{ from: 'X', written: 1 }]);
    }, WAIT);
    await new Promise((resolve) => setTimeout(resolve, 50));
    for (const m of [...my.merges, ...mz.merges].filter((m) => m.from !== 'X')) {
      expect(m.written).toBe(0);
    }
    expect(mx.merges).toEqual([]);
  });

  it('forwards a record across a pair that cannot connect, never back to its origin', async () => {
    const { x, y, z, net, start } = await mesh3();
    net.block('Y', 'Z');
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    const mz = start(z, 'Z');
    await vi.waitFor(() => {
      expect(live(mx.mesh).sort()).toEqual(['Y', 'Z']);
      expect(live(my.mesh)).toEqual(['X']);
      expect(live(mz.mesh)).toEqual(['X']);
    }, WAIT);

    await y.createItem(login('Edit on Y'));
    await vi.waitFor(() => {
      expect(titles(z)).toContain('Edit on Y');
    }, WAIT);
    expect(titles(x)).toContain('Edit on Y');
    expect(mz.merges).toEqual([{ from: 'X', written: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // X merged Y's write and sent it to Z only: nothing came back to Y.
    expect(my.merges).toEqual([]);
  });

  it('a peer that has a session drops a payload to another device without a notice', async () => {
    const { x, y, z, start } = await mesh3();
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    await vi.waitFor(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
    }, WAIT);
    // Z's offers reach X and Y; Y's later offers to Z, when Z comes online, are to Z only.
    const mz = start(z, 'Z');
    await vi.waitFor(() => {
      expect(live(mz.mesh).sort()).toEqual(['X', 'Y']);
    }, WAIT);
    for (const m of [mx, my, mz]) {
      expect(m.mesh.sessions.every((s) => s.stage.kind !== 'failed')).toBe(true);
      expect(m.mesh.sessions).toHaveLength(2);
    }
  });

  it('tells a retired peer through the relay, which ends its mesh (D45, D219)', async () => {
    const { x, z, start } = await mesh3();
    await x.retireDevice(z.deviceId);
    start(x, 'X');
    const mz = start(z, 'Z');
    await vi.waitFor(() => {
      expect(z.retired).toBe(true);
    }, WAIT);
    await vi.waitFor(() => {
      expect(
        mz.mesh.over,
        JSON.stringify(mz.mesh.sessions.map((x) => [x.peer.name, x.stage])),
      ).toBe(true);
    }, WAIT);
    expect(mz.mesh.sessions).toEqual([]);
  });

  it('a forwarded retirement sends the retired peer only its record (CRYPTO-INV-015)', async () => {
    const { x, y, z, net, start } = await mesh3();
    net.block('X', 'Z');
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    const mz = start(z, 'Z');
    await vi.waitFor(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh).sort()).toEqual(['X', 'Z']);
    }, WAIT);
    // X retires Z, then writes: Y forwards the retirement, and Z gets that record and nothing else.
    await x.retireDevice(z.deviceId);
    await x.createItem(login('After the retirement'));
    await vi.waitFor(() => {
      expect(z.retired).toBe(true);
      expect(mz.mesh.over).toBe(true);
    }, WAIT);
    expect(titles(y)).toContain('After the retirement');
    expect(titles(z)).not.toContain('After the retirement');
    expect(mz.merges).toEqual([]);
  });

  it('offers again after a closed channel, until a session connects', async () => {
    const { x, y, net, start } = await mesh3();
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    await vi.waitFor(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
    }, WAIT);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    net.connected[0]?.a.close();
    await until(() => {
      expect(withPeer(mx.mesh, 'Y')).toEqual([]);
      expect(withPeer(my.mesh, 'X')).toEqual([]);
    });
    await vi.advanceTimersByTimeAsync(MESH_RETRY_MS[0] - 1);
    expect(net.connected).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
    });
    // Both offered at 5 seconds; their offers crossed and one session connected.
    expect(net.connected).toHaveLength(2);
  });

  it('replaces an unanswered offer at each retry, then every 2 minutes', async () => {
    const { x, y, net, start } = await mesh3();
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // The channel closes, then Y goes away: it no longer reads the relay.
    net.connected[0]?.a.close();
    await until(() => {
      expect(withPeer(mx.mesh, 'Y')).toEqual([]);
      expect(withPeer(my.mesh, 'X')).toEqual([]);
    });
    my.mesh.end();
    const before = net.offers.length;
    const stages: string[] = [];
    for (const [i, delay] of [...MESH_RETRY_MS, MESH_RETRY_MS[2]].entries()) {
      await vi.advanceTimersByTimeAsync(delay);
      // One offer at a time, each a fresh one.
      expect(withPeer(mx.mesh, 'Y')).toHaveLength(1);
      stages.push(withPeer(mx.mesh, 'Y')[0]?.stage.kind ?? '');
      expect(net.offers).toHaveLength(before + i + 1);
    }
    expect(stages).toEqual(['offer', 'offer', 'offer', 'offer']);
  });

  it('ends every session and offers no more after End or a lock', async () => {
    const { x, y, net, start } = await mesh3();
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mx.mesh.end();
    expect(mx.mesh.over).toBe(true);
    expect(mx.mesh.sessions).toEqual([]);
    // Y saw X end the session, not a closed channel: neither offers again.
    await until(() => {
      expect(withPeer(my.mesh, 'X')).toEqual([]);
    });
    await vi.advanceTimersByTimeAsync(10 * MESH_RETRY_MS[2]);
    expect(withPeer(my.mesh, 'X')).toEqual([]);
    expect(net.connected).toHaveLength(1);
  });

  it('a relay that changes, replays, floods, drops or delays offers only delays sync (D349, D358)', async () => {
    let relayIs: 'hostile' | 'holding' | 'honest' = 'hostile';
    let topic: Uint8Array = new Uint8Array(32);
    const changed: Uint8Array[] = [];
    const held: Uint8Array[] = [];
    const { x, y, relay, net, start } = await mesh3({
      intercept: (on, bytes) => {
        topic = on;
        if (relayIs === 'holding') {
          held.push(bytes);
          return [];
        }
        if (relayIs === 'honest') return [bytes];
        // The original dropped; one bit of it changed, then every change before it replayed.
        const one = bytes.slice();
        one[one.length - 1] = (one.at(-1) ?? 0) ^ 1;
        changed.push(one);
        return [one, ...changed.slice(0, -1)];
      },
    });
    const before = x.items();
    // Date too: the cap of refused payloads counts by the clock.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    await until(() => {
      expect(changed.length).toBeGreaterThanOrEqual(2);
    });
    // A flood of payloads of a valid length that nobody sealed.
    for (let i = 0; i < 40; i++) relay.inject(topic, randomBytes(200));
    await y.createItem(login('Made on Y'));

    // The offers expire unanswered; the first retry is held back.
    await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS);
    relayIs = 'holding';
    await vi.advanceTimersByTimeAsync(MESH_RETRY_MS[0]);
    expect(held.length).toBeGreaterThan(0);
    // Nothing authenticated, nothing merged, no record changed.
    expect(net.connected).toEqual([]);
    expect([...live(mx.mesh), ...live(my.mesh)]).toEqual([]);
    expect([...mx.merges, ...my.merges]).toEqual([]);
    expect(x.items()).toEqual(before);

    // Delivered late, by a relay now honest: the retry connects them.
    relayIs = 'honest';
    for (const bytes of held) relay.inject(topic, bytes);
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
      expect(titles(x)).toContain('Made on Y');
    });
    expect(titles(x)).toEqual(titles(y));
  });

  it('offers once the relay is live: devices that start while it connects sync within seconds (D359)', async () => {
    const { x, y, net, start } = await mesh3({ connected: false });
    await y.createItem(login('Made on Y'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const mx = start(x, 'X');
    const my = start(y, 'Y');
    // Both relays still in their handshakes: what the devices publish now is lost.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(net.connected).toEqual([]);
    mx.mailbox.connect(true);
    my.mailbox.connect(true);
    // Long before the lost offers expire (D358): the subscriptions are live, the offers go out now.
    await vi.advanceTimersByTimeAsync(MESH_RETRY_MS[0]);
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
      expect(titles(x)).toContain('Made on Y');
    });
  });

  it('a device whose relay is down while a peer comes online syncs within seconds of reconnecting (D359)', async () => {
    const { x, y, net, start } = await mesh3();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const mx = start(x, 'X');
    // X's offer goes out while Y is not online yet, and nobody reads it.
    await vi.advanceTimersByTimeAsync(1_000);
    mx.mailbox.connect(false);
    // Y comes online while X's relay is down: Y's offer is lost.
    const my = start(y, 'Y');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(net.connected).toEqual([]);
    mx.mailbox.connect(true);
    await vi.advanceTimersByTimeAsync(MESH_RETRY_MS[0]);
    await until(() => {
      expect(live(mx.mesh)).toEqual(['Y']);
      expect(live(my.mesh)).toEqual(['X']);
    });
  });
});

describe('the automatic sync result (D349)', () => {
  it('adds up every merge, and a notice stays new until seen', () => {
    const one = addMeshResult(undefined, { ...NO_RESULT, added: 1, written: [new Uint8Array(1)] });
    expect(one).toEqual({ result: { ...NO_RESULT, added: 1 }, unseen: false });
    const two = addMeshResult(one, { ...NO_RESULT, replaced: 2, phraseChanged: true });
    expect(two.result).toMatchObject({ added: 1, replaced: 2, phraseChanged: true, written: [] });
    expect(two.unseen).toBe(true);
    // A merge with no notice keeps the earlier one new.
    expect(addMeshResult({ ...two, unseen: true }, NO_RESULT).unseen).toBe(true);
    expect(addMeshResult({ ...two, unseen: false }, NO_RESULT).unseen).toBe(false);
  });
});
