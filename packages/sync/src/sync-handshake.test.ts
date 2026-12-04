// The sync handshake of `sync-protocol.md` §5 (CRYPTO-INV-008, D217, D337): the hybrid
// Noise_XKpsk3 between two registered devices over the in-memory transport, each holding the other's
// public key from its Device record, under `prologue_XK` over both reconnection payloads and both
// DTLS fingerprints, its psk keyed by `K_syncPsk`.

import {
  type DeviceIdentity,
  Keyring,
  type SymmetricKey,
  generateDeviceIdentity,
  generateKey,
  initCrypto,
} from '@blindvault/crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { HandshakeError, type HandshakeFailure } from './handshake';
import { type Direction, type MemoryPairOptions, memoryPair } from './memory';
import { type SessionPayload, type SyncHandshake, syncHandshake } from './sync-handshake';
import { MAX_CHANNEL_MESSAGE_LENGTH } from './channel';
import { MAX_UNREAD_BYTES, TransportClosedError } from './transport';

beforeAll(initCrypto);

/** Stands for a reconnection payload: its `Noise_Kpsk0` message `m` and its fingerprint. */
function sent(fill: number): SessionPayload {
  return {
    message: new Uint8Array(140).fill(fill),
    fingerprint: new Uint8Array(32).fill(fill + 1),
  };
}

const payloadInitiator = sent(0x10);
const payloadResponder = sent(0x30);

type Sees = [SessionPayload, SessionPayload];

async function run(
  options: MemoryPairOptions & {
    identities?: [DeviceIdentity, DeviceIdentity];
    /** The public key each side holds for its peer, when not the peer's own. */
    initiatorHolds?: Uint8Array;
    responderHolds?: Uint8Array;
    initiatorSees?: Sees;
    responderSees?: Sees;
    /** Each side's `K_syncPsk`, when not the same one. */
    syncPskKeys?: [SymmetricKey, SymmetricKey];
    beforeStart?: (link: ReturnType<typeof memoryPair>) => void;
  } = {},
) {
  const keyring = new Keyring();
  const [a, b] = options.identities ?? [
    generateDeviceIdentity(keyring),
    generateDeviceIdentity(keyring),
  ];
  const vaultKey = generateKey(keyring);
  const [ki, kr] = options.syncPskKeys ?? [vaultKey, vaultKey];
  const link = memoryPair(options);
  options.beforeStart?.(link);
  const [ii, ir] = options.initiatorSees ?? [payloadInitiator, payloadResponder];
  const [ri, rr] = options.responderSees ?? [payloadInitiator, payloadResponder];
  const [initiator, responder] = await Promise.allSettled([
    syncHandshake(link.a, {
      role: 'initiator',
      identity: a,
      peerPublicKey: options.initiatorHolds ?? b.publicKey,
      syncPskKey: ki,
      initiator: ii,
      responder: ir,
    }),
    syncHandshake(link.b, {
      role: 'responder',
      identity: b,
      peerPublicKey: options.responderHolds ?? a.publicKey,
      syncPskKey: kr,
      initiator: ri,
      responder: rr,
    }),
  ]);
  return { initiator, responder, a, b, keyring, link, syncPskKey: ki };
}

function value(result: PromiseSettledResult<SyncHandshake>): SyncHandshake {
  if (result.status === 'rejected') throw result.reason;
  return result.value;
}

function failure(result: PromiseSettledResult<SyncHandshake>): HandshakeFailure | 'ok' {
  if (result.status === 'fulfilled') return 'ok';
  if (result.reason instanceof HandshakeError) return result.reason.reason;
  throw result.reason;
}

function tamperMessage(index: number): NonNullable<MemoryPairOptions['intercept']> {
  let seen = 0;
  return (_direction, message) => {
    if (seen++ !== index) return [message];
    const t = message.slice();
    t[t.length - 1] = (t[t.length - 1] ?? 0) ^ 1;
    return [t];
  };
}

