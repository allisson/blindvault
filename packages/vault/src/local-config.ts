// Local Config content (record-content.md §9, D58, D121, D151, D164, D170, D290). An invalid value makes
// unlock refuse the Local Config as corrupt; an unknown format version asks for an app update.

import {
  type CborMap,
  type CborValue,
  type Hlc,
  type Sealed,
  decodeCbor,
  encodeCbor,
} from '@blindvault/crypto';

import { ContentInvalidError } from './errors';
import { checkHlc } from './hlc';
import { fillablePage } from './match';
import { compareBytes, isBytes, isId, isTextKeyed, isUint, uintIn } from './text';

/** Written by this app; 1 and 2 are still read and become 3 at their next write (D164, D351, D372). */
export const LOCAL_CONFIG_FORMAT_VERSION = 3;
const READ_FORMAT_VERSIONS: readonly number[] = [1, 2, 3];

/** Thrown for a `localConfigFormatVersion` this app does not know (D164). */
export class UnsupportedLocalConfigError extends ContentInvalidError {
  override name = 'UnsupportedLocalConfigError';
  constructor() {
    super('localConfigFormatVersion');
  }
}

export interface LocalConfigCleartext {
  /** The version read from storage; every write is `LOCAL_CONFIG_FORMAT_VERSION`. */
  readonly formatVersion?: number;
  readonly vaultId: Uint8Array;
  readonly localConfigId: Uint8Array;
  readonly kek: {
    readonly salt: Uint8Array;
    readonly opslimit: number;
    readonly memlimit: number;
    readonly mkWrap: Sealed;
  };
  readonly prf?: {
    readonly credentialId: Uint8Array;
    readonly prfInput: Uint8Array;
    readonly mkWrap: Sealed;
  };
  /** The Keystore KEK state, written only by the Android app (`android.md` §5, D290). */
  readonly keystore?: KeystoreState;
  readonly replacesVaultId?: Uint8Array;
  readonly encrypted: Sealed;
}

export interface KeystoreState {
  /** The GCM IV of the Android Keystore's encryption of the Keystore secret. */
  readonly iv: Uint8Array;
  /** The Keystore secret as the Android Keystore encrypted it, tag included. */
  readonly sealed: Uint8Array;
  readonly mkWrap: Sealed;
}

export const KEYSTORE_IV_LENGTH = 12;
export const KEYSTORE_SEALED_LENGTH = 48;

export interface Preferences {
  readonly autoLockMinutes: number;
  readonly hiddenLockSeconds: number;
  readonly clipboardClearSeconds: number;
}

export const PREFERENCE_RANGES = {
  autoLockMinutes: [1, 60],
  hiddenLockSeconds: [0, 900],
  clipboardClearSeconds: [10, 120],
} as const;

export const DEFAULT_PREFERENCES: Preferences = {
  autoLockMinutes: 5,
  hiddenLockSeconds: 60,
  clipboardClearSeconds: 30,
};

export type RelayKind = 'nostr' | 'mqtt';

export interface RelayEntry {
  readonly kind: RelayKind;
  /** An absolute `wss:` URL as the URL parser serializes it. */
  readonly url: string;
}

/** This device's relay settings (sync-protocol.md §4.6, D349, D351); absent means off. */
export interface RelaySettings {
  readonly on: boolean;
  readonly relays: readonly RelayEntry[];
}

export const MAX_RELAYS = 8;
export const MAX_RELAY_URL_LENGTH = 256;
const RELAY_KINDS: readonly string[] = ['nostr', 'mqtt'];

/** What is wrong with one relay URL under sync-protocol.md §4.6, or `undefined` when nothing is. */
export type RelayUrlProblem =
  'too-long' | 'fragment' | 'not-url' | 'scheme' | 'credentials' | 'form';

export function relayUrlProblem(url: string): RelayUrlProblem | undefined {
  if (url.length > MAX_RELAY_URL_LENGTH) return 'too-long';
  if (url.includes('#')) return 'fragment';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'not-url';
  }
  if (parsed.protocol !== 'wss:') return 'scheme';
  if (parsed.username !== '' || parsed.password !== '') return 'credentials';
  return parsed.href === url ? undefined : 'form';
}

