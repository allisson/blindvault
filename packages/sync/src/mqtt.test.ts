import { initCrypto } from '@blindvault/crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { RELAY_TOPIC_LENGTH } from './mailbox';
import {
  MAX_MQTT_REMAINING_LENGTH,
  MQTT_PING_AFTER_MS,
  MQTT_SUBPROTOCOL,
  mqttMailbox,
} from './mqtt';
import { type OpenRelaySocket, RECONNECT_DELAYS_MS, type RelaySocketEvents } from './relay-socket';

beforeAll(initCrypto);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const ascii = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const topic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0xab);
const mqttTopic = `bv/${hex(topic)}`;
const otherTopic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0xcd);
const payload = (fill: number, length = 200) => new Uint8Array(length).fill(fill);

/** The remaining-length field of MQTT 3.1.1 §2.2.3. */
function varint(length: number): Uint8Array {
  const out: number[] = [];
  let rest = length;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return Uint8Array.from(out);
}
const packet = (first: number, body: Uint8Array) =>
  concat(Uint8Array.of(first), varint(body.length), body);
const str = (text: string) => {
  const bytes = ascii(text);
  return concat(Uint8Array.of(bytes.length >> 8, bytes.length & 0xff), bytes);
};

const CONNACK_OK = Uint8Array.of(0x20, 0x02, 0x00, 0x00);
const SUBACK_OK = (id = 1) => Uint8Array.of(0x90, 0x03, id >> 8, id & 0xff, 0x00);
const PINGRESP = Uint8Array.of(0xd0, 0x00);
const publishPacket = (bytes: Uint8Array, flags = 0, onTopic = mqttTopic) =>
  packet(0x30 | flags, concat(str(onTopic), bytes));

/** One socket the adapter opened, as the test's broker sees it. */
interface FakeSocket {
  readonly url: string;
  readonly protocol: string | null;
  readonly sent: Uint8Array[];
  closed: boolean;
  open(): void;
  receive(frame: string | Uint8Array): void;
  drop(): void;
}

function fakeBrokers() {
  const sockets: FakeSocket[] = [];
  const openSocket: OpenRelaySocket = (url, protocol, events: RelaySocketEvents) => {
    const socket: FakeSocket = {
      url,
      protocol,
      sent: [],
      closed: false,
      open: () => {
        events.onOpen();
      },
      receive: (frame) => {
        events.onMessage(frame);
      },
      drop: () => {
        socket.closed = true;
        events.onClose();
      },
    };
    sockets.push(socket);
    return {
      send: (data) => {
        if (typeof data === 'string') throw new Error('MQTT sends binary frames');
        socket.sent.push(Uint8Array.from(data));
      },
      close: () => {
        socket.closed = true;
      },
    };
  };
  const latest = (url: string) => {
    const all = sockets.filter((each) => each.url === url);
    const last = all[all.length - 1];
    if (!last) throw new Error(`no socket for ${url}`);
    return last;
  };
  return { sockets, openSocket, latest };
}

const A = 'wss://a.test/mqtt';
const B = 'wss://b.test/mqtt';

function setup(relays = [A, B]) {
  const fake = fakeBrokers();
  const mailbox = mqttMailbox({ relays, openSocket: fake.openSocket });
  return { ...fake, mailbox };
}

/** A connection past its `CONNACK`, subscribed to `topic`, with what it sent so far cleared. */
function ready() {
  const ctx = setup([A]);
  const got: Uint8Array[] = [];
  const unsubscribe = ctx.mailbox.subscribe(topic, (bytes) => got.push(bytes));
  const socket = ctx.latest(A);
  socket.open();
  socket.receive(CONNACK_OK);
  socket.receive(SUBACK_OK());
  socket.sent.length = 0;
  return { ...ctx, socket, got, unsubscribe };
}

const typeOf = (bytes: Uint8Array) => (bytes[0] ?? 0) >> 4;

