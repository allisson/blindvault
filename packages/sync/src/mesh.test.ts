import {
  type DeviceIdentity,
  Keyring,
  type SymmetricKey,
  generateDeviceIdentity,
  generateKey,
  initCrypto,
  randomBytes,
} from '@blindvault/crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import { DeliveryClosedError, type PayloadDelivery, receiveReconnection } from './delivery';
import { type MemoryRelay, memoryRelay } from './mailbox';
import {
  MESH_REFUSED_LIMIT,
  MESH_REFUSED_WINDOW_MS,
  type MeshPeer,
  type MeshRouter,
  meshRouter,
} from './mesh';
import { type Reconnection, type ReconnectionKeys, sealReconnection } from './reconnect';

beforeAll(initCrypto);

const vaultId = new Uint8Array(16).fill(0xa0);
const topic = new Uint8Array(32).fill(0x5a);
let keyring: Keyring;
let syncPskKey: SymmetricKey;
beforeAll(() => {
  keyring = new Keyring();
  syncPskKey = generateKey(keyring);
});

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const link = (role: Reconnection['role'], sessionId: Uint8Array): Reconnection => ({
  role,
  setup: role === 'initiator' ? 'actpass' : 'passive',
  sessionId,
  fingerprint: new Uint8Array(32).fill(role === 'initiator' ? 0x80 : 0x90),
  ufrag: 'Lh7R',
  pwd: 'aB3+/cD4eF5gH6iJ7kL8mN9o',
  candidates: [{ kind: 'host-ipv4', address: Uint8Array.of(192, 168, 1, 20), port: 54321 }],
});

interface Device {
  readonly identity: DeviceIdentity;
  readonly peer: MeshPeer;
}

/** A device whose `deviceId` is 16 bytes of `n`, so the order of `n` is the order of `deviceId`. */
function device(n: number): Device {
  const identity = generateDeviceIdentity(keyring);
  return {
    identity,
    peer: { deviceId: new Uint8Array(16).fill(n), publicKey: identity.publicKey },
  };
}

const keys = (from: Device, to: Device): ReconnectionKeys => ({
  identity: from.identity,
  peerPublicKey: to.peer.publicKey,
  vaultId,
  syncPskKey,
});

/** `from`'s payload to `to`, `version ‖ m`. */
const seal = (from: Device, to: Device, role: Reconnection['role'], sessionId: Uint8Array) =>
  sealReconnection(link(role, sessionId), keys(from, to)).bytes;

interface Node {
  readonly router: MeshRouter;
  readonly offers: { peer: MeshPeer; delivery: PayloadDelivery }[];
}

function node(
  relay: MemoryRelay,
  self: Device,
  peers: () => readonly Device[],
  now: () => number = () => 0,
): Node {
  const offers: Node['offers'] = [];
  const router = meshRouter({
    mailbox: relay.mailbox(),
    topic,
    deviceId: self.peer.deviceId,
    identity: self.identity,
    vaultId,
    syncPskKey,
    peers: () => peers().map((each) => each.peer),
    onOffer: (peer, delivery) => offers.push({ peer, delivery }),
    now,
  });
  return { router, offers };
}

/** Everything `delivery` holds now, without waiting for more. */
async function held(delivery: PayloadDelivery): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const reading = (async () => {
    for await (const each of delivery.receive()) out.push(each);
  })();
  await flush();
  delivery.close();
  await reading;
  return out;
}

/** Junk the size of a payload, version 3: it opens under no key. */
const junk = () => {
  const bytes = randomBytes(200);
  bytes[0] = 3;
  return bytes;
};