/** Whether `relay` keeps every rule of sync-protocol.md §4.6. */
export function relaySettingsValid(relay: RelaySettings): boolean {
  const { relays } = relay;
  if (relays.length > MAX_RELAYS || (relay.on && relays.length === 0)) return false;
  const urls = new Set(relays.map((r) => r.url));
  return (
    urls.size === relays.length &&
    relays.every((r) => RELAY_KINDS.includes(r.kind) && relayUrlProblem(r.url) === undefined)
  );
}

export const MAX_SAVE_REFUSED = 1000;

/**
 * Whether `origins` keeps the rules of `saveRefused` (record-content.md §9): origins filling can
 * use, as the URL parser serializes them, so ASCII, ascending and each once.
 */
export function saveRefusedValid(origins: readonly string[]): boolean {
  return (
    origins.length <= MAX_SAVE_REFUSED &&
    origins.every((o, i) => {
      const previous = origins[i - 1];
      return (previous === undefined || previous < o) && fillablePage(o)?.origin === o;
    })
  );
}

/** The encrypted part without its device identity, which only `packages/crypto` reads as bytes. */
export interface LocalConfigState {
  readonly preferences: Preferences;
  readonly hlc: Hlc;
  readonly lastBackupAt?: number | bigint;
  readonly lastPhraseId?: Uint8Array;
  readonly lastSyncByPeer?: readonly (readonly [Uint8Array, number | bigint])[];
  readonly seenDevices?: readonly Uint8Array[];
  readonly seenRetiredDevices?: readonly Uint8Array[];
  readonly rejectedPeers?: readonly Uint8Array[];
  /** Only from format version 2 (D351). */
  readonly relay?: RelaySettings;
  /** The refused sites (`extension.md` §6.5); only in format version 3 (D372). */
  readonly saveRefused?: readonly string[];
}

export interface LocalConfigEncrypted extends LocalConfigState {
  readonly deviceIdentity: { readonly publicKey: Uint8Array; readonly privateKey: Uint8Array };
}

function check(condition: boolean, what: string): asserts condition {
  if (!condition) throw new ContentInvalidError(what);
}

function exactKeys(map: CborMap, keys: readonly string[]): boolean {
  return map.size === keys.length && keys.every((k) => map.has(k));
}

function onlyKeys(map: CborMap, keys: readonly string[]): boolean {
  return [...map.keys()].every((k) => typeof k === 'string' && keys.includes(k));
}

function sealed(value: CborValue | undefined, length?: number): Sealed {
  check(isTextKeyed(value) && exactKeys(value, ['n', 'c']), 'sealed');
  const n = value.get('n');
  const c = value.get('c');
  check(isBytes(n, 24) && c instanceof Uint8Array, 'sealed');
  check(length === undefined ? c.length >= 16 : c.length === length, 'sealed');
  return { n, c };
}

const WRAP_LENGTH = 48;