describe('mqttMailbox: connecting', () => {
  it('opens one socket per relay with the mqtt subprotocol', () => {
    const { sockets } = setup();
    expect(sockets.map((s) => [s.url, s.protocol])).toEqual([
      [A, MQTT_SUBPROTOCOL],
      [B, MQTT_SUBPROTOCOL],
    ]);
    expect(MQTT_SUBPROTOCOL).toBe('mqtt');
  });

  it('refuses an address that is not wss:', () => {
    expect(() => mqttMailbox({ relays: ['ws://a.test/mqtt'] })).toThrow(RangeError);
    expect(() => mqttMailbox({ relays: ['https://a.test/mqtt'] })).toThrow(RangeError);
    expect(() => mqttMailbox({ relays: ['not a url'] })).toThrow(RangeError);
  });

  it('sends CONNECT with clean session, keep-alive 60 and a fresh bv client identifier', () => {
    const { latest } = setup([A]);
    const socket = latest(A);
    socket.open();
    expect(socket.sent).toHaveLength(1);
    const connect = socket.sent[0] ?? new Uint8Array();
    // fixed header, then "MQTT", level 4, flags: clean session only, keep-alive 60
    expect(Array.from(connect.subarray(0, 14))).toEqual([
      0x10, 34, 0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 60, 0x00, 22,
    ]);
    const clientId = new TextDecoder().decode(connect.subarray(14));
    expect(clientId).toMatch(/^bv[0-9a-f]{20}$/);

    socket.drop();
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    const again = latest(A);
    again.open();
    const otherId = new TextDecoder().decode((again.sent[0] ?? new Uint8Array()).subarray(14));
    expect(otherId).toMatch(/^bv[0-9a-f]{20}$/);
    expect(otherId).not.toBe(clientId);
  });

  it('subscribes only after a CONNACK with code 0, at QoS 0, numbering packets from 1', () => {
    const { mailbox, latest } = setup([A]);
    mailbox.subscribe(topic, () => undefined);
    mailbox.subscribe(otherTopic, () => undefined);
    const socket = latest(A);
    socket.open();
    expect(socket.sent.map(typeOf)).toEqual([1]);
    socket.receive(CONNACK_OK);
    expect(socket.sent.slice(1)).toEqual([
      packet(0x82, concat(Uint8Array.of(0, 1), str(mqttTopic), Uint8Array.of(0))),
      packet(0x82, concat(Uint8Array.of(0, 2), str(`bv/${hex(otherTopic)}`), Uint8Array.of(0))),
    ]);
  });

  it('waits for the CONNACK to subscribe when asked between CONNECT and CONNACK', () => {
    const { mailbox, latest } = setup([A]);
    const socket = latest(A);
    socket.open();
    mailbox.subscribe(topic, () => undefined);
    expect(socket.sent.map(typeOf)).toEqual([1]);
    socket.receive(CONNACK_OK);
    expect(socket.sent.map(typeOf)).toEqual([1, 8]);
  });

  it('subscribes at once on a connection already past its CONNACK', () => {
    const { mailbox, latest } = setup([A]);
    const socket = latest(A);
    socket.open();
    socket.receive(CONNACK_OK);
    mailbox.subscribe(topic, () => undefined);
    expect(socket.sent.slice(1)).toEqual([
      packet(0x82, concat(Uint8Array.of(0, 1), str(mqttTopic), Uint8Array.of(0))),
    ]);
  });

  it('closes on a CONNACK refusal, and reconnects after 5 seconds', () => {
    const { latest, sockets } = setup([A]);
    const socket = latest(A);
    socket.open();
    socket.receive(Uint8Array.of(0x20, 0x02, 0x00, 0x05));
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0] - 1);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
  });

  it.each([
    ['a CONNACK of the wrong length', Uint8Array.of(0x20, 0x03, 0x00, 0x00, 0x00)],
    ['a CONNACK with reserved flags', Uint8Array.of(0x21, 0x02, 0x00, 0x00)],
    ['a SUBACK before the CONNACK', SUBACK_OK()],
    ['a PUBLISH before the CONNACK', publishPacket(payload(1))],
    ['a PINGRESP before the CONNACK', PINGRESP],
  ])('closes on %s', (_name, frame) => {
    const { latest } = setup([A]);
    const socket = latest(A);
    socket.open();
    socket.receive(frame);
    expect(socket.closed).toBe(true);
  });

  it('a relay that fails never stops the others', () => {
    const { mailbox, latest } = setup();
    const got: Uint8Array[] = [];
    mailbox.subscribe(topic, (bytes) => got.push(bytes));
    latest(A).open();
    latest(A).receive(CONNACK_OK);
    latest(B).open();
    latest(B).receive(Uint8Array.of(0x20, 0x02, 0x00, 0x04));
    expect(latest(B).closed).toBe(true);
    latest(A).receive(publishPacket(payload(7)));
    expect(got).toEqual([payload(7)]);
  });

  it('close closes every socket and stops reconnecting', () => {
    const { mailbox, sockets, latest } = setup();
    latest(A).drop();
    mailbox.close();
    mailbox.close();
    expect(sockets.every((s) => s.closed)).toBe(true);
    vi.advanceTimersByTime(10 * 60_000);
    expect(sockets).toHaveLength(2);
  });
});

