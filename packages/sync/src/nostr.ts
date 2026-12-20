// The Nostr mailbox (`sync-protocol.md` §4.5, NIP-01, D348, D350, D351). Each payload goes out as an
// ephemeral event of kind 25051 to every relay connected now, tagged with the topic in hex and
// signed by a key made for that event only. Received events are read only after the relay's `EOSE`,
// since relays replay ephemeral events, and their `id`, `pubkey` and `sig` are never checked: the
// relay is not trusted, and authentication comes only from `Noise_Kpsk0` and `Noise_XKpsk3`.

import { randomBytes, sha256 } from '@blindvault/crypto';
import { schnorr } from '@noble/curves/secp256k1.js';

import { type Mailbox, RELAY_TOPIC_LENGTH, liveCount, mailboxFilter } from './mailbox';
import { type OpenRelaySocket, type RelayLink, checkRelayUrl, relayLink } from './relay-socket';
import { openWebSocket } from './websocket';

/** The event kind, in NIP-01's ephemeral range: relays forward it and store none (D348). */
export const NOSTR_KIND = 25051;
/** A frame above this closes the connection (§4.5). */
export const MAX_NOSTR_FRAME_BYTES = 16 * 1024;

const SUB_ID_LENGTH = 16;
const SECRET_KEY_LENGTH = 32;
const AUX_RAND_LENGTH = 32;

export interface NostrMailboxOptions {
  /** The `wss:` addresses of the Nostr relays in Local Config (§4.6). */
  readonly relays: readonly string[];
  /** Opens a WebSocket; the browser's own unless a test serves the relays. */
  readonly openSocket?: OpenRelaySocket;
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Standard base64 with padding, in its one canonical spelling; `null` for anything else. */
function fromBase64(text: string): Uint8Array | null {
  if (!BASE64.test(text)) return null;
  const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  return toBase64(bytes) === text ? bytes : null;
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** A NIP-01 event of kind 25051 carrying `bytes` on `topicHex`, signed with a fresh key. */
function signedEvent(topicHex: string, bytes: Uint8Array) {
  const secretKey = randomBytes(SECRET_KEY_LENGTH);
  try {
    const pubkey = toHex(schnorr.getPublicKey(secretKey));
    const created_at = Math.floor(Date.now() / 1000);
    const tags = [['t', topicHex]];
    const content = toBase64(bytes);
    const serialized = JSON.stringify([0, pubkey, created_at, NOSTR_KIND, tags, content]);
    const id = sha256(new TextEncoder().encode(serialized));
    const sig = toHex(schnorr.sign(id, secretKey, randomBytes(AUX_RAND_LENGTH)));
    return { id: toHex(id), pubkey, created_at, kind: NOSTR_KIND, tags, content, sig };
  } finally {
    secretKey.fill(0);
  }
}

/** The payload an event carries on `topicHex`, or `null` when it is not exactly such an event. */
function carried(event: unknown, topicHex: string): Uint8Array | null {
  if (typeof event !== 'object' || event === null) return null;
  const { kind, tags, content } = event as Record<string, unknown>;
  if (kind !== NOSTR_KIND || typeof content !== 'string') return null;
  if (!Array.isArray(tags) || tags.length !== 1) return null;
  const [tag] = tags as unknown[];
  if (!Array.isArray(tag) || tag.length !== 2 || tag[0] !== 't' || tag[1] !== topicHex) return null;
  return fromBase64(content);
}

interface Subscription {
  readonly topicHex: string;
  readonly onBytes: (bytes: Uint8Array) => void;
  /** Hears each relay on which it goes live or stops being live (D359). */
  readonly onLive: (live: boolean) => void;
}

/** One relay's view of a subscription: its `subId` on the current connection, and whether `EOSE` came. */
interface RelaySubscription {
  readonly subscription: Subscription;
  live: boolean;
}

function checkTopic(topic: Uint8Array): void {
  if (topic.length !== RELAY_TOPIC_LENGTH) {
    throw new RangeError(`relay topic must be ${String(RELAY_TOPIC_LENGTH)} bytes`);
  }
}

export function nostrMailbox(options: NostrMailboxOptions): Mailbox {
  for (const url of options.relays) checkRelayUrl(url);
  const openSocket = options.openSocket ?? openWebSocket;
  const subscriptions = new Set<Subscription>();
  const take = mailboxFilter();
  let closed = false;

  const relays = options.relays.map((url) => {
    let bySubId = new Map<string, RelaySubscription>();
    let send: ((frame: string) => boolean) | null = null;
    const request = (subscription: Subscription) => {
      if (!send) return;
      const subId = toHex(randomBytes(SUB_ID_LENGTH));
      bySubId.set(subId, { subscription, live: false });
      send(JSON.stringify(['REQ', subId, { kinds: [NOSTR_KIND], '#t': [subscription.topicHex] }]));
    };
    const link: RelayLink = relayLink(url, null, openSocket, {
      onOpen(sendFrame) {
        bySubId = new Map();
        send = sendFrame;
        for (const subscription of subscriptions) request(subscription);
      },
      onLost() {
        send = null;
        for (const held of bySubId.values()) {
          if (held.live && subscriptions.has(held.subscription)) held.subscription.onLive(false);
        }
        bySubId = new Map();
      },
      onMessage(frame, lose) {
        if (typeof frame !== 'string' || utf8Length(frame) > MAX_NOSTR_FRAME_BYTES) {
          lose();
          return;
        }
        let message: unknown;
        try {
          message = JSON.parse(frame);
        } catch {
          lose();
          return;
        }
        if (!Array.isArray(message)) return;
        const [type, subId, body] = message as unknown[];
        const held = typeof subId === 'string' ? bySubId.get(subId) : undefined;
        if (!held || !subscriptions.has(held.subscription)) return;
        if (type === 'CLOSED') {
          lose();
        } else if (type === 'EOSE') {
          if (!held.live) {
            held.live = true;
            held.subscription.onLive(true);
          }
        } else if (type === 'EVENT' && held.live) {
          const bytes = carried(body, held.subscription.topicHex);
          if (bytes && take(bytes)) held.subscription.onBytes(bytes);
        }
      },
    });
    return { link, request };
  });

  return {
    publish(topic, bytes) {
      checkTopic(topic);
      if (closed) return;
      const frame = JSON.stringify(['EVENT', signedEvent(toHex(topic), bytes)]);
      for (const relay of relays) relay.link.send(frame);
    },
    subscribe(topic, onBytes, onLive) {
      checkTopic(topic);
      if (closed) return () => undefined;
      const subscription: Subscription = {
        topicHex: toHex(topic),
        onBytes,
        onLive: liveCount(onLive),
      };
      subscriptions.add(subscription);
      for (const relay of relays) relay.request(subscription);
      return () => {
        subscriptions.delete(subscription);
      };
    },
    close() {
      if (closed) return;
      closed = true;
      subscriptions.clear();
      for (const relay of relays) relay.link.close();
    },
  };
}
