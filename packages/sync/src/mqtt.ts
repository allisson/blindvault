// The MQTT mailbox (`sync-protocol.md` §4.5, MQTT 3.1.1, D348, D350, D351). One WebSocket per
// broker, with the subprotocol `mqtt`: `CONNECT` with a clean session and a fresh client
// identifier, then `SUBSCRIBE` at QoS 0 to `bv/` and the topic in hex once the `CONNACK` accepts.
// Payloads go out as raw `PUBLISH` at QoS 0, never retained; a retained or QoS 1 or 2 message is
// dropped. A WebSocket frame may hold several packets or part of one (MQTT 3.1.1 §6), so each
// connection keeps a buffer, never above one packet of the largest remaining length allowed.

import { randomBytes } from '@blindvault/crypto';

import { type Mailbox, RELAY_TOPIC_LENGTH, liveCount, mailboxFilter } from './mailbox';
import { type OpenRelaySocket, type RelayLink, checkRelayUrl, relayLink } from './relay-socket';
import { openWebSocket } from './websocket';

/** The WebSocket subprotocol MQTT 3.1.1 §6 names. */
export const MQTT_SUBPROTOCOL = 'mqtt';
/** A packet whose remaining length is above this closes the connection (§4.5). */
export const MAX_MQTT_REMAINING_LENGTH = 1024;
/** `PINGREQ` goes out after this long with nothing sent, half the keep-alive of `CONNECT`. */
export const MQTT_PING_AFTER_MS = 30_000;

const KEEP_ALIVE_SECONDS = 60;
const CLIENT_ID_RANDOM_BYTES = 10;
/** 1,024 fits in two bytes of remaining length: a third one is always above the limit. */
const MAX_LENGTH_BYTES = 2;

const CONNECT = 1;
const CONNACK = 2;
const PUBLISH = 3;
const SUBSCRIBE = 8;
const SUBACK = 9;
const PINGREQ = 12;
const PINGRESP = 13;

const QOS_MASK = 0x06;
const RETAIN = 0x01;

