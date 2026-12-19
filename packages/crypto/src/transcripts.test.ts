import { beforeAll, describe, expect, it } from 'vitest';

import { EncodingError } from './errors';
import { Keyring, adoptKey } from './keys';
import { initCrypto } from './sodium';
import { fromHex, toHex, vectors } from './test-helpers';
import {
  PAIRING_NONCE_LENGTH,
  PAIRING_SECRET_LENGTH,
  checkPairingCommitment,
  checkReadmissionMac,
  pairingCommitment,
  pairingNonce,
  pairingPrologue,
  pairingPsk,
  pairingSas,
  readmissionMac,
  reconnectionPrologue,
  reconnectionPsk,
  relayTopic,
  syncPrologue,
  syncPsk,
} from './transcripts';

beforeAll(initCrypto);

const t = vectors.transcripts;
const args = () =>
  [
    fromHex(t.prologueXX.payloadInitiator),
    fromHex(t.prologueXX.payloadResponder),
    fromHex(t.dtlsFingerprintInitiator),
    fromHex(t.dtlsFingerprintResponder),
  ] as const;

describe('prologue_XX (crypto-spec.md §13)', () => {
  it('reproduces the vector', () => {
    expect(toHex(pairingPrologue(...args()))).toBe(t.prologueXX.prologue);
  });

  it.each([0, 1, 2, 3])('changes with input %i, and with the role order', (index) => {
    const changed = [...args()];
    const value = changed[index]?.slice() ?? new Uint8Array();
    value[0] = (value[0] ?? 0) ^ 1;
    changed[index] = value;
    expect(toHex(pairingPrologue(...(changed as unknown as ReturnType<typeof args>)))).not.toBe(
      t.prologueXX.prologue,
    );
    const [pi, pr, fi, fr] = args();
    expect(toHex(pairingPrologue(pr, pi, fr, fi))).not.toBe(t.prologueXX.prologue);
  });

  it('refuses a fingerprint that is not 32 bytes', () => {
    const [pi, pr, fi] = args();
    expect(() => pairingPrologue(pi, pr, fi, new Uint8Array(31))).toThrow(EncodingError);
    expect(() => pairingPrologue(pi, pr, new Uint8Array(33), fi)).toThrow(EncodingError);
  });
});

describe('pairing commitment (pairing-protocol.md §6.1)', () => {
  const c = t.pairingCommitment;

  it('reproduces the vector', () => {
    expect(toHex(pairingCommitment(fromHex(c.nonce)))).toBe(c.commitment);
  });

  it('draws a new 32-byte nonce with its commitment, and a new pairing secret, each time', () => {
    const first = pairingNonce();
    const second = pairingNonce();
    expect(first.nonce).toHaveLength(PAIRING_NONCE_LENGTH);
    expect(first.secret).toHaveLength(PAIRING_SECRET_LENGTH);
    expect(toHex(first.commitment)).toBe(toHex(pairingCommitment(first.nonce)));
    expect(toHex(first.nonce)).not.toBe(toHex(second.nonce));
    expect(toHex(first.secret)).not.toBe(toHex(second.secret));
    expect(toHex(first.secret)).not.toBe(toHex(first.nonce));
  });

  it('accepts the nonce that opens the commitment, and no other', () => {
    expect(checkPairingCommitment(fromHex(c.commitment), fromHex(c.nonce))).toBe(true);
    const nonce = fromHex(c.nonce);
    nonce[31] = (nonce[31] ?? 0) ^ 1;
    expect(checkPairingCommitment(fromHex(c.commitment), nonce)).toBe(false);
    const commitment = fromHex(c.commitment);
    commitment[0] = (commitment[0] ?? 0) ^ 1;
    expect(checkPairingCommitment(commitment, fromHex(c.nonce))).toBe(false);
  });

  it('refuses inputs of the wrong length', () => {
    expect(() => pairingCommitment(new Uint8Array(31))).toThrow(EncodingError);
    expect(() => checkPairingCommitment(new Uint8Array(31), fromHex(c.nonce))).toThrow(
      EncodingError,
    );
    expect(() => checkPairingCommitment(fromHex(c.commitment), new Uint8Array(33))).toThrow(
      EncodingError,
    );
  });
});

