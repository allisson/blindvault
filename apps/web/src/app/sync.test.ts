// The manual sync flow (sync-protocol.md §3 to §5, §11, §12, D215 to D218): two flows, each with its
// own identity, over an in-memory link in place of WebRTC. The payload, the delivery, `Noise_XKpsk3` and
// the session messages are tested in `packages/sync`; here, what the screens drive: the texts, the
// refusals that keep the wait going, the handshake (D217), the connection and its end, by `abort`
// once the session is open (D218), and a retired peer told so and nothing else, right after the
// handshake (D219) or once it becomes retired during the session (D220); the summaries, the transfer
// and the commit that follow (D222), and the live session after them (D225).

import {
  Keyring,
  generateDeviceIdentity,
  generateKey,
  initCrypto,
  sealBlob,
} from '@blindvault/crypto';
import {
  type ConnectionOptions,
  type LinkFields,
  type MemoryPair,
  type MemoryPairOptions,
  SyncError,
  SyncSession,
  TransportClosedError,
  decodeReconnectionText,
  encodeReconnectionText,
  memoryPair,
  openReconnection,
  sealReconnection,
  syncHandshake,
} from '@blindvault/sync';
import {
  type BlobGrant,
  type MergeResult,
  type SyncGrant,
  SyncRejectedError,
  type SyncResult,
} from '@blindvault/vault';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { type SyncPort, type SyncStage, Syncing, addResults } from './sync';

beforeAll(initCrypto);

afterEach(() => {
  vi.useRealTimers();
});

const DESCRIPTION = {
  ufrag: 'abcd',
  pwd: 'a'.repeat(22),
  candidates: [{ kind: 'host-ipv4', address: Uint8Array.of(192, 168, 1, 2), port: 5000 }],
} as const;

/** WebRTC replaced by one in-memory link per session: I's accept opens it for R. */
function network(pairOptions: MemoryPairOptions = {}) {
  let link: { pair: MemoryPair; open: () => void; opened: Promise<void> } | undefined;
  const options: ConnectionOptions[] = [];
  const closed: string[] = [];
  const port: SyncPort = {
    offerLink: (sessionId, connection) => {
      options.push(connection);
      let open!: () => void;
      const opened = new Promise<void>((resolve) => {
        open = resolve;
      });
      const pair = memoryPair(pairOptions);
      link = { pair, open, opened };
      return Promise.resolve({
        link: {
          role: 'initiator',
          setup: 'actpass',
          fingerprint: new Uint8Array(32).fill(0x10),
          ...DESCRIPTION,
          sessionId: sessionId.slice(),
        },
        accept: () => {
          open();
          return Promise.resolve(pair.a);
        },
        close: () => {
          closed.push('i');
          pair.a.close();
        },
      });
    },
    answerLink: (offer, connection) => {
      options.push(connection);
      if (!link) return Promise.reject(new Error('no session'));
      const { pair, opened } = link;
      return Promise.resolve({
        link: {
          role: 'responder',
          setup: 'active',
          fingerprint: new Uint8Array(32).fill(0x30),
          ...DESCRIPTION,
          sessionId: offer.sessionId.slice(),
        },
        transport: opened.then(() => pair.b),
        close: () => {
          closed.push('r');
          pair.b.close();
        },
      });
    },
  };
  return { port, options, closed, pair: () => link?.pair };
}

const VAULT = new Uint8Array(16).fill(0x42);

/** What a merge of nothing reports. */
const SYNCED: SyncResult = {
  written: [],
  added: 0,
  replaced: 0,
  versions: 0,
  phraseChanged: false,
  newDevices: [],
  retiredDevices: [],
  droppedLosers: [],
  rejected: [],
  ownRetired: false,
};

/** Blobs held by `blobId` in hex, and the IDs lacked until written; logs what the phase does. */
function blobVault(
  options: {
    held?: readonly (readonly [Uint8Array, Uint8Array])[];
    lacking?: readonly Uint8Array[];
  } = {},
) {
  const hex = (id: Uint8Array) => Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('');
  const held = new Map((options.held ?? []).map(([id, blob]) => [hex(id), blob]));
  const log: string[] = [];
  const blobs: BlobGrant = {
    lacking: () => Promise.resolve((options.lacking ?? []).filter((id) => !held.has(hex(id)))),
    read: (id) => {
      log.push('read');
      return Promise.resolve(held.get(hex(id)));
    },
    discard: (id) => {
      log.push('discard');
      held.delete(hex(id));
      return Promise.resolve();
    },
    write: (id, blob) => {
      log.push('write');
      held.set(hex(id), blob);
      return Promise.resolve();
    },
    citing: () => [],
  };
  return { blobs, held, log, hex };
}

/** A vault holding nothing, so the exchange sends and merges nothing. */
const EMPTY = {
  blobs: blobVault().blobs,
  summary: () => Promise.resolve([]),
  records: () => Promise.resolve([]),
  merge: () => Promise.resolve(SYNCED),
  mergeLive: () => Promise.resolve(SYNCED),
  watch: () => () => undefined,
};

/** The vault's K_syncPsk, which every device of the vault derives from its Master Key. */
let syncPskKey: ReturnType<typeof generateKey>;
beforeAll(() => {
  syncPskKey = generateKey(new Keyring());
});

function devices() {
  const identities = {
    i: generateDeviceIdentity(new Keyring()),
    r: generateDeviceIdentity(new Keyring()),
    other: generateDeviceIdentity(new Keyring()),
  };
  const grant = (self: keyof typeof identities, peer: keyof typeof identities): SyncGrant => ({
    identity: identities[self],
    vaultId: VAULT,
    peerPublicKey: identities[peer].publicKey,
    peerDeviceId: identities[peer].deviceId,
    peerName: peer,
    peerRetirement: () => Promise.resolve(undefined),
    mergeOwnRetirement: () => Promise.reject(new Error('unexpected retired')),
    syncPskKey,
    ...EMPTY,
  });
  return { identities, grant };
}

