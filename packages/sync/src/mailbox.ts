// The mailbox (`sync-protocol.md` §4.5, D348, D349, D351, D352): opaque bytes between the devices of one
// vault, through the relays of this device's Local Config. It reads nothing in the bytes; the mesh
// above it reads each one as a reconnection payload. A relay may lose, duplicate, reorder, replay or
// inject bytes, and authentication comes only from `Noise_Kpsk0` and `Noise_XKpsk3`.

import { MAX_RECONNECTION_MESSAGE_LENGTH, MIN_RECONNECTION_MESSAGE_LENGTH } from './reconnect';

/** The relay topic's length: `BLAKE2b-256` of `K_relayTopic` and the `vaultId` (§4.4). */
export const RELAY_TOPIC_LENGTH = 32;

export interface Mailbox {
  /**
   * Sends `bytes` on `topic` to every relay connected now; a relay that is not connected misses
   * them, and nothing is queued. Nothing once closed.
   */
  publish(topic: Uint8Array, bytes: Uint8Array): void;
  /**
   * Calls `onBytes` with each `bytes` a relay delivers on `topic`, its own publications included,
   * until the returned function unsubscribes. Nothing once closed.
   */
  subscribe(topic: Uint8Array, onBytes: (bytes: Uint8Array) => void): () => void;
  /** Closes every relay connection. Idempotent. */
  close(): void;
}

/** Several mailboxes as one: the Nostr relays and the MQTT brokers of one Local Config (§4.6). */
export function mailboxes(list: readonly Mailbox[]): Mailbox {
  return {
    publish(topic, bytes) {
      for (const mailbox of list) mailbox.publish(topic, bytes);
    },
    subscribe(topic, onBytes) {
      const unsubscribes = list.map((mailbox) => mailbox.subscribe(topic, onBytes));
      return () => {
        for (const unsubscribe of unsubscribes) unsubscribe();
      };
    },
    close() {
      for (const mailbox of list) mailbox.close();
    },
  };
}

/** How long bytes a relay delivered are remembered: the payload timeout (§4.5, §12). */
export const MAILBOX_SEEN_WINDOW_MS = 10 * 60_000;
/** How many different bytes are remembered at most, the oldest forgotten first (D352). */
export const MAILBOX_SEEN_LIMIT = 1_000;

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Whether bytes a relay delivered are worth reading (§4.5): within the payload's bounds plus the
 * `version` byte, and not seen in the last 10 minutes, which a repeat restarts. Bytes it refuses are
 * dropped before any decryption and do not count toward the cap of 30 a minute.
 */
export function mailboxFilter(now: () => number = Date.now): (bytes: Uint8Array) => boolean {
  const seen = new Map<string, number>();
  return (bytes) => {
    if (bytes.length < MIN_RECONNECTION_MESSAGE_LENGTH + 1) return false;
    if (bytes.length > MAX_RECONNECTION_MESSAGE_LENGTH + 1) return false;
    const at = now();
    for (const [key, when] of seen) {
      if (at - when < MAILBOX_SEEN_WINDOW_MS) break;
      seen.delete(key);
    }
    const key = toHex(bytes);
    const repeat = seen.has(key);
    seen.delete(key);
    seen.set(key, at);
    if (seen.size > MAILBOX_SEEN_LIMIT) {
      for (const oldest of seen.keys()) {
        seen.delete(oldest);
        break;
      }
    }
    return !repeat;
  };
}

function checkTopic(topic: Uint8Array): void {
  if (topic.length !== RELAY_TOPIC_LENGTH) {
    throw new RangeError(`relay topic must be ${String(RELAY_TOPIC_LENGTH)} bytes`);
  }
}

const sameTopic = (a: Uint8Array, b: Uint8Array) => a.every((byte, i) => byte === b[i]);

export interface MemoryRelayOptions {
  /**
   * Sees every publication and returns the bytes to deliver in its place, in order: the same bytes,
   * changed ones, none, several, or bytes held back or recorded from earlier calls.
   */
  readonly intercept?: (topic: Uint8Array, bytes: Uint8Array) => readonly Uint8Array[];
}

export interface MemoryRelay {
  /** A mailbox connected to this relay. */
  mailbox(): Mailbox;
  /** Delivers bytes nobody published, as anyone who knows the topic could. */
  inject(topic: Uint8Array, bytes: Uint8Array): void;
}

interface Subscription {
  readonly topic: Uint8Array;
  readonly onBytes: (bytes: Uint8Array) => void;
  readonly owner: { closed: boolean };
}

/**
 * An in-memory relay standing for Nostr or MQTT in the protocol tests: what the mesh does over it, it
 * does over any mailbox (D215). Delivery is asynchronous, to every mailbox subscribed at that moment.
 */
export function memoryRelay(options: MemoryRelayOptions = {}): MemoryRelay {
  const subscriptions = new Set<Subscription>();
  const deliver = (topic: Uint8Array, bytes: Uint8Array) => {
    for (const each of [...subscriptions]) {
      if (subscriptions.has(each) && sameTopic(each.topic, topic)) {
        each.onBytes(bytes.slice());
      }
    }
  };
  const later = (topic: Uint8Array, bytes: readonly Uint8Array[]) => {
    queueMicrotask(() => {
      for (const each of bytes) deliver(topic, each);
    });
  };
  return {
    mailbox() {
      const owner = { closed: false };
      return {
        publish(topic, bytes) {
          checkTopic(topic);
          if (owner.closed) return;
          const copy = bytes.slice();
          const on = topic.slice();
          later(on, options.intercept ? options.intercept(on, copy) : [copy]);
        },
        subscribe(topic, onBytes) {
          checkTopic(topic);
          if (owner.closed) return () => undefined;
          const subscription: Subscription = { topic: topic.slice(), onBytes, owner };
          subscriptions.add(subscription);
          return () => {
            subscriptions.delete(subscription);
          };
        },
        close() {
          owner.closed = true;
          for (const each of subscriptions) if (each.owner === owner) subscriptions.delete(each);
        },
      };
    },
    inject(topic, bytes) {
      checkTopic(topic);
      later(topic.slice(), [bytes.slice()]);
    },
  };
}