describe('mqttMailbox: receiving', () => {
  it('takes a PUBLISH on the topic at QoS 0 without retain', () => {
    const { socket, got } = ready();
    socket.receive(publishPacket(payload(1)));
    expect(got).toEqual([payload(1)]);
  });

  it('takes a SUBACK with code 0 and a PINGRESP, and ignores them', () => {
    const { socket } = ready();
    socket.receive(SUBACK_OK(9));
    socket.receive(PINGRESP);
    expect(socket.closed).toBe(false);
  });

  it('delivers once to every subscription on the topic', () => {
    const { mailbox, socket, got } = ready();
    const second: Uint8Array[] = [];
    mailbox.subscribe(topic, (bytes) => second.push(bytes));
    socket.receive(publishPacket(payload(2)));
    expect(got).toEqual([payload(2)]);
    expect(second).toEqual([payload(2)]);
  });

  it('drops a retained PUBLISH, a QoS 1 or 2 PUBLISH, and one on another topic', () => {
    const { socket, got } = ready();
    socket.receive(publishPacket(payload(3), 0x01));
    socket.receive(packet(0x32, concat(str(mqttTopic), Uint8Array.of(0, 1), payload(4))));
    socket.receive(packet(0x34, concat(str(mqttTopic), Uint8Array.of(0, 1), payload(5))));
    socket.receive(publishPacket(payload(6), 0, `bv/${hex(otherTopic)}`));
    socket.receive(publishPacket(payload(6), 0, mqttTopic.toUpperCase()));
    expect(got).toEqual([]);
    expect(socket.closed).toBe(false);
  });

  it('drops a payload outside the reconnection-message bounds, and bytes seen before', () => {
    const { socket, got } = ready();
    socket.receive(publishPacket(payload(1, 133)));
    socket.receive(publishPacket(payload(1, 764)));
    socket.receive(publishPacket(payload(8)));
    socket.receive(publishPacket(payload(8)));
    expect(got).toEqual([payload(8)]);
  });

  it('drops what arrives after unsubscribe, sending no UNSUBSCRIBE', () => {
    const { socket, got, unsubscribe } = ready();
    unsubscribe();
    socket.receive(publishPacket(payload(1)));
    expect(got).toEqual([]);
    expect(socket.sent).toEqual([]);
    expect(socket.closed).toBe(false);
  });

  it('reads several packets in one frame, and one packet across frames', () => {
    const { socket, got } = ready();
    socket.receive(concat(publishPacket(payload(1)), PINGRESP, publishPacket(payload(2))));
    const split = publishPacket(payload(3));
    socket.receive(split.subarray(0, 1));
    socket.receive(split.subarray(1, 2));
    socket.receive(split.subarray(2, 100));
    expect(got).toEqual([payload(1), payload(2)]);
    socket.receive(split.subarray(100));
    expect(got).toEqual([payload(1), payload(2), payload(3)]);
  });

  it('starts each connection with an empty buffer', () => {
    const { socket, got, latest } = ready();
    socket.receive(publishPacket(payload(1)).subarray(0, 50));
    socket.drop();
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    const again = latest(A);
    again.open();
    again.receive(CONNACK_OK);
    // packet identifiers restart at 1 on each connection
    expect(again.sent[1]).toEqual(
      packet(0x82, concat(Uint8Array.of(0, 1), str(mqttTopic), Uint8Array.of(0))),
    );
    again.receive(publishPacket(payload(2)));
    expect(got).toEqual([payload(2)]);
  });

  it('takes a packet whose remaining length is exactly the limit', () => {
    const { socket } = ready();
    const body = new Uint8Array(MAX_MQTT_REMAINING_LENGTH - mqttTopic.length - 2);
    socket.receive(publishPacket(body));
    expect(socket.closed).toBe(false);
    expect(MAX_MQTT_REMAINING_LENGTH).toBe(1024);
  });

  it.each([
    ['a text frame', 'hello'],
    ['an empty text frame', ''],
    ['a SUBACK refusal', Uint8Array.of(0x90, 0x03, 0x00, 0x01, 0x80)],
    ['a SUBACK granting QoS 1', Uint8Array.of(0x90, 0x03, 0x00, 0x01, 0x01)],
    ['a SUBACK of the wrong length', Uint8Array.of(0x90, 0x04, 0x00, 0x01, 0x00, 0x00)],
    ['a second CONNACK', CONNACK_OK],
    ['an UNSUBACK', Uint8Array.of(0xb0, 0x02, 0x00, 0x01)],
    ['a PINGREQ from the broker', Uint8Array.of(0xc0, 0x00)],
    ['a DISCONNECT', Uint8Array.of(0xe0, 0x00)],
    ['a PUBACK', Uint8Array.of(0x40, 0x02, 0x00, 0x01)],
    ['a remaining length above the limit', concat(Uint8Array.of(0x30), varint(1025))],
    ['a remaining length of five bytes', Uint8Array.of(0x30, 0xff, 0xff, 0xff, 0xff, 0x01)],
    ['a PUBLISH too short for its topic length', packet(0x30, Uint8Array.of(0x00, 0x10, 0x62))],
    ['a PUBLISH without a topic length', packet(0x30, Uint8Array.of(0x00))],
  ])('closes on %s, then reconnects', (_name, frame) => {
    const { socket, sockets } = ready();
    socket.receive(frame);
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    expect(sockets).toHaveLength(2);
  });

  it('closes on a third remaining-length byte, before the rest arrives', () => {
    const { socket } = ready();
    socket.receive(Uint8Array.of(0x30, 0x80, 0x80));
    expect(socket.closed).toBe(true);
  });
});

