// The mailbox (`sync-protocol.md` §4.5, D348, D349, D351): opaque bytes between the devices of one
// vault, through the relays of this device's Local Config. It reads nothing in the bytes; the mesh
// above it reads each one as a reconnection payload. A relay may lose, duplicate, reorder, replay or
// inject bytes, and authentication comes only from `Noise_Kpsk0` and `Noise_XKpsk3`.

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
