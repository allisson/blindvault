import { type CborMap, type CborValue, encodeCbor } from '@blindvault/crypto';
import { describe, expect, it } from 'vitest';

import { ContentInvalidError } from './errors';
import {
  DEFAULT_PREFERENCES,
  LOCAL_CONFIG_FORMAT_VERSION,
  type LocalConfigState,
  MAX_RELAYS,
  MAX_RELAY_URL_LENGTH,
  type RelaySettings,
  UnsupportedLocalConfigError,
  localConfigStateToCbor,
  localConfigToCbor,
  localConfigWithoutReplaces,
  parseLocalConfig,
  readLocalConfig,
  readLocalConfigState,
  relaySettingsValid,
  relayUrlProblem,
} from './local-config';

const id = (byte: number) => new Uint8Array(16).fill(byte);

describe('Local Config writers (record-content.md §9)', () => {
  it('writes every later-phase key of the encrypted part and reads it back', () => {
    const state: LocalConfigState = {
      preferences: DEFAULT_PREFERENCES,
      hlc: { physicalMs: 1_760_000_000_000, counter: 2, deviceId: id(0x44) },
      lastBackupAt: 1_760_000_000_000,
      lastPhraseId: id(0xe0),
      lastSyncByPeer: [
        [id(1), 1],
        [id(2), 2],
      ],
      seenDevices: [id(1), id(2)],
      seenRetiredDevices: [id(2)],
      rejectedPeers: [id(3)],
      relay: {
        on: true,
        relays: [
          { kind: 'nostr', url: 'wss://relay.example/' },
          { kind: 'mqtt', url: 'wss://broker.example:8084/mqtt' },
        ],
      },
    };
    expect(readLocalConfigState(localConfigStateToCbor(state))).toEqual(state);
  });

  it('refuses to write an invalid encrypted part', () => {
    expect(() =>
      localConfigStateToCbor({
        preferences: { ...DEFAULT_PREFERENCES, autoLockMinutes: 0 },
        hlc: { physicalMs: 0, counter: 0, deviceId: id(1) },
      }),
    ).toThrow(new ContentInvalidError('preferences'));
  });

  it('writes format version 2 and reads 1 and 2; any other asks for an update (D164, D351)', () => {
    expect(LOCAL_CONFIG_FORMAT_VERSION).toBe(2);
    const sealed = (byte: number, length: number) => ({
      n: new Uint8Array(24).fill(byte),
      c: new Uint8Array(length).fill(byte),
    });
    const base = {
      vaultId: id(1),
      localConfigId: id(2),
      kek: { salt: id(3), opslimit: 2, memlimit: 67_108_864, mkWrap: sealed(4, 48) },
      encrypted: sealed(5, 64),
    };
    const map = localConfigToCbor(base);
    expect(map.get('localConfigFormatVersion')).toBe(2);
    expect(readLocalConfig(map).formatVersion).toBe(2);
    const v1 = new Map(map).set('localConfigFormatVersion', 1);
    const read = readLocalConfig(v1);
    expect(read.formatVersion).toBe(1);
    // A version 1 becomes 2 at its next write.
    expect(localConfigToCbor(read).get('localConfigFormatVersion')).toBe(2);
    for (const version of [0, 3]) {
      expect(() => readLocalConfig(new Map(map).set('localConfigFormatVersion', version))).toThrow(
        UnsupportedLocalConfigError,
      );
    }
  });

  it('reads stored bytes that are not CBOR as a corrupt Local Config', () => {
    expect(() => parseLocalConfig(new Uint8Array([0xff]))).toThrow(
      new ContentInvalidError('local config'),
    );
  });
});