function flows(net = network(), sameNetwork = true) {
  const { grant } = devices();
  const make = (role: 'initiator' | 'responder', g: SyncGrant) =>
    new Syncing({
      port: net.port,
      sameNetwork,
      stun: { kind: 'default' },
      grant: g,
      role,
      onChange: () => undefined,
    });
  const i = make('initiator', grant('i', 'r'));
  const r = make('responder', grant('r', 'i'));
  // A third device of the vault, whose payloads are sealed to R.
  const other = make('initiator', grant('other', 'r'));
  return { i, r, other, net, grant, make };
}

async function stage(flow: Syncing, kind: SyncStage['kind']): Promise<SyncStage> {
  await vi.waitFor(() => {
    expect(flow.stage.kind).toBe(kind);
  });
  return flow.stage;
}

function textOf(s: SyncStage): string {
  if (s.kind !== 'offer' && s.kind !== 'answer') throw new Error(`no text: ${s.kind}`);
  return s.text;
}

/** I shows its offer, R takes it and shows its answer. */
async function exchanged(net = network()) {
  const f = flows(net);
  f.i.begin();
  f.r.begin();
  const offer = textOf(await stage(f.i, 'offer'));
  expect(f.r.stage.kind).toBe('scan');
  expect(await f.r.submit(offer)).toBe('ok');
  const answer = textOf(await stage(f.r, 'answer'));
  return { ...f, offer, answer };
}

/**
 * I's flow against an R played by the test, which completes `Noise_XKpsk3` and returns its channel
 * without sending anything on it. `kinds`: every stage I showed.
 */
async function playedResponder() {
  const net = network();
  const { identities } = devices();
  const kinds: SyncStage['kind'][] = [];
  const i: Syncing = new Syncing({
    port: net.port,
    sameNetwork: true,
    stun: { kind: 'default' },
    grant: {
      identity: identities.i,
      vaultId: VAULT,
      peerPublicKey: identities.r.publicKey,
      peerDeviceId: identities.r.deviceId,
      peerName: 'r',
      peerRetirement: () => Promise.resolve(undefined),
      mergeOwnRetirement: () => Promise.reject(new Error('unexpected retired')),
      syncPskKey,
      ...EMPTY,
    },
    role: 'initiator',
    onChange: () => {
      kinds.push(i.stage.kind);
    },
  });
  i.begin();
  const offerText = textOf(await stage(i, 'offer'));
  const keys = {
    identity: identities.r,
    peerPublicKey: identities.i.publicKey,
    vaultId: VAULT,
    syncPskKey,
  };
  const offer = openReconnection(decodeReconnectionText(offerText), keys, { role: 'initiator' });
  const link: LinkFields = {
    ...offer.reconnection,
    role: 'responder',
    setup: 'active',
    fingerprint: new Uint8Array(32).fill(0x30),
  };
  const sealed = sealReconnection(link, keys);
  expect(await i.submit(encodeReconnectionText(sealed.bytes))).toBe('ok');
  const pair = net.pair();
  if (!pair) throw new Error('no link');
  const { channel } = await syncHandshake(pair.b, {
    role: 'responder',
    identity: identities.r,
    peerPublicKey: identities.i.publicKey,
    syncPskKey,
    initiator: { message: offer.message, fingerprint: offer.reconnection.fingerprint },
    responder: { message: sealed.message, fingerprint: link.fingerprint },
  });
  return { i, channel, kinds, net };
}