/** The cleartext part, read before unlock. */
export function readLocalConfig(value: CborValue): LocalConfigCleartext {
  check(isTextKeyed(value), 'local config');
  const version = value.get('localConfigFormatVersion');
  check(isUint(version), 'localConfigFormatVersion');
  if (!READ_FORMAT_VERSIONS.includes(Number(version))) throw new UnsupportedLocalConfigError();
  check(
    onlyKeys(value, [
      'localConfigFormatVersion',
      'vaultId',
      'localConfigId',
      'kek',
      'prf',
      'keystore',
      'replacesVaultId',
      'encrypted',
    ]),
    'unknown key',
  );
  const vaultId = value.get('vaultId');
  const localConfigId = value.get('localConfigId');
  check(isId(vaultId) && isId(localConfigId), 'id');
  const kek = value.get('kek');
  check(isTextKeyed(kek) && exactKeys(kek, ['salt', 'opslimit', 'memlimit', 'mkWrap']), 'kek');
  const salt = kek.get('salt');
  const opslimit = kek.get('opslimit');
  const memlimit = kek.get('memlimit');
  check(isBytes(salt, 16), 'salt');
  check(typeof opslimit === 'number' && isUint(opslimit), 'opslimit');
  check(typeof memlimit === 'number' && isUint(memlimit), 'memlimit');
  const out: {
    -readonly [K in keyof LocalConfigCleartext]: LocalConfigCleartext[K];
  } = {
    formatVersion: Number(version),
    vaultId,
    localConfigId,
    kek: { salt, opslimit, memlimit, mkWrap: sealed(kek.get('mkWrap'), WRAP_LENGTH) },
    encrypted: sealed(value.get('encrypted')),
  };
  if (value.has('prf')) {
    const prf = value.get('prf');
    check(isTextKeyed(prf) && exactKeys(prf, ['credentialId', 'prfInput', 'mkWrap']), 'prf');
    const credentialId = prf.get('credentialId');
    const prfInput = prf.get('prfInput');
    check(credentialId instanceof Uint8Array && credentialId.length >= 1, 'credentialId');
    check(isBytes(prfInput, 32), 'prfInput');
    out.prf = { credentialId, prfInput, mkWrap: sealed(prf.get('mkWrap'), WRAP_LENGTH) };
  }
  if (value.has('keystore')) {
    const keystore = value.get('keystore');
    check(isTextKeyed(keystore) && exactKeys(keystore, ['iv', 'sealed', 'mkWrap']), 'keystore');
    const iv = keystore.get('iv');
    const secret = keystore.get('sealed');
    check(isBytes(iv, KEYSTORE_IV_LENGTH), 'keystore iv');
    check(isBytes(secret, KEYSTORE_SEALED_LENGTH), 'keystore sealed');
    out.keystore = { iv, sealed: secret, mkWrap: sealed(keystore.get('mkWrap'), WRAP_LENGTH) };
  }
  if (value.has('replacesVaultId')) {
    const replaces = value.get('replacesVaultId');
    check(isId(replaces), 'replacesVaultId');
    out.replacesVaultId = replaces;
  }
  return out;
}

function idList(value: CborValue | undefined, what: string): Uint8Array[] {
  check(Array.isArray(value) && value.every(isId), what);
  let previous: Uint8Array | undefined;
  for (const id of value) {
    if (previous !== undefined) check(compareBytes(previous, id) < 0, what);
    previous = id;
  }
  return value;
}

const STATE_KEYS = [
  'preferences',
  'hlc',
  'lastBackupAt',
  'lastPhraseId',
  'lastSyncByPeer',
  'seenDevices',
  'seenRetiredDevices',
  'rejectedPeers',
  'relay',
  'saveRefused',
] as const;
const ENCRYPTED_KEYS = ['deviceIdentity', ...STATE_KEYS] as const;

/** Whether every preference is an integer within its range (D151). */
export function preferencesValid(p: Preferences): boolean {
  return (Object.keys(PREFERENCE_RANGES) as (keyof Preferences)[]).every((k) =>
    uintIn(p[k], PREFERENCE_RANGES[k][0], PREFERENCE_RANGES[k][1]),
  );
}

/** The encrypted part, read after it is opened at unlock. */
export function readLocalConfigEncrypted(value: CborValue): LocalConfigEncrypted {
  check(isTextKeyed(value) && onlyKeys(value, ENCRYPTED_KEYS), 'encrypted part');
  const identity = value.get('deviceIdentity');
  check(
    isTextKeyed(identity) && exactKeys(identity, ['publicKey', 'privateKey']),
    'deviceIdentity',
  );
  const publicKey = identity.get('publicKey');
  const privateKey = identity.get('privateKey');
  check(isBytes(publicKey, 32) && isBytes(privateKey, 32), 'deviceIdentity');
  const state = new Map(value);
  state.delete('deviceIdentity');
  return { deviceIdentity: { publicKey, privateKey }, ...readLocalConfigState(state) };
}