describe('mqttMailbox: publishing', () => {
  it('sends the payload raw, at QoS 0 with retain and DUP off, to every connected relay', () => {
    const { mailbox, latest } = setup();
    for (const url of [A, B]) {
      latest(url).open();
      latest(url).receive(CONNACK_OK);
    }
    mailbox.publish(topic, payload(9));
    for (const url of [A, B]) {
      expect(latest(url).sent.slice(1)).toEqual([publishPacket(payload(9))]);
    }
  });

  it('sends nothing before the CONNACK, nor to a relay waiting to reconnect', () => {
    const { mailbox, latest } = setup();
    latest(A).open();
    latest(B).drop();
    mailbox.publish(topic, payload(9));
    expect(latest(A).sent.map(typeOf)).toEqual([1]);
    expect(latest(B).sent).toEqual([]);
  });

  it('sends nothing once closed', () => {
    const { mailbox, socket } = ready();
    mailbox.close();
    mailbox.publish(topic, payload(9));
    expect(socket.sent).toEqual([]);
    mailbox.subscribe(topic, () => undefined)();
    expect(socket.sent).toEqual([]);
  });

  it('refuses a topic of the wrong length', () => {
    const { mailbox } = setup([A]);
    expect(() => {
      mailbox.publish(new Uint8Array(31), payload(1));
    }).toThrow(RangeError);
    expect(() => mailbox.subscribe(new Uint8Array(33), () => undefined)).toThrow(RangeError);
  });
});

describe('mqttMailbox: keep-alive', () => {
  it('sends PINGREQ after 30 seconds with nothing sent', () => {
    const { mailbox, socket } = ready();
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS - 1);
    expect(socket.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(socket.sent).toEqual([Uint8Array.of(0xc0, 0x00)]);
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS / 2);
    mailbox.publish(topic, payload(1));
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS - 1);
    expect(socket.sent.map(typeOf)).toEqual([12, 3]);
    vi.advanceTimersByTime(1);
    expect(socket.sent.map(typeOf)).toEqual([12, 3, 12]);
    expect(MQTT_PING_AFTER_MS).toBe(30_000);
  });

  it('pings from the CONNECT on, even before the CONNACK', () => {
    const { latest } = setup([A]);
    const socket = latest(A);
    socket.open();
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS);
    expect(socket.sent.map(typeOf)).toEqual([1, 12]);
  });

  it('stops pinging a lost connection and a closed mailbox', () => {
    const { mailbox, socket, latest } = ready();
    socket.drop();
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS * 3);
    expect(socket.sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    const again = latest(A);
    again.open();
    mailbox.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(MQTT_PING_AFTER_MS * 3);
    expect(again.sent.map(typeOf)).toEqual([1]);
  });
});

describe('mqttMailbox: live (D359)', () => {
  function watched(relays = [A, B]) {
    const ctx = setup(relays);
    const changes: boolean[] = [];
    ctx.mailbox.subscribe(
      topic,
      () => undefined,
      (on) => changes.push(on),
    );
    return { ...ctx, changes };
  }

  it('is live only once a SUBACK with code 0 answers the subscription', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    latest(A).receive(CONNACK_OK);
    expect(changes).toEqual([]);
    latest(A).receive(SUBACK_OK());
    expect(changes).toEqual([true]);
  });

  it('a SUBACK refusal is never live', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    latest(A).receive(CONNACK_OK);
    latest(A).receive(Uint8Array.of(0x90, 0x03, 0x00, 0x01, 0x80));
    expect(changes).toEqual([]);
  });

  it('a SUBACK for another packet identifier is not this subscription', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    latest(A).receive(CONNACK_OK);
    latest(A).receive(SUBACK_OK(7));
    expect(changes).toEqual([]);
  });

  it('reports live once for several relays, not live when the last one is lost, and live again', () => {
    const { latest, changes } = watched();
    for (const url of [A, B]) {
      latest(url).open();
      latest(url).receive(CONNACK_OK);
      latest(url).receive(SUBACK_OK());
    }
    expect(changes).toEqual([true]);
    latest(A).drop();
    latest(B).drop();
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    latest(A).open();
    latest(A).receive(CONNACK_OK);
    latest(A).receive(SUBACK_OK());
    expect(changes).toEqual([true, false, true]);
  });
});