describe('manual sync flow (sync-protocol.md §3 to §5, D216)', () => {
  it('connects I and R from the two texts, with no STUN server on the same network only', async () => {
    const sent: [string, number][] = [];
    const { i, r, net, answer } = await exchanged(
      network({
        intercept: (direction, message) => {
          sent.push([direction, message.length]);
          return [message];
        },
      }),
    );
    expect(await i.submit(answer)).toBe('ok');
    await stage(i, 'synced');
    await stage(r, 'synced');
    expect(net.options.map((o) => o.iceServers)).toEqual([[], []]);
    // The three Noise_XKpsk3 messages come first (CRYPTO-INV-008, CRYPTO-INV-031, D217, D337); the
    // rest is sealed in the channel.
    expect(sent.slice(0, 3)).toEqual([
      ['a-to-b', 1264],
      ['b-to-a', 1168],
      ['a-to-b', 64],
    ]);
    expect(sent.slice(3).every(([, length]) => length > 16)).toBe(true);
    expect(await i.submit(answer)).toBe('unavailable');
  });

  it('fails as unverified when the peer does not complete Noise_XKpsk3, sending nothing else (D217)', async () => {
    let seen = 0;
    const sent: number[] = [];
    const { i, r, answer } = await exchanged(
      network({
        // A changed byte in I's first handshake message: R refuses it, and I sees the close.
        intercept: (_direction, message) => {
          sent.push(message.length);
          if (seen++ !== 0) return [message];
          const t = message.slice();
          t[t.length - 1] = (t[t.length - 1] ?? 0) ^ 1;
          return [t];
        },
      }),
    );
    expect(await i.submit(answer)).toBe('ok');
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'unverified' });
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'closed' });
    expect(sent).toEqual([1264]);
  });

  // The psk token is in message 3, which I writes: R proves K_syncPsk to I only with its first
  // channel message (§5, D341).
  it('fails as unverified on I too when R refuses message 3, never shown as connected (D341)', async () => {
    let seen = 0;
    const sent: number[] = [];
    const net = network({
      // A changed byte in I's message 3: R refuses it and closes; I wrote it and saw nothing back.
      intercept: (_direction, message) => {
        sent.push(message.length);
        if (seen++ !== 2) return [message];
        const t = message.slice();
        t[t.length - 1] = (t[t.length - 1] ?? 0) ^ 1;
        return [t];
      },
    });
    const f = flows(net);
    const kinds: SyncStage['kind'][] = [];
    let checked = false;
    const i: Syncing = new Syncing({
      port: net.port,
      sameNetwork: true,
      stun: { kind: 'default' },
      grant: {
        ...f.grant('i', 'r'),
        peerRetirement: () => {
          checked = true;
          return Promise.resolve(undefined);
        },
      },
      role: 'initiator',
      onChange: () => {
        kinds.push(i.stage.kind);
      },
    });
    i.begin();
    f.r.begin();
    expect(await f.r.submit(textOf(await stage(i, 'offer')))).toBe('ok');
    expect(await i.submit(textOf(await stage(f.r, 'answer')))).toBe('ok');
    expect(await stage(f.r, 'failed')).toEqual({ kind: 'failed', reason: 'unverified' });
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'unverified' });
    // Nothing but the handshake left I, and I never checked the peer nor showed it connected.
    expect(sent).toEqual([1264, 1168, 64]);
    expect(kinds).toEqual(['offer', 'connecting', 'failed']);
    expect(checked).toBe(false);
  });

  it("keeps I's payload timeout, and shows nothing as connected, until R's first channel message (§12, D341)", async () => {
    vi.useFakeTimers();
    const { i, kinds, net } = await playedResponder();
    await vi.advanceTimersByTimeAsync(0);
    expect(i.stage.kind).toBe('connecting');
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(i.stage).toEqual({ kind: 'failed', reason: 'expired' });
    expect(kinds).not.toContain('connected');
    expect(net.closed).toEqual(['i']);
  });

  it("fails as unverified when R's link closes before its first channel message (D341)", async () => {
    const { i, channel, kinds } = await playedResponder();
    channel.close();
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'unverified' });
    expect(kinds).not.toContain('connected');
  });

  it("shows connected once R's first channel message decrypted (D341)", async () => {
    const { i, channel } = await playedResponder();
    const session = new SyncSession(channel);
    await session.send({ t: 'summary-begin', count: 0 });
    await stage(i, 'connected');
    i.end();
  });

  it('no longer expires once Noise_XKpsk3 completed (§12)', async () => {
    vi.useFakeTimers();
    const { i, r, answer } = await exchanged();
    expect(await i.submit(answer)).toBe('ok');
    await vi.waitFor(() => {
      expect(i.stage.kind).toBe('synced');
      expect(r.stage.kind).toBe('synced');
    });
    // The live session has no timeout either (§12).
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(i.stage.kind).toBe('synced');
    expect(r.stage.kind).toBe('synced');
    i.end();
  });

  it('uses the STUN servers otherwise (D209)', async () => {
    const f = flows(network(), false);
    f.i.begin();
    await stage(f.i, 'offer');
    expect(f.net.options[0]?.iceServers).not.toEqual([]);
    f.i.end();
  });

  it('shows texts that carry only the version and one Noise_Kpsk0 message (§4.1)', async () => {
    const { offer, answer } = await exchanged();
    for (const text of [offer, answer]) {
      const bytes = decodeReconnectionText(text);
      expect(bytes[0]).toBe(3);
      expect(bytes.length).toBeGreaterThan(133);
    }
  });

  it("refuses R's texts that do not open and keeps waiting for I's (§4.3, §4.4, D215)", async () => {
    const f = flows();
    f.r.begin();
    f.other.begin();
    const fromOther = textOf(await stage(f.other, 'offer'));
    expect(await f.r.submit('not ~ base45')).toBe('malformed');
    expect(await f.r.submit('')).toBe('malformed');
    // C sealed its offer to R, but R picked I.
    expect(await f.r.submit(fromOther)).toBe('not-from-peer');
    const bytes = decodeReconnectionText(fromOther);
    expect(await f.r.submit(encodeReconnectionText(bytes.slice(0, 60)))).toBe('malformed');
    bytes[0] = 1;
    expect(await f.r.submit(encodeReconnectionText(bytes))).toBe('version');
    expect(f.r.stage.kind).toBe('scan');

    f.i.begin();
    const offer = textOf(await stage(f.i, 'offer'));
    expect(await f.r.submit(offer)).toBe('ok');
    await stage(f.r, 'answer');
    f.other.end();
  });

  it("refuses I's own text, and R's answer of another session, and keeps waiting (§4.3)", async () => {
    const { i, offer, answer, make, grant } = await exchanged();
    expect(await i.submit(offer)).toBe('not-from-peer');
    // R answers an older offer of I: its sessionId is not this session's.
    const old = make('initiator', grant('i', 'r'));
    const r2 = make('responder', grant('r', 'i'));
    old.begin();
    r2.begin();
    expect(await r2.submit(textOf(await stage(old, 'offer')))).toBe('ok');
    const stale = textOf(await stage(r2, 'answer'));
    expect(await i.submit(stale)).toBe('malformed');
    expect(i.stage.kind).toBe('offer');
    expect(await i.submit(answer)).toBe('ok');
    await stage(i, 'synced');
    for (const f of [old, r2]) f.end();
  });

  it('takes nothing once ended, and closes the connection (D93)', async () => {
    const { i, r, answer, net } = await exchanged();
    i.end();
    r.end();
    expect(await i.submit(answer)).toBe('unavailable');
    expect(net.closed.sort()).toEqual(['i', 'r']);
    expect(i.stage.kind).toBe('offer');
  });

  it('answers a pending paste once the flow ends', async () => {
    const f = flows();
    f.r.begin();
    f.other.begin();
    const fromOther = textOf(await stage(f.other, 'offer'));
    // The flow has not read it yet when it ends.
    const pending = f.r.submit(fromOther);
    f.r.end();
    expect(await pending).toBe('unavailable');
    f.other.end();
  });

  it('expires 10 minutes after its payload, before Noise_XKpsk3 (§12)', async () => {
    vi.useFakeTimers();
    const f = flows();
    f.i.begin();
    // Runs what is pending without moving the clock, as waitFor would.
    await vi.advanceTimersByTimeAsync(0);
    expect(f.i.stage.kind).toBe('offer');
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1);
    expect(f.i.stage.kind).toBe('offer');
    await vi.advanceTimersByTimeAsync(1);
    expect(f.i.stage).toEqual({ kind: 'failed', reason: 'expired' });
    expect(f.net.closed).toEqual(['i']);
  });

  it('fails as closed when the link closes with no abort', async () => {
    const { i, r, answer, net } = await exchanged();
    expect(await i.submit(answer)).toBe('ok');
    await stage(r, 'synced');
    net.pair()?.b.close();
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'closed' });
  });

  it.each(['ended', 'locked'] as const)(
    'sends abort with %s once connected, and the peer shows it (§11.2, D93, D218)',
    async (reason) => {
      vi.useFakeTimers();
      const sent: [string, number][] = [];
      const { i, r, answer, net } = await exchanged(
        network({
          intercept: (direction, message) => {
            sent.push([direction, message.length]);
            return [message];
          },
        }),
      );
      expect(await i.submit(answer)).toBe('ok');
      await vi.waitFor(() => {
        expect(i.stage.kind).toBe('synced');
        expect(r.stage.kind).toBe('synced');
      });
      const before = sent.length;
      r.end(reason);
      await vi.waitFor(() => {
        expect(i.stage).toEqual({ kind: 'failed', reason });
      });
      // R's local end shows no failure: the screen is closed.
      expect(r.stage.kind).toBe('synced');
      // One channel message: the abort, sealed.
      expect(sent.slice(before).map(([direction]) => direction)).toEqual(['b-to-a']);
      expect(sent[before]?.[1]).toBeGreaterThan(16);
      // R closes its connection only once the abort had time to leave.
      expect(net.closed).not.toContain('r');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(net.closed).toContain('r');
    },
  );

  it('ends before Noise_XKpsk3 with no abort, and closes at once', async () => {
    const sent: number[] = [];
    const { r, net } = await exchanged(
      network({
        intercept: (_direction, message) => {
          sent.push(message.length);
          return [message];
        },
      }),
    );
    r.end('locked');
    expect(net.closed).toEqual(['r']);
    expect(sent).toEqual([]);
  });

  it.each([
    ['a message out of the order of the summaries (§7, §11.1)', 'summary'],
    ['an abort retired-peer with no retired before it (§6, D219)', 'abort'],
    ['a second committed (§11.1, D222)', 'committed'],
  ] as const)('fails with protocol-error on %s', async (_case, kind) => {
    // R is played here, so it can send what the flow never sends: a message after Noise_XKpsk3.
    const { i, channel } = await playedResponder();
    // R has sent nothing yet, so I has not authenticated it (§5, D341).
    expect(i.stage.kind).toBe('connecting');
    const session = new SyncSession(channel);
    if (kind === 'abort') {
      await session.abort('retired-peer');
      expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'protocol-error' });
      return;
    }
    if (kind === 'committed') {
      await session.send({ t: 'summary-begin', count: 0 });
      await session.send({ t: 'summary-end' });
      await session.send({ t: 'records-begin', count: 0 });
      await session.send({ t: 'records-end' });
      await session.send({ t: 'committed' });
      await stage(i, 'synced');
      await session.send({ t: 'committed' });
    } else {
      await session.send({ t: 'summary-end' });
    }
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'protocol-error' });
    let ended: unknown;
    while (!ended) {
      ended = await session.receive().then(
        () => undefined,
        (error: unknown) => error,
      );
    }
    expect(ended).toBeInstanceOf(SyncError);
    expect(ended).toMatchObject({ reason: 'protocol-error', by: 'remote' });
  });

  it('fails when the connection cannot be set up, or the payload cannot carry it', async () => {
    const { grant } = devices();
    const failing = (offerLink: SyncPort['offerLink']) =>
      new Syncing({
        port: { offerLink, answerLink: () => Promise.reject(new Error('unused')) },
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: grant('i', 'r'),
        role: 'initiator',
        onChange: () => undefined,
      });
    const closed = failing(() => Promise.reject(new TransportClosedError('error')));
    closed.begin();
    expect(await stage(closed, 'failed')).toEqual({ kind: 'failed', reason: 'closed' });

    let shut = false;
    const empty: LinkFields = {
      role: 'initiator',
      setup: 'actpass',
      fingerprint: new Uint8Array(32),
      ufrag: 'abcd',
      pwd: 'a'.repeat(22),
      candidates: [],
      sessionId: new Uint8Array(16),
    };
    const uncarried = failing(() =>
      Promise.resolve({
        link: empty,
        accept: () => Promise.reject(new Error('unused')),
        close: () => {
          shut = true;
        },
      }),
    );
    uncarried.begin();
    expect(await stage(uncarried, 'failed')).toEqual({ kind: 'failed', reason: 'error' });
    expect(shut).toBe(true);
  });

  it('closes a link gathered after the flow ended', async () => {
    const net = network();
    const f = flows(net);
    f.i.begin();
    f.i.end();
    await vi.waitFor(() => {
      expect(net.closed).toEqual(['i']);
    });
    expect(f.i.stage.kind).toBe('preparing');
  });
});