describe('SAS (pairing-protocol.md §6.2)', () => {
  const sasArgs = (v: (typeof t.sas)[number]) =>
    [fromHex(v.handshakeHash), fromHex(v.nonceInitiator), fromHex(v.nonceResponder)] as const;

  it.each(t.sas.map((v) => [v.sas, v] as const))('reproduces the vector %s', (_sas, v) => {
    expect(pairingSas(...sasArgs(v))).toBe(v.sas);
  });

  it('keeps leading zeros, as six digits', () => {
    const low = t.sas.find((v) => v.sas.startsWith('000'));
    expect(low).toBeDefined();
    if (low) expect(pairingSas(...sasArgs(low))).toMatch(/^000\d{3}$/);
  });

  it.each([0, 1, 2])('changes with input %i, and with the order of the nonces', (index) => {
    const v = t.sas[0];
    if (!v) throw new Error('no vector');
    const changed = [...sasArgs(v)];
    const value = changed[index]?.slice() ?? new Uint8Array();
    value[0] = (value[0] ?? 0) ^ 1;
    changed[index] = value;
    expect(pairingSas(...(changed as unknown as ReturnType<typeof sasArgs>))).not.toBe(v.sas);
    const [hh, ni, nr] = sasArgs(v);
    expect(pairingSas(hh, nr, ni)).not.toBe(v.sas);
  });

  it('refuses inputs of the wrong length', () => {
    const v = t.sas[0];
    if (!v) throw new Error('no vector');
    const [hh, ni, nr] = sasArgs(v);
    expect(() => pairingSas(hh.subarray(0, 32), ni, nr)).toThrow(EncodingError);
    expect(() => pairingSas(hh, ni.subarray(1), nr)).toThrow(EncodingError);
    expect(() => pairingSas(hh, ni, new Uint8Array(33))).toThrow(EncodingError);
  });
});

describe('re-admission key confirmation (crypto-spec.md §13, pairing-protocol.md §9, D29)', () => {
  const key = (keyring: Keyring, hex: string) => adoptKey(keyring, fromHex(hex));

  it.each(t.readmissionMac.map((v) => [v.role, v] as const))(
    'reproduces the %s vector',
    (_role, v) => {
      const keyring = new Keyring();
      const k = key(keyring, v.readmissionKey);
      const mac = readmissionMac(k, v.role as 'initiator' | 'responder', fromHex(v.handshakeHash));
      expect(toHex(mac)).toBe(v.mac);
      expect(
        checkReadmissionMac(k, v.role as 'initiator' | 'responder', fromHex(v.handshakeHash), mac),
      ).toBe(true);
      keyring.wipeAll();
    },
  );

  it('binds the role, the handshake hash and the key: any other one fails the check', () => {
    const [v] = t.readmissionMac;
    if (!v) throw new Error('no vector');
    const keyring = new Keyring();
    const k = key(keyring, v.readmissionKey);
    const h = fromHex(v.handshakeHash);
    const mac = readmissionMac(k, 'initiator', h);
    // A peer that echoes this device's own MAC back is refused: the roles differ.
    expect(checkReadmissionMac(k, 'responder', h, mac)).toBe(false);
    const otherHash = h.slice();
    otherHash[0] = (otherHash[0] ?? 0) ^ 1;
    expect(checkReadmissionMac(k, 'initiator', otherHash, mac)).toBe(false);
    const otherKey = fromHex(v.readmissionKey);
    otherKey[0] = (otherKey[0] ?? 0) ^ 1;
    expect(checkReadmissionMac(adoptKey(keyring, otherKey), 'initiator', h, mac)).toBe(false);
    const tampered = mac.slice();
    tampered[31] = (tampered[31] ?? 0) ^ 1;
    expect(checkReadmissionMac(k, 'initiator', h, tampered)).toBe(false);
    keyring.wipeAll();
  });

  it('refuses a handshake hash or a MAC of the wrong length', () => {
    const [v] = t.readmissionMac;
    if (!v) throw new Error('no vector');
    const keyring = new Keyring();
    const k = key(keyring, v.readmissionKey);
    expect(() => readmissionMac(k, 'initiator', new Uint8Array(32))).toThrow(EncodingError);
    expect(() =>
      checkReadmissionMac(k, 'initiator', fromHex(v.handshakeHash), new Uint8Array(31)),
    ).toThrow(EncodingError);
    keyring.wipeAll();
  });
});

