import { beforeAll, describe, expect, it } from 'vitest';

import { EncodingError, KeyWipedError } from './errors';
import { Keyring, privateKeyBytes } from './keys';
import { initCrypto, lib } from './sodium';
import { fromHex, toHex, vectors } from './test-helpers';
import {
  XWING_CIPHERTEXT_LENGTH,
  XWING_PUBLIC_KEY_LENGTH,
  XWING_SEED_LENGTH,
  XWING_SHARED_SECRET_LENGTH,
  generateXWingKeyPair,
  xwingDecapsulate,
  xwingEncapsulate,
  xwingKeyPairFromSeed,
} from './xwing';

beforeAll(initCrypto);

const v = vectors.xwing;

/** libsodium's deterministic encapsulation, used only by tests (crypto-spec.md §2). */
function encapsulateWith(publicKey: Uint8Array, eseed: Uint8Array) {
  return lib().crypto_kem_xwing_enc_deterministic(publicKey, eseed);
}

describe('X-Wing (D337)', () => {
  it('exports the raw operations only through the testing subpath (CR-02)', async () => {
    const api: Record<string, unknown> = await import('./index');
    const raw = ['xwingEncapsulate', 'xwingDecapsulate', 'xwingKeyPairFromSeed'];
    for (const name of raw) expect(name in api, name).toBe(false);
    expect('generateXWingKeyPair' in api).toBe(true);
    const testing: Record<string, unknown> = await import('./testing');
    expect(raw.filter((name) => typeof testing[name] === 'function')).toEqual(raw);
  });

  it('has the sizes of crypto-spec.md §2', () => {
    expect([
      XWING_PUBLIC_KEY_LENGTH,
      XWING_CIPHERTEXT_LENGTH,
      XWING_SHARED_SECRET_LENGTH,
      XWING_SEED_LENGTH,
    ]).toEqual([1216, 1120, 32, 32]);
  });

  describe('reproduces the vectors of draft-connolly-cfrg-xwing-kem', () => {
    it('from the pinned revision', () => {
      expect(v.draftSource.sha256).toBe(
        '409efe197550b22985b4a0419418a0c5f2c2b193426c55bd998399ec8d3e614d',
      );
      expect(v.draft).toHaveLength(3);
    });

    it.each(v.draft.map((d, i) => [i, d] as const))('vector %i', (_i, d) => {
      const keyring = new Keyring();
      const pair = xwingKeyPairFromSeed(keyring, fromHex(d.seed));
      expect(toHex(pair.publicKey)).toBe(d.pk);
      expect(toHex(privateKeyBytes(pair.secretKey))).toBe(d.sk);
      const { ciphertext, sharedSecret } = encapsulateWith(fromHex(d.pk), fromHex(d.eseed));
      expect(toHex(ciphertext)).toBe(d.ct);
      expect(toHex(sharedSecret)).toBe(d.ss);
      expect(toHex(xwingDecapsulate(fromHex(d.ct), pair.secretKey))).toBe(d.ss);
    });
  });

  describe('agrees with the independent Python X-Wing (tests/vectors/generate.py)', () => {
    it.each(v.keyPairs.map((p, i) => [i, p] as const))('key pair %i', (_i, p) => {
      const pair = xwingKeyPairFromSeed(new Keyring(), fromHex(p.seed));
      expect(toHex(pair.publicKey)).toBe(p.publicKey);
    });

    it.each(v.encapsulations.map((e, i) => [i, e] as const))('encapsulation %i', (_i, e) => {
      const pair = xwingKeyPairFromSeed(new Keyring(), fromHex(e.seed));
      const { ciphertext, sharedSecret } = encapsulateWith(pair.publicKey, fromHex(e.eseed));
      expect(toHex(ciphertext)).toBe(e.ciphertext);
      expect(toHex(sharedSecret)).toBe(e.sharedSecret);
      expect(toHex(xwingDecapsulate(ciphertext, pair.secretKey))).toBe(e.sharedSecret);
    });

    it.each(v.alteredCiphertexts.map((a) => [a.part, a] as const))(
      'decapsulates a ciphertext altered in its %s part to an unrelated secret, without an error',
      (_part, a) => {
        const pair = xwingKeyPairFromSeed(new Keyring(), fromHex(a.seed));
        const secret = xwingDecapsulate(fromHex(a.ciphertext), pair.secretKey);
        expect(toHex(secret)).toBe(a.sharedSecret);
        expect(toHex(secret)).not.toBe(a.originalSharedSecret);
      },
    );

    it.each(v.refusedPublicKeys.map((r) => [r.reason, r] as const))(
      'refuses to encapsulate to a public key failing the %s check',
      (_reason, r) => {
        expect(() => xwingEncapsulate(fromHex(r.publicKey))).toThrow(
          new EncodingError('X-Wing public key refused'),
        );
      },
    );
  });

  it('round-trips a random key pair with a new ciphertext each time', () => {
    const keyring = new Keyring();
    const pair = generateXWingKeyPair(keyring);
    expect(pair.publicKey).toHaveLength(XWING_PUBLIC_KEY_LENGTH);
    const one = xwingEncapsulate(pair.publicKey);
    const two = xwingEncapsulate(pair.publicKey);
    expect(one.ciphertext).toHaveLength(XWING_CIPHERTEXT_LENGTH);
    expect(one.sharedSecret).toHaveLength(XWING_SHARED_SECRET_LENGTH);
    expect(toHex(one.ciphertext)).not.toBe(toHex(two.ciphertext));
    expect(toHex(one.sharedSecret)).not.toBe(toHex(two.sharedSecret));
    expect(toHex(xwingDecapsulate(one.ciphertext, pair.secretKey))).toBe(toHex(one.sharedSecret));
    expect(toHex(xwingDecapsulate(two.ciphertext, pair.secretKey))).toBe(toHex(two.sharedSecret));
  });

  it('decapsulates under another key pair to another secret, without an error', () => {
    const keyring = new Keyring();
    const pair = generateXWingKeyPair(keyring);
    const other = generateXWingKeyPair(keyring);
    const { ciphertext, sharedSecret } = xwingEncapsulate(pair.publicKey);
    expect(toHex(xwingDecapsulate(ciphertext, other.secretKey))).not.toBe(toHex(sharedSecret));
  });

  it('keeps the secret key in the keyring only: wiping it makes decapsulation throw', () => {
    const keyring = new Keyring();
    const pair = generateXWingKeyPair(keyring);
    const { ciphertext } = xwingEncapsulate(pair.publicKey);
    keyring.wipeAll();
    expect(() => xwingDecapsulate(ciphertext, pair.secretKey)).toThrow(KeyWipedError);
  });

  it('copies the seed into the keyring and leaves the caller’s seed as it was', () => {
    const seed = new Uint8Array(XWING_SEED_LENGTH).fill(5);
    const keyring = new Keyring();
    const pair = xwingKeyPairFromSeed(keyring, seed);
    keyring.wipeAll();
    expect(seed.every((b) => b === 5)).toBe(true);
    expect(() => privateKeyBytes(pair.secretKey)).toThrow(KeyWipedError);
  });

  describe('refuses with EncodingError, before calling libsodium', () => {
    it.each([0, 31, 33])('a seed of %i bytes', (length) => {
      expect(() => xwingKeyPairFromSeed(new Keyring(), new Uint8Array(length))).toThrow(
        EncodingError,
      );
    });

    it.each([0, 32, 1215, 1217])('a public key of %i bytes', (length) => {
      expect(() => xwingEncapsulate(new Uint8Array(length))).toThrow(
        new EncodingError('an X-Wing public key is 1,216 bytes'),
      );
    });

    it.each([0, 1088, 1119, 1121])('a ciphertext of %i bytes', (length) => {
      const pair = generateXWingKeyPair(new Keyring());
      expect(() => xwingDecapsulate(new Uint8Array(length), pair.secretKey)).toThrow(EncodingError);
    });
  });
});