describe('clearing replacesVaultId (D96)', () => {
  const sealed = (byte: number, length: number) => ({
    n: new Uint8Array(24).fill(byte),
    c: new Uint8Array(length).fill(byte),
  });
  const base = {
    vaultId: id(1),
    localConfigId: id(2),
    kek: { salt: id(3), opslimit: 2, memlimit: 67_108_864, mkWrap: sealed(4, 48) },
    encrypted: sealed(5, 64),
  };

  it('drops only replacesVaultId, keeping the PRF wrap and every other byte', () => {
    const prf = {
      credentialId: new Uint8Array([7]),
      prfInput: new Uint8Array(32),
      mkWrap: sealed(6, 48),
    };
    const replacing = encodeCbor(localConfigToCbor({ ...base, prf, replacesVaultId: id(9) }));
    const cleared = localConfigWithoutReplaces(replacing);
    expect(parseLocalConfig(cleared)).toEqual({ formatVersion: 2, ...base, prf });
    expect(cleared).toEqual(encodeCbor(localConfigToCbor({ ...base, prf })));
    const plain = encodeCbor(localConfigToCbor(base));
    expect(localConfigWithoutReplaces(plain)).toEqual(plain);
  });

  it('refuses a Local Config it cannot read', () => {
    expect(() => localConfigWithoutReplaces(new Uint8Array([0xff]))).toThrow(ContentInvalidError);
  });
});