describe('prologue_K (crypto-spec.md §13, sync-protocol.md §4.2, D213)', () => {
  it.each(t.prologueK.map((v) => [v.role, v] as const))('reproduces the %s vector', (_role, v) => {
    expect(
      toHex(reconnectionPrologue(fromHex(v.vaultId), v.role as 'initiator' | 'responder')),
    ).toBe(v.prologue);
  });

  it('binds the vault and the role', () => {
    const [v] = t.prologueK;
    if (!v) throw new Error('no vector');
    const vaultId = fromHex(v.vaultId);
    const prologues = new Set([
      toHex(reconnectionPrologue(vaultId, 'initiator')),
      toHex(reconnectionPrologue(vaultId, 'responder')),
    ]);
    vaultId[15] = (vaultId[15] ?? 0) ^ 1;
    prologues.add(toHex(reconnectionPrologue(vaultId, 'initiator')));
    expect(prologues.size).toBe(3);
  });

  it('refuses a vault ID that is not 16 bytes', () => {
    expect(() => reconnectionPrologue(new Uint8Array(15), 'initiator')).toThrow(EncodingError);
  });
});

describe('prologue_XK (crypto-spec.md §13, sync-protocol.md §5, D217, D337)', () => {
  const xk = () =>
    [
      fromHex(t.prologueXK.reconnectionInitiator),
      fromHex(t.prologueXK.reconnectionResponder),
      fromHex(t.dtlsFingerprintInitiator),
      fromHex(t.dtlsFingerprintResponder),
    ] as const;

  it('reproduces the vector', () => {
    expect(toHex(syncPrologue(...xk()))).toBe(t.prologueXK.prologue);
  });

  it.each([0, 1, 2, 3])('changes with input %i, and with the role order', (index) => {
    const changed = [...xk()];
    const value = changed[index]?.slice() ?? new Uint8Array();
    value[0] = (value[0] ?? 0) ^ 1;
    changed[index] = value;
    expect(toHex(syncPrologue(...(changed as unknown as ReturnType<typeof xk>)))).not.toBe(
      t.prologueXK.prologue,
    );
    const [mi, mr, fi, fr] = xk();
    expect(toHex(syncPrologue(mr, mi, fr, fi))).not.toBe(t.prologueXK.prologue);
  });

  it('differs from prologue_XX over the same bytes', () => {
    expect(toHex(syncPrologue(...xk()))).not.toBe(toHex(pairingPrologue(...xk())));
  });

  it('refuses a fingerprint that is not 32 bytes', () => {
    const [mi, mr, fi] = xk();
    expect(() => syncPrologue(mi, mr, fi, new Uint8Array(31))).toThrow(EncodingError);
    expect(() => syncPrologue(mi, mr, new Uint8Array(33), fi)).toThrow(EncodingError);
  });
});

describe('the relay topic (crypto-spec.md §5, sync-protocol.md §4.4, D349)', () => {
  const r = t.relayTopic;

  it('reproduces the vector, keyed by K_relayTopic', () => {
    const keyring = new Keyring();
    const k = adoptKey(keyring, fromHex(r.relayTopicKey));
    expect(toHex(relayTopic(k, fromHex(r.vaultId)))).toBe(r.topic);
    expect(toHex(relayTopic(k, fromHex(r.otherVaultId)))).toBe(r.otherTopic);
    keyring.wipeAll();
  });

  it('changes with the key and with the vault ID', () => {
    const keyring = new Keyring();
    const otherKey = fromHex(r.relayTopicKey);
    otherKey[0] = (otherKey[0] ?? 0) ^ 1;
    const other = adoptKey(keyring, otherKey);
    expect(toHex(relayTopic(other, fromHex(r.vaultId)))).not.toBe(r.topic);
    const k = adoptKey(keyring, fromHex(r.relayTopicKey));
    const vaultId = fromHex(r.vaultId);
    vaultId[15] = (vaultId[15] ?? 0) ^ 1;
    expect(toHex(relayTopic(k, vaultId))).not.toBe(r.topic);
    keyring.wipeAll();
  });

  it('is not the psk_K of the same key: the label separates them', () => {
    const keyring = new Keyring();
    const k = adoptKey(keyring, fromHex(r.relayTopicKey));
    expect(toHex(relayTopic(k, fromHex(r.vaultId)))).not.toBe(toHex(reconnectionPsk(k)));
    keyring.wipeAll();
  });

  it('refuses a vault ID that is not 16 bytes', () => {
    const keyring = new Keyring();
    const k = adoptKey(keyring, fromHex(r.relayTopicKey));
    expect(() => relayTopic(k, new Uint8Array(15))).toThrow(EncodingError);
    expect(() => relayTopic(k, new Uint8Array(17))).toThrow(EncodingError);
    keyring.wipeAll();
  });
});