export interface MqttMailboxOptions {
  /** The `wss:` addresses of the MQTT brokers in Local Config (§4.6), each naming its path. */
  readonly relays: readonly string[];
  /** Opens a WebSocket; the browser's own unless a test serves the brokers. */
  readonly openSocket?: OpenRelaySocket;
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A UTF-8 string with its two-byte length (MQTT 3.1.1 §1.5.3). */
function mqttString(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  return concat(Uint8Array.of(bytes.length >> 8, bytes.length & 0xff), bytes);
}

/** A packet: the first byte, the remaining length (§2.2.3), then `body`. */
function packet(first: number, body: Uint8Array): Uint8Array {
  const length: number[] = [];
  let rest = body.length;
  do {
    const low = rest % 128;
    rest = Math.floor(rest / 128);
    length.push(rest > 0 ? low | 0x80 : low);
  } while (rest > 0);
  return concat(Uint8Array.of(first, ...length), body);
}

function connectPacket(): Uint8Array {
  const clientId = `bv${toHex(randomBytes(CLIENT_ID_RANDOM_BYTES))}`;
  const header = concat(
    mqttString('MQTT'),
    // level 4 (3.1.1), flags with only clean session, then the keep-alive
    Uint8Array.of(4, 0x02, KEEP_ALIVE_SECONDS >> 8, KEEP_ALIVE_SECONDS & 0xff),
  );
  return packet(CONNECT << 4, concat(header, mqttString(clientId)));
}

const subscribePacket = (id: number, topic: string) =>
  packet(
    (SUBSCRIBE << 4) | 0x02,
    concat(Uint8Array.of(id >> 8, id & 0xff), mqttString(topic), Uint8Array.of(0)),
  );

const PINGREQ_PACKET = Uint8Array.of(PINGREQ << 4, 0);

/** The MQTT topic of a relay topic: `bv/` and its lowercase hex. */
const topicName = (topic: Uint8Array) => `bv/${toHex(topic)}`;

interface Subscription {
  readonly name: string;
  readonly onBytes: (bytes: Uint8Array) => void;
  /** Hears each broker on which it goes live or stops being live (D359). */
  readonly onLive: (live: boolean) => void;
}

function checkTopic(topic: Uint8Array): void {
  if (topic.length !== RELAY_TOPIC_LENGTH) {
    throw new RangeError(`relay topic must be ${String(RELAY_TOPIC_LENGTH)} bytes`);
  }
}

type Parsed =
  | {
      readonly kind: 'packet';
      readonly first: number;
      readonly body: Uint8Array;
      readonly end: number;
    }
  | { readonly kind: 'partial' }
  | { readonly kind: 'malformed' };

/** The packet at the start of `buffer`, if it has all of one. */
function parse(buffer: Uint8Array): Parsed {
  let length = 0;
  for (let index = 1; index <= MAX_LENGTH_BYTES; index++) {
    const byte = buffer[index];
    if (byte === undefined) return { kind: 'partial' };
    length += (byte & 0x7f) * 128 ** (index - 1);
    if ((byte & 0x80) === 0) {
      if (length > MAX_MQTT_REMAINING_LENGTH) return { kind: 'malformed' };
      const start = index + 1;
      const end = start + length;
      if (buffer.length < end) return { kind: 'partial' };
      return { kind: 'packet', first: buffer[0] ?? 0, body: buffer.subarray(start, end), end };
    }
  }
  return { kind: 'malformed' };
}

/** A `PUBLISH` body's topic and payload, or `null` when its topic length overruns it. */
function published(body: Uint8Array): { topic: string; payload: Uint8Array } | null {
  if (body.length < 2) return null;
  const end = 2 + (((body[0] ?? 0) << 8) | (body[1] ?? 0));
  if (body.length < end) return null;
  return { topic: new TextDecoder().decode(body.subarray(2, end)), payload: body.subarray(end) };
}

export function mqttMailbox(options: MqttMailboxOptions): Mailbox {
  for (const url of options.relays) checkRelayUrl(url);
  const openSocket = options.openSocket ?? openWebSocket;
  const subscriptions = new Set<Subscription>();
  const take = mailboxFilter();
  let closed = false;

  const deliver = (topic: string, bytes: Uint8Array) => {
    const listeners = [...subscriptions].filter((each) => each.name === topic);
    if (listeners.length === 0 || !take(bytes)) return;
    for (const listener of listeners) listener.onBytes(Uint8Array.from(bytes));
  };

  const relays = options.relays.map((url) => {
    let send: ((frame: string | Uint8Array) => boolean) | null = null;
    let accepted = false;
    let buffer: Uint8Array = new Uint8Array(0);
    let nextId = 1;
    /** Each `SUBSCRIBE` waiting for its `SUBACK`, by packet identifier, and those it accepted. */
    let pending = new Map<number, Subscription>();
    let live = new Set<Subscription>();
    let pingTimer: ReturnType<typeof setTimeout> | null = null;

    const stopPing = () => {
      if (pingTimer !== null) clearTimeout(pingTimer);
      pingTimer = null;
    };
    const sendPacket = (frame: Uint8Array) => {
      if (!send?.(frame)) return;
      stopPing();
      pingTimer = setTimeout(() => {
        pingTimer = null;
        sendPacket(PINGREQ_PACKET);
      }, MQTT_PING_AFTER_MS);
    };
    const request = (subscription: Subscription) => {
      if (!accepted) return;
      const id = nextId;
      nextId = nextId === 0xffff ? 1 : nextId + 1;
      pending.set(id, subscription);
      sendPacket(subscribePacket(id, subscription.name));
    };

    /** Handles one packet; `false` closes the connection. */
    const handle = (first: number, body: Uint8Array): boolean => {
      const type = first >> 4;
      if (!accepted) {
        if (first !== CONNACK << 4 || body.length !== 2 || body[1] !== 0) return false;
        accepted = true;
        for (const subscription of subscriptions) request(subscription);
        return true;
      }
      if (type === SUBACK) {
        if (body.length !== 3 || body[2] !== 0) return false;
        const id = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
        const subscription = pending.get(id);
        pending.delete(id);
        if (subscription && subscriptions.has(subscription) && !live.has(subscription)) {
          live.add(subscription);
          subscription.onLive(true);
        }
        return true;
      }
      if (type === PINGRESP) return true;
      if (type !== PUBLISH) return false;
      const message = published(body);
      if (!message) return false;
      if ((first & (QOS_MASK | RETAIN)) === 0) deliver(message.topic, message.payload);
      return true;
    };

    const link: RelayLink = relayLink(url, MQTT_SUBPROTOCOL, openSocket, {
      onOpen(sendFrame) {
        send = sendFrame;
        accepted = false;
        buffer = new Uint8Array(0);
        nextId = 1;
        sendPacket(connectPacket());
      },
      onLost() {
        stopPing();
        for (const subscription of live) {
          if (subscriptions.has(subscription)) subscription.onLive(false);
        }
        pending = new Map();
        live = new Set();
      },
      onMessage(frame, lose) {
        if (typeof frame === 'string') {
          lose();
          return;
        }
        buffer = concat(buffer, frame);
        for (;;) {
          const parsed = parse(buffer);
          if (parsed.kind === 'partial') return;
          if (parsed.kind === 'malformed' || !handle(parsed.first, parsed.body)) {
            lose();
            return;
          }
          buffer = buffer.subarray(parsed.end);
        }
      },
    });
    return {
      link,
      request,
      publish: (frame: Uint8Array) => {
        if (accepted) sendPacket(frame);
      },
      close() {
        stopPing();
        link.close();
      },
    };
  });

  return {
    publish(topic, bytes) {
      checkTopic(topic);
      if (closed) return;
      const frame = packet(PUBLISH << 4, concat(mqttString(topicName(topic)), bytes));
      for (const relay of relays) relay.publish(frame);
    },
    subscribe(topic, onBytes, onLive) {
      checkTopic(topic);
      if (closed) return () => undefined;
      const subscription: Subscription = {
        name: topicName(topic),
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
      for (const relay of relays) relay.close();
    },
  };
}
