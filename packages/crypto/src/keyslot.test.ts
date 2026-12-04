import { beforeAll, describe, expect, it, vi } from 'vitest';

import { DecryptionError, EncodingError, KeyWipedError } from './errors';
import { Keyring, adoptKey, generateKey, keyBytes, privateKeyBytes } from './keys';
import {
  PASSWORD_KEYSLOT_AAD,
  SEALED_KEY_LENGTH,
  type XWingSealedKey,
  openSealedKey,
  openXWingSealedKey,
  sealKeyTo,
  sealKeyToXWing,
} from './keyslot';
import { label, layout } from './layout';
import { deriveRecoveryKeys, generateRecoveryPhrase } from './recovery';
import { initCrypto, lib } from './sodium';
import { fromHex, toHex, vectors } from './test-helpers';

beforeAll(initCrypto);

/** A point of order 8 on Curve25519, as its u-coordinate in little-endian. */
const ORDER_8 = 'e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800';

function recoveryPair(keyring: Keyring) {
  const phrase = generateRecoveryPhrase(keyring);
  return deriveRecoveryKeys(keyring, phrase.entropy);
}

describe('backup keyslots (backup-format.md §3, D16)', () => {
  it('fixes the password keyslot AAD', () => {
    expect(toHex(PASSWORD_KEYSLOT_AAD)).toBe(
      toHex(
        Uint8Array.of(0, 0, 0, 29, ...new TextEncoder().encode('bv.bvault.v1.keyslot.password')),
      ),
    );
  });

  it('seals a key to the recovery keyslot public key and opens it with the phrase', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = generateKey(keyring);
    const sealed = sealKeyTo(keys.keyslotPublicKey, fileKey);
    expect(sealed).toHaveLength(SEALED_KEY_LENGTH);
    const opened = openSealedKey(keyring, keys.keyslotPublicKey, keys.keyslotPrivateKey, sealed);
    expect(keyBytes(opened)).toEqual(keyBytes(fileKey));
    expect(opened).not.toBe(fileKey);
    // A new ephemeral key every time.
    expect(sealKeyTo(keys.keyslotPublicKey, fileKey)).not.toEqual(sealed);
  });

  it('opens with the vector key pair', () => {
    const keyring = new Keyring();
    const pair = vectors.kdf.keyslotKeyPair;
    const fileKey = generateKey(keyring);
    const sealed = sealKeyTo(fromHex(pair.publicKey), fileKey);
    const opened = openSealedKey(
      keyring,
      fromHex(pair.publicKey),
      keyring.adoptPrivate(fromHex(pair.secretKey)),
      sealed,
    );
    expect(keyBytes(opened)).toEqual(keyBytes(fileKey));
  });

  it('fails the same way for another phrase, a changed byte or a wrong length', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const other = recoveryPair(keyring);
    const sealed = sealKeyTo(keys.keyslotPublicKey, generateKey(keyring));
    const flipped = sealed.slice();
    flipped[40] = (flipped[40] ?? 0) ^ 1;
    const before = keyring.size;
    for (const [pk, sk, box] of [
      [other.keyslotPublicKey, other.keyslotPrivateKey, sealed],
      [keys.keyslotPublicKey, other.keyslotPrivateKey, sealed],
      [keys.keyslotPublicKey, keys.keyslotPrivateKey, flipped],
      [keys.keyslotPublicKey, keys.keyslotPrivateKey, sealed.subarray(1)],
      [keys.keyslotPublicKey.subarray(1), keys.keyslotPrivateKey, sealed],
    ] as const) {
      expect(() => openSealedKey(keyring, pk, sk, box)).toThrow(DecryptionError);
    }
    expect(keyring.size).toBe(before);
  });

  it('refuses a sealed box that does not hold a 32-byte key', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const short = lib().crypto_box_seal(new Uint8Array(31), keys.keyslotPublicKey);
    expect(() =>
      openSealedKey(keyring, keys.keyslotPublicKey, keys.keyslotPrivateKey, short),
    ).toThrow(DecryptionError);
  });

  it('refuses a public key that is not 32 bytes, and wiped keys', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = adoptKey(keyring, new Uint8Array(32).fill(9));
    expect(() => sealKeyTo(new Uint8Array(31), fileKey)).toThrow(EncodingError);
    const sealed = sealKeyTo(keys.keyslotPublicKey, fileKey);
    keyring.wipeAll();
    expect(() => sealKeyTo(keys.keyslotPublicKey, fileKey)).toThrow(KeyWipedError);
    expect(() =>
      openSealedKey(new Keyring(), keys.keyslotPublicKey, keys.keyslotPrivateKey, sealed),
    ).toThrow(KeyWipedError);
  });
});

