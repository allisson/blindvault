import { initCrypto } from '@blindvault/crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOSTR_KIND } from './nostr';
import { RELAY_PROBE_TIMEOUT_MS, type RelayProbeResult, probeRelay } from './probe';
import { type OpenRelaySocket, RECONNECT_DELAYS_MS, type RelaySocketEvents } from './relay-socket';

// The relay test of the Relays page (`sync-protocol.md` §4.6, D360): one connection to a random
// topic, a round trip of random bytes, a result within 10 seconds, and the connection closed.

beforeAll(initCrypto);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

interface FakeSocket {
  readonly protocol: string | null;
  readonly sent: (string | Uint8Array)[];
  closed: boolean;
  open(): void;
  receive(frame: string | Uint8Array): void;
  drop(): void;
}

function fakeRelay() {
  const sockets: FakeSocket[] = [];
  const openSocket: OpenRelaySocket = (_url, protocol, events: RelaySocketEvents) => {
    const socket: FakeSocket = {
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
      send: (frame) => {
        socket.sent.push(typeof frame === 'string' ? frame : Uint8Array.from(frame));
      },
      close: () => {
        socket.closed = true;
      },
    };
  };
  const only = () => {
    expect(sockets).toHaveLength(1);
    const [socket] = sockets;
    if (!socket) throw new Error('no socket');
    return socket;
  };
  return { sockets, openSocket, only };
}

/** Settles `promise` under fake timers, or `pending` when it has not settled. */
async function settled(promise: Promise<RelayProbeResult>): Promise<RelayProbeResult | 'pending'> {
  let out: RelayProbeResult | 'pending' = 'pending';
  void promise.then((result) => {
    out = result;
  });
  await vi.advanceTimersByTimeAsync(0);
  return out;
}

describe('probeRelay: Nostr (D360)', () => {
  const URL_ = 'wss://relay.test/';
  const frames = (socket: FakeSocket) =>
    socket.sent.map((frame) => JSON.parse(String(frame)) as unknown[]);
  const req = (socket: FakeSocket) =>
    frames(socket).find((each) => each[0] === 'REQ') as [string, string, { '#t': string[] }];
  const published = (socket: FakeSocket) =>
    frames(socket).find((each) => each[0] === 'EVENT')?.[1] as
      { id: string; kind: number; tags: string[][]; content: string } | undefined;
  const subscribed = (socket: FakeSocket) => {
    socket.open();
    socket.receive(JSON.stringify(['EOSE', req(socket)[1]]));
  };

  it('works when the relay confirms the subscription and sends the bytes back, then closes', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    const socket = relay.only();
    socket.open();
    // Nothing is published before the relay confirms the subscription.
    expect(published(socket)).toBeUndefined();
    socket.receive(JSON.stringify(['EOSE', req(socket)[1]]));
    const event = published(socket);
    expect(event?.kind).toBe(NOSTR_KIND);
    expect(event?.tags).toEqual([['t', req(socket)[2]['#t'][0]]]);
    socket.receive(JSON.stringify(['EVENT', req(socket)[1], event]));
    expect(await settled(result)).toEqual({ kind: 'works' });
    expect(socket.closed).toBe(true);
  });

  it('tests a random topic each time, never a fixed one', () => {
    const topics = [0, 1].map(() => {
      const relay = fakeRelay();
      void probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
      relay.only().open();
      return req(relay.only())[2]['#t'][0];
    });
    expect(topics[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(topics[0]).not.toBe(topics[1]);
  });

  it('is unreachable when the connection closes before opening, and does not reconnect', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    relay.only().drop();
    expect(await settled(result)).toEqual({ kind: 'unreachable' });
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] * 2);
    expect(relay.sockets).toHaveLength(1);
  });

  it('is unreachable when no connection opens within 10 seconds', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    await vi.advanceTimersByTimeAsync(RELAY_PROBE_TIMEOUT_MS - 1);
    expect(await settled(result)).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled(result)).toEqual({ kind: 'unreachable' });
    expect(relay.only().closed).toBe(true);
  });

  it('has no subscription when the relay never sends EOSE, or sends CLOSED', async () => {
    const silent = fakeRelay();
    const waited = probeRelay({ kind: 'nostr', url: URL_, openSocket: silent.openSocket });
    silent.only().open();
    await vi.advanceTimersByTimeAsync(RELAY_PROBE_TIMEOUT_MS);
    expect(await settled(waited)).toEqual({ kind: 'no-subscription' });

    const closing = fakeRelay();
    const closed = probeRelay({ kind: 'nostr', url: URL_, openSocket: closing.openSocket });
    closing.only().open();
    closing.only().receive(JSON.stringify(['CLOSED', req(closing.only())[1], 'auth-required:']));
    expect(await settled(closed)).toEqual({ kind: 'no-subscription' });
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] * 2);
    expect(closing.sockets).toHaveLength(1);
  });

  it('is refused on an OK false for the event, with at most 120 characters of the reason', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    const socket = relay.only();
    subscribed(socket);
    const reason = `restricted: ${'x'.repeat(300)}`;
    socket.receive(JSON.stringify(['OK', published(socket)?.id, false, reason]));
    expect(await settled(result)).toEqual({ kind: 'refused', reason: reason.slice(0, 120) });
    expect(socket.closed).toBe(true);
  });

  it('an OK true is not an echo, and a reason that is not text is empty', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    const socket = relay.only();
    subscribed(socket);
    socket.receive(JSON.stringify(['OK', published(socket)?.id, true, '']));
    expect(await settled(result)).toBe('pending');
    socket.receive(JSON.stringify(['OK', published(socket)?.id, false, { html: '<b>' }]));
    expect(await settled(result)).toEqual({ kind: 'refused', reason: '' });
  });

  it('has no echo when nothing comes back within 10 seconds of the press', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    subscribed(relay.only());
    // Bytes that are not the ones published do not count.
    relay
      .only()
      .receive(
        JSON.stringify([
          'EVENT',
          req(relay.only())[1],
          { ...published(relay.only()), content: btoa('x'.repeat(200)) },
        ]),
      );
    await vi.advanceTimersByTimeAsync(RELAY_PROBE_TIMEOUT_MS);
    expect(await settled(result)).toEqual({ kind: 'no-echo' });
    expect(relay.only().closed).toBe(true);
  });

  it('has no echo when the connection is lost after the subscription', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    subscribed(relay.only());
    relay.only().drop();
    expect(await settled(result)).toEqual({ kind: 'no-echo' });
  });

  it('has no echo when the relay sends a frame that is not JSON after the subscription', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'nostr', url: URL_, openSocket: relay.openSocket });
    subscribed(relay.only());
    relay.only().receive('not json');
    expect(await settled(result)).toEqual({ kind: 'no-echo' });
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] * 2);
    expect(relay.sockets).toHaveLength(1);
  });

  it('refuses an address that is not wss:, opening nothing', () => {
    const relay = fakeRelay();
    expect(() =>
      probeRelay({ kind: 'nostr', url: 'ws://relay.test/', openSocket: relay.openSocket }),
    ).toThrow(RangeError);
    expect(relay.sockets).toEqual([]);
  });
});

