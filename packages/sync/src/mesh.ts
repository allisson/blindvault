// The mesh router (`sync-protocol.md` §3, §4.4, D349): automatic sync over a mailbox, one sync
// session per peer at once. The payload keeps no identity in the clear (D213), so each one a relay
// delivers is tried as an answer under the peers this device offered to, then as an offer under every
// Device record it holds, the retired ones included; the one that opens goes to its session as that
// session's delivery, and the session reads it again as in §4.3. A payload that opens under none is
// dropped without a notice, at most 30 of them a minute are tried, and no refusal is shown.

import type { DeviceIdentity, SymmetricKey } from '@blindvault/crypto';

import { DeliveryClosedError, type PayloadDelivery, PayloadQueue } from './delivery';
import { MAILBOX_SEEN_WINDOW_MS, type Mailbox, mailboxFilter } from './mailbox';
import { ReconnectionError, type ReconnectionKeys, openReconnection } from './reconnect';

/** Refused payloads tried in a sliding window, past which the rest are dropped untried (§4.4). */
export const MESH_REFUSED_LIMIT = 30;
export const MESH_REFUSED_WINDOW_MS = 60_000;

/** A Device record this device holds, not its own: whom a payload may be from or to. */
export interface MeshPeer {
  readonly deviceId: Uint8Array;
  readonly publicKey: Uint8Array;
}

export interface MeshRouterOptions {
  /** The mailbox, opened and closed by the caller. */
  readonly mailbox: Mailbox;
  /** The vault's relay topic (§4.4). */
  readonly topic: Uint8Array;
  /** This device's `deviceId`, for the offers that cross (§3). */
  readonly deviceId: Uint8Array;
  readonly identity: DeviceIdentity;
  readonly vaultId: Uint8Array;
  readonly syncPskKey: SymmetricKey;
  /**
   * Every Device record this device holds but its own, the retired ones included, so a retired
   * device that does not know it yet is told (D45, D219). Read at each payload.
   */
  readonly peers: () => readonly MeshPeer[];
  /** An offer from `peer` that opened, to answer as R: `delivery` already holds it. */
  readonly onOffer: (peer: MeshPeer, delivery: PayloadDelivery) => void;
  /** The subscription went live on a relay after being live on none, or back to none (D359). */
  readonly onLive?: (live: boolean) => void;
  readonly now?: () => number;
}

export interface MeshRouter {
  /**
   * The delivery of this device's offer to `peer`, as I, for the session `sessionId`: only an answer
   * to that session reaches it. `null` while `peer` has a session, or once the router is closed.
   */
  offer(peer: MeshPeer, sessionId: Uint8Array): PayloadDelivery | null;
  /** Stops reading the mailbox and ends every delivery. Idempotent. */
  close(): void;
}

interface Slot {
  readonly peer: MeshPeer;
  readonly queue: PayloadQueue;
  /** This device's offer awaiting its answer, or `null` once answered or for a session as R. */
  sessionId: Uint8Array | null;
  /** What this device last published for the session: its offer, while that awaits its answer. */
  sent?: Uint8Array;
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Whether `a` comes before `b`, bytewise. */
function before(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return a.length < b.length;
}

export function meshRouter(options: MeshRouterOptions): MeshRouter {
  const now = options.now ?? Date.now;
  const fresh = mailboxFilter(now);
  const sessions = new Map<string, Slot>();
  /** This device's own publications, which the mailbox delivers back, and when they went out. */
  const own = new Map<string, number>();
  /** When each refused payload of the window was tried, oldest first. */
  const refused: number[] = [];
  let closed = false;

  const keysFor = (peer: MeshPeer): ReconnectionKeys => ({
    identity: options.identity,
    peerPublicKey: peer.publicKey,
    vaultId: options.vaultId,
    syncPskKey: options.syncPskKey,
  });

  const forget = (at: number) => {
    for (const [key, when] of own) {
      if (at - when < MAILBOX_SEEN_WINDOW_MS) break;
      own.delete(key);
    }
  };

  const publish = (bytes: Uint8Array) => {
    const at = now();
    forget(at);
    // Delete first: `own` is kept in the order each was last published, for `forget`.
    own.delete(toHex(bytes));
    own.set(toHex(bytes), at);
    options.mailbox.publish(options.topic, bytes);
  };

  const delivery = (key: string, slot: Slot): PayloadDelivery => ({
    send(payload) {
      if (slot.queue.closed) return Promise.reject(new DeliveryClosedError());
      slot.sent = payload.slice();
      publish(slot.sent);
      return Promise.resolve();
    },
    receive: () => slot.queue.drain(),
    close() {
      slot.queue.close();
      if (sessions.get(key) === slot) sessions.delete(key);
    },
  });

  const open = (peer: MeshPeer, sessionId: Uint8Array | null) => {
    const key = toHex(peer.deviceId);
    const slot: Slot = { peer, queue: new PayloadQueue(), sessionId };
    sessions.set(key, slot);
    return { slot, delivery: delivery(key, slot) };
  };

  /** An offer from `peer` that opened: one session per peer, and the smaller I when two cross (§3). */
  const offered = (peer: MeshPeer, bytes: Uint8Array) => {
    const current = sessions.get(toHex(peer.deviceId));
    if (current) {
      if (current.sessionId === null) return;
      if (before(options.deviceId, peer.deviceId)) {
        // The peer offered without answering this device's offer: it may have missed it, offline
        // when it went out, so it goes out again (D354).
        if (current.sent) publish(current.sent);
        return;
      }
      current.queue.close();
    }
    const { slot, delivery: theirs } = open(peer, null);
    slot.queue.push(bytes);
    options.onOffer(peer, theirs);
  };

  /** Tries `bytes` under every key of §4.4; whether it opened under one. */
  const route = (bytes: Uint8Array): boolean => {
    for (const slot of sessions.values()) {
      if (slot.sessionId === null) continue;
      try {
        openReconnection(bytes, keysFor(slot.peer), {
          role: 'responder',
          sessionId: slot.sessionId,
        });
      } catch (error) {
        if (error instanceof ReconnectionError) continue;
        throw error;
      }
      slot.sessionId = null;
      slot.queue.push(bytes);
      return true;
    }
    for (const peer of options.peers()) {
      try {
        openReconnection(bytes, keysFor(peer), { role: 'initiator' });
      } catch (error) {
        if (error instanceof ReconnectionError) continue;
        throw error;
      }
      offered(peer, bytes);
      return true;
    }
    return false;
  };

  const unsubscribe = options.mailbox.subscribe(
    options.topic,
    (bytes) => {
      if (closed || !fresh(bytes)) return;
      const at = now();
      forget(at);
      if (own.has(toHex(bytes))) return;
      while (refused.length > 0 && at - (refused[0] ?? 0) >= MESH_REFUSED_WINDOW_MS)
        refused.shift();
      if (refused.length >= MESH_REFUSED_LIMIT) return;
      if (!route(bytes)) refused.push(at);
    },
    (live) => {
      if (!closed) options.onLive?.(live);
    },
  );

  return {
    offer(peer, sessionId) {
      if (closed || sessions.has(toHex(peer.deviceId))) return null;
      return open(peer, sessionId.slice()).delivery;
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      for (const slot of sessions.values()) slot.queue.close();
      sessions.clear();
    },
  };
}