describe('retired peer (sync-protocol.md §6, D31, D45, D219)', () => {
  const RETIRED = new Uint8Array(40).fill(7);
  const MERGED = {} as MergeResult;

  /** I and R connected through their texts, with grants changed as given, every frame seen. */
  async function retiring(
    iGrant: (g: SyncGrant) => Partial<SyncGrant>,
    rGrant: (g: SyncGrant) => Partial<SyncGrant>,
  ) {
    const sent: string[] = [];
    const net = network({
      intercept: (direction, message) => {
        sent.push(direction);
        return [message];
      },
    });
    const { grant } = devices();
    // Every stage each flow went through.
    const seen = { i: [] as string[], r: [] as string[] };
    const make = (role: 'initiator' | 'responder', g: SyncGrant) => {
      const flow: Syncing = new Syncing({
        port: net.port,
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: g,
        role,
        onChange: () => {
          seen[role === 'initiator' ? 'i' : 'r'].push(flow.stage.kind);
        },
      });
      return flow;
    };
    const gi = grant('i', 'r');
    const gr = grant('r', 'i');
    const i = make('initiator', { ...gi, ...iGrant(gi) });
    const r = make('responder', { ...gr, ...rGrant(gr) });
    i.begin();
    r.begin();
    expect(await r.submit(textOf(await stage(i, 'offer')))).toBe('ok');
    expect(await i.submit(textOf(await stage(r, 'answer')))).toBe('ok');
    return { i, r, sent, seen };
  }

  /** I's vault: the peer's record turns retired once `retire` is called; each read counted. */
  function retirable() {
    let held: Uint8Array | undefined;
    let failing = false;
    const reads = { count: 0 };
    return {
      reads,
      retire: () => {
        held = RETIRED;
      },
      fail: () => {
        failing = true;
      },
      peerRetirement: () => {
        reads.count++;
        return failing
          ? Promise.reject(new SyncRejectedError('verification-failed'))
          : Promise.resolve(held?.slice());
      },
    };
  }

  const merging = (merged: Uint8Array[]) => () => ({
    mergeOwnRetirement: (envelope: Uint8Array) => {
      merged.push(envelope);
      return Promise.resolve(MERGED);
    },
  });

  it('sends the peer only its retired record and abort, and the peer merges it (CRYPTO-INV-015)', async () => {
    const merged: Uint8Array[] = [];
    const { i, r, sent } = await retiring(
      () => ({ peerRetirement: () => Promise.resolve(RETIRED.slice()) }),
      () => ({
        mergeOwnRetirement: (envelope) => {
          merged.push(envelope);
          return Promise.resolve(MERGED);
        },
      }),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    expect(merged).toEqual([RETIRED]);
    // The three handshake messages, then I's `retired` and `abort`: nothing else from I. R, which
    // does not hold I retired, began its summary meanwhile.
    expect(sent.slice(0, 3)).toEqual(['a-to-b', 'b-to-a', 'a-to-b']);
    expect(sent.slice(3).filter((d) => d === 'a-to-b')).toHaveLength(2);
  });

  it('shows I retired when R tells it so first, however long its merge takes (§6, D69)', async () => {
    // R's `retired` and `abort` both arrive before I's own summary has gone: the session ends while
    // the merge is still under way, and I still knows why once it commits.
    const { i, r } = await retiring(
      () => ({
        mergeOwnRetirement: () =>
          new Promise<MergeResult>((resolve) =>
            setTimeout(() => {
              resolve(MERGED);
            }, 50),
          ),
      }),
      () => ({ peerRetirement: () => Promise.resolve(RETIRED.slice()) }),
    );
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
  });

  it('aborts with protocol-error, merging nothing, on a retired the vault refuses', async () => {
    const { i, r } = await retiring(
      () => ({ peerRetirement: () => Promise.resolve(RETIRED.slice()) }),
      () => ({
        mergeOwnRetirement: () => Promise.reject(new SyncRejectedError('protocol-error')),
      }),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'protocol-error' });
  });

  it('sends nothing but abort when the retired record held fails verification', async () => {
    const { i, r, sent } = await retiring(
      () => ({
        peerRetirement: () => Promise.reject(new SyncRejectedError('verification-failed')),
      }),
      () => ({}),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'verification-failed' });
    expect(await stage(r, 'failed')).toEqual({
      kind: 'failed',
      reason: 'peer-verification-failed',
    });
    expect(sent.slice(3).filter((d) => d === 'a-to-b')).toHaveLength(1);
  });

  it('ends both as retired-peer when each holds the other retired, merging nothing', async () => {
    const merged: Uint8Array[] = [];
    const merge = (envelope: Uint8Array) => {
      merged.push(envelope);
      return Promise.resolve(MERGED);
    };
    const { i, r } = await retiring(
      () => ({ peerRetirement: () => Promise.resolve(RETIRED.slice()), mergeOwnRetirement: merge }),
      () => ({ peerRetirement: () => Promise.resolve(RETIRED.slice()), mergeOwnRetirement: merge }),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(merged).toEqual([]);
  });

  it('shows connected only once it knows the peer is not retired', async () => {
    let release!: (value: undefined) => void;
    let reads = 0;
    const { i, r } = await retiring(
      () => ({
        // The check after Noise_XKpsk3 waits; the one after the merge does not.
        peerRetirement: () =>
          reads++ === 0
            ? new Promise<undefined>((resolve) => {
                release = resolve;
              })
            : Promise.resolve(undefined),
      }),
      () => ({}),
    );
    await stage(r, 'connected');
    await vi.waitFor(() => {
      expect(release).toBeTypeOf('function');
    });
    expect(i.stage.kind).toBe('connecting');
    // R waits for I's summary meanwhile.
    expect(r.stage.kind).toBe('connected');
    release(undefined);
    await stage(i, 'synced');
    i.end();
  });

  describe('during the session (D69, D220)', () => {
    it('sends the peer only its retired record and abort once it turns retired, and the peer merges it', async () => {
      const vault = retirable();
      const merged: Uint8Array[] = [];
      const { i, r, sent } = await retiring(
        () => ({ peerRetirement: vault.peerRetirement }),
        merging(merged),
      );
      await stage(i, 'synced');
      await stage(r, 'synced');
      // After the merge, before committed, the check ran a second time (D220).
      expect(vault.reads.count).toBe(2);
      // Nothing changed: the check reads the record again and the session stays open.
      i.recheck();
      await vi.waitFor(() => {
        expect(vault.reads.count).toBe(3);
      });
      expect(i.stage.kind).toBe('synced');
      const before = sent.length;
      vault.retire();
      i.recheck();
      expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
      expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
      expect(merged).toEqual([RETIRED]);
      expect(sent.slice(before)).toEqual(['a-to-b', 'a-to-b']);
    });

    it('sends one retired and one abort, and never shows connected, when it turns retired during the check after Noise_XKpsk3', async () => {
      const vault = retirable();
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      const merged: Uint8Array[] = [];
      const { i, r, sent, seen } = await retiring(
        () => ({
          peerRetirement: async () => {
            // The first read waits, and finds the record not retired yet.
            if (vault.reads.count === 0) {
              vault.reads.count++;
              await blocked;
              return undefined;
            }
            return vault.peerRetirement();
          },
        }),
        merging(merged),
      );
      await vi.waitFor(() => {
        expect(vault.reads.count).toBe(1);
      });
      vault.retire();
      i.recheck();
      i.recheck();
      release();
      expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
      expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
      expect(seen.i).not.toContain('connected');
      expect(merged).toEqual([RETIRED]);
      expect(sent.slice(3).filter((d) => d === 'a-to-b')).toHaveLength(2);
    });

    it('sends nothing but abort when the record turns out to fail verification', async () => {
      const vault = retirable();
      const { i, r, sent } = await retiring(
        () => ({ peerRetirement: vault.peerRetirement }),
        () => ({}),
      );
      await stage(i, 'synced');
      await stage(r, 'synced');
      const before = sent.length;
      vault.fail();
      i.recheck();
      expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'verification-failed' });
      expect(await stage(r, 'failed')).toEqual({
        kind: 'failed',
        reason: 'peer-verification-failed',
      });
      expect(sent.slice(before)).toEqual(['a-to-b']);
    });

    it('reads nothing before Noise_XKpsk3, which checks it anyway, nor once the flow ended', async () => {
      const vault = retirable();
      const early = new Syncing({
        port: network().port,
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: { ...devices().grant('i', 'r'), peerRetirement: vault.peerRetirement },
        role: 'initiator',
        onChange: () => undefined,
      });
      early.begin();
      await stage(early, 'offer');
      early.recheck();
      expect(vault.reads.count).toBe(0);
      early.end();

      const after = retirable();
      const { i: ended, r } = await retiring(
        () => ({ peerRetirement: after.peerRetirement }),
        () => ({}),
      );
      await stage(ended, 'synced');
      ended.end();
      after.retire();
      ended.recheck();
      expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'ended' });
      expect(after.reads.count).toBe(2);
    });
  });
});