describe('probeRelay: MQTT (D360)', () => {
  const URL_ = 'wss://broker.test/mqtt';
  const CONNACK_OK = Uint8Array.of(0x20, 0x02, 0x00, 0x00);
  const SUBACK = (code: number) => Uint8Array.of(0x90, 0x03, 0x00, 0x01, code);
  const publishOf = (socket: FakeSocket) =>
    socket.sent.find((frame) => frame instanceof Uint8Array && (frame[0] ?? 0) >> 4 === 3) as
      Uint8Array | undefined;

  it('works when CONNACK and SUBACK accept and the broker sends the bytes back', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'mqtt', url: URL_, openSocket: relay.openSocket });
    const socket = relay.only();
    expect(socket.protocol).toBe('mqtt');
    socket.open();
    socket.receive(CONNACK_OK);
    expect(publishOf(socket)).toBeUndefined();
    socket.receive(SUBACK(0));
    const sent = publishOf(socket);
    if (!sent) throw new Error('nothing published');
    socket.receive(sent);
    expect(await settled(result)).toEqual({ kind: 'works' });
    expect(socket.closed).toBe(true);
  });

  it.each([
    ['a CONNACK refusal', [Uint8Array.of(0x20, 0x02, 0x00, 0x05)]],
    ['a SUBACK refusal', [CONNACK_OK, SUBACK(0x80)]],
  ])('has no subscription on %s, and does not reconnect', async (_name, answers) => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'mqtt', url: URL_, openSocket: relay.openSocket });
    relay.only().open();
    for (const answer of answers) relay.only().receive(answer);
    expect(await settled(result)).toEqual({ kind: 'no-subscription' });
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] * 2);
    expect(relay.sockets).toHaveLength(1);
  });

  it('has no echo when the broker sends nothing back within 10 seconds', async () => {
    const relay = fakeRelay();
    const result = probeRelay({ kind: 'mqtt', url: URL_, openSocket: relay.openSocket });
    relay.only().open();
    relay.only().receive(CONNACK_OK);
    relay.only().receive(SUBACK(0));
    await vi.advanceTimersByTimeAsync(RELAY_PROBE_TIMEOUT_MS);
    expect(await settled(result)).toEqual({ kind: 'no-echo' });
  });
});
