import { readFileSync } from 'node:fs';

import { initCrypto, sha256 } from '@blindvault/crypto';
import { schnorr } from '@noble/curves/secp256k1.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { RELAY_TOPIC_LENGTH } from './mailbox';
import { NOSTR_KIND, nostrMailbox } from './nostr';
import { type OpenRelaySocket, RECONNECT_DELAYS_MS, type RelaySocketEvents } from './relay-socket';

beforeAll(initCrypto);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_766_000_000_123);
});
afterEach(() => {
  vi.useRealTimers();
});

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (text: string) =>
  Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const topic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0xab);
const topicHex = hex(topic);
const otherTopic = new Uint8Array(RELAY_TOPIC_LENGTH).fill(0xcd);
const payload = (fill: number, length = 200) => new Uint8Array(length).fill(fill);

/** One socket the adapter opened, as the test's relay sees it. */
interface FakeSocket {
  readonly url: string;
  readonly protocol: string | null;
  readonly sent: unknown[];
  closed: boolean;
  open(): void;
  receive(frame: string | Uint8Array): void;
  /** The relay drops the connection. */
  drop(): void;
}

function fakeRelays() {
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
        if (typeof data !== 'string') throw new Error('Nostr sends text frames');
        socket.sent.push(JSON.parse(data));
      },
      close: () => {
        socket.closed = true;
      },
    };
  };
  const at = (url: string) => sockets.filter((each) => each.url === url);
  const latest = (url: string) => {
    const all = at(url);
    const last = all[all.length - 1];
    if (!last) throw new Error(`no socket for ${url}`);
    return last;
  };
  return { sockets, openSocket, at, latest };
}

const A = 'wss://a.test/';
const B = 'wss://b.test/';

function setup(relays = [A, B]) {
  const fake = fakeRelays();
  const mailbox = nostrMailbox({ relays, openSocket: fake.openSocket });
  return { ...fake, mailbox };
}

/** The `subId` of the last `REQ` sent on `socket`. */
function subIdOf(socket: FakeSocket): string {
  const reqs = socket.sent.filter((each) => Array.isArray(each) && each[0] === 'REQ') as [
    string,
    string,
    unknown,
  ][];
  const last = reqs[reqs.length - 1];
  if (!last) throw new Error('no REQ sent');
  return last[1];
}

function event(content: string, overrides: Record<string, unknown> = {}) {
  return {
    id: '00'.repeat(32),
    pubkey: '00'.repeat(32),
    created_at: 1,
    kind: NOSTR_KIND,
    tags: [['t', topicHex]],
    content,
    sig: '00'.repeat(64),
    ...overrides,
  };
}

/** A subscribed, open connection past its `EOSE`. */
function live() {
  const ctx = setup([A]);
  const received: Uint8Array[] = [];
  const unsubscribe = ctx.mailbox.subscribe(topic, (bytes) => received.push(bytes));
  const socket = ctx.latest(A);
  socket.open();
  const subId = subIdOf(socket);
  socket.receive(JSON.stringify(['EOSE', subId]));
  const deliver = (body: unknown) => {
    socket.receive(JSON.stringify(['EVENT', subId, body]));
  };
  return { ...ctx, received, unsubscribe, socket, subId, deliver };
}

describe('the Nostr mailbox: connections', () => {
  it('opens one WebSocket per relay at once, with no subprotocol', () => {
    const { sockets } = setup();
    expect(sockets.map((each) => [each.url, each.protocol])).toEqual([
      [A, null],
      [B, null],
    ]);
  });

  it('refuses a relay address that is not wss:', () => {
    for (const url of ['ws://a.test/', 'https://a.test/', 'not a url']) {
      expect(() => nostrMailbox({ relays: [url], openSocket: fakeRelays().openSocket })).toThrow(
        RangeError,
      );
    }
  });

  it('reconnects a relay that closes after 5 s, 30 s, then every 2 min, without touching the others', () => {
    const { at, latest } = setup();
    latest(B).open();
    latest(A).drop();
    for (const delay of [5_000, 30_000, 120_000, 120_000]) {
      const before = at(A).length;
      vi.advanceTimersByTime(delay - 1);
      expect(at(A)).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(at(A)).toHaveLength(before + 1);
      latest(A).drop();
    }
    expect(at(B)).toHaveLength(1);
    expect(latest(B).closed).toBe(false);
    expect(RECONNECT_DELAYS_MS).toEqual([5_000, 30_000, 120_000]);
  });

  it('starts the schedule over once a connection opens', () => {
    const { at, latest } = setup([A]);
    latest(A).drop();
    vi.advanceTimersByTime(5_000);
    latest(A).drop();
    vi.advanceTimersByTime(30_000);
    latest(A).open();
    latest(A).drop();
    vi.advanceTimersByTime(5_000);
    expect(at(A)).toHaveLength(4);
  });

  it('close closes every socket, reconnects none and is idempotent', () => {
    const { sockets, mailbox, latest } = setup();
    latest(A).open();
    latest(B).drop();
    mailbox.close();
    mailbox.close();
    vi.advanceTimersByTime(10 * 60_000);
    expect(sockets).toHaveLength(2);
    expect(sockets.every((each) => each.closed)).toBe(true);
  });

  it('ignores what a socket reports after it was given up', () => {
    const { at, latest, mailbox } = setup([A]);
    const received: Uint8Array[] = [];
    mailbox.subscribe(topic, (bytes) => received.push(bytes));
    const first = latest(A);
    first.open();
    first.receive('not json');
    first.open();
    first.receive(JSON.stringify(['EOSE', subIdOf(first)]));
    first.drop();
    vi.advanceTimersByTime(5_000);
    expect(at(A)).toHaveLength(2);
    vi.advanceTimersByTime(30_000);
    expect(at(A)).toHaveLength(2);
    expect(first.sent.filter((each) => Array.isArray(each) && each[0] === 'REQ')).toHaveLength(1);
  });
});