describe('summaries and transfer (sync-protocol.md §7 to §9, D69, D222)', () => {
  const ENTRY = {
    recordFormatVersion: 1,
    recordType: 1,
    recordId: new Uint8Array(16).fill(5),
    hlc: { physicalMs: 1_760_000_000_000, counter: 0, deviceId: new Uint8Array(16).fill(6) },
    deleted: false,
    keyEpoch: 1,
  };
  const ENVELOPE = new Uint8Array(40).fill(0x51);

  /** I and R connected through their texts, with grants changed as given, every frame seen. */
  async function connect(
    iGrant: (g: SyncGrant) => Partial<SyncGrant>,
    rGrant: (g: SyncGrant) => Partial<SyncGrant>,
  ) {
    const sent: string[] = [];
    const net = network({
      intercept: (direction, message) => {
        sent.push(direction);
        return [message];
      },
    });
    const { grant } = devices();
    const make = (role: 'initiator' | 'responder', g: SyncGrant) =>
      new Syncing({
        port: net.port,
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: g,
        role,
        onChange: () => undefined,
      });
    const gi = grant('i', 'r');
    const gr = grant('r', 'i');
    const i = make('initiator', { ...gi, ...iGrant(gi) });
    const r = make('responder', { ...gr, ...rGrant(gr) });
    i.begin();
    r.begin();
    expect(await r.submit(textOf(await stage(i, 'offer')))).toBe('ok');
    expect(await i.submit(textOf(await stage(r, 'answer')))).toBe('ok');
    return { i, r, sent };
  }

  it('sends what the peer lacks, merges what it receives, and shows each merge’s result', async () => {
    const selected: unknown[] = [];
    const merged: Uint8Array[][] = [];
    const result: SyncResult = { ...SYNCED, added: 1 };
    const { i, r } = await connect(
      () => ({
        summary: () => Promise.resolve([ENTRY]),
        records: (keys) => {
          selected.push(...keys);
          return Promise.resolve([ENVELOPE]);
        },
      }),
      () => ({
        merge: (records) => {
          merged.push([...records]);
          return Promise.resolve(result);
        },
      }),
    );
    expect(await stage(r, 'synced')).toMatchObject({ kind: 'synced', result });
    expect(await stage(i, 'synced')).toMatchObject({ kind: 'synced', result: SYNCED });
    expect(selected).toEqual([ENTRY]);
    expect(merged).toEqual([[ENVELOPE]]);
    i.end();
  });

  it('names a record of its own that fails verification, and the peer says so, merging nothing (§8, D181)', async () => {
    const record = { recordType: 1 as const, recordId: new Uint8Array(16).fill(5) };
    const merged: unknown[] = [];
    const { i, r } = await connect(
      () => ({
        summary: () => Promise.resolve([ENTRY]),
        records: () => Promise.reject(new SyncRejectedError('verification-failed', record)),
      }),
      () => ({
        merge: (records) => {
          merged.push(records);
          return Promise.resolve(SYNCED);
        },
      }),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'send-failed', record });
    expect(await stage(r, 'failed')).toEqual({
      kind: 'failed',
      reason: 'peer-verification-failed',
    });
    expect(merged).toEqual([]);
  });

  it('ends the session once a merge retired this device’s own record, without committed (D69)', async () => {
    const { i, r } = await connect(
      () => ({}),
      () => ({ merge: () => Promise.resolve({ ...SYNCED, ownRetired: true }) }),
    );
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    // I committed meanwhile: it sees R end the sync.
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'ended' });
  });

  it('tells the peer it is retired, instead of committed, when its merge retired it (D69, D220)', async () => {
    let retired = false;
    let atMerge = 0;
    const merged: Uint8Array[] = [];
    const RETIRED = new Uint8Array(40).fill(7);
    const { i, r, sent } = await connect(
      () => ({
        merge: () => {
          retired = true;
          // Everything I sends before its merge has gone: its summary and its transfer.
          atMerge = sent.filter((d) => d === 'a-to-b').length;
          return Promise.resolve(SYNCED);
        },
        peerRetirement: () => Promise.resolve(retired ? RETIRED.slice() : undefined),
      }),
      () => ({
        mergeOwnRetirement: (envelope) => {
          merged.push(envelope);
          return Promise.resolve({} as MergeResult);
        },
      }),
    );
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    expect(merged).toEqual([RETIRED]);
    // After its merge, I sends the retired record and abort: no committed (CRYPTO-INV-015).
    expect(sent.filter((d) => d === 'a-to-b').length - atMerge).toBe(2);
  });

  it('sends nothing but its retired record and abort once the peer turns retired during the exchange (CRYPTO-INV-015)', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let retired = false;
    let reading = false;
    const RETIRED = new Uint8Array(40).fill(7);
    const merged: Uint8Array[] = [];
    const { i, r, sent } = await connect(
      () => ({
        summary: () => Promise.resolve([ENTRY]),
        // I reads its records while the peer is retired here.
        records: async () => {
          reading = true;
          await blocked;
          return [ENVELOPE];
        },
        peerRetirement: () => Promise.resolve(retired ? RETIRED.slice() : undefined),
      }),
      () => ({
        mergeOwnRetirement: (envelope) => {
          merged.push(envelope);
          return Promise.resolve({} as MergeResult);
        },
      }),
    );
    await vi.waitFor(() => {
      expect(reading).toBe(true);
    });
    const before = sent.filter((d) => d === 'a-to-b').length;
    retired = true;
    i.recheck();
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    release();
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    expect(merged).toEqual([RETIRED]);
    // From I after the check: `retired` and `abort`, and none of the records read meanwhile.
    expect(sent.filter((d) => d === 'a-to-b').length - before).toBe(2);
  });
});