describe('X-Wing recovery keyslot (backup-format.md §3, D337)', () => {
  const LABEL = label('bv.bvault.v3.keyslot.recovery');

  it('seals a key to the X-Wing keyslot public key and opens it with the phrase', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = generateKey(keyring);
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey);
    expect(slot.kem).toHaveLength(1120);
    expect(slot.wrap.n).toHaveLength(24);
    expect(slot.wrap.c).toHaveLength(48);
    const opened = openXWingSealedKey(keyring, keys.keyslotXWingSecretKey, slot);
    expect(keyBytes(opened)).toEqual(keyBytes(fileKey));
    expect(opened).not.toBe(fileKey);
    // A new encapsulation every time.
    expect(sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey).kem).not.toEqual(slot.kem);
  });

  it('follows the construction of §3: K from the shared secret, kem bound as AAD', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = generateKey(keyring);
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey);
    const ss = lib().crypto_kem_xwing_dec(slot.kem, privateKeyBytes(keys.keyslotXWingSecretKey));
    const k = lib().crypto_generichash(32, layout(LABEL), ss);
    const plaintext = lib().crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      slot.wrap.c,
      layout(LABEL, slot.kem),
      slot.wrap.n,
      k,
    );
    expect(plaintext).toEqual(keyBytes(fileKey));
    // The shared secret itself is never the key.
    expect(() =>
      lib().crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        slot.wrap.c,
        layout(LABEL, slot.kem),
        slot.wrap.n,
        ss,
      ),
    ).toThrow();
  });

  it('opens with the vector key pair', () => {
    const keyring = new Keyring();
    const pair = vectors.kdf.keyslotXWingKeyPair;
    const fileKey = generateKey(keyring);
    const slot = sealKeyToXWing(fromHex(pair.publicKey), fileKey);
    const opened = openXWingSealedKey(keyring, keyring.adoptPrivate(fromHex(pair.seed)), slot);
    expect(keyBytes(opened)).toEqual(keyBytes(fileKey));
  });

  it('fails the same way for another phrase, a changed byte or a wrong length', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const other = recoveryPair(keyring);
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, generateKey(keyring));
    const flip = (bytes: Uint8Array, at: number) => {
      const out = bytes.slice();
      out[at] = (out[at] ?? 0) ^ 1;
      return out;
    };
    const cases: [string, XWingSealedKey][] = [
      ['a kem byte in the ML-KEM part', { ...slot, kem: flip(slot.kem, 10) }],
      ['a kem byte in the X25519 part', { ...slot, kem: flip(slot.kem, 1100) }],
      ['a c byte', { ...slot, wrap: { ...slot.wrap, c: flip(slot.wrap.c, 5) } }],
      ['an n byte', { ...slot, wrap: { ...slot.wrap, n: flip(slot.wrap.n, 0) } }],
      ['a kem one byte short', { ...slot, kem: slot.kem.subarray(1) }],
      ['a c one byte short', { ...slot, wrap: { ...slot.wrap, c: slot.wrap.c.subarray(1) } }],
      ['an n one byte short', { ...slot, wrap: { ...slot.wrap, n: slot.wrap.n.subarray(1) } }],
    ];
    const before = keyring.size;
    expect(() => openXWingSealedKey(keyring, other.keyslotXWingSecretKey, slot)).toThrow(
      DecryptionError,
    );
    for (const [name, changed] of cases) {
      expect(() => openXWingSealedKey(keyring, keys.keyslotXWingSecretKey, changed), name).toThrow(
        DecryptionError,
      );
    }
    expect(keyring.size).toBe(before);
  });

  it('fails the same way for a kem whose X25519 part is a low-order point (CR-01)', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, generateKey(keyring));
    const lowOrder = (x25519: string): XWingSealedKey => {
      const kem = slot.kem.slice();
      kem.set(fromHex(x25519), 1088);
      return { ...slot, kem };
    };
    const cases: [string, XWingSealedKey][] = [
      ['0', lowOrder('00'.repeat(32))],
      ['1', lowOrder('01' + '00'.repeat(31))],
      ['a point of order 8', lowOrder(ORDER_8)],
      ['p - 1', lowOrder('ec' + 'ff'.repeat(30) + '7f')],
    ];
    const before = keyring.size;
    for (const [name, changed] of cases) {
      // libsodium refuses the point instead of returning a secret (crypto-spec.md §2).
      expect(
        () => lib().crypto_kem_xwing_dec(changed.kem, privateKeyBytes(keys.keyslotXWingSecretKey)),
        name,
      ).toThrow();
      expect(() => openXWingSealedKey(keyring, keys.keyslotXWingSecretKey, changed), name).toThrow(
        DecryptionError,
      );
    }
    expect(keyring.size).toBe(before);
  });

  it('refuses a wrap that does not hold a 32-byte key', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, generateKey(keyring));
    const ss = lib().crypto_kem_xwing_dec(slot.kem, privateKeyBytes(keys.keyslotXWingSecretKey));
    const k = lib().crypto_generichash(32, layout(LABEL), ss);
    const n = new Uint8Array(24);
    const c = lib().crypto_aead_xchacha20poly1305_ietf_encrypt(
      new Uint8Array(31),
      layout(LABEL, slot.kem),
      null,
      n,
      k,
    );
    expect(() =>
      openXWingSealedKey(keyring, keys.keyslotXWingSecretKey, { kem: slot.kem, wrap: { n, c } }),
    ).toThrow(DecryptionError);
  });

  it('refuses a public key that is not an X-Wing key, and wiped keys', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = adoptKey(keyring, new Uint8Array(32).fill(9));
    expect(() => sealKeyToXWing(keys.keyslotPublicKey, fileKey)).toThrow(EncodingError);
    expect(() => sealKeyToXWing(keys.keyslotXWingPublicKey.subarray(1), fileKey)).toThrow(
      EncodingError,
    );
    const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey);
    const secret = keys.keyslotXWingSecretKey;
    keyring.wipeAll();
    expect(() => sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey)).toThrow(KeyWipedError);
    expect(() => openXWingSealedKey(new Keyring(), secret, slot)).toThrow(KeyWipedError);
  });

  it('wipes the shared secret once the keyslot is made or opened', () => {
    const keyring = new Keyring();
    const keys = recoveryPair(keyring);
    const fileKey = generateKey(keyring);
    const sodium = lib();
    const enc = vi.spyOn(sodium, 'crypto_kem_xwing_enc');
    const dec = vi.spyOn(sodium, 'crypto_kem_xwing_dec');
    try {
      const slot = sealKeyToXWing(keys.keyslotXWingPublicKey, fileKey);
      openXWingSealedKey(keyring, keys.keyslotXWingSecretKey, slot);
      const encapsulated = enc.mock.results[0]?.value as { sharedSecret: Uint8Array };
      const decapsulated = dec.mock.results[0]?.value as Uint8Array;
      expect(encapsulated.sharedSecret).toEqual(new Uint8Array(32));
      expect(decapsulated).toEqual(new Uint8Array(32));
    } finally {
      enc.mockRestore();
      dec.mockRestore();
    }
  });
});