describe('the Nostr mailbox: subscribing', () => {
  it('sends REQ for the topic on each open relay, with a 16-byte subId new for each connection', () => {
    const { mailbox, latest } = setup();
    mailbox.subscribe(topic, () => undefined);
    latest(A).open();
    latest(B).open();
    const subA = subIdOf(latest(A));
    expect(latest(A).sent).toEqual([['REQ', subA, { kinds: [NOSTR_KIND], '#t': [topicHex] }]]);
    expect(subA).toMatch(/^[0-9a-f]{32}$/);
    expect(subIdOf(latest(B))).not.toBe(subA);
    latest(A).drop();
    vi.advanceTimersByTime(5_000);
    latest(A).open();
    expect(subIdOf(latest(A))).not.toBe(subA);
  });

  it('subscribes on relays already open', () => {
    const { mailbox, latest } = setup([A]);
    latest(A).open();
    mailbox.subscribe(topic, () => undefined);
    expect(latest(A).sent).toHaveLength(1);
  });

  it('drops every EVENT before EOSE, since relays replay ephemeral events', () => {
    const { mailbox, latest } = setup([A]);
    const received: Uint8Array[] = [];
    mailbox.subscribe(topic, (bytes) => received.push(bytes));
    latest(A).open();
    const subId = subIdOf(latest(A));
    latest(A).receive(JSON.stringify(['EVENT', subId, event(base64(payload(1)))]));
    latest(A).receive(JSON.stringify(['EOSE', subId]));
    latest(A).receive(JSON.stringify(['EVENT', subId, event(base64(payload(2)))]));
    expect(received).toEqual([payload(2)]);
  });

  it('takes an event of kind 25051, the topic as its one tag and strict base64 content', () => {
    const { deliver, received } = live();
    deliver(event(base64(payload(1))));
    expect(received).toEqual([payload(1)]);
  });

  it.each([
    ['another kind', event(base64(payload(1)), { kind: 1 })],
    ['another topic', event(base64(payload(1)), { tags: [['t', hex(otherTopic)]] })],
    [
      'an extra tag',
      event(base64(payload(1)), {
        tags: [
          ['t', topicHex],
          ['p', 'x'],
        ],
      }),
    ],
    ['a tag with more fields', event(base64(payload(1)), { tags: [['t', topicHex, 'x']] })],
    ['no tags', event(base64(payload(1)), { tags: [] })],
    ['tags not an array', event(base64(payload(1)), { tags: 'x' })],
    ['a tag not an array', event(base64(payload(1)), { tags: ['t'] })],
    ['content without padding', event(base64(payload(1)).replace(/=+$/, ''))],
    ['content with a stray character', event(`${base64(payload(1))}!`)],
    ['content in base64url', event(base64(payload(0xfb)).replace(/\+/g, '-').replace(/\//g, '_'))],
    ['content with non-zero trailing bits', event(`${base64(payload(1)).slice(0, -3)}AR=`)],
    ['content with whitespace', event(` ${base64(payload(1))}`)],
    ['content not a string', event('', { content: 5 })],
    ['an event that is not an object', null],
  ])('drops %s', (_name, body) => {
    const { deliver, received, socket } = live();
    deliver(body);
    expect(received).toEqual([]);
    expect(socket.closed).toBe(false);
  });

  it('drops events for a subId it did not send, and messages it does not know', () => {
    const { socket, received } = live();
    socket.receive(JSON.stringify(['EVENT', 'f'.repeat(32), event(base64(payload(1)))]));
    socket.receive(JSON.stringify(['NOTICE', 'hello']));
    socket.receive(JSON.stringify(['OK', 'x', true, '']));
    socket.receive(JSON.stringify(['CLOSED', 'f'.repeat(32), '']));
    socket.receive(JSON.stringify({ not: 'an array' }));
    socket.receive(JSON.stringify([]));
    expect(received).toEqual([]);
    expect(socket.closed).toBe(false);
  });

  it('tries the same bytes once, from two relays or twice from one', () => {
    const { mailbox, latest } = setup();
    const received: Uint8Array[] = [];
    mailbox.subscribe(topic, (bytes) => received.push(bytes));
    for (const url of [A, B]) {
      latest(url).open();
      latest(url).receive(JSON.stringify(['EOSE', subIdOf(latest(url))]));
    }
    for (const url of [A, B, A]) {
      latest(url).receive(
        JSON.stringify(['EVENT', subIdOf(latest(url)), event(base64(payload(1)))]),
      );
    }
    expect(received).toEqual([payload(1)]);
  });

  it('drops bytes outside 134 to 763 untried', () => {
    const { deliver, received } = live();
    deliver(event(base64(payload(1, 133))));
    deliver(event(base64(payload(1, 764))));
    deliver(event(base64(payload(1, 134))));
    expect(received).toEqual([payload(1, 134)]);
  });

  it('stops delivering once unsubscribed', () => {
    const { deliver, received, unsubscribe } = live();
    unsubscribe();
    unsubscribe();
    deliver(event(base64(payload(1))));
    expect(received).toEqual([]);
  });

  it('subscribes to nothing once closed', () => {
    const { mailbox, latest } = setup([A]);
    latest(A).open();
    mailbox.close();
    const unsubscribe = mailbox.subscribe(topic, () => undefined);
    unsubscribe();
    expect(latest(A).sent).toEqual([]);
  });

  it.each([
    ['CLOSED for its subId', (subId: string) => JSON.stringify(['CLOSED', subId, 'blocked'])],
    ['a frame that is not JSON', () => '{'],
    ['a binary frame', () => new Uint8Array([1, 2])],
    ['a frame above 16 KiB', () => JSON.stringify(['NOTICE', 'x'.repeat(16 * 1024)])],
  ])('closes the connection on %s and reconnects it', (_name, frame) => {
    const { socket, subId, at } = live();
    socket.receive(frame(subId));
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(5_000);
    expect(at(A)).toHaveLength(2);
  });

  it('accepts a frame of exactly 16 KiB', () => {
    const { socket } = live();
    const frame = JSON.stringify(['NOTICE', '']);
    socket.receive(JSON.stringify(['NOTICE', 'x'.repeat(16 * 1024 - frame.length)]));
    expect(socket.closed).toBe(false);
  });
});

describe('the Nostr mailbox: publishing', () => {
  function published(socket: FakeSocket) {
    return socket.sent
      .filter(
        (each): each is ['EVENT', Record<string, unknown>] =>
          Array.isArray(each) && each[0] === 'EVENT',
      )
      .map((each) => each[1]);
  }

  it('sends one signed ephemeral event to every open relay, and none to a relay still connecting', () => {
    const { mailbox, latest } = setup();
    latest(A).open();
    mailbox.publish(topic, payload(1));
    expect(latest(B).sent).toEqual([]);
    const [sent] = published(latest(A));
    if (!sent) throw new Error('nothing published');
    const { id, pubkey, created_at, kind, tags, content, sig } = sent;
    expect(Object.keys(sent).sort()).toEqual(
      ['content', 'created_at', 'id', 'kind', 'pubkey', 'sig', 'tags'].sort(),
    );
    expect(kind).toBe(25051);
    expect(tags).toEqual([['t', topicHex]]);
    expect(content).toBe(base64(payload(1)));
    expect(created_at).toBe(1_766_000_000);
    const serialized = JSON.stringify([0, pubkey, created_at, kind, tags, content]);
    expect(id).toBe(hex(sha256(new TextEncoder().encode(serialized))));
    expect(pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(sig).toMatch(/^[0-9a-f]{128}$/);
    expect(
      schnorr.verify(fromHex(sig as string), fromHex(id as string), fromHex(pubkey as string)),
    ).toBe(true);
  });

  it('signs each event with a fresh key', () => {
    const { mailbox, latest } = setup([A]);
    latest(A).open();
    mailbox.publish(topic, payload(1));
    mailbox.publish(topic, payload(1));
    const [first, second] = published(latest(A));
    expect(first?.pubkey).not.toBe(second?.pubkey);
    expect(first?.sig).not.toBe(second?.sig);
  });

  it('sends the same event to every open relay', () => {
    const { mailbox, latest } = setup();
    latest(A).open();
    latest(B).open();
    mailbox.publish(topic, payload(1));
    expect(published(latest(A))).toEqual(published(latest(B)));
  });

  it('queues nothing: a relay that opens later never gets it, and nothing goes out once closed', () => {
    const { mailbox, latest } = setup([A]);
    mailbox.publish(topic, payload(1));
    latest(A).open();
    mailbox.close();
    mailbox.publish(topic, payload(2));
    expect(published(latest(A))).toEqual([]);
  });

  it('sends nothing to a relay waiting to reconnect', () => {
    const { mailbox, latest, at } = setup([A]);
    latest(A).open();
    latest(A).drop();
    mailbox.publish(topic, payload(1));
    vi.advanceTimersByTime(5_000);
    latest(A).open();
    expect(at(A).flatMap((each) => published(each))).toEqual([]);
  });

  it('refuses a topic that is not 32 bytes', () => {
    const { mailbox } = setup([A]);
    expect(() => {
      mailbox.publish(new Uint8Array(31), payload(1));
    }).toThrow(RangeError);
    expect(() => mailbox.subscribe(new Uint8Array(33), () => undefined)).toThrow(RangeError);
  });
});

describe('BIP-340 signatures by @noble/curves (D350)', () => {
  const rows = readFileSync(new URL('../test-vectors/bip340.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [index, secretKey, publicKey, auxRand, message, signature, result] = line.split(',');
      return { index, secretKey, publicKey, auxRand, message, signature, result };
    });

  it('has every vector of the file', () => {
    expect(rows).toHaveLength(19);
  });

  it.each(rows.filter((row) => row.secretKey))('signs vector $index as BIP-340 expects', (row) => {
    const secretKey = fromHex(row.secretKey ?? '');
    expect(hex(schnorr.getPublicKey(secretKey))).toBe(row.publicKey?.toLowerCase());
    const signature = schnorr.sign(
      fromHex(row.message ?? ''),
      secretKey,
      fromHex(row.auxRand ?? ''),
    );
    expect(hex(signature)).toBe(row.signature?.toLowerCase());
  });

  it.each(rows)('verifies vector $index as $result', (row) => {
    let valid: boolean;
    try {
      valid = schnorr.verify(
        fromHex(row.signature ?? ''),
        fromHex(row.message ?? ''),
        fromHex(row.publicKey ?? ''),
      );
    } catch {
      valid = false;
    }
    expect(valid).toBe(row.result === 'TRUE');
  });
});

describe('nostrMailbox: live (D359)', () => {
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
  const eose = (socket: FakeSocket) => {
    socket.receive(JSON.stringify(['EOSE', subIdOf(socket)]));
  };

  it('is live only once a relay sends EOSE for the subscription, not on open', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    expect(changes).toEqual([]);
    latest(A).receive(JSON.stringify(['EOSE', 'not-ours']));
    expect(changes).toEqual([]);
    eose(latest(A));
    expect(changes).toEqual([true]);
  });

  it('reports live once for several relays, and not live when the last one is lost', () => {
    const { latest, changes } = watched();
    for (const url of [A, B]) {
      latest(url).open();
      eose(latest(url));
    }
    expect(changes).toEqual([true]);
    latest(A).drop();
    expect(changes).toEqual([true]);
    latest(B).drop();
    expect(changes).toEqual([true, false]);
  });

  it('is live again after a reconnection reaches EOSE', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    eose(latest(A));
    latest(A).drop();
    vi.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
    latest(A).open();
    expect(changes).toEqual([true, false]);
    eose(latest(A));
    expect(changes).toEqual([true, false, true]);
  });

  it('a CLOSED for the subscription is no longer live', () => {
    const { latest, changes } = watched([A]);
    latest(A).open();
    eose(latest(A));
    latest(A).receive(JSON.stringify(['CLOSED', subIdOf(latest(A)), 'blocked']));
    expect(changes).toEqual([true, false]);
  });

  it('subscribing on a relay already open waits for its EOSE', () => {
    const ctx = setup([A]);
    ctx.latest(A).open();
    const changes: boolean[] = [];
    ctx.mailbox.subscribe(
      topic,
      () => undefined,
      (on) => changes.push(on),
    );
    expect(changes).toEqual([]);
    eose(ctx.latest(A));
    expect(changes).toEqual([true]);
  });
});