describe('live session (sync-protocol.md §10, D225)', () => {
  const E = (fill: number) => new Uint8Array(40).fill(fill);

  /** I's vault reports local writes to the flow through `watch`; R's merges are recorded. */
  async function live(rMerge: (records: readonly Uint8Array[]) => SyncResult = () => SYNCED) {
    let watcher: ((envelopes: readonly Uint8Array[]) => void) | undefined;
    let stopped = 0;
    let release!: () => void;
    const reading = new Promise<void>((resolve) => {
      release = resolve;
    });
    const merged: Uint8Array[][] = [];
    const kinds: string[] = [];
    const net = network();
    const { grant } = devices();
    const make = (role: 'initiator' | 'responder', g: SyncGrant) =>
      new Syncing({
        port: net.port,
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: g,
        role,
        onChange: () => undefined,
      });
    const i = make('initiator', {
      ...grant('i', 'r'),
      watch: (w) => {
        watcher = w;
        return () => {
          stopped++;
        };
      },
      // A write committed between the summary and the selection: in neither (D225).
      records: async () => {
        watcher?.([E(1)]);
        await reading;
        return [];
      },
    });
    const r = make('responder', {
      ...grant('r', 'i'),
      merge: (records) => {
        merged.push([...records]);
        kinds.push('merge');
        return Promise.resolve(rMerge(records));
      },
      mergeLive: (records) => {
        merged.push([...records]);
        kinds.push('mergeLive');
        return Promise.resolve(rMerge(records));
      },
    });
    i.begin();
    r.begin();
    expect(await r.submit(textOf(await stage(i, 'offer')))).toBe('ok');
    expect(await i.submit(textOf(await stage(r, 'answer')))).toBe('ok');
    release();
    await vi.waitFor(() => {
      expect(i.stage).toMatchObject({ kind: 'synced', live: true });
      expect(r.stage).toMatchObject({ kind: 'synced', live: true });
    });
    const write = (envelopes: Uint8Array[]) => {
      watcher?.(envelopes);
    };
    return { i, r, merged, kinds, write, stopped: () => stopped };
  }

  it('sends each local write from the summary on once committed, and merges each transfer, adding up the result', async () => {
    const { i, r, merged, kinds, write, stopped } = await live((records) => ({
      ...SYNCED,
      added: records.length,
    }));
    write([E(2), E(3)]);
    await vi.waitFor(() => {
      expect(merged).toHaveLength(3);
    });
    // The first transfer (empty), then the write made during the exchange, then the later one.
    expect(merged).toEqual([[], [E(1)], [E(2), E(3)]]);
    // Only the first is the transfer of §9: a live one never clears the incomplete-backup list (D227).
    expect(kinds).toEqual(['merge', 'mergeLive', 'mergeLive']);
    expect(r.stage).toMatchObject({ kind: 'synced', result: { added: 3 }, unseen: false });
    i.end();
    expect(stopped()).toBe(1);
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'ended' });
  });

  it('marks a live merge with a notice as unseen until the sync screen shows it', async () => {
    let n = 0;
    const loser = { itemId: new Uint8Array(16), title: 'ACME' };
    const { i, r, write } = await live(() =>
      n++ === 2 ? { ...SYNCED, droppedLosers: [loser] } : SYNCED,
    );
    expect(r.stage).toMatchObject({ unseen: false });
    write([E(2)]);
    await vi.waitFor(() => {
      expect(r.stage).toMatchObject({ unseen: true, result: { droppedLosers: [loser] } });
    });
    r.seen();
    expect(r.stage).toMatchObject({ unseen: false, result: { droppedLosers: [loser] } });
    i.end();
  });

  it('sends a peer retired by a local write only its retired record and abort, never the write (CRYPTO-INV-015, D220)', async () => {
    const RETIRED = new Uint8Array(40).fill(7);
    let retired = false;
    let watcher: ((envelopes: readonly Uint8Array[]) => void) | undefined;
    const merged: Uint8Array[][] = [];
    const ownRetirements: Uint8Array[] = [];
    const net = network();
    const { grant } = devices();
    const make = (role: 'initiator' | 'responder', g: SyncGrant) =>
      new Syncing({
        port: net.port,
        sameNetwork: true,
        stun: { kind: 'default' },
        grant: g,
        role,
        onChange: () => undefined,
      });
    const i = make('initiator', {
      ...grant('i', 'r'),
      watch: (w) => {
        watcher = w;
        return () => undefined;
      },
      peerRetirement: () => Promise.resolve(retired ? RETIRED.slice() : undefined),
    });
    const r = make('responder', {
      ...grant('r', 'i'),
      merge: (records) => {
        merged.push([...records]);
        return Promise.resolve(SYNCED);
      },
      mergeLive: (records) => {
        merged.push([...records]);
        return Promise.resolve(SYNCED);
      },
      mergeOwnRetirement: (envelope) => {
        ownRetirements.push(envelope);
        return Promise.resolve({} as MergeResult);
      },
    });
    i.begin();
    r.begin();
    expect(await r.submit(textOf(await stage(i, 'offer')))).toBe('ok');
    expect(await i.submit(textOf(await stage(r, 'answer')))).toBe('ok');
    await vi.waitFor(() => {
      expect(i.stage).toMatchObject({ kind: 'synced', live: true });
    });
    // The retirement commits and is reported before the controller asks for the check again.
    retired = true;
    watcher?.([E(9)]);
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'retired-peer' });
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    expect(ownRetirements).toEqual([RETIRED]);
    // Only the first transfer was merged: the write never left.
    expect(merged).toEqual([[]]);
  });

  it('ends the session once a live merge retired this device’s own record (D69)', async () => {
    let n = 0;
    const { i, r, write } = await live(() =>
      n++ === 2 ? { ...SYNCED, ownRetired: true } : SYNCED,
    );
    write([E(2)]);
    expect(await stage(r, 'failed')).toEqual({ kind: 'failed', reason: 'retired' });
    expect(await stage(i, 'failed')).toEqual({ kind: 'failed', reason: 'ended' });
  });
});