describe('relay settings (sync-protocol.md §4.6, D349, D351)', () => {
  const hlc = { physicalMs: 1_760_000_000_000, counter: 0, deviceId: id(0x44) };
  const nostr = (url: string) => ({ kind: 'nostr' as const, url });
  const valid: RelaySettings = { on: true, relays: [nostr('wss://a.example/')] };

  /** The valid encrypted part with its `relay` entry replaced by `relay`. */
  const withRelay = (relay: CborValue): CborMap =>
    new Map(localConfigStateToCbor({ preferences: DEFAULT_PREFERENCES, hlc })).set('relay', relay);
  const entry = (kind: CborValue, url: CborValue) =>
    new Map<CborValue, CborValue>([
      ['kind', kind],
      ['url', url],
    ]);
  const relayMap = (on: CborValue, relays: CborValue) =>
    new Map<CborValue, CborValue>([
      ['on', on],
      ['relays', relays],
    ]);

  it('keeps the settings, off with no relay or with relays, as written', () => {
    for (const relay of [
      valid,
      { on: false, relays: [] },
      {
        on: false,
        relays: [nostr('wss://a.example/'), { kind: 'mqtt', url: 'wss://b.example/mqtt' }],
      },
    ] satisfies RelaySettings[]) {
      expect(relaySettingsValid(relay)).toBe(true);
      const state: LocalConfigState = { preferences: DEFAULT_PREFERENCES, hlc, relay };
      expect(readLocalConfigState(localConfigStateToCbor(state))).toEqual(state);
    }
    expect(MAX_RELAYS).toBe(8);
    expect(MAX_RELAY_URL_LENGTH).toBe(256);
  });

  it.each([
    ['wss://a.example/', undefined],
    ['wss://a.example/mqtt?x=1', undefined],
    [`wss://a.example/${'x'.repeat(241)}`, 'too-long'],
    ['wss://a.example/#x', 'fragment'],
    ['a.example', 'not-url'],
    ['ws://a.example/', 'scheme'],
    ['https://a.example/', 'scheme'],
    ['wss://me@a.example/', 'credentials'],
    ['wss://:pw@a.example/', 'credentials'],
    ['wss://A.example/', 'form'],
    ['wss://a.example', 'form'],
  ])('names the problem of %s as %s', (url, problem) => {
    expect(relayUrlProblem(url)).toBe(problem);
  });

  it('takes 8 relays and a URL of 256 characters', () => {
    const relays = Array.from({ length: MAX_RELAYS }, (_, i) =>
      nostr(`wss://r${String(i)}.example/`),
    );
    expect(relaySettingsValid({ on: true, relays })).toBe(true);
    const long = `wss://a.example/${'x'.repeat(MAX_RELAY_URL_LENGTH - 'wss://a.example/'.length)}`;
    expect(long).toHaveLength(MAX_RELAY_URL_LENGTH);
    expect(relaySettingsValid({ on: true, relays: [nostr(long)] })).toBe(true);
  });

  it.each([
    ['on with no relay', { on: true, relays: [] }],
    [
      'more than 8 relays',
      {
        on: false,
        relays: Array.from({ length: 9 }, (_, i) => nostr(`wss://r${String(i)}.example/`)),
      },
    ],
    ['an unknown kind', { on: false, relays: [{ kind: 'ntfy', url: 'wss://a.example/' }] }],
    ['ws:', { on: false, relays: [nostr('ws://a.example/')] }],
    ['https:', { on: false, relays: [nostr('https://a.example/')] }],
    ['not a URL', { on: false, relays: [nostr('a.example')] }],
    ['a user name', { on: false, relays: [nostr('wss://me@a.example/')] }],
    ['a password', { on: false, relays: [nostr('wss://:pw@a.example/')] }],
    ['a fragment', { on: false, relays: [nostr('wss://a.example/#x')] }],
    ['an empty fragment', { on: false, relays: [nostr('wss://a.example/#')] }],
    ['a URL not as the parser serializes it', { on: false, relays: [nostr('wss://A.example/')] }],
    ['a URL without its path', { on: false, relays: [nostr('wss://a.example')] }],
    [
      'a URL above 256 characters',
      { on: false, relays: [nostr(`wss://a.example/${'x'.repeat(241)}`)] },
    ],
    [
      'the same URL twice',
      { on: false, relays: [nostr('wss://a.example/'), nostr('wss://a.example/')] },
    ],
  ])('refuses %s when written and reads it as corrupt', (_name, relay) => {
    expect(relaySettingsValid(relay as RelaySettings)).toBe(false);
    expect(() =>
      localConfigStateToCbor({
        preferences: DEFAULT_PREFERENCES,
        hlc,
        relay: relay as RelaySettings,
      }),
    ).toThrow(new ContentInvalidError('relay'));
    const relays = relay.relays.map((r) => entry(r.kind, r.url));
    expect(() => readLocalConfigState(withRelay(relayMap(relay.on, relays)))).toThrow(
      new ContentInvalidError('relay'),
    );
  });

  it.each([
    ['not a map', 'on'],
    ['a missing switch', new Map<CborValue, CborValue>([['relays', []]])],
    ['an extra key', new Map(relayMap(false, [])).set('extra', 1)],
    ['a switch that is not a bool', relayMap(1, [])],
    ['relays that are not an array', relayMap(false, entry('nostr', 'wss://a.example/'))],
    ['an entry that is not a map', relayMap(false, ['wss://a.example/'])],
    [
      'an entry with an extra key',
      relayMap(false, [entry('nostr', 'wss://a.example/').set('x', 1)]),
    ],
    ['an entry without its URL', relayMap(false, [new Map([['kind', 'nostr']])])],
    ['a URL that is not text', relayMap(false, [entry('nostr', new Uint8Array(4))])],
  ])('reads %s as corrupt', (_name, relay) => {
    expect(() => readLocalConfigState(withRelay(relay))).toThrow(new ContentInvalidError('relay'));
  });

  it('reads relay settings in a version 1 Local Config as corrupt', () => {
    const map = localConfigStateToCbor({ preferences: DEFAULT_PREFERENCES, hlc, relay: valid });
    expect(readLocalConfigState(map, 2).relay).toEqual(valid);
    expect(() => readLocalConfigState(map, 1)).toThrow(new ContentInvalidError('relay'));
    const without = localConfigStateToCbor({ preferences: DEFAULT_PREFERENCES, hlc });
    expect(readLocalConfigState(without, 1)).toEqual({ preferences: DEFAULT_PREFERENCES, hlc });
  });
});