describe('sync handshake (sync-protocol.md §5, CRYPTO-INV-008, D217, D337)', () => {
  it('authenticates both registered devices, agrees on h and opens the Noise channel', async () => {
    const { initiator, responder } = await run();
    const i = value(initiator);
    const r = value(responder);
    expect(i.handshakeHash).toHaveLength(64);
    expect(i.handshakeHash).toEqual(r.handshakeHash);
    expect(await r.confirmed).toBe(true);
    await r.channel.send(Uint8Array.of(1));
    expect(await i.channel.receive()).toEqual(Uint8Array.of(1));
    expect(await i.confirmed).toBe(true);
    await i.channel.send(Uint8Array.of(2));
    expect(await r.channel.receive()).toEqual(Uint8Array.of(2));
    i.channel.close();
    expect(await r.channel.closed).toBe('remote');
  });

  it('opens channels that may hold the vault unread once each side authenticated the other (D264, D341)', async () => {
    const { initiator, responder } = await run();
    const i = value(initiator);
    const r = value(responder);
    const n = Math.ceil(MAX_UNREAD_BYTES / MAX_CHANNEL_MESSAGE_LENGTH) + 1;
    // R's first message authenticates it to I, so the rest may wait unread on I.
    for (const [from, to] of [
      [r, i],
      [i, r],
    ] as const) {
      for (let k = 0; k < n; k++)
        await from.channel.send(new Uint8Array(MAX_CHANNEL_MESSAGE_LENGTH));
      await from.channel.send(Uint8Array.of(9));
      for (let k = 0; k < n; k++) await to.channel.receive();
      expect(await to.channel.receive()).toEqual(Uint8Array.of(9));
    }
  });

  // The psk token is in message 3, which I writes: R proves K_syncPsk to I only with its first
  // channel message (§5, D341).
  describe("on I, authenticates R only at R's first channel message (D341)", () => {
    it('holds every send of I until that message decrypts, then sends them in order', async () => {
      const crossed: Direction[] = [];
      const { initiator, responder } = await run({
        intercept: (direction, message) => {
          crossed.push(direction);
          return [message];
        },
      });
      const i = value(initiator);
      const r = value(responder);
      let confirmed: boolean | undefined;
      void i.confirmed.then((ok) => {
        confirmed = ok;
      });
      const sends = [i.channel.send(Uint8Array.of(1)), i.channel.send(Uint8Array.of(2))];
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(confirmed).toBeUndefined();
      expect(crossed).toEqual(['a-to-b', 'b-to-a', 'a-to-b']);
      await r.channel.send(Uint8Array.of(3));
      await Promise.all(sends);
      expect(await i.channel.receive()).toEqual(Uint8Array.of(3));
      expect(confirmed).toBe(true);
      expect(await r.channel.receive()).toEqual(Uint8Array.of(1));
      expect(await r.channel.receive()).toEqual(Uint8Array.of(2));
      expect(crossed).toEqual(['a-to-b', 'b-to-a', 'a-to-b', 'b-to-a', 'a-to-b', 'a-to-b']);
    });

    it('lifts the cap on unread bytes of I only then; R at message 3 (D264)', async () => {
      const lifted: string[] = [];
      const { initiator, responder } = await run({
        beforeStart: (link) => {
          vi.spyOn(link.a, 'authenticated').mockImplementation(() => lifted.push('i'));
          vi.spyOn(link.b, 'authenticated').mockImplementation(() => lifted.push('r'));
        },
      });
      expect(lifted).toEqual(['r']);
      const r = value(responder);
      await r.channel.send(Uint8Array.of(1));
      expect(await value(initiator).channel.receive()).toEqual(Uint8Array.of(1));
      expect(lifted).toEqual(['r', 'i']);
    });

    it.each([
      ['R refuses a byte changed in message 3', 2],
      ["R's first channel message has a byte changed", 3],
    ])(
      'never authenticates R, keeps the cap and sends nothing more when %s',
      async (_name, index) => {
        const crossed: number[] = [];
        let lifted = false;
        let seen = 0;
        const { initiator, responder } = await run({
          intercept: (_direction, message) => {
            crossed.push(message.length);
            if (seen++ !== index) return [message];
            const t = message.slice();
            t[t.length - 1] = (t[t.length - 1] ?? 0) ^ 1;
            return [t];
          },
          beforeStart: (link) => {
            vi.spyOn(link.a, 'authenticated').mockImplementation(() => {
              lifted = true;
            });
          },
        });
        const i = value(initiator);
        if (index === 2) expect(failure(responder)).toBe('invalid');
        else await value(responder).channel.send(Uint8Array.of(1));
        const send = i.channel.send(Uint8Array.of(2));
        expect(await i.confirmed).toBe(false);
        await expect(send).rejects.toBeInstanceOf(TransportClosedError);
        await expect(i.channel.receive()).rejects.toBeInstanceOf(TransportClosedError);
        expect(lifted).toBe(false);
        expect(crossed).toEqual(index === 2 ? [1264, 1168, 64] : [1264, 1168, 64, 17]);
      },
    );

    it('is not authenticated when the link closes before that message', async () => {
      const { initiator, responder } = await run();
      value(responder).channel.close();
      const i = value(initiator);
      expect(await i.confirmed).toBe(false);
      await expect(i.channel.send(Uint8Array.of(1))).rejects.toBeInstanceOf(TransportClosedError);
    });
  });

  it('sends handshake messages of 1,264, 1,168 and 64 bytes, then only channel messages', async () => {
    const lengths: [string, number][] = [];
    const { initiator, responder } = await run({
      intercept: (direction, message) => {
        lengths.push([direction, message.length]);
        return [message];
      },
    });
    await value(responder).channel.send(new Uint8Array(4));
    await value(initiator).channel.receive();
    await value(initiator).channel.send(new Uint8Array(4));
    await value(responder).channel.receive();
    expect(lengths).toEqual([
      ['a-to-b', 1264],
      ['b-to-a', 1168],
      ['a-to-b', 64],
      ['b-to-a', 20],
      ['a-to-b', 20],
    ]);
  });

  it('gives a new handshake hash to every session between the same devices', async () => {
    const keyring = new Keyring();
    const identities: [DeviceIdentity, DeviceIdentity] = [
      generateDeviceIdentity(keyring),
      generateDeviceIdentity(keyring),
    ];
    const first = await run({ identities });
    const second = await run({ identities });
    expect(value(first.initiator).handshakeHash).not.toEqual(value(second.initiator).handshakeHash);
  });

  describe('fails, closing the transport, with nothing but the handshake sent', () => {
    it('when the responder is not the device whose key the initiator holds', async () => {
      const sentLengths: number[] = [];
      const { initiator, responder, keyring } = await run({
        initiatorHolds: generateDeviceIdentity(new Keyring()).publicKey,
        intercept: (_d, m) => {
          sentLengths.push(m.length);
          return [m];
        },
      });
      keyring.wipeAll();
      expect(failure(responder)).toBe('invalid');
      expect(failure(initiator)).toBe('closed');
      expect(sentLengths).toEqual([1264]);
    });

    // Noise_XKpsk3 authenticates whatever static key I sends: R's comparison with the picked peer's
    // Device record binds I to its registered identity, at message 3 (§5).
    it('when the initiator is not the device whose key the responder holds, at message 3', async () => {
      const sentLengths: number[] = [];
      const { initiator, responder } = await run({
        responderHolds: generateDeviceIdentity(new Keyring()).publicKey,
        intercept: (_d, m) => {
          sentLengths.push(m.length);
          return [m];
        },
      });
      expect(failure(responder)).toBe('invalid');
      expect(await value(initiator).channel.closed).toBe('remote');
      expect(sentLengths).toEqual([1264, 1168, 64]);
      expect(await value(initiator).confirmed).toBe(false);
    });

    it("at message 3 when the peer holds both registered private keys but another vault's Master Key", async () => {
      const keyring = new Keyring();
      const { initiator, responder } = await run({
        syncPskKeys: [generateKey(keyring), generateKey(keyring)],
      });
      expect(failure(responder)).toBe('invalid');
      expect(await value(initiator).channel.closed).toBe('remote');
      expect(await value(initiator).confirmed).toBe(false);
    });

    it('when a third device holds both registered public keys, but neither private key', async () => {
      const keyring = new Keyring();
      const [a, b, c] = [0, 1, 2].map(() => generateDeviceIdentity(keyring)) as [
        DeviceIdentity,
        DeviceIdentity,
        DeviceIdentity,
      ];
      // C plays I to B, which accepts only A's static key: B refuses message 3.
      const asI = await run({
        identities: [c, b],
        initiatorHolds: b.publicKey,
        responderHolds: a.publicKey,
      });
      expect(failure(asI.responder)).toBe('invalid');
      expect(await value(asI.initiator).channel.closed).toBe('remote');
      expect(await value(asI.initiator).confirmed).toBe(false);
      // C plays R to A, presenting itself with B's public key.
      const asR = await run({
        identities: [a, c],
        initiatorHolds: b.publicKey,
        responderHolds: a.publicKey,
      });
      expect(failure(asR.responder)).toBe('invalid');
      expect(failure(asR.initiator)).toBe('closed');
    });

    it.each([
      ["the initiator's m", 'responderSees', [sent(0x11), payloadResponder]],
      ["the responder's m", 'responderSees', [payloadInitiator, sent(0x31)]],
      [
        "the initiator's fingerprint",
        'initiatorSees',
        [{ ...payloadInitiator, fingerprint: new Uint8Array(32) }, payloadResponder],
      ],
      [
        "the responder's fingerprint",
        'initiatorSees',
        [payloadInitiator, { ...payloadResponder, fingerprint: new Uint8Array(32) }],
      ],
      ['both payloads in swapped roles', 'responderSees', [payloadResponder, payloadInitiator]],
    ] as const)('when the two sides bind different bytes of %s', async (_name, side, seen) => {
      const { initiator, responder } = await run({ [side]: seen });
      expect(failure(responder)).toBe('invalid');
      expect(failure(initiator)).toBe('closed');
    });

    it('on a byte changed in message 1: the responder refuses it', async () => {
      const { initiator, responder } = await run({ intercept: tamperMessage(0) });
      expect(failure(responder)).toBe('invalid');
      expect(failure(initiator)).toBe('closed');
    });

    it('on a byte changed in message 2: the initiator refuses it, the responder sees the close', async () => {
      const { initiator, responder } = await run({ intercept: tamperMessage(1) });
      expect(failure(initiator)).toBe('invalid');
      expect(failure(responder)).toBe('closed');
    });

    it('on a byte changed in message 3: the responder refuses it, and the initiator never authenticates it', async () => {
      const { initiator, responder } = await run({ intercept: tamperMessage(2) });
      expect(failure(responder)).toBe('invalid');
      expect(await value(initiator).channel.closed).toBe('remote');
      expect(await value(initiator).confirmed).toBe(false);
    });

    it.each([0, 1, 2])(
      'on message %i one byte short or one byte long, refused before it is read',
      async (index) => {
        for (const change of [
          (m: Uint8Array) => m.subarray(0, m.length - 1),
          (m: Uint8Array) => Uint8Array.from([...m, 0]),
        ]) {
          let seen = 0;
          const { initiator, responder } = await run({
            intercept: (_d, m) => (seen++ === index ? [change(m)] : [m]),
          });
          expect(failure(index === 1 ? initiator : responder)).toBe('invalid');
        }
      },
    );

    it('on a duplicated first message, read where message 3 is due', async () => {
      let seen = 0;
      const { initiator, responder } = await run({
        intercept: (_d, m) => (seen++ === 0 ? [m, m] : [m]),
      });
      expect(failure(responder)).toBe('invalid');
      expect(await value(initiator).channel.closed).toBe('remote');
      expect(await value(initiator).confirmed).toBe(false);
    });

    it('when the link breaks or the transport closes during the handshake', async () => {
      const broken = await run({
        beforeStart: (link) => {
          link.breakLink();
        },
      });
      expect(failure(broken.initiator)).toBe('closed');
      expect(failure(broken.responder)).toBe('closed');
      const closed = await run({
        beforeStart: (link) => {
          link.b.close();
        },
      });
      expect(failure(closed.initiator)).toBe('closed');
      expect(failure(closed.responder)).toBe('closed');
    });

    // §12, D17: `prologue_XK` binds both payloads of the live session, so a recorded handshake of
    // the same two devices fails against a new session.
    describe('on a replay of a recorded session (§12)', () => {
      async function recorded() {
        const keyring = new Keyring();
        const identities: [DeviceIdentity, DeviceIdentity] = [
          generateDeviceIdentity(keyring),
          generateDeviceIdentity(keyring),
        ];
        const messages: Uint8Array[] = [];
        const old = await run({
          identities,
          intercept: (_d, m) => {
            messages.push(m.slice());
            return [m];
          },
        });
        value(old.initiator).channel.close();
        value(old.responder).channel.close();
        return { identities, messages, syncPskKey: old.syncPskKey };
      }
      const live = { initiator: sent(0x50), responder: sent(0x60) };

      it("the responder refuses I's message 1 against new payloads", async () => {
        const { identities, messages, syncPskKey } = await recorded();
        const link = memoryPair();
        const responder = syncHandshake(link.b, {
          role: 'responder',
          identity: identities[1],
          peerPublicKey: identities[0].publicKey,
          syncPskKey,
          ...live,
        }).catch((e: unknown) => e);
        await link.a.send(messages[0] ?? new Uint8Array());
        expect(await responder).toMatchObject({ reason: 'invalid' });
      });

      it("the initiator refuses R's message 2 against new payloads", async () => {
        const { identities, messages, syncPskKey } = await recorded();
        const link = memoryPair();
        const initiator = syncHandshake(link.a, {
          role: 'initiator',
          identity: identities[0],
          peerPublicKey: identities[1].publicKey,
          syncPskKey,
          ...live,
        }).catch((e: unknown) => e);
        expect(await link.b.receive()).toHaveLength(1264);
        await link.b.send(messages[1] ?? new Uint8Array());
        expect(await initiator).toMatchObject({ reason: 'invalid' });
      });

      // Message 1 is replayable under the same prologue (Noise §7.7): the responder answers, but
      // whoever replays it lacks I's ephemeral key and the X-Wing secret key, so the recorded
      // message 3 fails against the new message 2. The old payloads' DTLS certificates keep such a
      // replay off a live link (§12).
      it('the responder answers a replayed message 1 with the old payloads, and refuses the replayed message 3', async () => {
        const { identities, messages, syncPskKey } = await recorded();
        const link = memoryPair();
        const responder = syncHandshake(link.b, {
          role: 'responder',
          identity: identities[1],
          peerPublicKey: identities[0].publicKey,
          syncPskKey,
          initiator: payloadInitiator,
          responder: payloadResponder,
        }).catch((e: unknown) => e);
        await link.a.send(messages[0] ?? new Uint8Array());
        expect(await link.a.receive()).toHaveLength(1168);
        await link.a.send(messages[2] ?? new Uint8Array());
        expect(await responder).toMatchObject({ reason: 'invalid' });
      });
    });
  });

  it('reports the closing cause', async () => {
    const link = memoryPair();
    link.a.close();
    const keyring = new Keyring();
    const error = await syncHandshake(link.b, {
      role: 'responder',
      identity: generateDeviceIdentity(keyring),
      peerPublicKey: generateDeviceIdentity(keyring).publicKey,
      syncPskKey: generateKey(keyring),
      initiator: payloadInitiator,
      responder: payloadResponder,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HandshakeError);
    expect((error as HandshakeError).cause).toBeInstanceOf(TransportClosedError);
  });

  it('refuses a malformed fingerprint or peer key before sending anything', async () => {
    const keyring = new Keyring();
    const identity = generateDeviceIdentity(keyring);
    for (const change of [
      { initiator: { ...payloadInitiator, fingerprint: new Uint8Array(31) } },
      { peerPublicKey: new Uint8Array(31) },
    ]) {
      const link = memoryPair();
      const error = await syncHandshake(link.a, {
        role: 'initiator',
        identity,
        peerPublicKey: generateDeviceIdentity(keyring).publicKey,
        syncPskKey: generateKey(keyring),
        initiator: payloadInitiator,
        responder: payloadResponder,
        ...change,
      }).catch((e: unknown) => e);
      expect(error).toMatchObject({ reason: 'invalid' });
      expect(await link.b.closed).toBe('remote');
    }
  });

  it('closes the transport and rethrows an unexpected error', async () => {
    const link = memoryPair();
    let closed = false;
    const transport = {
      ...link.a,
      send: () => Promise.reject(new RangeError('unexpected')),
      close: () => {
        closed = true;
      },
    };
    const keyring = new Keyring();
    await expect(
      syncHandshake(transport, {
        role: 'initiator',
        identity: generateDeviceIdentity(keyring),
        peerPublicKey: generateDeviceIdentity(keyring).publicKey,
        syncPskKey: generateKey(keyring),
        initiator: payloadInitiator,
        responder: payloadResponder,
      }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(closed).toBe(true);
  });
});