describe('mesh router (sync-protocol.md §3, §4.4, D349)', () => {
  it('hands an offer to the peer it is from, and routes the answer back to the offer', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const na = node(relay, a, () => [b]);
    const nb = node(relay, b, () => [a]);
    const sessionId = randomBytes(16);
    const mine = na.router.offer(b.peer, sessionId);
    if (!mine) throw new Error('no delivery');
    await mine.send(seal(a, b, 'initiator', sessionId));
    await flush();

    expect(na.offers).toHaveLength(0);
    expect(nb.offers).toHaveLength(1);
    const [{ peer, delivery }] = nb.offers as [Node['offers'][number]];
    expect(peer.deviceId).toEqual(a.peer.deviceId);
    const offer = await receiveReconnection(delivery, keys(b, a), { role: 'initiator' }, () => {
      throw new Error('refused');
    });
    expect(offer?.reconnection.sessionId).toEqual(sessionId);

    await delivery.send(seal(b, a, 'responder', sessionId));
    await flush();
    const answer = await receiveReconnection(
      mine,
      keys(a, b),
      { role: 'responder', sessionId },
      () => {
        throw new Error('refused');
      },
    );
    expect(answer?.reconnection.role).toBe('responder');
  });

  it('drops a payload to another device of the vault', async () => {
    const relay = memoryRelay();
    const [a, b, c] = [device(1), device(2), device(3)];
    const na = node(relay, a, () => [b, c]);
    const nc = node(relay, c, () => [a, b]);
    na.router.offer(b.peer, randomBytes(16));
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nc.offers).toHaveLength(0);
    expect(na.offers).toHaveLength(0);
  });

  it('reads the peers at each payload, the retired ones included by the caller', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const known: Device[] = [];
    const nb = node(relay, b, () => known);
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(0);
    known.push(a);
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers.map((each) => each.peer.deviceId)).toEqual([a.peer.deviceId]);
  });

  it('drops an offer from a peer that has a session, until that session closes', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const nb = node(relay, b, () => [a]);
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(1);
    expect(nb.router.offer(a.peer, randomBytes(16))).toBeNull();

    nb.offers[0]?.delivery.close();
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(2);
  });

  it('refuses a second offer to a peer that has a session', () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const na = node(relay, a, () => [b]);
    expect(na.router.offer(b.peer, randomBytes(16))).not.toBeNull();
    expect(na.router.offer(b.peer, randomBytes(16))).toBeNull();
  });

  it('keeps the offer of the smaller deviceId when two offers cross', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const na = node(relay, a, () => [b]);
    const nb = node(relay, b, () => [a]);
    const fromA = randomBytes(16);
    const fromB = randomBytes(16);
    const toB = na.router.offer(b.peer, fromA);
    const toA = nb.router.offer(a.peer, fromB);
    if (!toB || !toA) throw new Error('no delivery');
    await Promise.all([
      toB.send(seal(a, b, 'initiator', fromA)),
      toA.send(seal(b, a, 'initiator', fromB)),
    ]);
    await flush();

    expect(na.offers).toHaveLength(0);
    expect(nb.offers.map((each) => each.peer.deviceId)).toEqual([a.peer.deviceId]);
    await expect(toA.send(seal(b, a, 'initiator', fromB))).rejects.toThrow(DeliveryClosedError);
    expect(await held(toA)).toEqual([]);

    const answer = nb.offers[0]?.delivery;
    if (!answer) throw new Error('no offer');
    await answer.send(seal(b, a, 'responder', fromA));
    await flush();
    const opened = await receiveReconnection(
      toB,
      keys(a, b),
      { role: 'responder', sessionId: fromA },
      () => {
        throw new Error('refused');
      },
    );
    expect(opened?.reconnection.sessionId).toEqual(fromA);
  });

  it('publishes its kept offer again when it drops a crossing one, for a peer that missed it (D354)', async () => {
    const relay = memoryRelay();
    const [a, b, c] = [device(1), device(2), device(3)];
    const na = node(relay, a, () => [b, c]);
    const nc = node(relay, c, () => [a, b]);
    const sent: Uint8Array[] = [];
    relay.mailbox().subscribe(topic, (bytes) => sent.push(bytes));
    // A offers while B is offline: B misses it.
    const fromA = randomBytes(16);
    const toB = na.router.offer(b.peer, fromA);
    if (!toB) throw new Error('no delivery');
    const offer = seal(a, b, 'initiator', fromA);
    await toB.send(offer);
    await flush();
    // B comes online and offers in turn; A keeps its own and publishes it again, once.
    const nb = node(relay, b, () => [a, c]);
    const fromB = randomBytes(16);
    const toA = nb.router.offer(a.peer, fromB);
    if (!toA) throw new Error('no delivery');
    await toA.send(seal(b, a, 'initiator', fromB));
    await flush();
    await flush();
    expect(
      sent.filter((each) => each.length === offer.length && each.every((v, i) => v === offer[i])),
    ).toHaveLength(2);
    expect(na.offers).toHaveLength(0);
    expect(nb.offers.map((each) => each.peer.deviceId)).toEqual([a.peer.deviceId]);
    expect(await held(toA)).toEqual([]);
    // C saw A's offer the first time: the copy is dropped untried, not counted as refused.
    expect(nc.offers).toHaveLength(0);
  });

  it('publishes nothing again for an offer dropped once its own was answered', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const na = node(relay, a, () => [b]);
    const sessionId = randomBytes(16);
    const toB = na.router.offer(b.peer, sessionId);
    if (!toB) throw new Error('no delivery');
    await toB.send(seal(a, b, 'initiator', sessionId));
    relay.inject(topic, seal(b, a, 'responder', sessionId));
    await flush();
    const sent: Uint8Array[] = [];
    relay.mailbox().subscribe(topic, (bytes) => sent.push(bytes));
    relay.inject(topic, seal(b, a, 'initiator', randomBytes(16)));
    await flush();
    await flush();
    expect(sent).toHaveLength(1);
    expect(na.offers).toHaveLength(0);
  });

  it('keeps an offer that was answered: an old offer replayed cannot end it', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const nb = node(relay, b, () => [a]);
    const sessionId = randomBytes(16);
    const toA = nb.router.offer(a.peer, sessionId);
    if (!toA) throw new Error('no delivery');
    relay.inject(topic, seal(a, b, 'responder', sessionId));
    await flush();
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    relay.inject(topic, seal(a, b, 'responder', sessionId));
    await flush();
    expect(nb.offers).toHaveLength(0);
    expect(await held(toA)).toHaveLength(1);
  });

  it('closing a delivery the router replaced leaves the new session', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const nb = node(relay, b, () => [a]);
    const toA = nb.router.offer(a.peer, randomBytes(16));
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(1);
    toA?.close();
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(1);
  });

  it('routes an answer only for the session it answers', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const na = node(relay, a, () => [b]);
    const sessionId = randomBytes(16);
    const toB = na.router.offer(b.peer, sessionId);
    if (!toB) throw new Error('no delivery');
    relay.inject(topic, seal(b, a, 'responder', randomBytes(16)));
    await flush();
    expect(await held(toB)).toEqual([]);
  });

  it('routes an answer only to a peer it offered to', async () => {
    const relay = memoryRelay();
    const [a, b, c] = [device(1), device(2), device(3)];
    const na = node(relay, a, () => [b, c]);
    const sessionId = randomBytes(16);
    const toB = na.router.offer(b.peer, sessionId);
    if (!toB) throw new Error('no delivery');
    relay.inject(topic, seal(c, a, 'responder', sessionId));
    await flush();
    expect(na.offers).toHaveLength(0);
    expect(await held(toB)).toEqual([]);
  });

  it('hands bytes a relay delivers twice once', async () => {
    const relay = memoryRelay();
    const [a, b] = [device(1), device(2)];
    const nb = node(relay, b, () => [a]);
    const offer = seal(a, b, 'initiator', randomBytes(16));
    relay.inject(topic, offer);
    await flush();
    nb.offers[0]?.delivery.close();
    relay.inject(topic, offer);
    await flush();
    expect(nb.offers).toHaveLength(1);
  });

  describe('the cap of 30 refused payloads a minute (§4.4)', () => {
    it('tries a payload while fewer than 30 were refused in the minute before it', async () => {
      const relay = memoryRelay();
      const [a, b] = [device(1), device(2)];
      const nb = node(relay, b, () => [a]);
      for (let i = 0; i < MESH_REFUSED_LIMIT - 1; i++) relay.inject(topic, junk());
      relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers).toHaveLength(1);
    });

    it('drops payloads untried past 30, for 60 seconds', async () => {
      const relay = memoryRelay();
      const [a, b] = [device(1), device(2)];
      let at = 1_000_000;
      const nb = node(
        relay,
        b,
        () => [a],
        () => at,
      );
      for (let i = 0; i < MESH_REFUSED_LIMIT; i++) relay.inject(topic, junk());
      relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers).toHaveLength(0);

      at += MESH_REFUSED_WINDOW_MS - 1;
      relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers).toHaveLength(0);

      at += 1;
      relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers).toHaveLength(1);
    });

    it('counts a payload of another version and an answer of another session', async () => {
      const relay = memoryRelay();
      const [a, b] = [device(1), device(2)];
      const nb = node(relay, b, () => [a]);
      nb.router.offer(a.peer, randomBytes(16));
      const other = seal(a, b, 'initiator', randomBytes(16));
      other[0] = 4;
      relay.inject(topic, other);
      relay.inject(topic, seal(a, b, 'responder', randomBytes(16)));
      for (let i = 0; i < MESH_REFUSED_LIMIT - 2; i++) relay.inject(topic, junk());
      relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers).toHaveLength(0);
    });

    it('does not count an offer dropped because its peer has a session', async () => {
      const relay = memoryRelay();
      const [a, b, c] = [device(1), device(2), device(3)];
      const nb = node(relay, b, () => [a, c]);
      for (let i = 0; i <= MESH_REFUSED_LIMIT; i++) {
        relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
      }
      relay.inject(topic, seal(c, b, 'initiator', randomBytes(16)));
      await flush();
      expect(nb.offers.map((each) => each.peer.deviceId)).toEqual([
        a.peer.deviceId,
        c.peer.deviceId,
      ]);
    });

    it('drops its own publications untried', async () => {
      const relay = memoryRelay();
      const [a, b] = [device(1), device(2)];
      const strangers = Array.from({ length: MESH_REFUSED_LIMIT }, (_, i) => device(10 + i));
      const na = node(relay, a, () => [b, ...strangers]);
      for (const each of strangers) {
        const sessionId = randomBytes(16);
        await na.router.offer(each.peer, sessionId)?.send(seal(a, each, 'initiator', sessionId));
      }
      relay.inject(topic, seal(b, a, 'initiator', randomBytes(16)));
      await flush();
      expect(na.offers).toHaveLength(1);
    });

    it('forgets its own publications after the payload timeout', async () => {
      const relay = memoryRelay();
      const [a, b, c] = [device(1), device(2), device(3)];
      let at = 0;
      const na = node(
        relay,
        a,
        () => [b, c],
        () => at,
      );
      const sessionId = randomBytes(16);
      const mine = seal(a, c, 'initiator', sessionId);
      await na.router.offer(c.peer, sessionId)?.send(mine);
      await flush();
      at = 10 * 60_000;
      relay.inject(topic, mine);
      for (let i = 0; i < MESH_REFUSED_LIMIT - 1; i++) relay.inject(topic, junk());
      relay.inject(topic, seal(b, a, 'initiator', randomBytes(16)));
      await flush();
      expect(na.offers).toHaveLength(0);
    });
  });

  it('close unsubscribes from the mailbox once', () => {
    let subscribed = 0;
    let unsubscribed = 0;
    const a = device(1);
    const router = meshRouter({
      mailbox: {
        publish: () => undefined,
        subscribe: () => {
          subscribed++;
          return () => {
            unsubscribed++;
          };
        },
        close: () => undefined,
      },
      topic,
      deviceId: a.peer.deviceId,
      identity: a.identity,
      vaultId,
      syncPskKey,
      peers: () => [],
      onOffer: () => undefined,
    });
    expect([subscribed, unsubscribed]).toEqual([1, 0]);
    router.close();
    router.close();
    expect([subscribed, unsubscribed]).toEqual([1, 1]);
  });

  it('close ends every delivery and stops reading the mailbox', async () => {
    const relay = memoryRelay();
    const [a, b, c] = [device(1), device(2), device(3)];
    const nb = node(relay, b, () => [a, c]);
    const toC = nb.router.offer(c.peer, randomBytes(16));
    relay.inject(topic, seal(a, b, 'initiator', randomBytes(16)));
    await flush();
    nb.router.close();
    nb.router.close();
    if (!toC) throw new Error('no delivery');
    expect(await held(toC)).toEqual([]);
    await expect(toC.send(junk())).rejects.toThrow(DeliveryClosedError);
    await expect(nb.offers[0]?.delivery.send(junk())).rejects.toThrow(DeliveryClosedError);
    expect(nb.router.offer(c.peer, randomBytes(16))).toBeNull();
    relay.inject(topic, seal(c, b, 'initiator', randomBytes(16)));
    await flush();
    expect(nb.offers).toHaveLength(1);
  });
});

describe('meshRouter: live (D359)', () => {
  it("hears its subscription's live changes, and none once closed", async () => {
    const relay = memoryRelay({ connected: false });
    const mailbox = relay.mailbox();
    const self = device(1);
    const changes: boolean[] = [];
    const router = meshRouter({
      mailbox,
      topic,
      deviceId: self.peer.deviceId,
      identity: self.identity,
      vaultId,
      syncPskKey,
      peers: () => [],
      onOffer: () => undefined,
      onLive: (live) => changes.push(live),
    });
    mailbox.connect(true);
    mailbox.connect(false);
    mailbox.connect(true);
    expect(changes).toEqual([true, false, true]);
    router.close();
    mailbox.connect(false);
    await flush();
    expect(changes).toEqual([true, false, true]);
  });
});
