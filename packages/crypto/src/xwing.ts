// X-Wing (D337, crypto-spec.md §2): the hybrid KEM of draft-connolly-cfrg-xwing-kem, ML-KEM-768 and
// X25519, from libsodium. Never used alone: the pairing, sync and keyslot constructions mix its
// shared secret with X25519 and a symmetric secret, so no secret rests on ML-KEM alone.

import { EncodingError } from './errors';
import { type Keyring, type PrivateKey, privateKeyBytes } from './keys';
import { lib } from './sodium';

export const XWING_PUBLIC_KEY_LENGTH = 1216;
export const XWING_CIPHERTEXT_LENGTH = 1120;
export const XWING_SHARED_SECRET_LENGTH = 32;
/** The secret key is this seed, expanded with SHAKE256 at each use. */
export const XWING_SEED_LENGTH = 32;

export interface XWingKeyPair {
  readonly publicKey: Uint8Array;
  /** The 32-byte seed, held by the keyring. */
  readonly secretKey: PrivateKey;
}

export interface XWingEncapsulation {
  readonly ciphertext: Uint8Array;
  /** 32 bytes. The caller wipes it once it has derived what it needs. */
  readonly sharedSecret: Uint8Array;
}

/** A new random key pair; the secret key lives only in `keyring`. */
export function generateXWingKeyPair(keyring: Keyring): XWingKeyPair {
  const { publicKey, privateKey } = lib().crypto_kem_xwing_keypair();
  return { publicKey, secretKey: keyring.adoptPrivate(privateKey) };
}

/**
 * The key pair of a 32-byte seed. The keyring holds its own copy of the seed: the caller's is left
 * as it was, for the caller to wipe.
 */
export function xwingKeyPairFromSeed(keyring: Keyring, seed: Uint8Array): XWingKeyPair {
  if (seed.length !== XWING_SEED_LENGTH) throw new EncodingError('an X-Wing seed is 32 bytes');
  const { publicKey, privateKey } = lib().crypto_kem_xwing_seed_keypair(seed);
  return { publicKey, secretKey: keyring.adoptPrivate(privateKey) };
}

/**
 * A new encapsulation to `publicKey`. A key of another length, or one libsodium refuses (an ML-KEM
 * part failing the modulus check of FIPS 203, an X25519 part that is a low-order point), throws
 * `EncodingError`.
 */
export function xwingEncapsulate(publicKey: Uint8Array): XWingEncapsulation {
  if (publicKey.length !== XWING_PUBLIC_KEY_LENGTH) {
    throw new EncodingError('an X-Wing public key is 1,216 bytes');
  }
  try {
    return lib().crypto_kem_xwing_enc(publicKey);
  } catch {
    throw new EncodingError('X-Wing public key refused');
  }
}

/**
 * The shared secret of `ciphertext`. An altered ciphertext, or one made for another key pair, gives
 * an unrelated secret and no error (implicit rejection): the failure shows later, when what the
 * secret keys does not authenticate. A ciphertext of another length throws `EncodingError`. One
 * whose X25519 part is a low-order point is refused by libsodium, which throws: the caller maps it to
 * its own failure, as for a secret that does not authenticate (crypto-spec.md §2).
 */
export function xwingDecapsulate(ciphertext: Uint8Array, secretKey: PrivateKey): Uint8Array {
  const seed = privateKeyBytes(secretKey);
  if (ciphertext.length !== XWING_CIPHERTEXT_LENGTH) {
    throw new EncodingError('an X-Wing ciphertext is 1,120 bytes');
  }
  return lib().crypto_kem_xwing_dec(ciphertext, seed);
}