describe('the psks of the hybrid handshakes (crypto-spec.md §13, D337)', () => {
  const p = t.psk;

  it('reproduces psk_XX, keyed by the pairing secret', () => {
    expect(
      toHex(pairingPsk(fromHex(p.pairing.pairingSecret), fromHex(p.pairing.sharedSecret))),
    ).toBe(p.pairing.psk);
  });

  it('reproduces psk_XK and psk_K, keyed by K_syncPsk', () => {
    const keyring = new Keyring();
    const k = adoptKey(keyring, fromHex(p.sync.syncPskKey));
    expect(toHex(syncPsk(k, fromHex(p.sync.sharedSecret)))).toBe(p.sync.psk);
    expect(p.reconnection.syncPskKey).toBe(p.sync.syncPskKey);
    expect(toHex(reconnectionPsk(k))).toBe(p.reconnection.psk);
    keyring.wipeAll();
  });

  it('separates the three by label: the same key and secret give three psks', () => {
    const keyring = new Keyring();
    const bytes = fromHex(p.sync.syncPskKey);
    const ss = fromHex(p.sync.sharedSecret);
    const k = adoptKey(keyring, bytes.slice());
    const psks = new Set([
      toHex(pairingPsk(bytes, ss)),
      toHex(syncPsk(k, ss)),
      toHex(reconnectionPsk(k)),
    ]);
    expect(psks.size).toBe(3);
    keyring.wipeAll();
  });

  it('changes with the key and with the shared secret', () => {
    const keyring = new Keyring();
    const secret = fromHex(p.pairing.pairingSecret);
    const ss = fromHex(p.pairing.sharedSecret);
    const otherSecret = secret.slice();
    otherSecret[0] = (otherSecret[0] ?? 0) ^ 1;
    const otherSs = ss.slice();
    otherSs[31] = (otherSs[31] ?? 0) ^ 1;
    expect(toHex(pairingPsk(otherSecret, ss))).not.toBe(p.pairing.psk);
    expect(toHex(pairingPsk(secret, otherSs))).not.toBe(p.pairing.psk);
    const k = adoptKey(keyring, fromHex(p.sync.syncPskKey));
    const otherKey = fromHex(p.sync.syncPskKey);
    otherKey[0] = (otherKey[0] ?? 0) ^ 1;
    const other = adoptKey(keyring, otherKey);
    expect(toHex(syncPsk(k, otherSs))).not.toBe(p.sync.psk);
    expect(toHex(syncPsk(other, ss))).not.toBe(p.sync.psk);
    expect(toHex(reconnectionPsk(other))).not.toBe(p.reconnection.psk);
    keyring.wipeAll();
  });

  it('refuses a pairing secret or a shared secret that is not 32 bytes', () => {
    const keyring = new Keyring();
    const k = adoptKey(keyring, fromHex(p.sync.syncPskKey));
    const ss = fromHex(p.pairing.sharedSecret);
    expect(() => pairingPsk(new Uint8Array(31), ss)).toThrow(
      new EncodingError('a pairing secret is 32 bytes'),
    );
    expect(() => pairingPsk(fromHex(p.pairing.pairingSecret), new Uint8Array(33))).toThrow(
      new EncodingError('an X-Wing shared secret is 32 bytes'),
    );
    expect(() => syncPsk(k, new Uint8Array(31))).toThrow(
      new EncodingError('an X-Wing shared secret is 32 bytes'),
    );
    keyring.wipeAll();
  });
});