describe('blob phase of the live session (sync-protocol.md §10.1, D278)', () => {
  function sealed(byte: number) {
    return sealBlob(new Uint8Array(3).fill(byte));
  }

  async function synced(i: SyncGrant, r: SyncGrant) {
    const { make } = flows();
    const fi = make('initiator', i);
    const fr = make('responder', r);
    fi.begin();
    fr.begin();
    expect(await fr.submit(textOf(await stage(fi, 'offer')))).toBe('ok');
    expect(await fi.submit(textOf(await stage(fr, 'answer')))).toBe('ok');
    await stage(fi, 'synced');
    await stage(fr, 'synced');
    return { fi, fr };
  }

  it('writes the blob it lacks, sent after the check of §6', async () => {
    const a = sealed(1);
    const { grant } = devices();
    const iv = blobVault({ lacking: [a.blobId] });
    const log: string[] = [];
    const rv = blobVault({ held: [[a.blobId, a.blob]] });
    const r: SyncGrant = {
      ...grant('r', 'i'),
      blobs: {
        ...rv.blobs,
        read: (id) => {
          log.push('read');
          return rv.blobs.read(id);
        },
      },
      peerRetirement: () => {
        log.push('check');
        return Promise.resolve(undefined);
      },
    };
    const { fi, fr } = await synced({ ...grant('i', 'r'), blobs: iv.blobs }, r);
    await vi.waitFor(() => {
      expect(iv.held.get(iv.hex(a.blobId))).toEqual(a.blob);
    });
    // After Noise_XKpsk3, before `committed`, then before the blob leaves (§6).
    expect(log).toEqual(['check', 'check', 'check', 'read']);
    // Counted once written, so an attachment waiting for it checks again (attachments.md §7).
    await vi.waitFor(() => {
      expect(fi.blobs).toBe(1);
    });
    expect(fr.blobs).toBe(0);
  });

  it('discards a held blob that fails its check and answers it missing, reporting nothing', async () => {
    const [a, b] = [sealed(1), sealed(2)];
    const { grant } = devices();
    const iv = blobVault({ lacking: [a.blobId, b.blobId] });
    const rv = blobVault({
      held: [
        [a.blobId, b.blob],
        [b.blobId, b.blob],
      ],
    });
    const { fi } = await synced(
      { ...grant('i', 'r'), blobs: iv.blobs },
      { ...grant('r', 'i'), blobs: rv.blobs },
    );
    await vi.waitFor(() => {
      expect(iv.held.get(iv.hex(b.blobId))).toEqual(b.blob);
    });
    expect(iv.held.has(iv.hex(a.blobId))).toBe(false);
    expect(rv.held.has(rv.hex(a.blobId))).toBe(false);
    expect(rv.log).toEqual(['read', 'discard', 'read']);
    const s = fi.stage;
    if (s.kind !== 'synced') throw new Error(s.kind);
    expect(s.result.rejected).toEqual([]);
  });
});

describe('adding up merges (D225)', () => {
  it('sums counts and lists notices together, the superseded phrase taking the place of the change', () => {
    const device = { deviceId: new Uint8Array(16) } as unknown as SyncResult['newDevices'][number];
    const phrase = { phraseId: new Uint8Array(16), phraseCreatedAt: 1 };
    const a: SyncResult = {
      ...SYNCED,
      added: 1,
      replaced: 2,
      versions: 3,
      phraseChanged: true,
      newDevices: [device],
    };
    const b: SyncResult = {
      ...SYNCED,
      added: 4,
      phraseSuperseded: phrase,
      retiredDevices: [device],
      rejected: [{ reason: 'unsupported-format' }] as unknown as SyncResult['rejected'],
      ownRetired: true,
      written: [new Uint8Array([1])],
    };
    expect(addResults(a, b)).toEqual({
      ...SYNCED,
      added: 5,
      replaced: 2,
      versions: 3,
      phraseChanged: false,
      phraseSuperseded: phrase,
      newDevices: [device],
      retiredDevices: [device],
      rejected: b.rejected,
      ownRetired: true,
    });
    expect(addResults(SYNCED, { ...SYNCED, phraseChanged: true }).phraseChanged).toBe(true);
  });
});