function readRelay(value: CborValue | undefined): RelaySettings {
  check(isTextKeyed(value) && exactKeys(value, ['on', 'relays']), 'relay');
  const on = value.get('on');
  const list = value.get('relays');
  check(typeof on === 'boolean' && Array.isArray(list), 'relay');
  const relays = list.map((each) => {
    check(isTextKeyed(each) && exactKeys(each, ['kind', 'url']), 'relay');
    const kind = each.get('kind');
    const url = each.get('url');
    check(typeof kind === 'string' && typeof url === 'string', 'relay');
    return { kind: kind as RelayKind, url };
  });
  const relay = { on, relays };
  check(relaySettingsValid(relay), 'relay');
  return relay;
}

/**
 * The encrypted part as `openLocalConfigPart` returns it: everything but the device identity.
 * `formatVersion` is the cleartext's: `relay` is refused before version 2 (D351), `saveRefused`
 * before version 3 (D372).
 */
export function readLocalConfigState(
  value: CborValue,
  formatVersion: number = LOCAL_CONFIG_FORMAT_VERSION,
): LocalConfigState {
  check(isTextKeyed(value) && onlyKeys(value, STATE_KEYS), 'encrypted part');
  const prefs = value.get('preferences');
  check(isTextKeyed(prefs) && exactKeys(prefs, Object.keys(PREFERENCE_RANGES)), 'preferences');
  const preferences = Object.fromEntries(prefs) as unknown as Preferences;
  check(preferencesValid(preferences), 'preferences');

  const raw = value.get('hlc');
  check(Array.isArray(raw) && raw.length === 3, 'hlc');
  const [physicalMs, counter, deviceId] = raw;
  check(typeof physicalMs === 'number' && typeof counter === 'number' && isId(deviceId), 'hlc');
  const hlc = { physicalMs, counter, deviceId };
  checkHlc(hlc);

  const out: { -readonly [K in keyof LocalConfigState]: LocalConfigState[K] } = {
    preferences,
    hlc,
  };
  if (value.has('lastBackupAt')) {
    const at = value.get('lastBackupAt');
    check(isUint(at), 'lastBackupAt');
    out.lastBackupAt = at;
  }
  if (value.has('lastPhraseId')) {
    const id = value.get('lastPhraseId');
    check(isId(id), 'lastPhraseId');
    out.lastPhraseId = id;
  }
  if (value.has('lastSyncByPeer')) {
    const peers = value.get('lastSyncByPeer');
    check(Array.isArray(peers), 'lastSyncByPeer');
    const pairs = peers.map((p) => {
      check(Array.isArray(p) && p.length === 2 && isId(p[0]) && isUint(p[1]), 'lastSyncByPeer');
      return [p[0], p[1]] as const;
    });
    idList(
      pairs.map(([id]) => id),
      'lastSyncByPeer',
    );
    out.lastSyncByPeer = pairs;
  }
  for (const key of ['seenDevices', 'seenRetiredDevices', 'rejectedPeers'] as const) {
    if (value.has(key)) out[key] = idList(value.get(key), key);
  }
  if (value.has('relay')) {
    check(formatVersion >= 2, 'relay');
    out.relay = readRelay(value.get('relay'));
  }
  if (value.has('saveRefused')) {
    check(formatVersion >= 3, 'saveRefused');
    const origins = value.get('saveRefused');
    check(
      Array.isArray(origins) &&
        origins.every((o) => typeof o === 'string') &&
        saveRefusedValid(origins),
      'saveRefused',
    );
    out.saveRefused = origins;
  }
  return out;
}

function sealedToCbor(sealed: Sealed): CborMap {
  return new Map<CborValue, CborValue>([
    ['n', sealed.n],
    ['c', sealed.c],
  ]);
}

/** The cleartext Local Config map, refused unless it reads back as valid. */
export function localConfigToCbor(config: LocalConfigCleartext): CborMap {
  const map: CborMap = new Map<CborValue, CborValue>([
    ['localConfigFormatVersion', LOCAL_CONFIG_FORMAT_VERSION],
    ['vaultId', config.vaultId],
    ['localConfigId', config.localConfigId],
    [
      'kek',
      new Map<CborValue, CborValue>([
        ['salt', config.kek.salt],
        ['opslimit', config.kek.opslimit],
        ['memlimit', config.kek.memlimit],
        ['mkWrap', sealedToCbor(config.kek.mkWrap)],
      ]),
    ],
    ['encrypted', sealedToCbor(config.encrypted)],
  ]);
  if (config.prf) {
    map.set(
      'prf',
      new Map<CborValue, CborValue>([
        ['credentialId', config.prf.credentialId],
        ['prfInput', config.prf.prfInput],
        ['mkWrap', sealedToCbor(config.prf.mkWrap)],
      ]),
    );
  }
  if (config.keystore) {
    map.set(
      'keystore',
      new Map<CborValue, CborValue>([
        ['iv', config.keystore.iv],
        ['sealed', config.keystore.sealed],
        ['mkWrap', sealedToCbor(config.keystore.mkWrap)],
      ]),
    );
  }
  if (config.replacesVaultId) map.set('replacesVaultId', config.replacesVaultId);
  readLocalConfig(map);
  return map;
}

/** The encrypted part's map without the device identity, refused unless it reads back as valid. */
export function localConfigStateToCbor(state: LocalConfigState): CborMap {
  const map: CborMap = new Map<CborValue, CborValue>([
    [
      'preferences',
      new Map<CborValue, CborValue>([
        ['autoLockMinutes', state.preferences.autoLockMinutes],
        ['hiddenLockSeconds', state.preferences.hiddenLockSeconds],
        ['clipboardClearSeconds', state.preferences.clipboardClearSeconds],
      ]),
    ],
    ['hlc', [state.hlc.physicalMs, state.hlc.counter, state.hlc.deviceId]],
  ]);
  if (state.lastBackupAt !== undefined) map.set('lastBackupAt', state.lastBackupAt);
  if (state.lastPhraseId) map.set('lastPhraseId', state.lastPhraseId);
  if (state.lastSyncByPeer) {
    map.set(
      'lastSyncByPeer',
      state.lastSyncByPeer.map(([id, at]) => [id, at]),
    );
  }
  for (const key of ['seenDevices', 'seenRetiredDevices', 'rejectedPeers'] as const) {
    const ids = state[key];
    if (ids) map.set(key, [...ids]);
  }
  if (state.relay) {
    map.set(
      'relay',
      new Map<CborValue, CborValue>([
        ['on', state.relay.on],
        [
          'relays',
          state.relay.relays.map(
            (r) =>
              new Map<CborValue, CborValue>([
                ['kind', r.kind],
                ['url', r.url],
              ]),
          ),
        ],
      ]),
    );
  }
  if (state.saveRefused) map.set('saveRefused', [...state.saveRefused]);
  readLocalConfigState(map);
  return map;
}

/** Decodes and reads stored Local Config bytes; any failure is a corrupt Local Config. */
export function parseLocalConfig(bytes: Uint8Array): LocalConfigCleartext {
  let value: CborValue;
  try {
    value = decodeCbor(bytes);
  } catch {
    throw new ContentInvalidError('local config');
  }
  return readLocalConfig(value);
}

/**
 * The same stored Local Config without `replacesVaultId`, once the replaced database is deleted
 * (D96). Only the cleartext part changes: no wrap is bound to that key. Throws as `parseLocalConfig`.
 */
export function localConfigWithoutReplaces(bytes: Uint8Array): Uint8Array {
  const { vaultId, localConfigId, kek, prf, keystore, encrypted } = parseLocalConfig(bytes);
  return encodeCbor(
    localConfigToCbor({
      vaultId,
      localConfigId,
      kek,
      ...(prf ? { prf } : {}),
      ...(keystore ? { keystore } : {}),
      encrypted,
    }),
  );
}
